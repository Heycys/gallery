import { createExtensions } from "./extensions.mjs";
import { createDocumentApi } from "./document-api.mjs";
import { createAgents } from "./agents/service.mjs";
import fs from "node:fs";
import { loadToken } from "../editor/service.mjs";
import { serviceLocation } from "../shared/service-location.mjs";
import { createAppRoutes, oldAddressPage } from "./app-routes.mjs";
import { projectOfPath, localPath } from "../shared/workspace-address.mjs";
import { sendJson } from "../shared/http.mjs";
import { folderChangeWords } from "../shared/folder-events.mjs";
import { startup } from "../shared/startup.mjs";
import { aboutOf } from "./about.mjs";
import { createCopies } from "./copies.mjs";
import { servedDistribution, updatesOf } from "./update-check.mjs";
import { globalLookFile } from "../shared/workspace-look.mjs";
import { createPresence } from "../workbench/presence.mjs";
import { folderEntry, foldersEnabled, foldersFile, folderRoot, foldersShown, internalPlace, readFolders, realFolderKey, rememberFolderRoot, rootReplaced, updateFolders } from "../shared/folders.mjs";
import { dataDirectory, globalPlaces, internalWorkspace } from "../shared/gallery-paths.mjs";
import { applyCollectionOp, changeCollections, readCollections, resolvedCollections } from "./collections.mjs";
import { entryNow, favoritable, resolvedEntries, resolvedFavorites } from "./favorite-files.mjs";
import { moveReferences } from "./file-references.mjs";
import { readFavorites } from "../shared/favorites.mjs";
import { createDocumentStates } from "./document-states.mjs";
import { cachePath } from "../core/documents/index.mjs";
import { contentEvidence, evidenceAt, sharedFileRegistry } from "./file-registry.mjs";
import { formatOf } from "../formats/registry.mjs";
import { notMadeSaid, starterOf } from "./new-files.mjs";
import { verdict } from "../formats/gallery-html/index.mjs";
import { FOLDER_READ_LIMIT, GALLERY_READ_LIMIT } from "../shared/folders.mjs";
import { saying } from "../shared/i18n/index.mjs";
import { newKindOf } from "../shared/new-kinds.mjs";
import { migrateFolderState } from "./state-migration.mjs";
import { isFolderId } from "../shared/project-id.mjs";
import { createFolderRuntime } from "./folder-runtime.mjs";
import { forgetIndexes } from "./folder-index.mjs";
import { readLevel } from "./folder-scan.mjs";
import { createReadGate } from "./folder-discover.mjs";
import { createPreferencesRuntime } from "./preferences-runtime.mjs";
import { preferencesFolder } from "../shared/preference-documents.mjs";
import { createDocumentLibrary } from "./document-library.mjs";
import { adoptLoose, looseRegistry, looseStateDirectory } from "./loose-files.mjs";
import { openedRecent, setRecent } from "../shared/recent-files.mjs";
import { runMigration } from "../migrations/run.mjs";
import { listMigrations, migrationsFolder, readMigration, rootsOfSource, runHeld } from "../migrations/store.mjs";
import { makePlan } from "../migrations/index.mjs";
import { oldColumnsOf, surveyOldContent } from "../migrations/survey.mjs";
import { blockersOf } from "../migrations/plan.mjs";
import { changeCardState, migrationFacts } from "../migrations/card.mjs";
import { reveal } from "../workbench/reveal.mjs";
import { createDocumentLifecycle } from "./document-lifecycle.mjs";
import { createAcrossBatches } from "./folder-batch-across.mjs";
import { sharedDocumentService } from "./document-service.mjs";
import { FOLDER_ENTRY, bareFolderId, fileOfEntry, folderProjectId, isFolderEntry } from "../shared/project-id.mjs";
import path from "node:path";
import { framedFromAway, opaqueOrigin } from "./request-guard.mjs";
import { hostAllowed } from "./request-check.mjs";
import { frameNotice, framedNavigation } from "./frame-notice.mjs";
import { createChartSandbox } from "./chart-sandbox.mjs";
import { PICTURE_HEADER, picturePages } from "./picture-pages.mjs";
import { createHostRoutes } from "./host-routes.mjs";
import { answersInFlight } from "./file-answer.mjs";
import { createPreviewGrants } from "./preview-grants.mjs";
import { openByPath } from "./open-file.mjs";
import { openFactsOf } from "../shared/open-facts.mjs";
import { galleryVersion, readAnnouncement } from "../shared/preview-server.mjs";

/** What is answered before the files' records are read, none of it asking of the files: which server this is, its version and the computer's other copies, 开机启动, its stop, and the stream its pages listen on. */
const EARLY = new Set(["/__gallery/about", "/__gallery/updates", "/__gallery/copies", "/__gallery/startup", "/__gallery/events", "/__gallery/workspace/info", "/__gallery/workspace/stop"]);

/** GET /__gallery/workspace/resolve: at most this many entries a request (a window keeps 50 tabs at most: state/tabs.ts MOST_TABS). */
export const RESOLVE_MOST = 64;
// The tests' (the scenario folderEarlyOpen, docs/testing.md): each folder's first full read held back GALLERY_TEST_SCAN_HOLD ms (stopped
// at once by the runtime's close), so that what is answered before it is done (C1, docs/folders.md "Scanning") can be seen. ③: the
// background's reads of its levels below the root held (heldRead), a level asked for (a folder opened in the column) read at once.
const SCAN_HOLD = Number(process.env.GALLERY_TEST_SCAN_HOLD) || 0;
// The tests' (docs/testing.md): GALLERY_TEST_STREAMS=1 answers GET /__gallery/test/streams with how many answers send a file as it is
// read right now (./file-answer.mjs answersInFlight: a video playing, a large PDF fetched), so that a scenario sees them end with their
// tab. Without it the address is no route.
const TEST_STREAMS = process.env.GALLERY_TEST_STREAMS === "1";
/** 快速打开 across the folders (2.1 of the 0.5.2 file tree): once a folder answered, how long the others are waited for at most (ms). */
export const NAMES_AFTER = 300;
/** …and how long all of them are, at most (ms): a folder that has not answered by then is said not to have (`roots`, state "waiting"). */
export const NAMES_MOST = 800;
/** How long a folder's own answer waits for the walk of its names (ms), well under NAMES_AFTER so that it answers within it: its find over 160,000 documents and as many walked names is about 70 ms more. */
export const NAMES_WALK_WAIT = 150;
// Resolves once every one of `promises` settled, or `after` ms after the first did, or `most` ms after it began, whichever is first.
export const answeredInTime = (promises, { after = NAMES_AFTER, most = NAMES_MOST } = {}) => new Promise((resolve) => {
  if (!promises.length) return resolve();
  let left = promises.length;
  let late = null;
  const done = () => {
    clearTimeout(total);
    clearTimeout(late);
    resolve();
  };
  const total = setTimeout(done, most);
  for (const each of promises) {
    Promise.resolve(each).finally(() => {
      left -= 1;
      if (!left) done();
      else late ??= setTimeout(done, after);
    }).catch(() => {});
  }
});
/** How long a folder's late answer (namesAcross `kept`) is the next ask's at most once it came (ms): the panel asks again within a second, five past ten. */
export const NAMES_KEPT = 10_000;
/**
 * 快速打开's answer across the folders `ids` (2.1; projects' folderNames below): each asked by itself (`ask(id)`: a runtime's names()
 * answer, or null where there is no runtime of it: not there, not on), waited for as answeredInTime says, and put together: { results
 * (each with its folder's id), pending (one asked again: its own `pending`, or no answer in time), cut, more?, partial?, roots? (with
 * `words`: [{ id, name (`nameOf(id)`), state ("waiting" for one that did not answer, else its own), coverage? }], none for a folder of no
 * runtime) }. A folder that answers late is not waited for: its ask is kept (`kept`: a Map the caller keeps, id -> { key, running, came })
 * and is the next ask's of the same words (`keyOf(id)`), still on its way or come within NAMES_KEPT, never asked again meanwhile (the
 * review of 2.1: a folder whose own answer always took more than `after` past the fastest one's, a big folder on a slower machine, was
 * asked anew each time and cut off again, its files never shown; a drive that does not answer piled up an ask a second).
 */
export async function namesAcross(ids, ask, { words = "", after = NAMES_AFTER, most = NAMES_MOST, nameOf = () => null, kept = null, keyOf = () => words, now = Date.now } = {}) {
  const answers = new Map(); // id -> its answer (null: no runtime of it)
  const runs = new Map(); // id -> { key, running, came }
  const asked = ids.map((id) => {
    const key = keyOf(id);
    const last = words ? kept?.get(id) : null;
    if (words) kept?.delete(id);
    const fresh = last && last.key === key && (last.came === null || now() - last.came <= NAMES_KEPT);
    const run = fresh ? last : { key, came: null, running: Promise.resolve().then(() => ask(id)).then((answer) => answer ?? null, () => null) };
    if (!fresh) run.running.then(() => { run.came = now(); });
    runs.set(id, run);
    return run.running.then((answer) => { answers.set(id, answer); });
  });
  await answeredInTime(asked, { after, most });
  if (kept && words) for (const [id, run] of runs) if (!answers.has(id)) kept.set(id, run);
  const found = ids.flatMap((id) => (answers.get(id) ? [[id, answers.get(id)]] : []));
  const roots = [];
  for (const id of ids) {
    if (answers.has(id) && !answers.get(id)) continue; // no runtime of it (not there): nothing to wait for
    const answer = answers.get(id);
    roots.push({ id, name: nameOf(id), state: answer ? answer.state ?? (answer.pending ? "running" : "complete") : "waiting", ...(answer?.coverage ? { coverage: answer.coverage } : {}) });
  }
  const waiting = roots.some((root) => root.state === "waiting");
  return {
    results: found.flatMap(([id, each]) => each.results.map((result) => ({ ...result, folder: id }))),
    pending: waiting || found.some(([, each]) => each.pending), cut: found.some(([, each]) => each.cut),
    ...(found.some(([, each]) => each.more) ? { more: true } : {}), ...(found.some(([, each]) => each.partial) ? { partial: true } : {}),
    ...(words ? { roots } : {}),
  };
}
const heldRead = (ms) => {
  const until = Date.now() + ms;
  return async (root, dir, rules, options = {}) => {
    const left = until - Date.now();
    if (dir && !options.user && left > 0) {
      await new Promise((resolve) => {
        const stop = () => { clearTimeout(timer); resolve(); };
        const timer = setTimeout(() => { options.signal?.removeEventListener?.("abort", stop); resolve(); }, left);
        options.signal?.addEventListener?.("abort", stop, { once: true });
      });
    }
    return readLevel(root, dir, rules, options);
  };
};

// One HTTP host: the app host (./app-routes.mjs: the workbench, Gallery's own pages and global places, the endpoints of no
// folder), which holds no workspace (0.5.0), and one runtime per registered local folder (./folder-runtime.mjs: docs/folders.md),
// made as its first request comes while local folders are on (shared/folders.mjs foldersEnabled) and its folder is registered,
// released after two idle minutes. Paths select only registered project IDs (shared/project-id.mjs: fp-…); clients can never
// supply an arbitrary disk path. An old workspace's address (0.4's ~ws-<id>/…, a reader's bookmark) answers the page that says it
// is an old workspace's (./app-routes.mjs oldAddressPage), any request but a read 410 old. Every POST below is checked by
// ./request-check.mjs (the home's `edits`).
export function createProjects({ watch = true, ...options } = {}) {
  const token = loadToken(serviceLocation().data);
  // What the home is named by: the app root (a path never made: G9).
  const homeRoot = internalWorkspace();
  // The asset folder's custom emojis, which the folders' pages' icon picker offers (the runtimes' `emojiLibrary`).
  const emoji = { emojiLibrary: globalPlaces().emojiLibrary };
  // The local folders' FileRegistry and DocumentStateStore (./file-registry.mjs, ./document-states.mjs: stage 1b), one for the
  // whole server, every folder's runtime going by them. Its records are read once the server holds the data folder's lease
  // (listening: no older Gallery, no other server, writes them meanwhile), in slices, what was kept before 1b moved first
  // (./state-migration.mjs); whatever asks of the files waits for it (`migrated`: handle).
  const data = dataDirectory();
  const states = createDocumentStates({ data });
  const files = sharedFileRegistry({ data, states, logger: options.logger ?? console, server: true });
  const loose = () => files.records(null);
  // The lifecycle of the folders' files (3p, ./document-lifecycle.mjs): one for every folder's runtime, so that a move across
  // folders (/__gallery/workspace/folder-move) and each folder's own routes are one module's, a delete's 撤销 kept in one place.
  const lifecycle = createDocumentLifecycle({ files, states, logger: options.logger ?? console });
  let moved = () => {};
  const migrated = new Promise((resolve) => (moved = resolve));
  const presence = createPresence(); // what the workbench's tabs report of what they have open: one store, whichever workspace's runtime hears it
  // The chart sandbox (./chart-sandbox.mjs): one for the server, its every runtime's trusted pages framing it; closed with it.
  const charts = createChartSandbox({ logger: options.logger ?? console });
  // A host's snapshots and the panels that embed them (./host-routes.mjs; the embed source, an origin of its own, made as the first
  // panel is): one for the server, closed with it.
  // A file a host grants (./embed-file.mjs) opened as Gallery opens one: by the registered folder that holds it, else by itself;
  // Gallery's own pages' unsaved edits of it what the workbench's tabs report (presence).
  const hostRoutes = createHostRoutes({ data, logger: options.logger ?? console, files: { placeOf: (target) => placeOfFile(target), folder: (id) => resolveFolder(id), openLoose: (body) => openLooseFile(body), unsaved: (fileId) => presence.list().some((tab) => String(tab.entry ?? "").split("/").at(-1) === fileId && Boolean(tab.flags?.pending || tab.flags?.saving || tab.flags?.conflicts)) } });
  const preferences = createPreferencesRuntime({ data, token, charts, watch, ...emoji, logger: options.logger ?? console }); // 写作偏好's page (5a-E)
  const starting = new Set(); // the sources a 开始迁移 is planning now, by real path (two clicks at once: the second refused, busy)
  const claimed = new Set(); // the sources a run is being started for here, by real path (two starts at once: the second refused, busy)
  const migrations = new Map(); // the runs this server started, by migration id (runHere: what a running one does and its end)
  let closed = false;
  const realsOf = (source) => [...new Set(rootsOfSource(source).map((root) => realFolderKey(root)))];
  // Whether a migration's run goes on: this server's (in `migrations`), or another process's still running. One whose owner is
  // this very process and that is not in `migrations` ended without its state file written (a full disk, EPERM): not running
  // (the security review of 4a-2, L1: it said busy until the server started again).
  const ownerAlive = (record) => Number.isInteger(record?.owner?.pid) && (record.owner.pid === process.pid ? migrations.has(record.id) : runHeld(data, record.id));
  const runGoesOn = (record) => migrations.has(record.id) || (record.status === "running" && ownerAlive(record));
  // A read of the migration's facts asked from another site's page (Sec-Fetch-Site cross-site, or same-site: another port of
  // this computer), or with an Origin not this server's: refused (each read of the card walks the registered folders; the
  // security review of 4a-2, L5). The workbench's own fetch is same-origin; a command sends neither header.
  const fromAway = (request) => {
    const site = request.headers["sec-fetch-site"];
    if (site === "cross-site" || site === "same-site") return true;
    const origin = request.headers.origin;
    return typeof origin === "string" && origin !== `http://${request.headers.host}`;
  };
  const appearanceFile = globalLookFile();
  // (Called by fs.watchFile's StatWatcher: whatever one of them throws is said and the others told all the same, never thrown out of
  // the watcher, where it would end the whole server: main-fixes, a folder's runtime asked while it was still opening.)
  const appearanceChanged = () => {
    const told = (what, tell) => {
      try {
        tell();
      } catch (error) {
        (options.logger ?? console).warn?.(`[gallery] ${what}: the default look not told: ${error?.message ?? error}`);
      }
    };
    told("the app host", () => home.appearanceChanged());
    // The folders' documents' pages listen on their folder's stream: each told its look now (./folder-runtime.mjs appearanceChanged).
    for (const runtime of folders.values()) told(runtime.root, () => runtime.appearanceChanged?.());
  };
  // The workbench told its sidebar changed (the folders' registry, a collection, a migration's sources forgotten).
  const changed = () => home.refresh();
  const namesKept = new Map(); // 快速打开: each folder's ask that answered late, the next ask's of the same words (namesAcross `kept`)
  const access = {
    // 搜索文档 in every registered local folder (folder-runtime.mjs search: its index built in the background from
    // the first search on): { results (each with its folder's id), pending (documents still to read), scanning (C1: a folder's first full
    // read still on its way: the results not complete), partial (①: a folder's reads did not reach all of it, its documents there found by none),
    // and what each folder's index says it did not look in, together (./folder-index.mjs search): cloud, room and named (how many documents were
    // looked for by their names alone), more (it answered the best of more) and looking (it is still looking: asked again) }.
    folderSearch: async (words, options = {}) => {
      const ids = foldersShown() ?? [];
      const found = await Promise.all(ids.map(async (id) => {
        const runtime = await resolveFolder(id).catch(() => null);
        if (!runtime) return null;
        const answer = await runtime.search(words, options);
        return { ...answer, results: answer.results.map((result) => ({ ...result, folder: id })) };
      }));
      const said = {};
      for (const name of ["cloud", "room", "named"]) for (const each of found) if (each?.[name]) said[name] = (said[name] ?? 0) + each[name];
      for (const name of ["scanning", "partial", "more", "looking"]) if (found.some((each) => each?.[name])) said[name] = true;
      return { results: found.flatMap((each) => each?.results ?? []), pending: found.reduce((sum, each) => sum + (each?.pending ?? 0), 0), ...said };
    },
    // 快速打开 in every registered local folder (folder-runtime.mjs names: only names and paths read, no index waited for):
    // { results (each with its folder's id), pending, cut, more?, partial (①, as folderSearch's), roots }. `all`: the ids of the folders whose 全部文件 the workbench has on (their
    // disk's files are walked too); with no words only those are asked, to warm their walk. `previews`: every other folder's pictures,
    // PDFs, sounds and videos by their names too (folder-runtime.mjs names; the plan's D2: 文档's quick open), each warmed likewise.
    // 2.1 of the 0.5.2 file tree: each folder asked by itself, a slow one never holding the others (a drive that does not answer, a
    // walk of a big folder): once one answered the others are waited for NAMES_AFTER ms more, NAMES_MOST ms in all, and those that did
    // not answer by then are said (`roots`: each folder asked, { id, name, state, coverage? }, state "waiting" for one that did not answer,
    // else its own: "running", "partial", "complete") and `pending`, so that the panel asks again and says which folder is still read; a
    // folder's late ask is the next ask's of the same words (`namesKept`), not asked again.
    folderNames: async (words, { all = new Set(), previews = false, limit } = {}) => {
      const ids = (foldersShown() ?? []).filter((id) => words || all.has(id) || previews);
      const ask = async (id) => {
        const runtime = await resolveFolder(id).catch(() => null);
        return runtime?.names ? runtime.names(words, { all: all.has(id), previews, limit, wait: NAMES_WALK_WAIT }) : null;
      };
      const nameOf = (id) => {
        const entry = folderEntry(id);
        return entry?.root ? path.basename(entry.root) || entry.root : null;
      };
      return namesAcross(ids, ask, { words, nameOf, kept: namesKept, keyOf: (id) => JSON.stringify([words, all.has(id), previews, limit ?? null]) });
    },
  };
  // The documents of every registered folder as one library (./document-library.mjs, 3e): what a page block, "@" and the cards
  // name across folders. Made once, here, and handed to the home's routes and each folder's runtime; what changed in a folder's
  // documents told every page that reads the cards (the home's, and each folder's open runtime's). `openOf`: a folder's runtime
  // only where it is open (0.5.2 双链: library.running(), a backlink asked of the folders open, never one opened for it).
  const library = createDocumentLibrary({ files, runtimeOf: (id) => resolveFolder(id), openOf: (id) => folders.get(id) ?? null, logger: options.logger ?? console });
  // The 收藏 of the folders' documents (stage 3f, ./favorite-files.mjs; below, "3f"): the home's favorite command and its outline read
  // the list through these (each entry named as its file is now; a star only on an added folder's document).
  const favoriteFiles = {
    canonical: (entry) => entryNow(entry, { files }),
    addable: (entry) => {
      const id = fileOfEntry(entry);
      return Boolean(id) && favoritable(files.get(files.resolve(id) ?? id), { folderOf: (folderId) => folderEntry(folderId) });
    },
    read: () => favoritesSettled(),
  };
  const closeHome = async () => { await close(); await options.closeServer?.(); };
  const home = createAppRoutes({ ...options, charts, token, presence, records: { get: (fileId) => files.get(fileId), loose }, projects: access, library, favoriteFiles, onWorkspaceChange: changed, closeServer: closeHome, oldColumns: () => oldColumnsOf({ data }), onCatalog: (lines) => { for (const runtime of folders.values()) runtime.tellCatalog?.(lines); } });
  library.listen((kinds) => {
    home.tellData(kinds);
    for (const runtime of folders.values()) runtime.tellData?.(kinds);
  });
  const extensions = createExtensions({ edits: home.edits });
  // An extension's reads of the documents (0.5.2, ./document-api.mjs): GET /__gallery/documents/resolve, list, notes, with the token.
  const documents = createDocumentApi({ token: () => home.edits.token, files, library, runtimeOf: (id) => resolveFolder(id), data });
  // 发送给 Agent (0.5.2, ./agents/service.mjs; docs/workbench.md "Sending notes to an Agent"): /__gallery/agents/*, a document's
  // notes sent to the Agent session it is bound to, by the adapters GALLERY_AGENTS names (the tests' fake one alone).
  const agents = createAgents({ edits: home.edits, files, data, states, logger: options.logger ?? console });
  home.base = "";

  // A local folder's runtime by its id: made for a registered folder whose root is a folder now, while local folders are on,
  // and is the folder registered (its identity: one renamed away and another made at its path is none of its, the column
  // asks: src/shared/folders.mjs rootReplaced; a runtime of it made before is closed, and one made before it was joined
  // back, 接回, whose identity was the old one's). An entry that kept no identity keeps this one's from now on.
  const folders = new Map(), folderPending = new Map(), folderUsed = new Map(), folderActive = new Map();
  const folderIdentities = new Map(); // project id -> the identity its runtime was made for (null: none kept then)
  // ③ of the file tree's plan (docs/folders.md "Scanning"): one gate of folder reads for every folder's runtime (./folder-discover.mjs
  // createReadGate: eight levels read at once, a level the column asks for first, one slot always the background's, the background's
  // taken in turn by folder), so that ten folders read at once do not hold the disk with eighty reads.
  const readGate = createReadGate();
  const stale = (id, entry) => Boolean(folderIdentities.get(id) && entry?.identity && folderIdentities.get(id) !== entry.identity);
  // A file opened by itself (2b, ./loose-files.mjs): its runtime at fp-<its file id>, a folder runtime of the folder it is in in
  // single-file mode, made while its record is the loose shard's and the file is there, closed once it is not (forgotten, or
  // taken into a folder added since).
  const looseIds = new Set();
  const looseRecord = (id) => {
    const record = files.get(bareFolderId(id));
    return record && record.folderId === null && !record.trashed ? record : null;
  };
  async function resolveLoose(id) {
    const record = looseRecord(id);
    if (!record) return null;
    const root = path.dirname(record.relativePath);
    const known = folders.get(id);
    if (known && known.root === root) { folderUsed.set(id, Date.now()); return known; }
    if (known) { folders.delete(id); looseIds.delete(id); await known.close().catch(() => {}); }
    if (!(await fs.promises.stat(root).then((stat) => stat.isDirectory(), () => false))) return null;
    if (folders.has(id)) return folders.get(id); // (as resolveFolder's)
    folderUsed.set(id, Date.now());
    if (!folderPending.has(id)) folderPending.set(id, (async () => {
      const fileId = bareFolderId(id);
      const runtime = createFolderRuntime({ id, root, data, registry: looseRegistry(files, fileId), single: { fileId, name: path.basename(record.relativePath) }, state: looseStateDirectory(data, fileId), watch, token, charts, ...emoji, logger: options.logger ?? console, lifecycle, onTree: () => home.folderChanged(id), onUpdated: (docId) => home.updated(`~${id}/${docId}`) });
      if (closed) { await runtime.close(); return null; }
      folders.set(id, runtime);
      looseIds.add(id);
      return runtime;
    })().finally(() => folderPending.delete(id)));
    return folderPending.get(id);
  }

  async function resolveFolder(id) {
    if (closed || !foldersEnabled() || !isFolderId(id)) return null;
    await migrated;
    const entry = folderEntry(id);
    const root = entry?.root ?? null;
    if (!root) return looseRecord(id) ? resolveLoose(id) : null;
    const known = folders.get(id);
    if (rootReplaced(entry) || (known && stale(id, entry))) {
      if (known) {
        folders.delete(id);
        folderIdentities.delete(id);
        await known.close().catch(() => {});
      }
      if (rootReplaced(entry)) return null;
    }
    if (known && folders.get(id) === known && known.root === root) { folderUsed.set(id, Date.now()); return known; }
    if (!(await fs.promises.stat(root).then((stat) => stat.isDirectory(), () => false))) return null;
    const made = folders.get(id); // (made while this looked, by another request: never a second one, whose first nothing would close)
    if (made?.root === root) return made;
    if (!entry.identity) void rememberFolderRoot(id).catch(() => {});
    folderUsed.set(id, Date.now());
    if (!folderPending.has(id)) folderPending.set(id, (async () => {
      // A file opened by itself in the folder (2b): its record taken along into the folder's shard (its file id the same), its runtime closed.
      const inside = (target) => { const relative = path.relative(root, target); return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative); };
      const closeLoose = async (fileId) => {
        const loose = folders.get(`fp-${fileId}`);
        if (loose) { folders.delete(`fp-${fileId}`); looseIds.delete(`fp-${fileId}`); await loose.close().catch(() => {}); }
      };
      const adopted = await adoptLoose(files, { folderId: bareFolderId(id), root, inside, states, before: closeLoose }).catch((error) => ({ moved: [], kept: [], error }));
      if (adopted.kept.length || adopted.error) options.logger?.warn?.(`[gallery] ${root}: ${adopted.error ? adopted.error.message : `${adopted.kept.length} file(s) opened by themselves kept apart (the folder's record of the same path has its own history)`}`);
      // Its tree changed (`moved`: documents renamed or moved, whose open tabs follow them by id: "folder <id> <doc id>…"; `dirs`:
      // the levels whose rows changed, "dirs:…" after them, ../shared/folder-events.mjs), a
      // document opened before written by someone else (the sidebar's dot: "updated ~<id>/<doc id>"); `emojiLibrary`: the asset
      // folder's custom emojis, which its pages' icon picker offers.
      const runtime = createFolderRuntime({ id, root, data, registry: files, watch, token, charts, ...emoji, gate: readGate, ...(SCAN_HOLD > 0 ? { read: heldRead(SCAN_HOLD) } : {}), logger: options.logger ?? console, lifecycle, library, onTree: (moved = [], dirs = null) => home.folderChanged(folderChangeWords(id, moved, dirs)), onEntries: (dirs) => home.entriesChanged?.(id, dirs), onUpdated: (docId) => home.updated(`~${id}/${docId}`), onReplaced: () => changed() });
      if (closed) { await runtime.close(); return null; }
      folders.set(id, runtime);
      folderIdentities.set(id, entry.identity ?? null);
      return runtime;
    })().finally(() => folderPending.delete(id)));
    return folderPending.get(id);
  }

  // ---------- the migration (4a: src/migrations/, docs/folders.md "Migration") ----------
  // POST /__gallery/migrate { id }: a planned migration run here (gallery migrate --run, while this server runs), in the
  // background (the command follows its state file; closing the window does not stop it), with this server's FileRegistry, its
  // DocumentStateStore and its DocumentService (whole(mount) held while the commit runs). One that cannot run now (the plan's
  // blockers made again: a workspace with a document that will not migrate, a folder registered over it, another migration in
  // its commit; the review of 4a, M2) is refused (409, its code); the run checks them again itself.
  // `from`: "workbench" for the migration card's 开始迁移 (继续迁移), written in the run's owner (`owner.by`) so that the card says
  // 正在迁移 rather than gallery migrate's words.
  async function startMigration(body) {
    const id = typeof body?.id === "string" ? body.id : "";
    if (typeof body?.source === "string") return startFromSource(body.source);
    return runHere(id, body?.from === "workbench" ? "workbench" : null);
  }

  // POST /__gallery/migrate { source }: the migration card's 开始迁移 on old content found (4a-2; the user's of 2026-12-08: 卡片上也直接给个
  // 开始迁移按钮，用户点一下就能直接跑). `source` names one of what the card was told was found (../migrations/survey.mjs, asked again
  // here): an old workspace by its id (ws-…), a registered local folder holding old documents by its project id (fp-…), the default
  // folder's old documents by "default"; never a path (404 source for anything else). Planned here as gallery migrate plans
  // (../migrations/index.mjs makePlan, `by` "workbench": the card's words), a plan of the same sources not run yet superseded;
  // blocked (a document of a workspace that cannot be migrated, a registered folder in the way, another migration in its commit:
  // ../migrations/plan.mjs blockersOf), not run: 409 with its code and the plan's id (the card shows the plan and why). Else run
  // here as POST { id } runs one (202 { id }). Refused: a source a run of which is going on (409 busy, its id) or being planned
  // (409 busy).
  async function startFromSource(source) {
    const found = await surveyOldContent({ data, legacyIn });
    const root = source === "default" ? found.defaultFolder?.root : (found.workspaces.find((each) => each.ws === source) ?? found.folders.find((each) => each.id === source))?.root;
    if (!root) return [404, { ok: false, reason: "source", message: "没有找到这处旧版内容" }];
    // By its real path (the plan's root; the survey names it as the registry does): the security review of 4a-2, H1.
    const at = realFolderKey(root);
    for (const record of await listMigrations(data)) {
      if (!record.sources?.some((each) => realsOf(each).includes(at))) continue;
      // Run here (its state file may not say running yet), or by a process still alive (gallery migrate --run).
      if (runGoesOn(record)) return [409, { ok: false, reason: "busy", id: record.id, message: "这处内容正在迁移" }];
    }
    if (starting.has(at)) return [409, { ok: false, reason: "busy", message: "这处内容正在出迁移计划" }];
    starting.add(at);
    try {
      const record = await makePlan({ paths: [root], by: "workbench" });
      if (!record.sources.length) return [409, { ok: false, reason: "nothing", id: record.id, message: "没有要迁移的旧版内容" }];
      if (record.blocked) return [409, { ok: false, reason: record.blocked.code, id: record.id, message: record.blocked.message }];
      return await runHere(record.id, "workbench");
    } finally {
      starting.delete(at);
    }
  }

  async function runHere(id, by) {
    const record = await readMigration(data, id);
    if (!record) return [404, { ok: false, reason: "missing", message: "没有这个迁移" }];
    if (migrations.has(id)) return [200, { ok: true, id, running: true }];
    // Its sources, by their real paths: one another run here or elsewhere goes on with, or one a start here is claiming
    // meanwhile, refused busy (the security review of 4a-2, L2: two plans of one workspace ran side by side).
    const reals = [...new Set(record.sources.flatMap(realsOf))];
    const other = (await listMigrations(data)).find((each) => each.id !== id && runGoesOn(each) && (each.sources ?? []).some((source) => realsOf(source).some((real) => reals.includes(real))));
    if (other) return [409, { ok: false, reason: "busy", id: other.id, message: "这处内容正在迁移" }];
    if (migrations.has(id)) return [200, { ok: true, id, running: true }];
    if (reals.some((real) => claimed.has(real))) return [409, { ok: false, reason: "busy", message: "这处内容正在迁移" }];
    for (const real of reals) claimed.add(real);
    try {
      return await startRun(record, id, by);
    } finally {
      for (const real of reals) claimed.delete(real);
    }
  }

  async function startRun(record, id, by) {
    if (record.step === "plan" && (record.status === "planned" || record.status === "paused" || record.status === "failed")) {
      const blocked = (await blockersOf(record, { data }).catch(() => []))[0];
      if (blocked) return [409, { ok: false, reason: blocked.code, message: blocked.message, ...(blocked.id ? { id: blocked.id } : {}) }];
    }
    // The server holds no runtime of an old workspace (0.5.0): nothing to let go of before a file of it moves (the run's
    // closeWorkspace and reopenWorkspace left as they are by default); the sidebar told once the registry no longer names one.
    const run = runMigration(id, {
      data, files, states, documents: sharedDocumentService({ data }), server: true, internal: internalWorkspace(), logger: options.logger ?? console, by,
      forgotten: async () => {
        changed();
        await reconcile();
      },
      // The folder's order.json written by the run (the old sidebar's order): its runtime, open or opening, reads it again.
      orderWritten: async (folderId) => {
        const runtime = folders.get(folderId) ?? (await folderPending.get(folderId)?.catch(() => null)) ?? null;
        await runtime?.reloadOrder?.();
      },
    }).catch((error) => options.logger?.warn?.(`[gallery] the migration ${id}: ${error.message}`)).finally(() => {
      if (migrations.get(id) === run) migrations.delete(id);
    });
    migrations.set(id, run);
    return [202, { ok: true, id }];
  }


  // GET /__gallery/workspace/migration: what the workbench's migration card shows (../migrations/card.mjs migrationFacts: the
  // old content found by names alone, no document read; the migrations' state files read, never written; the card's own
  // file; `on` always true). POST { later: [roots] } | { again:
  // true } | { seen: { id, status } }: the card's own file changed (稍后; the card put away at a status); { reveal: id }: a done
  // migration's backup shown in the file manager. Its 开始迁移 is POST /__gallery/migrate (startMigration above).
  // A registered folder's old documents as the FileRegistry knows them (its scan told them by names), else null (walked).
  const legacyIn = (entry) => {
    const records = files.records(entry.id);
    return records.length ? records.filter((record) => record.format === "gallery-legacy" && record.state === "present" && !record.trashed).length : null;
  };
  async function migrationCard(request, response) {
    if (request.method === "GET") {
      if (request.headers.host !== `127.0.0.1:${request.socket.localPort}` && request.headers.host !== `localhost:${request.socket.localPort}`) return sendJson(response, 403, { ok: false, reason: "host" });
      if (fromAway(request)) return sendJson(response, 403, { ok: false, reason: "origin" });
      await migrated;
      // A run's owner alive: this server's own answer for its runs (L1 above), else its process running.
      const facts = await migrationFacts({ data, legacyIn, alive: (record) => !Number.isInteger(record.owner?.pid) || ownerAlive(record) });
      return sendJson(response, 200, { ok: true, on: true, ...facts });
    }
    if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
    const checked = await home.edits.check(request, 64 * 1024);
    if (checked.error) return sendJson(response, ...checked.error);
    // { reveal: <id> }: the done card's 显示 beside its backup, a done migration's backup shown in the system's file manager: the
    // folder its own state file names (never a path the page sends), while it is there.
    if (typeof checked.body?.reveal === "string") {
      const record = await readMigration(data, checked.body.reveal);
      const root = record?.status === "done" && !record.backup?.cleared ? (record.result?.backup ?? record.backup?.root ?? null) : null;
      if (typeof root !== "string" || !fs.existsSync(root)) return sendJson(response, 404, { ok: false, reason: "missing", message: "找不到这个文件夹" });
      return sendJson(response, 200, { ok: true, path: root, ...(await reveal(root)) });
    }
    try {
      const card = await changeCardState(data, checked.body ?? {});
      home.migrationChanged();
      return sendJson(response, 200, { ok: true, card });
    } catch (error) {
      return error.code === "BODY" ? sendJson(response, 400, { ok: false, reason: "body", message: error.message }) : sendJson(response, 500, { ok: false, reason: "write", message: error.message });
    }
  }
  // <data>/migrations followed while the server runs (its stat polled: a state file written whole, gallery migrate's or a run
  // here, renames into it): the workbench's stream told "migration" (./app-routes.mjs migrationChanged), at most every 0.4s as the
  // engine writes its progress. No handle held on the folder (a test removes it between scenarios).
  const migrationsAt = migrationsFolder(data);
  let migrationTimer = null;
  const migrationsChanged = () => {
    if (closed || migrationTimer) return;
    migrationTimer = setTimeout(() => { migrationTimer = null; if (!closed) home.migrationChanged(); }, 120);
    migrationTimer.unref?.();
  };

  // What the search kept of a folder taken off the sidebar, and its documents' words and to-dos as the cards read them (./folder-facts.mjs),
  // go ten minutes after (撤销 brings it back whole until then), or at the next start: caches, large beside the rest (./folder-index.mjs forgetIndexes).
  const UNDONE_MOST = 10 * 60_000;
  let forgetting = null;
  const forgetCaches = () => {
    const past = Date.now() - UNDONE_MOST;
    const { forgotten } = readFolders();
    const ids = forgotten.filter((entry) => Date.parse(entry.forgotten) <= past).map((entry) => entry.id);
    for (const cache of ["search", "facts", "mentions"]) void forgetIndexes(cachePath(data, cache), ids);
    clearTimeout(forgetting);
    if (forgotten.some((entry) => Date.parse(entry.forgotten) > past)) forgetting = setTimeout(forgetCaches, UNDONE_MOST).unref();
  };
  forgetCaches();
  let reconciling = null;
  function reconcile() {
    if (closed) return Promise.resolve();
    return reconciling ??= (async () => {
      // A local folder no longer registered (or local folders turned off): its runtime goes.
      const registered = foldersEnabled() ? readFolders() : { folders: [] };
      for (const [id, runtime] of folders) if (looseIds.has(id) ? !looseRecord(id) : folderRoot(id, registered) !== runtime.root || stale(id, folderEntry(id, registered)) || rootReplaced(folderEntry(id, registered))) {
        looseIds.delete(id);
        folders.delete(id); folderUsed.delete(id); folderActive.delete(id); folderIdentities.delete(id); await runtime.close();
      }
      forgetCaches();
    })().catch(error => options.logger?.warn?.(`[gallery] ${error.message}`)).finally(() => { reconciling = null; });
  }

  // ---------- files opened by themselves (2b; docs/folders.md "Files opened by themselves") ----------
  // POST /__gallery/workspace/loose { path, create?, title?, recent? }: the .html at absolute `path` (made first with `create`: the starter
  // of a Gallery document, `title` its title, never over a file) opened by itself: in a registered folder, only said
  // ({ folder: its project id, relative }: that folder's runtime has it); else registered in the FileRegistry's loose shard (its
  // record found again by its path, or a new one), { id: fp-<its file id>, doc, file, created }. Nothing of its folder read.
  // `recent` (gallery open, gallery new: the user opening it): first in the sidebar's 临时文件 (shared/recent-files.mjs); an
  // Agent's command on the file (file-mount.mjs) and a trial's scratch copy (component-try.mjs) ask without it, and the list is as it was.
  // POST /__gallery/workspace/recent-files { limit?, hidden? }: the 临时文件 section set (设置上限数量: a smaller limit keeps the
  // newest; 隐藏临时文件, 显示临时文件), nothing forgotten (no record, history or note of a file off the list).
  // POST /__gallery/workspace/loose-forget { id }: one forgotten (从侧边栏移除: its record out of the shard, what is kept of it set
  // aside by the state store), its runtime closed. Both checked as a save is (the token, the Host, the Origin).
  const looseFailure = (status, reason, message) => [status, { ok: false, reason, ...saying(message) }];
  const insideOf = (target, root) => { const relative = path.relative(root, target); return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative); };
  // The registered folder holding `target` (a file's real path): { folder (its project id), relative (posix) }, or null. A file opened
  // by its path (openLooseFile, and the preview grants' preview-open: ./preview-grants.mjs) in one is only said, its folder's runtime
  // has it.
  function placeOfFile(target) {
    const real = (folder) => { try { return fs.realpathSync.native(folder); } catch { return path.resolve(folder); } };
    for (const entry of readFolders().folders) {
      const root = real(entry.root);
      if (insideOf(target, root)) return { folder: folderProjectId(entry.id), relative: path.relative(root, target).split(path.sep).join("/") };
    }
    return null;
  }
  // The media plan's P7 (docs/folders.md "A file looked at by itself"): a picture, a PDF, a sound or a video opened by its path in no
  // registered folder, granted alone (./preview-grants.mjs: <data>/previews.json, never the FileRegistry's loose shard).
  const grants = createPreviewGrants({ data, placeOf: placeOfFile, check: (request) => home.edits.check(request), changed: () => changed(), loose });
  // The Gallery copies of this computer, and the one run that brings them level (./copies.mjs): GET and POST /__gallery/copies.
  const copies = createCopies({ logger: options.logger ?? console });
  // 3d: a file of any format Gallery shows (a .md, a .csv, a .jsonl, a plain page; MF-1 a .txt, .log, .json, .yaml, .yml, shown read only), not an .html alone; `create` makes an .html
  // (the starter), a .md (`# title`, or empty) or an .xlsx (a blank workbook), as the lifecycle's create does (./new-files.mjs).
  const looseName = (name) => /\.html?$/i.test(name) || Boolean(formatOf(name));
  async function openLooseFile({ path: written, create = false, title = "", recent = false } = {}) {
    if (typeof written !== "string" || !path.isAbsolute(written) || !looseName(written)) return looseFailure(400, "path", "要一个 .html、.md、.csv、.jsonl、.txt、.json 或 .yaml 文件的完整路径");
    if (create && !/\.(?:html?|md|markdown|xlsx)$/i.test(written)) return looseFailure(400, "format", /\.xlsm$/i.test(written) ? newKindOf("xlsx").refusal : "只能新建 Gallery 文档（.html）、Markdown（.md）或 Excel 工作簿（.xlsx）");
    const real = (folder) => { try { return fs.realpathSync.native(folder); } catch { return path.resolve(folder); } };
    // By its real path (2b): the folders on its way and the file itself resolved (a link is its target), so that a write renamed
    // over it writes the target, never a plain file put in a link's place; the target's place decides its scope.
    // Something there by lstat (a link that leads nowhere too: never made over, 409 taken; its own path then, not followed).
    const asked = path.resolve(written);
    const there = await fs.promises.lstat(asked).catch(() => null);
    const target = there ? real(asked) : path.join(real(path.dirname(asked)), path.basename(asked));
    const parent = path.dirname(target);
    if (!looseName(target)) return looseFailure(400, "path", "要一个 .html、.md、.csv、.jsonl、.txt、.json 或 .yaml 文件的完整路径");
    // A 写作偏好's file, or one beside it (preference-documents.mjs preferencesFolder: ~/.gallery/preferences/): edited in the 写作偏好 dialog alone (./preferences-runtime.mjs), never by a runtime of its own beside
    // that one (two runtimes over one file, its records and states apart: the security review of 5a-E). Refused, the dialog named.
    if (insideOf(target, real(preferencesFolder()))) return looseFailure(409, "preference", "这是写作偏好的文件：在「写作偏好」里改它");
    // Any other file of Gallery's own (its data folder, its asset folder: shared/folders.mjs internalPlace, the rules a folder
    // added is held to): refused before it is read, made, registered or mounted (Astra's security review of 2026-12-12, its
    // fifth medium).
    if (internalPlace(target, { file: true })) return looseFailure(409, "internal", "这是 Gallery 自己的文件，不能单独打开");
    const placed = placeOfFile(path.join(parent, path.basename(target)));
    if (placed) return [200, { ok: true, ...placed }];
    let created = false;
    if (create) {
      if (there) return looseFailure(409, "taken", "这个文件已经有了，不会覆盖它");
      if (!(await fs.promises.stat(path.dirname(target)).then((stat) => stat.isDirectory(), () => false))) return looseFailure(404, "dir", "这个文件所在的文件夹不存在");
      const words = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
      try {
        await fs.promises.writeFile(target, await starterOf(/\.html?$/i.test(target) ? "gallery-html" : formatOf(target).id, { title: words }), { flag: "wx" });
        created = true;
      } catch (error) {
        if (error.code === "EEXIST") return looseFailure(409, "taken", "这个文件已经有了，不会覆盖它");
        const why = notMadeSaid(error);
        if (why) return looseFailure(403, "access", why);
        throw error;
      }
    }
    const stat = await fs.promises.stat(target).catch(() => null);
    if (!stat?.isFile()) return looseFailure(404, "missing", "没有这个文件");
    const text = stat.size <= FOLDER_READ_LIMIT ? await fs.promises.readFile(target, "utf8").catch(() => "") : "";
    const format = /\.html?$/i.test(target) ? (verdict(text).gallery ? "gallery-html" : "web-html") : formatOf(target).id;
    const known = files.at(null, target);
    const record = known ? await files.update(known.fileId, { format, state: "present" }) : await files.register({ folderId: null, relativePath: target, evidence: await evidenceAt(target), format });
    const id = folderProjectId(record.fileId);
    const runtime = folders.get(id);
    if (runtime) await runtime.refresh?.().catch?.(() => {});
    if (recent === true) await openedRecent(record.fileId, { data, loose }).catch((error) => options.logger?.warn?.(`[gallery] the list of recent files not written: ${error.message}`));
    changed();
    return [200, { ok: true, id, file: target, created, doc: { id: record.fileId, name: path.basename(target), path: path.basename(target), dir: "", format } }];
  }
  // POST /__gallery/workspace/open-file { path }: a file opened by its path as `gallery open <path> --no-browser --json` opens it, its
  // line of JSON the answer, for the desktop app (docs/desktop.md "Opening a file": starting the command took 0.3 to 0.9 s of its
  // 1.2 to 2 s). The command's own logic (./open-file.mjs), asking here what the command asks over HTTP; checked as workspace/loose
  // is (the token, the Host, the Origin).
  const openDoor = {
    async ask(route, body) {
      if (route === "/__gallery/workspace/loose") return (await openLooseFile(body))[1];
      if (route === "/__gallery/workspace/preview-open") return (await grants.open(body))[1];
      const runtime = await resolveFolder(projectOfPath(route));
      return runtime ? (await runtime.answer(localPath(route), body))[1] : { ok: false, reason: "folder" };
    },
    async entry(id, relative) {
      const runtime = await resolveFolder(id);
      return runtime ? (await runtime.entry(relative))[1] : null;
    },
    // Not waited for: the page the app shows next starts the file's versions itself (the command waits: no page may ever come).
    async keep({ docId, project, file }) {
      if (formatOf(file)?.binary === true) return;
      void (async () => (await resolveFolder(project))?.answer("/__gallery/folder/keep", { slug: docId }))().catch((error) => options.logger?.warn?.(`[gallery] ${file}: its versions not kept: ${error.message}`));
    },
  };
  async function openFile(body, port) {
    const facts = async () => openFactsOf({
      port, pid: process.pid, version: galleryVersion, distribution: servedDistribution(), kind: options.kind ?? "dev", data: serviceLocation().data,
      keeper: await readAnnouncement({ ask: false }).then((found) => (found?.pid === process.pid && Number.isInteger(found.keeper) ? found.keeper : null), () => null),
    });
    return openByPath(body, { door: openDoor, facts });
  }
  async function setRecentFiles({ limit, hidden } = {}) {
    if ((limit === undefined && hidden === undefined) || (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= 50)) || (hidden !== undefined && typeof hidden !== "boolean")) return looseFailure(400, "body", "要一个 1 到 50 的上限，或者显示还是隐藏");
    const now = await setRecent({ limit, hidden }, { data, loose });
    changed();
    return [200, { ok: true, limit: now.limit, hidden: now.hidden }];
  }
  async function forgetLooseFile({ id } = {}) {
    if (typeof id !== "string" || !isFolderId(id) || !looseRecord(id)) return looseFailure(404, "missing", "找不到这个单独打开的文件");
    const runtime = folders.get(id);
    if (runtime) { folders.delete(id); looseIds.delete(id); await runtime.close().catch(() => {}); }
    await files.forget(bareFolderId(id));
    changed();
    return [200, { ok: true }];
  }

  // ---------- 3p: across folders, and the records 待确认 (docs/folders.md "The lifecycle", "Pending files") ----------
  // POST /__gallery/workspace/folder-move { from, slug | dir, to, into?, links? }: a document (`slug`, its file id) or a folder
  // (`dir`) of folder `from` (its project id, fp-…) moved into folder `into` ("" its root) of another registered folder `to`
  // (the sidebar's drag across folders: 移动文件): the lifecycle's moveAcross (its pictures copied along, its record and what is
  // kept of it following by its file id, its favorites renamed). Its own links to pages written for where it goes; the two
  // folders' other documents that lead to it asked about first (052-across-links: { ask, broken, inbound, outbound, count, names,
  // more, pages?, props?, propsOnly?, wikis?, left?, sample? }, nothing done; "keep" moves on, "update" writes theirs too). Answers
  // { ok, moved, kind, from, to, dir?, docs (each document's facts in its new folder: { id, name, path, dir, format }), copied,
  // broken, updated, missed, propsLeft, wikis, left, across, kept }.
  // A page with its subpages' folder (docs/folders.md "Subpages"): the two moved as a batch across (./folder-batch-across.mjs: the
  // folder first, then the page, the folder back where the page did not go; its links asked once), the answer's `folder` { from, to };
  // a folder holding files of others' asked first ({ ok, ask: "mixed", folder, others, names, cut? }; `folder` "with" | "without").
  const answerOf = ({ ok: _, status = 409, reason, message, ...extra }) => [status, { ok: false, reason, ...(message ? saying(message) : {}), ...extra }];
  // The question of a move across folders as the workbench gets it (askLinks: as a move in one folder asks it).
  const acrossAsk = ({ count, names, more, inbound, outbound, pages, props, propsOnly, wikis, left, sample, ...rest }) => [200, {
    ok: true, ask: true, broken: true, inbound: inbound ?? 0, outbound: outbound ?? 0, count, names, more: Boolean(more),
    ...(pages ? { pages } : {}), ...(props ? { props, propsOnly: propsOnly ?? 0 } : {}), ...(wikis ? { wikis } : {}), ...(left && Object.keys(left).length ? { left } : {}), ...(sample ? { sample } : {}), ...notWhole(rest),
  }];
  // What of the folders was not read (docs/folders.md "Not whole, said", "A folder never read"), as an answer carries it.
  const notWhole = ({ partial, reading, unread, unreadCount }) => ({ ...(partial === true ? { partial } : {}), ...(reading ? { reading } : {}), ...(unread ? { unread, unreadCount } : {}) });
  // What a move across folders did to links, as its answer says it.
  const linksDone = (done) => ({ updated: done.updated ?? 0, missed: done.missed ?? [], propsLeft: done.propsLeft ?? [], wikis: done.wikis ?? 0, left: done.left ?? {} });
  async function folderMove({ from, slug = null, dir = null, to, into = "", links = null, folder = null } = {}) {
    if (typeof from !== "string" || typeof to !== "string" || !isFolderId(from) || !isFolderId(to) || from === to) return looseFailure(400, "folder", "要两个不同的本地文件夹");
    if ((slug === null) === (dir === null) || typeof into !== "string") return looseFailure(400, "body", "要移动的是一篇文档或一个文件夹");
    const [source, target] = await Promise.all([resolveFolder(from), resolveFolder(to)]);
    if (!source || !target || looseIds.has(from) || looseIds.has(to)) return looseFailure(404, "folder", "找不到这个本地文件夹");
    await Promise.all([source.hurry(), target.hurry()]);
    if (slug !== null && !source.knows(slug)) return looseFailure(404, "missing", "找不到这份文档");
    if (dir !== null && (dir === "" || !source.lists(dir))) return looseFailure(404, "dir", "找不到这个文件夹");
    if (!target.lists(into)) return looseFailure(404, "dir", "找不到要移到的文件夹");
    if (slug !== null && folder !== "without") {
      const along = await lifecycle.pageAlong(source.side(), slug).catch(() => ({ ok: false }));
      if (along.ok && (along.pair || along.ask)) return pageAcross({ from, slug, to, into, links, folder });
    }
    const done = await lifecycle.moveAcross(source.side(), target.side(), { fileId: slug, dir, to: into, links: links === "keep" || links === "update" ? links : null });
    if (!done.ok) return answerOf(done);
    if (done.ask) return acrossAsk(done);
    const docs = (await Promise.all(done.inside.map(({ docId }) => target.factsOf(docId)))).filter(Boolean);
    return [200, { ok: true, moved: true, kind: done.kind, from, to, ...(done.kind === "dir" ? { dir: done.dest } : {}), docs, copied: done.copied, broken: done.broken, ...linksDone(done), ...notWhole(done), across: done.across, kept: done.kept ?? null }];
  }
  // A page and its subpages' folder dragged across (folderMove's): a batch across of the page alone, its folder an item of it.
  async function pageAcross({ from, slug, to, into, links, folder }) {
    const [planStatus, planned] = await acrossBatches.post({ step: "plan", from, to, into, items: [{ doc: slug }] });
    if (!planned.ok) return [planStatus, planned];
    const page = planned.items.find((item) => item.key === `doc:${slug}`);
    const pair = planned.items.find((item) => item.along === page?.key);
    if (!page || page.verdict !== "ok") return [409, { ok: false, reason: page?.reason ?? "move", ...(page?.message ? { message: page.message } : {}) }];
    const [status, ran] = await acrossBatches.post({ step: "run", batch: planned.batch, links: links === "keep" || links === "update" ? links : null, folder: folder === "with" ? "with" : null });
    if (!ran.ok) return [status, ran];
    if (ran.ask === "mixed") return [200, { ok: true, ask: "mixed", folder: ran.folder, others: ran.others, names: ran.names, ...(ran.cut ? { cut: true } : {}) }];
    if (ran.ask) return acrossAsk(ran);
    const result = ran.results.find((each) => each.key === page.key);
    if (result?.state !== "done") return [409, { ok: false, reason: result?.reason ?? "move", ...(result?.message ? { message: result.message } : {}) }];
    const folderResult = pair ? ran.results.find((each) => each.key === pair.key) : null;
    return [200, {
      ok: true, moved: true, kind: "doc", from, to, docs: ran.docs, copied: [...(result.copied ?? []), ...(folderResult?.copied ?? [])], broken: 0,
      ...linksDone(ran), missed: [...new Set([...(ran.missed ?? []), ...(result.missed ?? []), ...(folderResult?.missed ?? [])])], across: Boolean(result.across || folderResult?.across), kept: result.kept ?? folderResult?.kept ?? null,
      ...(result.dir ? { folder: result.dir } : {}),
    }];
  }
  // POST /__gallery/workspace/folder-batch-across { step: "plan" | "run" | "cancel", … }, GET ?id= (batch-across): a column's
  // selection moved into another column, an item at a time, its links asked about once (./folder-batch-across.mjs).
  const acrossBatches = createAcrossBatches({
    lifecycle, logger: options.logger ?? console,
    open: async (id) => {
      const runtime = isFolderId(id) ? await resolveFolder(id) : null;
      if (!runtime || looseIds.has(id)) return null;
      await runtime.hurry();
      return runtime;
    },
  });
  // GET /__gallery/workspace/pending: the records 待确认 of every folder, each with its candidates ({ pending: [{ fileId, folder
  // (its project id, or null), path, candidates: [{ fileId, folder, path, why }] }] }). POST { fileId, accept? | fresh? }: one
  // decided (the FileRegistry's decide: a candidate accepted is merged into it, its history back; fresh: none is), its
  // folders' columns told. The entry the user has today is `gallery folder pending | accept | fresh` (src/cli/folder.mjs);
  // stage 3b's collections and the sidebar ask the same.
  const projectOf = (folderId) => (folderId ? folderProjectId(folderId) : null);
  const pendingList = () => files.pending().map((record) => ({
    fileId: record.fileId, folder: projectOf(record.folderId), path: record.relativePath,
    candidates: files.candidates(record.fileId).map((each) => ({ fileId: each.fileId, folder: projectOf(each.folderId), path: each.relativePath, why: each.why })),
  }));
  // Held (the review's M3) as a move is: the DocumentService's coordinate over both file ids and both folders' trees (their
  // mounts shared), so that no commit, move or delete of either runs while records and states are merged; then each folder read
  // again (its column, its pages: one open on the id merged away is told it is gone, and the workbench's open tab goes to the id
  // that merged it, `folder <id> <ids>`).
  async function decidePending({ fileId, accept = null, fresh = false } = {}) {
    try {
      const record0 = files.get(fileId);
      const candidate = accept ? files.get(accept) : null;
      if (!record0) throw Object.assign(new Error("no record"), { code: "MISSING" });
      const folderIds = [...new Set([record0.folderId, candidate?.folderId].filter(Boolean))];
      const runtimes = (await Promise.all(folderIds.map((folderId) => resolveFolder(folderProjectId(folderId)).catch(() => null)))).filter(Boolean);
      await Promise.all(runtimes.map((runtime) => runtime.ready.catch(() => {})));
      const service = sharedDocumentService({ data });
      const keys = [fileId, ...(accept ? [accept] : []), ...folderIds.map((folderId) => `${folderId}-tree`)];
      const record = await service.coordinate(keys, () => files.decide(fileId, { accept, fresh: fresh === true }), { mounts: runtimes.map((runtime) => runtime.mount()?.id).filter(Boolean) });
      for (const runtime of runtimes) await runtime.refresh().catch(() => {});
      for (const folderId of new Set([record?.folderId, candidate?.folderId].filter(Boolean))) home.folderChanged(`${folderProjectId(folderId)}${accept ? ` ${fileId} ${accept}` : ""}`);
      return [200, { ok: true, record: { fileId: record.fileId, folder: projectOf(record.folderId), path: record.relativePath, state: record.state } }];
    } catch (error) {
      const status = error.code === "MISSING" ? 404 : 409;
      return looseFailure(status, String(error.code ?? "decide").toLowerCase(), error.code === "PRESENT" ? "这个文件在，不用确认" : error.code === "CANDIDATE" ? "这个候选文件不在了" : error.code === "MISSING" ? "没有这条记录" : error.message);
    }
  }

  // ---------- 3b: the sidebar's collections (./collections.mjs; docs/folders.md "Collections") ----------
  // Only with local folders on: otherwise GET answers { on: false } and no change is taken. A reference is of a document of an
  // added folder (not an old layout's, not a file opened by itself).
  const collectionsOn = () => foldersEnabled();
  const addable = (record) => Boolean(record.folderId) && Boolean(folderEntry(record.folderId)) && record.format !== "gallery-legacy";
  const rootThere = (folderId) => {
    const root = folderRoot(folderId);
    try { return Boolean(root) && fs.statSync(root).isDirectory(); } catch { return false; }
  };
  // Whether a collection's 默认新建位置 still takes a new file: its folder added, there, the folder in it there ({ ok, why? }:
  // "folder" removed from the sidebar, "away" not there, "dir" its folder in it gone). Gallery never makes one again.
  const homeState = (home) => {
    const folderId = bareFolderId(home.folder);
    const entry = folderEntry(folderId);
    if (!entry) return { ok: false, why: "folder" };
    if (!rootThere(folderId)) return { ok: false, why: "away" };
    try { if (home.dir && !fs.statSync(path.join(entry.root, ...home.dir.split("/"))).isDirectory()) return { ok: false, why: "dir" }; } catch { return { ok: false, why: "dir" }; }
    return { ok: true, name: entry.root ? path.basename(entry.root) : home.name ?? null };
  };
  // The collections as the sidebar shows them (resolvedCollections), each reference's facts its folder's runtime gives where one
  // runs (its icon, the format a read told), each home's state.
  async function collectionsNow(value = readCollections()) {
    await migrated;
    // The folders its references are in read first (each runtime's first read, `ready`): a file gone while Gallery was not running
    // is known missing (and one moved, followed) only then, so that the sidebar's first answer is not the last run's records.
    const named = new Set();
    const gather = (items) => {
      for (const item of items) {
        if (item.file) {
          const folderId = files.get(files.resolve(item.file) ?? item.file)?.folderId ?? item.hint?.folder;
          if (folderId) named.add(folderId);
        }
        if (item.children) gather(item.children);
      }
    };
    for (const collection of value.list) gather(collection.items);
    await Promise.all([...named].filter((folderId) => folderEntry(folderId) && rootThere(folderId)).map((folderId) => resolveFolder(projectOf(folderId)).then((runtime) => runtime?.ready).catch(() => {})));
    const there = new Map();
    const list = resolvedCollections(value, { files, folderOf: (folderId) => folderEntry(folderId), there: (folderId) => (there.has(folderId) ? there.get(folderId) : there.set(folderId, rootThere(folderId)).get(folderId)) });
    const facts = [];
    // Each reference's facts gathered, each collection's home (a sub-collection's too) with its state.
    const walk = (items) => {
      for (const item of items) {
        if (item.entry && folders.has(item.folder)) facts.push(item);
        if (item.kind === "coll" && item.home) item.home = { ...item.home, ...homeState(item.home) };
        if (item.children) walk(item.children);
      }
    };
    for (const collection of list) {
      walk(collection.items);
      if (collection.home) collection.home = { ...collection.home, ...homeState(collection.home) };
    }
    await Promise.all(facts.map(async (item) => {
      const runtime = folders.get(item.folder);
      const fact = await runtime?.factsOf?.(item.file).catch(() => null);
      if (fact) Object.assign(item, { name: fact.name ?? item.name, path: fact.path ?? item.path, format: fact.format ?? item.format, ...(fact.icon ? { icon: fact.icon } : {}) });
    }));
    return list;
  }
  // What may be the file of a reference that shows missing (the 缺失 page's 候选): the registry's candidates of its record (the
  // same inode, Native ID or content: never a name alone), or, with no record of it any more, the present documents of the added
  // folders that carry its Native ID. Each { file, folder, path, name, why, created }; only those in an added folder.
  function candidatesOf(fileId, { native = null } = {}) {
    const id = files.resolve(fileId) ?? fileId;
    const record = files.get(id);
    const named = (each) => ({ file: each.fileId, folder: projectOf(each.folderId), path: each.relativePath, name: String(each.relativePath).split("/").pop(), why: each.why, created: each.created ?? null });
    if (record) return files.candidates(id).filter((each) => each.folderId && folderEntry(each.folderId)).map(named);
    if (!native) return [];
    return readFolders().folders.flatMap((entry) => files.records(entry.id))
      .filter((each) => each.state === "present" && !each.trashed && (each.nativeId ?? each.evidence?.nativeId) === native)
      .map((each) => named({ ...each, why: ["native"] }));
  }
  // A file a collection takes in (add, create) read once for its content evidence where its record has none yet (its hash, an
  // HTML file's Native ID: files.touch, as a folder's read takes it), so that, gone one day, what may be it is offered by more than
  // its name (candidatesOf) and its reference's hint keeps its Native ID. The folder runtime's limits (2 MB, a Gallery document 64 MB).
  async function readEvidence(fileId) {
    const id = files.resolve(fileId) ?? fileId;
    const record = files.get(id);
    if (!record || record.state !== "present" || !record.folderId) return;
    const html = /\.html?$/i.test(record.relativePath);
    if (record.evidence?.sha256 && (record.nativeId || !html)) return;
    const root = folderRoot(record.folderId);
    if (!root) return;
    const target = path.join(root, ...record.relativePath.split("/"));
    const stat = await fs.promises.stat(target).catch(() => null);
    if (!stat?.isFile() || stat.size > (html ? GALLERY_READ_LIMIT : FOLDER_READ_LIMIT)) return;
    const bytes = await fs.promises.readFile(target).catch(() => null);
    // Written at once (not EVIDENCE_FLUSH later): the reader's own act, and a server ended right after keeps it.
    if (bytes && files.touch(id, { ...((await evidenceAt(target)) ?? {}), ...contentEvidence(bytes, record.relativePath) })) await files.flush();
  }
  // POST { op, … } (applyCollectionOp): made under the outline's lock, the workbench told (workspace: it reads them again). A
  // reference pointed at a candidate whose record is there (repoint, the 缺失 page's 指向它) is the registry's decide, as 待确认's:
  // the candidate's file merged into the record the collection names (its history back with it), the collection as it was.
  const showFoldersOf = (ids) => updateFolders((registry) => (registry.folders.some((entry) => ids.includes(entry.collection))
    ? { ...registry, folders: registry.folders.map(({ collection: shown, ...entry }) => (ids.includes(shown) ? entry : { ...entry, ...(shown ? { collection: shown } : {}) })) }
    : null), { file: foldersFile() });
  async function changeCollectionsBy(body) {
    if (!collectionsOn()) return looseFailure(404, "off", "合集还没有打开");
    if (!body || typeof body !== "object" || typeof body.op !== "string") return looseFailure(400, "body", "请求格式不对");
    try {
      if (body.op === "repoint") {
        const item = typeof body.item === "string" ? body.item : null;
        const resolved = item ? files.resolve(item) ?? item : null;
        const record = resolved ? files.get(resolved) : null;
        if (record && record.state !== "present" && typeof body.to === "string" && files.get(body.to)?.state === "present") {
          const [status, answer] = await decidePending({ fileId: resolved, accept: body.to });
          if (status !== 200) return [status, answer];
          changed();
          return [200, { ok: true, merged: true, collections: await collectionsNow() }];
        }
      }
      if ((body.op === "add" || body.op === "create") && typeof body.file === "string") await readEvidence(body.file).catch(() => {});
      const result = await changeCollections((value) => applyCollectionOp(value, body, { files, addable }));
      // A collection a migration made for a folder it registered with no column (shared/folders.mjs collectionIn) deleted (or the
      // collection it sits in as a sub-collection): the folder given its column back, so that its documents stay in the sidebar (4a-2).
      if (body.op === "delete" && result?.gone?.length) await showFoldersOf(result.gone);
      if (!result?.unchanged) changed();
      const { unchanged: _, ...answer } = result ?? {};
      return [200, { ok: true, ...answer, collections: await collectionsNow() }];
    } catch (error) {
      const status = { BODY: 400, MISSING: 404, FILE: 409, PLACE: 409, FULL: 409 }[error.code] ?? 500;
      return looseFailure(status, String(error.code ?? "write").toLowerCase(), error.message);
    }
  }

  // ---------- 3f: the 收藏 of the folders' documents (./favorite-files.mjs; docs/folders.md "Favorites") ----------
  // The stored list as the home's sidebar names it (shared/favorites.mjs), each entry of a folder's document named as its file is now:
  // one whose file another program moved into another added folder (the registry followed it) or that was merged into another record
  // renamed in favorites.json (moveReferences, every list, under the sidebar's lock), so that the browsers, gallery favorite and the
  // 30 days' cleanup all read one name. Before the state of before 1b is moved (migrated), read as stored.
  let favoritesReady = false;
  void migrated.then(() => { favoritesReady = true; });
  async function favoritesSettled() {
    const stored = await readFavorites(homeRoot);
    if (!favoritesReady) return stored;
    const renames = new Map();
    for (const entry of stored) {
      if (!isFolderEntry(entry)) continue;
      const now = entryNow(entry, { files });
      if (now !== entry) renames.set(entry, now);
    }
    if (!renames.size) return stored;
    await moveReferences(renames, { data }).catch((error) => (options.logger ?? console).warn?.(`[gallery] favorites not renamed: ${error.message}`));
    return [...new Set(stored.map((entry) => renames.get(entry) ?? entry))];
  }
  // GET /__gallery/workspace/favorites: { favorites (favoritesSettled), files (each folder entry as the sidebar shows it:
  // resolvedFavorites, its facts its folder's runtime gives where one runs: its name, icon, the format a read told) }. The folders the
  // entries name read first (each runtime's first read, as collectionsNow does), so that a file gone or moved while Gallery was not
  // running is known so at the first answer.
  async function favoritesNow() {
    await migrated;
    await entriesRead(await readFavorites(homeRoot));
    const list = await favoritesSettled();
    const resolved = await withFacts(resolvedFavorites(list, resolveContext()));
    return { favorites: list, files: resolved };
  }
  // The folders folder entries `list` name read first (each runtime's first read): a file gone or moved while Gallery was not running
  // is known so at the first answer. `whole` false (C1: a window's tabs, entriesNow): each opened alone, its first full read not waited
  // for. Resolves to the runtimes.
  async function entriesRead(list, { whole = true } = {}) {
    const folderOfEntry = (entry) => {
      const id = fileOfEntry(entry);
      return files.get(files.resolve(id) ?? id)?.folderId ?? bareFolderId(FOLDER_ENTRY.exec(entry)?.[1] ?? "");
    };
    const named = new Set(list.filter(isFolderEntry).map(folderOfEntry).filter(Boolean));
    return Promise.all([...named].filter((folderId) => folderEntry(folderId) && rootThere(folderId)).map((folderId) => resolveFolder(projectOf(folderId)).then(async (runtime) => {
      await (whole ? runtime?.ready : runtime?.opened ?? runtime?.ready);
      return runtime;
    }).catch(() => null)));
  }
  // What ./favorite-files.mjs's resolvers are given: the registry, the registered folders, whether each one's root is there (asked once).
  function resolveContext() {
    const there = new Map();
    return { files, folderOf: (folderId) => folderEntry(folderId), there: (folderId) => (there.has(folderId) ? there.get(folderId) : there.set(folderId, rootThere(folderId)).get(folderId)) };
  }
  // Each of `resolved` there given the facts its folder's runtime gives where one runs (its name, icon, the format a read told);
  // `unlisted`: why its column does not list it too (A3: a file opened by its path), for a tab's document learned as it is.
  async function withFacts(resolved, { unlisted = false } = {}) {
    await Promise.all(resolved.filter((item) => !item.missing && folders.has(item.folder)).map(async (item) => {
      const fact = await folders.get(item.folder)?.factsOf?.(item.file).catch(() => null);
      if (fact) Object.assign(item, { name: fact.name ?? item.name, path: fact.path ?? item.path, format: fact.format ?? item.format, ...(fact.icon ? { icon: fact.icon } : {}), ...(fact.large ? { large: true } : {}), ...(unlisted && fact.unlisted ? { unlisted: fact.unlisted, ...(fact.unlistedAt ? { unlistedAt: fact.unlistedAt } : {}) } : {}) });
    }));
    return resolved;
  }
  // GET /__gallery/workspace/resolve?entry=…: each folder entry asked (`~fp-<folder id>/<file id>`, at most RESOLVE_MOST, the rest and
  // any other words left out) as its file is now (resolvedEntries, the facts its folder's runtime gives): a window's tabs following
  // their files across a rename, a move into another folder, a merge, or told it is missing and why (docs/workbench.md "A tab
  // follows its file"). Read alone: nothing renamed, nothing written. C1: the folders opened, never their first full read waited for:
  // `scanning` while one of them is still read (the registry's word so far; the workbench is told the folder changed once it is read).
  async function entriesNow(list) {
    await migrated;
    const runtimes = await entriesRead(list, { whole: false });
    const scanning = runtimes.filter((runtime) => runtime?.stillReading?.()).length > 0;
    return { files: await withFacts(resolvedEntries(list, resolveContext()), { unlisted: true }), ...(scanning ? { scanning } : {}) };
  }

  async function handle(request, response, next) {
    try {
      // A Host but this server's own (127.0.0.1:<port> or localhost:<port>, the port it came in on: ./request-check.mjs
      // hostAllowed): refused before anything is looked up, made or answered of any route (a folder's runtime made, its loose
      // files taken in, an old workspace's 410; Astra's security review of 2026-12-12, its finding on the Host). A route's own stricter
      // rule (startup's 127.0.0.1 alone, a POST's Origin and token) is still asked after it.
      if (!hostAllowed(request)) return sendJson(response, 403, { ok: false, reason: "host" });
      if (closed) return sendJson(response, 503, { ok: false, reason: "closing" });
      // Another origin's page framing Gallery, or another port of this computer opening it (a local folder's content source
      // among them): refused before anything else (./request-guard.mjs). A frame's navigation (a viewer that shows pages in a frame
      // of its own: VS Code's Simple Browser) refused with a notice of words and the address to open in a browser
      // (./frame-notice.mjs); anything else, a line of JSON.
      if (framedFromAway(request.headers)) return framedNavigation(request.headers) ? frameNotice(request, response, request.socket.localPort) : sendJson(response, 403, { ok: false, reason: "site" });
      // A request of an opaque origin (Origin: null: a sandboxed frame, a chart's among them, a document's own embed, a file:
      // page): never Gallery's own pages', refused whatever it asks for.
      if (opaqueOrigin(request.headers)) return sendJson(response, 403, { ok: false, reason: "origin" });
      // A request carrying a picture's key (下载为图片's page, ./picture-pages.mjs: the server's browser going to the page it is to
      // take a block's picture of): answered by that store alone, the page or a refusal, never as any route's.
      if (request.headers[PICTURE_HEADER] !== undefined) return picturePages.answer(request, response);
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname.startsWith("/__gallery/") && !EARLY.has(url.pathname)) await migrated;
      // POST /__gallery/host/*: the hosts' snapshots, grants and panels, by a key of theirs or the management key (./host-routes.mjs).
      if (url.pathname.startsWith("/__gallery/host/")) return hostRoutes.handle(request, response, url);
      if (TEST_STREAMS && url.pathname === "/__gallery/test/streams") return sendJson(response, 200, { ok: true, streams: answersInFlight() });
      // GET /__gallery/about: which Gallery this server is (./about.mjs aboutOf: its version, distribution, the command that runs it
      // here, its data folder), for 设置 › 安装 Skill… and 检查更新… and the desktop app (docs/internals.md "GET /__gallery/about").
      if (url.pathname === "/__gallery/about") {
        if (request.method !== "GET" && request.method !== "HEAD") return sendJson(response, 405, { ok: false, reason: "method" });
        return sendJson(response, 200, aboutOf({ port: request.socket.localPort, distribution: servedDistribution() }));
      }
      // GET /__gallery/updates[?now=1]: what 设置 › 检查更新… says, and the dot on 设置 (./update-check.mjs updatesOf: npm's registry
      // or GitHub's releases, by this server's distribution; `now` asks at once, else the background's cached answer).
      if (url.pathname === "/__gallery/updates") {
        if (request.method !== "GET" && request.method !== "HEAD") return sendJson(response, 405, { ok: false, reason: "method" });
        return sendJson(response, 200, await updatesOf({ now: url.searchParams.get("now") === "1" }));
      }
      if (url.pathname === "/__gallery/startup") {
        if (request.headers.host !== `127.0.0.1:${request.socket.localPort}`) return sendJson(response, 403, { ok: false, reason: "host" });
        if (request.method === "GET") return sendJson(response, 200, { ok: true, ...await startup().status() });
        if (request.method !== "POST") return sendJson(response, 405, { ok: false });
        const checked = await home.edits.check(request, 1024);
        if (checked.error) return sendJson(response, ...checked.error);
        try { return sendJson(response, 200, { ok: true, ...await startup().set(checked.body.enabled) }); }
        catch (error) { return sendJson(response, 400, { ok: false, message: error.message }); }
      }
      // GET /__gallery/copies: the desktop app's, npm's and the skills' versions here; POST: 一键同步, checked as startup's POST is,
      // nothing taken from its body (./copies.mjs).
      if (url.pathname === "/__gallery/copies") {
        if (request.headers.host !== `127.0.0.1:${request.socket.localPort}`) return sendJson(response, 403, { ok: false, reason: "host" });
        if (request.method === "GET") return sendJson(response, 200, copies.status());
        if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
        const checked = await home.edits.check(request, 1024);
        if (checked.error) return sendJson(response, ...checked.error);
        return sendJson(response, ...copies.sync());
      }
      if (url.pathname === "/__gallery/workspace/folder-move") {
        if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
        const checked = await home.edits.check(request);
        if (checked.error) return sendJson(response, ...checked.error);
        await migrated;
        try {
          return sendJson(response, ...(await folderMove(checked.body ?? {})));
        } catch (error) {
          return sendJson(response, 500, { ok: false, reason: "write", message: error.message });
        }
      }
      if (url.pathname === "/__gallery/workspace/folder-batch-across") {
        if (request.method === "GET") {
          if (request.headers.host !== `127.0.0.1:${request.socket.localPort}` && request.headers.host !== `localhost:${request.socket.localPort}`) return sendJson(response, 403, { ok: false, reason: "host" });
          return sendJson(response, ...acrossBatches.status(url.searchParams.get("id")));
        }
        if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
        const checked = await home.edits.check(request);
        if (checked.error) return sendJson(response, ...checked.error);
        await migrated;
        try {
          return sendJson(response, ...(await acrossBatches.post(checked.body ?? {})));
        } catch (error) {
          return sendJson(response, 500, { ok: false, reason: "write", message: error.message });
        }
      }
      if (url.pathname === "/__gallery/migrate") {
        if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
        const checked = await home.edits.check(request);
        if (checked.error) return sendJson(response, ...checked.error);
        await migrated;
        return sendJson(response, ...(await startMigration(checked.body ?? {})));
      }
      if (url.pathname === "/__gallery/workspace/pending") {
        await migrated;
        if (request.method === "GET") {
          if (request.headers.host !== `127.0.0.1:${request.socket.localPort}` && request.headers.host !== `localhost:${request.socket.localPort}`) return sendJson(response, 403, { ok: false, reason: "host" });
          return sendJson(response, 200, { ok: true, pending: pendingList() });
        }
        if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
        const checked = await home.edits.check(request);
        if (checked.error) return sendJson(response, ...checked.error);
        return sendJson(response, ...(await decidePending(checked.body ?? {})));
      }
      // GET /__gallery/workspace/collections: { on, collections } (collectionsNow; ?candidates=<file id>[&native=…]: { candidates }
      // of a reference that shows missing). POST { op, … }: changeCollectionsBy.
      if (url.pathname === "/__gallery/workspace/collections") {
        if (request.method === "GET") {
          if (request.headers.host !== `127.0.0.1:${request.socket.localPort}` && request.headers.host !== `localhost:${request.socket.localPort}`) return sendJson(response, 403, { ok: false, reason: "host" });
          if (!collectionsOn()) return sendJson(response, 200, { ok: true, on: false, collections: [] });
          const asked = url.searchParams.get("candidates");
          if (asked !== null) return sendJson(response, 200, { ok: true, on: true, candidates: (await migrated, candidatesOf(asked, { native: url.searchParams.get("native") })) });
          return sendJson(response, 200, { ok: true, on: true, collections: await collectionsNow() });
        }
        if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
        const checked = await home.edits.check(request, 4 * 1024 * 1024);
        if (checked.error) return sendJson(response, ...checked.error);
        await migrated;
        return sendJson(response, ...(await changeCollectionsBy(checked.body)));
      }
      // GET /__gallery/workspace/favorites (3f): favoritesNow ({ on, favorites, files }; on: false with local folders off, or in the
      // sandbox); ?candidates=<file id>: what may be the file of one that shows missing ({ candidates }: candidatesOf, as a collection's).
      if (url.pathname === "/__gallery/workspace/favorites") {
        if (request.method !== "GET") return sendJson(response, 405, { ok: false, reason: "method" });
        if (request.headers.host !== `127.0.0.1:${request.socket.localPort}` && request.headers.host !== `localhost:${request.socket.localPort}`) return sendJson(response, 403, { ok: false, reason: "host" });
        if (!foldersEnabled() || process.env.GALLERY_SANDBOX) return sendJson(response, 200, { ok: true, on: false, favorites: [], files: [] });
        const asked = url.searchParams.get("candidates");
        if (asked !== null) return sendJson(response, 200, { ok: true, on: true, candidates: (await migrated, candidatesOf(asked)) });
        return sendJson(response, 200, { ok: true, on: true, ...(await favoritesNow()) });
      }
      // GET /__gallery/workspace/resolve?entry=<~fp-…/…>[&entry=…] (entriesNow): { on, files, scanning? } (on: false with local folders off, or in
      // the sandbox, as favorites').
      if (url.pathname === "/__gallery/workspace/resolve") {
        if (request.method !== "GET") return sendJson(response, 405, { ok: false, reason: "method" });
        if (request.headers.host !== `127.0.0.1:${request.socket.localPort}` && request.headers.host !== `localhost:${request.socket.localPort}`) return sendJson(response, 403, { ok: false, reason: "host" });
        if (!foldersEnabled() || process.env.GALLERY_SANDBOX) return sendJson(response, 200, { ok: true, on: false, files: [] });
        const page = url.searchParams.get("page");
        if (page !== null) {
          if (!/^[a-z][a-z0-9]{7}$/.test(page)) return sendJson(response, 400, { ok: false, reason: "page" });
          await migrated;
          const entry = library.pageAddresses()?.resolve(page) ?? null;
          return sendJson(response, 200, { ok: true, on: true, entry });
        }
        const asked = [...new Set(url.searchParams.getAll("entry").filter(isFolderEntry))].slice(0, RESOLVE_MOST);
        return sendJson(response, 200, { ok: true, on: true, ...(asked.length ? await entriesNow(asked) : { files: [] }) });
      }
      // GET /__gallery/workspace/pdf-reader: { frame }, the address of the PDF reader's page now (the chart sandbox's: ./pdf-reader-host.mjs), null
      // when the sandbox does not listen or the reader is not built. Asked as a PDF opens, for its stamp is of the files as they are.
      if (url.pathname === "/__gallery/workspace/pdf-reader") {
        if (request.method !== "GET") return sendJson(response, 405, { ok: false, reason: "method" });
        if (request.headers.host !== `127.0.0.1:${request.socket.localPort}` && request.headers.host !== `localhost:${request.socket.localPort}`) return sendJson(response, 403, { ok: false, reason: "host" });
        return sendJson(response, 200, { ok: true, frame: charts.readerAddress() });
      }
      if (url.pathname === "/__gallery/workspace/loose" || url.pathname === "/__gallery/workspace/loose-forget" || url.pathname === "/__gallery/workspace/recent-files") {
        if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
        const checked = await home.edits.check(request);
        if (checked.error) return sendJson(response, ...checked.error);
        await migrated;
        if (url.pathname.endsWith("/recent-files")) return sendJson(response, ...(await setRecentFiles(checked.body ?? {})));
        return sendJson(response, ...(url.pathname.endsWith("-forget") ? await forgetLooseFile(checked.body ?? {}) : await openLooseFile(checked.body ?? {})));
      }
      if (url.pathname === "/__gallery/workspace/open-file") {
        if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
        const checked = await home.edits.check(request);
        if (checked.error) return sendJson(response, ...checked.error);
        await migrated;
        return sendJson(response, ...(await openFile(checked.body ?? {}, request.socket.localPort)));
      }
      // POST /__gallery/workspace/preview-open { path }, preview-forget { id }: a preview grant made or forgotten; GET, POST
      // /__gallery/preview/<id>/…: its facts, its bytes, 用默认程序打开, 在文件夹中显示 (./preview-grants.mjs).
      if (url.pathname === "/__gallery/workspace/preview-open" || url.pathname === "/__gallery/workspace/preview-forget") {
        if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
        const checked = await home.edits.check(request);
        if (checked.error) return sendJson(response, ...checked.error);
        await migrated;
        return sendJson(response, ...(url.pathname.endsWith("-forget") ? await grants.forget(checked.body ?? {}) : await grants.open(checked.body ?? {})));
      }
      if (grants.handles(url)) return await grants.handle(request, response, url);
      if (url.pathname === "/__gallery/workspace/migration") return await migrationCard(request, response);
      if (await extensions.handle(request, response)) return;
      if (url.pathname.startsWith("/__gallery/documents/")) { await migrated; if (await documents.handle(request, response)) return; }
      if (await agents.handle(request, response)) return;
      if (await preferences.handle(request, response)) return;
      const id = projectOfPath(url.pathname);
      if (!id) return home.handle(request, response, next);
      if (isFolderId(id)) {
        const runtime = await resolveFolder(id);
        if (!runtime) return sendJson(response, 404, { ok: false, reason: "folder" });
        // A custom block's context.fetch on a page of the folder (the page's netAnswer, its /__gallery/ address under the folder's
        // base as each of its scripts' is: ./project-html.mjs): the server's one net route, the home's (./net-route.mjs: its checks,
        // the reader's consents, the keys, the cache and the rate of the blocks the workbench lists), as the root's address asks it.
        if (localPath(url.pathname) === "/__gallery/net") {
          request.url = "/__gallery/net";
          return home.handle(request, response, (error) => { request.url = url.pathname + url.search; next(error); });
        }
        folderActive.set(id, (folderActive.get(id) ?? 0) + 1);
        response.once("close", () => { folderActive.set(id, (folderActive.get(id) ?? 1) - 1); folderUsed.set(id, Date.now()); });
        request.url = localPath(url.pathname) + url.search;
        return runtime.handle(request, response, error => { request.url = url.pathname + url.search; next(error); });
      }
      // An old workspace's address (0.4's ~ws-<id>/…: a reader's bookmark, a page open since before the upgrade): a read the page
      // that says it is an old workspace's (./app-routes.mjs oldAddressPage: the migration card in the workbench migrates it), any
      // other request 410 old. No runtime of a workspace is ever made.
      if (request.method === "GET" || request.method === "HEAD") return oldAddressPage(response);
      request.resume();
      return sendJson(response, 410, { ok: false, reason: "old", message: "这是旧版工作区的地址，迁移后在文件夹里打开" });
    } catch (error) { next(error); }
  }
  const idle = setInterval(() => {
    // A visible workbench still needs every registered column's file changes, even when none of that folder's documents is open:
    // a folder's runtime is released only after that subscription ends (while the workbench is open its column follows the folder's files).
    for (const [id, runtime] of folders) if (!home.workbenchListeners && !folderActive.get(id) && !runtime.listeners && Date.now() - (folderUsed.get(id) ?? 0) > 120000) {
      folders.delete(id); folderUsed.delete(id); folderActive.delete(id); void runtime.close().catch(error => options.logger?.warn?.(`[gallery] ${error.message}`));
    }
  }, 30000);
  idle.unref();
  async function close() {
    if (closed) return;
    // A migration running here ends its step first (its journal says where it stopped; the next start goes on with a commit).
    await Promise.all([...migrations.values()]);
    closed = true; clearInterval(idle);
    fs.unwatchFile(appearanceFile, appearanceChanged);
    fs.unwatchFile(foldersFile(), registryChanged);
    fs.unwatchFile(migrationsAt, migrationsChanged);
    clearTimeout(migrationTimer);
    clearTimeout(forgetting);
    await extensions.close();
    await agents.close();
    await preferences.close();
    await home.close();
    await Promise.all([...folderPending.values()]);
    await Promise.all([...folders.values()].map(runtime => runtime.close()));
    folders.clear();
    await files.close().catch((error) => options.logger?.warn?.(`[gallery] the files' records not closed: ${error.message}`));
    await charts.close();
    await hostRoutes.close();
  }
  const registryChanged = () => { changed(); void reconcile(); };
  return {
    handle, resolveFolder, edits: home.edits, workspace: home.workspace, stop: home.stop,
    /** The process's FileRegistry (the loose files' routes of the workbench service read and write its loose shard: 2b). */
    files,
    /** A loose file's runtime closed (its record forgotten: 从侧边栏移除). */
    async forgetLoose(id) { const runtime = folders.get(id); if (runtime && looseIds.has(id)) { folders.delete(id); looseIds.delete(id); await runtime.close().catch(() => {}); } },
    /** The chart sandbox's origin (null before it listens): the workbench page frames it (./web-frame.mjs workbenchPolicy). */
    get sandboxOrigin() { return charts.origin; },
    /** How many folder runtimes are made or being made now (the tests': a refused request makes none). */
    get runtimeCount() { return folders.size + folderPending.size; },
    changed(event, file) { home.changed(event, file); },
    async listening(value) {
      charts.allow(`http://127.0.0.1:${value}`);
      await charts.start().catch((error) => options.logger?.warn?.(`[gallery] the chart sandbox did not start: ${error.message}`));
      await home.listening(value);
      // The lease is this server's now (announced): what was kept before 1b moved, and again whenever an old Gallery wrote it back.
      await migrateFolderState({ data, logger: options.logger ?? console }).catch((error) => options.logger?.warn?.(`[gallery] the local folders' data not moved: ${error.message}`));
      await files.load(); // (one that cannot be opened, a newer Gallery's: the server does not start, and says why)
      moved();
      // The deliveries to Agents not ended when the server last closed: each asked again (./agents/service.mjs start), not waited for.
      void agents.start();
      await startup().sync().catch(error => options.logger?.warn?.(`[gallery] login startup: ${error.message}`));
      await reconcile();
      fs.watchFile(appearanceFile, { interval: 250, persistent: false }, appearanceChanged);
      // The local folders' registry (gallery folder add, another server): the sidebar reads its columns again.
      fs.watchFile(foldersFile(), { interval: 500, persistent: false }, registryChanged);
      // The migrations' state files (above): the migration card follows a migration as it runs.
      fs.watchFile(migrationsAt, { interval: 400, persistent: false }, migrationsChanged);
    },
    close,
  };
}
