import { documentKey } from "../shared/workspace-address.mjs";
import { viewKey as keptViewKey } from "../shared/session.mjs";
import { serviceLocation } from "../shared/service-location.mjs";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { FILE as NOTES_FILE } from "../shared/annotations.mjs";
import { currentCatalog, menuOf } from "../shared/component-catalog.mjs";
import { COMPONENTS } from "../shared/components/index.mjs";
import { escapeTyped, scriptJson } from "../shared/escape.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { sendJson } from "../shared/http.mjs";
import { REQUEST_ID } from "../shared/ids.mjs";
import { earlyMoveScript } from "../shared/reading-place.mjs";
import { UPLOAD_REQUEST_LIMIT } from "../shared/media.mjs";
import { slugPattern } from "../shared/places.mjs";
import { TODO_MOST } from "../shared/workspace-query.mjs";
import { createAnnotations } from "./annotations.mjs";
import { createChanges } from "./changes.mjs";
import { historyNotes, keepSummariesIn, keepVersionIn, listVersionsIn, readSummariesIn, readVersionIn, versionNamed } from "./history.mjs";
import { createMediaStore } from "./media-store.mjs";
import { makePlace } from "../core/documents/place.mjs";
import { bytesWithUnits, textBaseline } from "../core/formats.mjs";
import { keepRewrite, takeRewrites } from "./rewrites.mjs";
import { createSettle, WAIT } from "./settle.mjs";
import { locateTodos, todoCommit } from "./todos.mjs";
import { applyEdits, blockChanges, changeLines, changedBlocks, commitEdits, exportedSource, findBlocks, hashOf, headerChanged, instrument, markedBefore, markedVersion, randomBlockId, rebaseOnto, retitledBase, revertCheck, textRows } from "./source.mjs";
import { forgetLastScan, forgetLastScans, keepLastScan, narrowScope, scan, scanScope, withScans } from "./source/blocks.mjs";
import { fileFacts } from "./source/lines.mjs";
import { withRefs } from "../shared/document-refs.mjs";
import { packMap } from "../shared/edit-map.mjs";
import { EMPTY_STYLE, emptyWordsScript, showEmpty } from "./components/placeholder.mjs";
import { HOST_NAMES, KIND_NAMES } from "./components/registry.mjs";
import { TOKENS } from "./page/look.mjs";
import { MARGIN_STYLE, earlyMarginScript } from "./page/margin.mjs";
import { editorStartScript } from "./page/early-start.mjs";
import { earlyKeysScript } from "./page/early-keys.mjs";

// Local endpoints behind in-place editing in `npm run dev:local`: the page's commits (autosave)
// and an export's hand-in of a report (what the export is made of, in memory: nothing written since 2a), which gallery export asks for while this
// server runs, so that it goes through the queue commits run in).
// Listening on 127.0.0.1 does not stop other sites open in the same browser from posting to it
// (or DNS rebinding), so every request needs the exact Host/Origin, a JSON body and the token
// embedded in the preview page. It only ever writes a document's file (through its mount: src/server/document-service.mjs),
// and the reader's 批注 in its state (annotations.json: annotations.mjs).
//
// With a state directory, the token and the source versions pages were opened on (what their
// commits name blocks by until they have ids) are kept on disk, so a page opened before the preview
// server restarted still saves and merges as before; so is each report as it was before and after
// each of its writes, and as each write of anyone else's left it, with who made it (history/<slug>/,
// the recent versions, history.mjs: the workbench's 历史版本, gallery history), the answer
// to each commit of the last while (receipts/<slug>/), for a commit sent again, and what a reader's
// edit wrote of an Agent's natural HTML as the kit's markup (rewrites/, rewrites.mjs), for the Agent's
// next check or export to say (and, of before 0.5.0's W7, the 批注 a check deleted, their words gone: dropped-annotations/,
// dropped-annotations.mjs, said once more and taken away; a check deletes none now); and what an Agent (anyone but this service) wrote since the reader last
// kept or reverted it, under review (changes/<slug>/, changes.mjs: docs/editor.md "Agent's changes").
//
// A report's file half written (an Agent between two edits of one change: source/whole.mjs) is
// held (settle.mjs): no commit or reader's hand-in is applied to it and no page is told of it
// until it is whole again, or until it has been held a while; a page's load meanwhile is served what
// the preview last took of it (readTaken).

const versionPattern = /^[a-f0-9]{16}$/;
const LIST_BUDGET = 250; // ms: what one answer of 历史版本's list spends working out what versions changed (listHistory)
const maxBody = 2 * 1024 * 1024;
const maxUpload = UPLOAD_REQUEST_LIMIT; // the biggest upload, as base64
const maxSnapshots = 50;
const KNEW_MOST = 8; // the versions a revert check recalls where the page's blocks stood (handleReverted)
const maxMerges = 3; // a commit is applied again to a file changed meanwhile at most this often
const REMOVED_KEPT = 200; // units a Markdown document's commits deleted kept for an undo of each (put.mjs `removed`)
const REMOVED_FOR = 30 * 60 * 1000; // and for how long (ms)
const BUSY = "文件一再被修改（例如 Agent 正在写入），稍后再同步"; // a commit not applied: the file kept changing, or stayed half written
// A document's file whose bytes read as no UTF-8: never written (the reviews' F1 mid 2, low 4).
const NOT_UTF8 = "这份文件不是 UTF-8 编码的文字，Gallery 不改写它";
// A whole write refused for a file no longer of its format (a Gallery document whose declaration went: the write port's check).
const NOT_GALLERY = "这份文件已经不是 Gallery 文档了（它的格式声明变了），没有写入";
const TOO_LARGE = "这次的修改太大，一次存不下"; // a body past what a request may carry
const POLL = 250; // how often a request waiting for a held file looks at it again
const AGAIN = Symbol("again"); // a request that found its file held in the queue: it waits outside it again
const EDITOR_ENTRY = "/__gallery/edit/src/editor/page/editor.mjs"; // the editor, as the preview serves its modules (src/server/routes.mjs)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let engines = 0; // the engines made in this process (each one's key of the scans it keeps: createEditEngine scanKey)

// A body past `limit` (its Content-Length, or what it sent) is answered at once and the rest of it read and let go, which is what
// gets a page its answer: a request cut off while it sends is one that never reached the server, to the page.
function readBody(request, limit = maxBody) {
  // One that says it is larger (Content-Length) is answered at once, what it sends read and let go; one that sends more than it
  // may, as soon as it does (nothing more of it kept). Astra's security review of 2026-12-12, its lows.
  const declared = Number(request.headers?.["content-length"]);
  if (Number.isFinite(declared) && declared > limit) {
    request.resume();
    return Promise.reject(new Error("too-large"));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    request.on("data", (chunk) => {
      if (over) return;
      size += chunk.length;
      if (size <= limit) return void chunks.push(chunk);
      over = true;
      chunks.length = 0;
      reject(new Error("too-large"));
    });
    request.on("end", () => over || resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

// The review of the Agent's changes of a format that has none (./formats.mjs `reviews` false): nothing is ever under
// review, its read says the version of the file (`versionOf(slug, source)`).
const noReviews = (versionOf) => ({
  look: async () => false,
  wrote: async () => false,
  read: async (slug, source) => ({ pending: false, version: versionOf(slug, source) }),
  stamp: async () => null,
  known: async () => false,
  seen: async () => null,
  snapshot: async () => null,
  baseText: () => null,
  lines: async () => null,
  clear: async () => {},
  restore: async () => {},
  forget: async () => {},
  idle: async () => {},
});

/**
 * A commit's request (`request`: { texts, units, touch }) without the changes of the blocks a format's put refused
 * (`refused`: [{ block, unit }], `block` the index of a text block among the view `base`'s, `unit` the id of the unit it
 * stands in, or of a block the commit made): { request, texts (the keys of the texts left out), units (of the units'
 * changes left out) }. A change names a unit by its id or the id the page proposes for a block it makes; a refused
 * block outside any unit is the title's (its texts left out), any other refusal naming no unit leaves everything out.
 */
function withoutRefused(request, refused, base) {
  const scanned = scan(base);
  const named = new Set();
  let title = false;
  let all = false;
  for (const { block, unit } of refused) {
    if (typeof unit === "string") named.add(unit);
    else if (Number.isInteger(block) && scanned.blocks[block]?.kind === "title") title = true;
    else all = true;
  }
  const names = (ref) => Boolean(ref) && typeof ref === "object" && (named.has(ref.id) || named.has(ref.blockId));
  const holds = (node) => Boolean(node) && typeof node === "object" && (named.has(node.blockId) || names(node.unit) || names(node.copy) || (Array.isArray(node.children) && node.children.some(holds)));
  const textOut = (entry) => all || (entry?.block?.title ? title : names(entry?.block?.unit) || (Array.isArray(entry?.parts) && entry.parts.some((part) => named.has(part?.blockId))));
  const unitOut = (op) => all || names(op?.unit) || holds(op?.insert);
  const texts = request.texts.filter(textOut).map((entry) => entry?.key);
  const units = request.units.filter(unitOut).map((op) => op?.key);
  return {
    request: { texts: request.texts.filter((entry) => !textOut(entry)), units: request.units.filter((op) => !unitOut(op)), touch: all ? [] : request.touch.filter((ref) => !names(ref)) },
    texts,
    units,
  };
}

// The token pages send with each request: the one in the state directory, made on first use.
export function loadToken(directory) {
  if (!directory) return randomBytes(16).toString("hex");
  const file = path.join(directory, "token");
  try {
    const saved = readFileSync(file, "utf8").trim();
    if (/^[a-f0-9]{32}$/.test(saved)) return saved;
  } catch {}
  const token = randomBytes(16).toString("hex");
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(file, token, { mode: 0o600 }); // the owner's alone on POSIX: it authorizes writes
  } catch {} // not writable: the token lasts as long as the server
  return token;
}

// Where a state folder of the engine's own keeps each document's state (`stateDirectory`, an engine given no `states`: the
// tests'): <kind>/<slug>, its snapshots one folder for all.
const layoutStates = (stateDirectory) => Object.freeze({
  for: (slug) => Object.freeze({
    history: path.join(stateDirectory, "history", slug),
    changes: path.join(stateDirectory, "changes", slug),
    receipts: path.join(stateDirectory, "receipts", slug),
    snapshots: path.join(stateDirectory, "snapshots"),
    rewrites: path.join(stateDirectory, "rewrites", slug),
    droppedAnnotations: path.join(stateDirectory, "dropped-annotations", slug),
  }),
});

// An engine is a mount's (src/server/document-service.mjs: mount(...).engine(options)), a folder runtime's
// (src/server/folder-runtime.mjs: its Markdown documents and its Gallery HTML ones, each an engine of its own), which never
// reads a doc.json (0.5.0: a Gallery document is one .html, 5a-G). `stateDirectory` (optional) keeps
// snapshots and recent versions where no `states` are given (a folder's engine: its folder's data, <data>/folders/<id>/, its
// documents' state the DocumentStateStore's `states`). `emojiLibrary`: the folder of custom emojis its media store offers
// (none: the asset folder's, src/shared/gallery-paths.mjs globalPlaces). `isPage(slug)`: a document never reviewed (none:
// every one is; 写作偏好 is its own runtime with no review, ./preferences-runtime.mjs). `ids`: how a save
// names the blocks it touches for the first time and the blocks made on the page (applyEdits: true
// for random ids, or a function returning the next one). `finish`: what the server adds to what a
// commit, a naturalized page or an export writes (the kit tags its blocks need: withNeededKitTags).
// `log`: where what the Agent should know of a write is said (the dev server's log): the natural HTML
// a reader's first edit wrote as the kit's markup (changeLines), as gallery export says what it wrote.
// `settling`: createSettle's options (`now`, `hold`, `quiet`) and `wait` (WAIT), for tests.
// `onChanges(slug)`: a review of the Agent's changes to a report started, grew, ended, was kept or
// reverted (its pages read it again: the preview's event stream says "changes"). `listBudget`: how long one answer of
// 历史版本's list works out what versions changed (LIST_BUDGET ms; tests give their own). `removedLimits`: { kept, for, now }
// of what a Markdown document's deleted units are kept for an undo (REMOVED_KEPT, REMOVED_FOR, Date.now; tests give their own).
// `format` and `store` (./formats.mjs, docs/editor.md "Formats"; both needed): what its documents are written in and where
// their files are, a folder's (src/server/folder-runtime.mjs: htmlFormat and markdownFormat, its folder store). `states`: where
// each document's state is (`for(slug)`: history, changes, receipts, snapshots, rewrites, droppedAnnotations), the
// DocumentStateStore's for a folder's; else <kind>/<slug> in `stateDirectory`. `notesWhy(slug, { cheap })`: why a document's file is
// shown as its text (a Markdown file's: the folder runtime's markdownRaw, { reason } or null, a promise of it; `cheap` by its bytes
// alone), its 批注 then listed as kept, none made (./annotations.mjs rawOf; md-notes-server).
export function createEditEngine({ mount, base = "", token: serviceToken = null, stateDirectory = null, emojiLibrary = null, isPage = null, ids = true, finish = (text) => text, log = null, settling = {}, onChanges = () => {}, listBudget = LIST_BUDGET, removedLimits = {}, format = null, store: givenStore = null, states: given = null, places = null, notesWhy = null } = {}) {
  // The DocumentService's mount of the folder it edits (src/server/document-service.mjs): its queues, its receipts, its one
  // write. No engine writes a document's file, queues a request or keeps a receipt of its own (1c).
  if (!mount || typeof mount.queue !== "function" || typeof mount.write !== "function") throw new Error("an edit engine is made by the DocumentService (src/server/document-service.mjs: a mount's engine): it writes through its mount");
  // What its documents are written in and where their files are: a folder runtime's (src/server/folder-runtime.mjs), never a default.
  if (!format || !givenStore) throw new Error("an edit engine needs its format and its store (./formats.mjs, src/server/folder-store.mjs): none was given");
  const documents = givenStore;
  const engineKey = `e${++engines}`; // what its documents' scans kept across requests are keyed under (scanKey)
  const token = serviceToken ?? loadToken(serviceLocation().data);
  // Where each document's state is (src/core/documents/state.mjs's kinds, by its slug: `states.for(slug)`): a folder's
  // runtime gives the DocumentStateStore's (documents/<file id>/, src/server/document-states.mjs); with none, `stateDirectory`'s
  // <kind>/<slug> (layoutStates); neither: nothing kept on disk. A slug the store refuses keeps nothing (null).
  const states = given ?? (stateDirectory ? layoutStates(stateDirectory) : null);
  const stateOf = (slug) => {
    try {
      return states?.for(slug) ?? null;
    } catch {
      return null;
    }
  };
  const settle = createSettle({ ...settling, halfWritten: format.halfWritten });
  // A document's 批注 (annotations.json): its state's (a folder's document: documents/<file id>/annotations.json, the
  // DocumentStateStore's), else beside its source (states with no such kind: the tests').
  const notesFileOf = (slug) => stateOf(slug)?.annotations ?? path.join(folderOf(slug), NOTES_FILE);
  const waitFor = settling.wait ?? WAIT;
  // Every write of the service: a report's file it wrote is its own (settle: whole, and told its pages at
  // once), and whose it was (`by`: "reader", the reader's edit, or "agent", a commit of a page of the
  // Agent's own or the Agent's hand-in), which the record of edits counts it as (writerOf).
  // The store writes it (a folder's through its fence) and says whose file it is.
  const writers = new Map(); // slug -> { hash, by }: the service's last write of its file
  const toldEarly = new Set(); // slugs whose pages were told a run of writes early, until its announcement once quiet (noteTaken's `run`)
  // A document's own file goes through the mount (the DocumentService's write: its queue's, its place and grant checked, the
  // registry told); what else a document keeps (its annotations.json) through its store.
  const write = async (file, text, options, by = "reader") => {
    const own = documents.isSource(file) ? documents.idOf(file) : null;
    const done = own ? await mount.write(own, text, { ...(options ?? {}), file, by }) : await documents.write(file, text, options);
    const slug = done !== false ? own : null;
    if (slug) {
      settle.wrote(slug, text);
      writers.set(slug, { hash: hashOf(text), by });
    }
    return done;
  };
  // A commit written in place (2a): its splices of `current` (the text read, whose digest is the plan's base: the DocumentService
  // writes them only into that very text), the format's interpretation of it carried (a Gallery HTML file's declaration: the
  // service refuses the plan when the file says another), the file then `out.file`. As write() for the rest.
  const writeUnits = async (file, current, out, by, opening = null, landed = null) => {
    const own = documents.isSource(file) ? documents.idOf(file) : null;
    if (!own) return write(file, out.file, { expect: current, landed }, by);
    // Its edits held to the text read as the save's baseline (src/core/formats.mjs textBaseline, bytesWithUnits: in order, apart,
    // none cutting a pair of a character beyond the BMP): a plan that is not is never handed on (a fault of the write's, said).
    try {
      bytesWithUnits(textBaseline(current), out.splices);
    } catch (error) {
      log?.(`${own}: a write in place not taken (${error.message})`);
      return false;
    }
    // Its interpretation the page's (the version it opened on: a file that is no longer of it is refused at the write, F2 L2).
    const plan = { kind: "units", base: createHash("sha256").update(current).digest("hex").slice(0, 16), edits: out.splices, ...(format.interpretation ? { interpretation: format.interpretation(opening ?? current) } : {}) };
    const done = await mount.writePlan(own, plan, { file, by, landed });
    if (done !== false) {
      settle.wrote(own, out.file);
      writers.set(own, { hash: hashOf(out.file), by });
    }
    return done;
  };
  // A write of `text` (`run(landed)`: write's or writeUnits', `landed` handed on to the DocumentService) whose ids its format
  // kept before the file was written (a Markdown document's shadow ids: put, properties, resplice): the format told whether
  // it was made (formats.mjs `written`), so that a text its expect refused, never the file's, is never what the file's next
  // text is matched to. Made: told the moment the file is in place (`landed`, called by the disk write right after its rename,
  // nothing awaited between: the --markdown fuzz's seed 6, someone else's write read as the file between the rename and the
  // answer matched to the version before it), and made whatever follows (a stat, the lock let go: one that throws leaves the
  // file written all the same). Not made (refused, failed before its rename): told so as `run()` ends. As `run()` resolves.
  const writeKept = async (slug, text, run) => {
    let told = false;
    const tell = (done) => {
      if (told) return;
      told = true;
      format.written?.(slug, text, done);
    };
    let done = false;
    try {
      done = await run(() => tell(true));
      return done;
    } finally {
      tell(Boolean(done));
    }
  };
  // A document's folder (where its own files are) and its file.
  const folderOf = (slug) => documents.folderOf(slug);
  const sourceOf = (slug) => documents.fileOf(slug);
  // A document's file read as the store reads it (a local folder's: strictly UTF-8, 2 MB at most), null for none.
  const readSource = (file) => (file ? documents.read(file) : Promise.resolve(null));
  // Source versions served to preview pages: the merge base when the file changes before a save.
  // The last 50 are kept in memory and, with a state directory, as <version>.html files there
  // (the ones used last are kept).
  const snapshots = new Map();
  const snapshotDirectory = (slug) => stateOf(slug)?.snapshots ?? null;
  let disk = Promise.resolve(); // snapshot writes, one at a time

  // Keeps the newest `max` files of a state directory whose names match `belong`, and deletes the rest:
  // the oldest by modification time (the ones used last stay) or, `by: "name"`, by name. Run on the
  // disk chain: one that fails is a state not kept, nothing more.
  const keepRecent = async (directory, belong, max, { by = "time" } = {}) => {
    const names = (await fs.readdir(directory)).filter((name) => belong.test(name));
    if (names.length <= max) return;
    const oldest = by === "name" ? names.sort()
      : (await Promise.all(names.map(async (name) => ({ name, time: (await fs.stat(path.join(directory, name))).mtimeMs })))).sort((a, b) => a.time - b.time).map(({ name }) => name);
    await Promise.all(oldest.slice(0, oldest.length - max).map((name) => fs.rm(path.join(directory, name), { force: true })));
  };

  const store = (version, source, slug) => {
    const directory = snapshotDirectory(slug);
    if (!directory) return;
    disk = disk.then(async () => {
      const file = path.join(directory, `${version}.html`);
      const now = new Date();
      try {
        await fs.utimes(file, now, now); // already there: now the one used last
        return;
      } catch {}
      await fs.mkdir(directory, { recursive: true });
      await writeAtomic(file, source);
      await keepRecent(directory, /^[a-f0-9]{16}\.html$/, maxSnapshots);
    }).catch(() => {}); // not writable: the snapshot lasts as long as the server
  };

  // The report as `source` says, kept among its recent versions (history.mjs: history/<slug>/, none
  // twice in a row) with who made it (`meta`: { by, kind, from? }; with no `by`, a version of a write
  // outside the service: the Agent's, or not known for the first one kept): before and after each write
  // of the service's own, and as the service takes a write of anyone else's (keepTaken). On the disk
  // chain, in the order asked. Resolves to the id of the version that holds it (null: not kept, with no
  // state directory or one not writable: no safety net, nothing else changes). keepVersionTold: the same, resolving to { id }
  // or { id: null, error } (not kept), what a write of the service's own says in its answer's notes (history.mjs historyNote:
  // Astra's review of 2026-12-12, Medium 1, the write done all the same); null with no history to keep in.
  const keepVersionTold = (slug, source, meta = {}) => {
    const history = typeof source === "string" && slugPattern.test(slug) ? stateOf(slug)?.history : null;
    if (!history) return Promise.resolve(null);
    const run = disk.then(() => keepVersionIn(history, source, meta, { extension: format.extension })).then((id) => ({ id }), (error) => ({ id: null, error }));
    disk = run;
    return run;
  };
  const keepVersion = (slug, source, meta = {}) => keepVersionTold(slug, source, meta).then((told) => told?.id ?? null);
  // An answer's `notes` of a version not kept, none when every one was (the answers as they were).
  const told = (notes) => (notes.length ? { notes } : {});
  // A take of the report's file (a page served, a write announced, a commit's or a request's read of
  // it, the look as the server starts): the file kept as a version when it is not the service's own last
  // write, a write of anyone else's (an Agent's Write or Edit, a hand edit, a write while no server ran).
  const keepTaken = (slug, source) => {
    if (typeof source !== "string" || writers.get(slug)?.hash === hashOf(source)) return Promise.resolve(null);
    return keepVersion(slug, source, { kind: "write" });
  };
  // A take of its pages': the same, but none while a run of writes told them early goes on (noteTaken's `run`): a page served as
  // it takes an early telling in, the review its bar reads then (the `changes` that telling sent), a command's.
  const keepSeen = (slug, source) => (toldEarly.has(slug) ? Promise.resolve(null) : keepTaken(slug, source));

  // The answers to commits, by the id the page gave each (`request`): the DocumentService's receipts (its mount's answered and
  // keep), in memory and, with a state directory, as receipts/<slug>/<id>.json (the last 200 of each document), so that one
  // sent again after a restart gets its answer too. Each with a digest of what the commit carried.
  const receiptDirectory = (slug) => stateOf(slug)?.receipts ?? null;
  const keepReceipt = (slug, id, digest, answer) => mount.keep(slug, id, digest, answer, receiptDirectory(slug));

  // What a commit or the reader's hand-in wrote of the Agent's natural HTML as the kit's markup (rewrites.mjs): in memory, and
  // with a state directory there, where gallery check and gallery export take it.
  const rewritten = new Map(); // slug -> [{ time, changes }]
  const keptRewrite = (slug, changes) => {
    const time = new Date().toISOString();
    const folder = stateOf(slug)?.rewrites;
    if (!folder) return void rewritten.set(slug, [...(rewritten.get(slug) ?? []), { time, changes }].slice(-20));
    disk = disk.then(() => keepRewrite({ folder, slug, time, changes })).catch(() => {}); // not writable: the log says it still
  };
  const takeRewritten = async (slug) => {
    const folder = stateOf(slug)?.rewrites;
    if (!folder) {
      const entries = rewritten.get(slug) ?? [];
      rewritten.delete(slug);
      return entries;
    }
    await disk;
    return takeRewrites({ folder, slug });
  };

  const remember = (version, source, slug) => {
    snapshots.delete(version);
    snapshots.set(version, source);
    while (snapshots.size > maxSnapshots) snapshots.delete(snapshots.keys().next().value);
    if (slug !== null) store(version, source, slug); // (null: a page made ahead of its opening, in memory alone)
  };

  // A snapshot from memory, or from disk after a restart (checked against its version).
  const recall = async (version, slug) => {
    if (snapshots.has(version)) return snapshots.get(version);
    const directory = snapshotDirectory(slug);
    if (!directory || !versionPattern.test(version)) return null;
    await disk;
    const source = await fs.readFile(path.join(directory, `${version}.html`), "utf8").catch(() => null);
    if (source === null || hashOf(source) !== version) return null;
    remember(version, source, slug);
    return source;
  };

  // A report's file as its pages see it (docs/editor.md, "Natural HTML"): for a report, its natural
  // HTML made the kit's in memory (shownSource: naturalize, and the kit tags its blocks then need),
  // the file as it is when nothing in it is natural. The preview serves
  // this text, a page opens on its version and every version the server tells a page is of it (the
  // live reload's, a commit's, the revert check's), so an Agent's natural file is no one else's write
  // to a page that shows it. Nothing is written: the file changes with the reader's first edit (a
  // commit is applied to this text) or the Agent's export (handIn).
  // The format's view (./formats.mjs: the last few kept by their text, a report read again not parsed again for it, 2.5
  // ms on a big one; a local folder's Markdown file its view, made the format's way). Its `changes` are only ever read.
  // What a document's references may name (../shared/document-refs.mjs: its place's rule, the format's `refsOf(slug)`; none: not
  // tested), around each synchronous step taken of it: its view, its page's map, its commit and its put.
  const refsOf = (slug) => format.refsOf?.(slug) ?? null;
  const shown = (source, slug, options) => withRefs(refsOf(slug), () => format.view(source, slug, options));
  // The tests of a document whose tests are its text's alone (`byText`: a Markdown file's, MARKDOWN_REFS), else none (the old
  // layout's, as before): what its other steps that scan a view take besides its view, page, commit and put (its review's look,
  // a commit's answer learnt again, the revert check), so that each finds the blocks its commit found (052-md-table-cells' review:
  // a cell holding a picture of pics/ a block under them, none under the old layout's, the reader's words in it put back by an
  // old copy then never listed by the revert check, no card).
  const textRefs = (slug) => (refsOf(slug)?.byText ? refsOf(slug) : null);
  // The scan of the text a document's pages see, kept across requests (source/blocks.mjs keepLastScan, N1 of 2026-12-12): of
  // its page made (preview) and of each commit (the text its pages see after it), which the next commit's scope takes as its
  // base's. Of a document whose references are tested by the text alone (`refsOf` none, or tests that are the same object
  // always, `byText`: a local folder's Markdown, shared/document-refs.mjs MARKDOWN_REFS, the one a save of which parses a view of
  // megabytes); a Gallery document's tests are its place's, made anew each request, under which no scan is ever taken again. Its key this engine's own; forgotten when a read finds the pages see another text (a write
  // of someone else's), and when its pages are gone a while (forgetScan, the folder's runtime: its last page's events closed).
  const scanKey = (slug) => `${engineKey} ${slug}`;
  const keepScanOf = (slug, scope, text) => {
    const tests = refsOf(slug);
    if (tests === null || tests.byText) withRefs(tests, () => keepLastScan(scanKey(slug), scope, text));
  };
  // The same, only when scope `scope` scanned `text` (a request that took someone else's write: its review's look scanned the
  // view its pages see now, which the next commit takes as its base, md-agent-save); else what is kept stays (read() forgets
  // one of a text its pages no longer see).
  const keepHeldScan = (slug, scope, text) => {
    if (scope instanceof Map && typeof text === "string" && scope.has(text)) keepScanOf(slug, scope, text);
  };
  // A version's text as its pages see it, or as it is where that does not read (a version's words are shown as written).
  const viewText = (slug, source) => {
    try {
      return shown(source, slug).text;
    } catch {
      return source;
    }
  };
  // The Agent's changes under review (changes.mjs): every take of a report's file is looked at
  // (`look`), every write of the service's own is told it (`wrote`), a commit's with the same commit
  // applied to the baseline (rebaseOnto), so that the reader's own edits never count as the Agent's;
  // all in their own queue, after the answer. Not a document `isPage` says (none given: every one is reviewed; 写作偏好 is its
  // own Markdown runtime since 5a, ./preferences-runtime.mjs, with no review). A format whose file is not
  // its view (a local folder's Markdown, stage P3b: format.review) keeps the baseline as the file's own text, its view
  // compared, a commit replayed on its view and put back into it, 撤回 writing it (changes.mjs `source`).
  const pageOf = isPage ?? (() => false);
  const reviews = format.reviews ? createChanges({
    directoryOf: states ? (slug) => stateOf(slug)?.changes ?? null : null, shown: (source, slug) => shown(source, slug).text, bornOf: documents.bornOf, log, valid: documents.valid,
    // (A document whose tests are its text's alone, a Markdown file's: its look's steps under them, so that the view it scans is
    // the one its next commit takes, keepHeldScan.)
    testsOf: textRefs,
    isPage: pageOf,
    source: format.review ?? null,
  }) : noReviews((slug, source) => hashOf(shown(source, slug).text));
  const noted = (slug, job) => job.then((moved) => { if (moved) onChanges(slug); }, (error) => log?.(`${slug}: the Agent's changes not kept (${error.message})`));
  /**
   * A report as its pages see it: { file, source (the file's text), text, version (the hash of
   * text), changes (what naturalize made the kit's in it) }, or null when it has no file.
   */
  async function read(slug, given = undefined, { scope = null, seen = true, file: asFile = true } = {}) {
    if (!documents.valid(slug)) return null;
    const file = sourceOf(slug);
    if (!file) return null;
    const source = given !== undefined ? given : await readSource(file);
    if (source === null) return null;
    // The file's text as read: its view the newest, what it needs kept kept (a Markdown document's shadow ids, matched to the
    // version before: formats.mjs) before anyone is told its version. `file: false`: a text that is not the file now (what the
    // preview last took of a file held, readTaken: the file before the service's own write, which takes nothing), its view
    // made as any other text's, the newest left as it is (the written-window review: that older text settled the newest, the
    // file written back after the hold was matched to it, a paragraph the reader's commit had written given a new id). Its scans
    // (a Markdown file written outside: its units matched to the version before, rematch.mjs, which scans both views) in
    // `scope`, the request's (scanScope's: a command's take of a file, whose review's look reads them again), else its own: the
    // version before's taken from what is kept of what its pages saw (keepScanOf), not scanned again. `seen: false`: a text
    // its pages do not see (an older version's words counted, the folder runtime's activity), what is kept of theirs left.
    const { text, changes } = withScans(() => shown(source, slug, { file: asFile }), scope ?? scanScope());
    if (seen) forgetLastScan(scanKey(slug), text); // a scan kept of what its pages saw before: no longer theirs
    await format.kept?.(slug);
    return { file, source, text, version: hashOf(text), changes };
  }

  /**
   * Where a report's file stands for the preview (settle.mjs), read now: { source (null: none),
   * held (half written: no page is told of it, served it or commits to it yet), signs (what holds
   * it), wait (ms until it may be taken, or its pages told of it), own (this service wrote it) }.
   */
  async function settled(slug) {
    const file = documents.valid(slug) ? sourceOf(slug) : null;
    if (!file) return { source: null, held: false, signs: [], wait: 0, own: false };
    // Read before its time: a write between the two makes the file look newer than what was read, never older. Asked before
    // both (`at`): its quiet is the time since its last write as it was read, however long the server took to come back to it.
    const at = settle.now();
    const source = await readSource(file);
    // (Its file renamed by another program, its new place not told yet: as one half written, in a moment there again.)
    if (source === null && documents.away?.(slug)) return { source, held: true, signs: ["away"], wait: POLL, own: false };
    const mtime = (await fs.stat(file).catch(() => null))?.mtimeMs ?? 0;
    return { source, ...settle.judge(slug, { source, mtime, at }) };
  }

  /** settled(slug) once the file is not held, or as it stands at `until` (a time) when it still is. */
  async function whenTaken(slug, until = Date.now() + waitFor) {
    for (;;) {
      const state = await settled(slug);
      if (!state.held || Date.now() >= until) return state;
      await sleep(Math.max(0, Math.min(POLL, until - Date.now())));
    }
  }

  /**
   * A report as a page is served it (read): its file once taken, `wait` ms at most for one held
   * (whenTaken), and, while it is held still, the text the preview last took of it, which its pages
   * show (the file as it is when the preview has taken none: a server started since), its view no read of the file (read's
   * `file: false`: never the newest); `held` says the file was held still (the workspace's facts read such a one again when
   * next asked).
   */
  async function readTaken(slug, { wait = waitFor, scope = null } = {}) {
    const state = await whenTaken(slug, Date.now() + wait);
    const taken = state.held && state.taken !== undefined;
    const report = await read(slug, taken ? state.taken : state.source, { scope, file: !taken });
    return report && { ...report, held: state.held === true };
  }

  /**
   * A report as readTaken(slug, { wait: 0 }) gives it ({ file, source, text, version, held }), nothing of the service
   * changed: its file judged without a hold started or a write taken (settle.peek), its view made without being kept the
   * newest (a Markdown document's shadow ids neither matched for good nor written). What a reader that is no page reads it
   * by (the data cards across folders, 3e's review: a card's query in the middle of an edit leaves the page's takes, the
   * file's state and its shadow ids as they were); null when it has no file.
   */
  async function peekTaken(slug) {
    const file = documents.valid(slug) ? sourceOf(slug) : null;
    if (!file) return null;
    const at = settle.now();
    const read = await readSource(file);
    if (read === null) return null;
    const mtime = (await fs.stat(file).catch(() => null))?.mtimeMs ?? 0;
    const state = settle.peek(slug, { source: read, mtime, at });
    const source = state.held && state.taken !== undefined ? state.taken : read;
    const peek = format.peekText?.(source, slug);
    const text = peek ? await peek : shown(source, slug).text;
    return { file, source, text, version: hashOf(text), held: state.held === true };
  }

  /**
   * Mark a report for editing. Returns the instrumented HTML, the snippet to add before </body> and
   * the one to add before </head> (the reader's display settings, kit ui.js, keep working, as the
   * workbench's theme and view copy go through them, but their button stays hidden from the first
   * paint: the page edited has the workbench's controls). What is empty shows as the editor shows it
   * from the first paint too (components/placeholder.mjs): its look in the head, its bars and chips
   * in the page, their words in Chinese and said in English before the page shows when its UI is
   * (emptyWordsScript). Its tables open in the file's order, whatever
   * order the kit would show them in (the head declares it: data-ge-order, which the kit's tables read),
   * as the page's blocks and table tools count rows. The room at the page's right (page/margin.mjs: the
   * outline, when the reader has it on for this report, and the cards of its 批注, when their file is
   * there, which no page is kept past: a file's coming or going changes the folder's stamp, ../server/stamps.mjs)
   * is taken before the page shows, so the column never moves as it opens. The reader moving the page from its
   * start is marked (reading-place.mjs earlyMoveScript): a page shown again puts them back where they were
   * only until they move it themselves, and the editor is imported only once the page has loaded.
   * The page's map carries what its menus show of the workspace's component packages (`components`:
   * menuOf), each with the tags of the kit's files it asks for (`kit`, by `kitTags(ids)`, the render's),
   * the same tags for each of the kit's own components that asks for files (`kit`: blockKit, page/kit.mjs),
   * and what the reader hid of the built-in blocks (`hidden`: page/offered.mjs).
   * `editor`: where the page imports the editor from (the preview server names its modules by their
   * stamp, which a browser keeps them under: src/server/stamps.mjs).
   */
  // What a page's menus show of the workspace's component packages (the map's `components`, and POST /__gallery/edit/menu's:
  // the page reads it again there as the catalog changes), each with the tags of the kit's files it asks for (`kitTags`).
  function componentsMenu({ kitTags = () => [], catalog = currentCatalog() } = {}) {
    return format.components ? menuOf(catalog).map(({ assets, ...entry }) => ({ ...entry, kit: kitTags(assets) })) : [];
  }

  // What a page loads for each of the kit's components that asks for files of the kit (the map's `kit`, by the component's id:
  // `kitTags(its assets)`, the tags the render puts on a page that holds one, as a package's `kit`): what comes onto the page
  // and uses one (shared/components/index.mjs usedComponents, the render's rule) brings them, where the page was served
  // without them (page/kit.mjs), so that the page has every file a load of it would (5a-Y: the pull, kitMissing).
  const blockKit = (kitTags) => Object.fromEntries(COMPONENTS.filter((component) => (component.assets ?? []).length > 0).map((component) => [component.id, kitTags(component.assets)]).filter(([, tags]) => tags.length > 0));

  // `ahead`: a page made before the reader opened the document (src/server/folder-runtime.mjs aheadRoute, ?ahead): its version in memory
  // alone, nothing of it on disk until it is opened (opened, below).
  function preview(slug, source, { editor = EDITOR_ENTRY, kitTags = () => [], ahead = false } = {}) {
    const tests = refsOf(slug);
    // Its scan, the one kept of this text when there is one, kept for its first commit (keepScanOf).
    const scope = scanScope();
    const { html, map } = withRefs(tests, () => withScans(() => instrument(source), scope));
    keepScanOf(slug, scope, source);
    remember(map.version, source, ahead ? null : slug);
    const catalog = currentCatalog();
    // A format whose documents hold no package's block (a local folder's Markdown) offers none; its page's map says its
    // profile (`profile`: "markdown", what its page offers, stage P2b's).
    const components = componentsMenu({ kitTags, catalog });
    // The ids of the text's units matched by their words alone to the version before (a Markdown document written
    // outside: formats.mjs guessed), which its pull takes for guesses (pull/plan.mjs `guessed`).
    const guessed = format.guessed?.(slug, source) ?? null;
    // Its dialect (`dialect`: { obsidian }, a local folder's, stage P2e): an Obsidian vault's page offers Obsidian's callout.
    const dialect = format.dialectOf?.(slug) ?? null;
    // `outside`: someone else's write is 外部修改 to the page (a local folder's: an Agent, Obsidian, an editor alike).
    const payload = scriptJson({ slug, token, ...packMap(map), components, kit: blockKit(kitTags), hidden: catalog.settings.hidden, ...(format.profile ? { profile: format.profile } : {}), ...(tests ? { rule: tests.told ?? tests.name } : {}), ...(dialect ? { dialect } : {}), ...(format.outside ? { outside: true } : {}), ...(guessed?.length ? { guessed } : {}) });
    const snippet = `<script type="application/json" id="doc-edit-map" data-doc-dev>${payload}</script>
  <script data-doc-dev>${editorStartScript(scriptJson(editor))}</script>`;
    // The first of it: nothing of the page is laid out before its end is read (its map, the snippet's first), which it is held
    // out of sight until anyway (render/kit/styles/base.css): a frame come while a long one was still being read laid out the part
    // of it there was (150 ms of a 300 KB Markdown's 900). A browser that does not know it does as before.
    const head = `<link rel="expect" href="#doc-edit-map" blocking="render" data-doc-dev>
  <style data-doc-dev>.doc-display { display: none; }</style>
  <style data-doc-dev data-ge-palette>${TOKENS}</style>
  <style data-doc-dev>${EMPTY_STYLE}</style>
  <script data-doc-dev>${emptyWordsScript()}</script>
  <script data-doc-dev>document.currentScript.remove(); document.documentElement.setAttribute("data-ge-order", "file");</script>
  <script data-doc-dev>document.currentScript.remove(); ${earlyMoveScript}</script>
  <script data-doc-dev>document.currentScript.remove(); ${earlyKeysScript(keptViewKey(documentKey(slug, base)), `${slug}:document`)}</script>
  <style data-doc-dev data-ge-margin-style>${MARGIN_STYLE}</style>
  <script data-doc-dev>document.currentScript.remove(); ${earlyMarginScript(documentKey(slug, base), { notes: format.notes && existsSync(notesFileOf(slug)) })}</script>`;
    // How many scripts each snippet holds, said to the server, which gives each the nonce and refuses one that holds another
    // number (src/server/trusted-page.mjs nonced): the map and the entry; the empty blocks' words, the tables' order, the
    // early move, the early keys and the margin.
    return { html: showEmpty(html), snippet, head, scripts: { snippet: 2, head: 5 } };
  }

  /**
   * A page opened on this text without preview() making it again (a page the server served that preview() did not make
   * here: a Markdown page the folder runtime kept, src/server/page-cache.mjs): its version is kept as preview() keeps it, the
   * merge base of the page's commits.
   */
  const opened = (source, slug = null) => remember(hashOf(source), source, slug);

  // A request from a page of this server: a POST with the exact Host and Origin, the token and a
  // JSON body. Returns { error } or { body }. (A folder runtime's routes check theirs with it: src/server/folder-runtime.mjs.)
  // Its checks before the body: a POST with the exact Host and Origin and the token. null, or the refusal [status, body].
  function checkHeaders(request) {
    if (request.method !== "POST") return [405, { ok: false, reason: "method" }];
    const host = request.headers.host ?? "";
    const port = request.socket.localPort;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return [403, { ok: false, reason: "host" }];
    if (request.headers.origin !== `http://${host}`) return [403, { ok: false, reason: "origin" }];
    if (request.headers["x-gallery-token"] !== token) return [403, { ok: false, reason: "token" }];
    return null;
  }
  async function check(request, limit = maxBody) {
    const refused = checkHeaders(request);
    if (refused) return { error: refused };
    if (!/^application\/json\b/i.test(request.headers["content-type"] ?? "")) return { error: [415, { ok: false, reason: "type" }] };
    try {
      return { body: JSON.parse(await readBody(request, limit)) };
    } catch (error) {
      return { error: error.message === "too-large" ? [413, { ok: false, reason: "body", message: TOO_LARGE }] : [400, { ok: false, reason: "body" }] };
    }
  }

  // An autosave commit (commitEdits): what changed on the page since its last commit, named by
  // identity, applied to the file as it is now, as pages see it (read: an Agent's natural HTML the
  // kit's, so the first commit that changes something writes the kit's markup; one that changes
  // nothing leaves the file as written). `opening` is the version the page opened on, for
  // what it names by where it was then (its snapshot, when this server still has it). Agents keep
  // writing report.html directly, so right before replacing it the file is checked again: if it
  // changed in the meantime, the commit is applied to that version instead (a few times at most).
  // This makes the window in which a direct write could be overwritten very small; it is not a
  // lock, and a writer that ignores this service can still land between the check and the rename.
  // A commit carries the id the page gave it (`request`): sent again (its answer lost, or from the
  // crash buffer), it gets the answer it had (`again`), whatever the file says now, so the page
  // takes in exactly what that commit did; with other contents, it is refused. The answer is kept
  // once the file is written: a server stopped in between applies it again when it comes again,
  // which commits are made to bear. A file half written is never committed to (respondSettled: the
  // commit waits for it, `until` at most, then is answered busy, nothing written). The first commit
  // that writes an Agent's natural HTML as the kit's markup keeps what it wrote (rewrites.mjs) for the
  // Agent's next gallery check or gallery export to say, and says it in the dev server's log.
  async function handleCommit(body, until) {
    // `pageIds`: the ids the page knows its blocks by (commitEdits), no part of what the commit does.
    // `agent`: the commit of a page of the Agent's own (its address's ?agent: gallery block try's, the
    // Agent 自用 one), no reader's edit: its write and its version are the Agent's (writerOf, the recent versions).
    const { slug, opening, known = null, texts = [], units = [], touch = [], pageIds = null, request: id = null, agent = false } = body;
    if (typeof slug !== "string" || !slugPattern.test(slug) || ![texts, units, touch].every(Array.isArray)) return [400, { ok: false, reason: "body" }];
    if (id !== null && (typeof id !== "string" || !REQUEST_ID.test(id))) return [400, { ok: false, reason: "body" }];
    const digest = id === null ? null : hashOf(JSON.stringify([opening ?? null, texts, units, touch]));
    const again = await keptAnswer(body);
    if (again) return again;
    const answer = (body) => {
      if (id !== null) keepReceipt(slug, id, digest, body);
      return [200, body];
    };
    const file = sourceOf(slug);
    const openingSource = typeof opening === "string" && versionPattern.test(opening) ? await recall(opening, slug) : null;
    // A deleted unit comes back (undo) only as this server took it out of this report.
    const seal = (source) => createHmac("sha256", token).update(`${slug}\n${source}`).digest("hex").slice(0, 32);
    for (let attempt = 1; ; attempt++) {
      const { source: current, held } = await settled(slug);
      if (current === null && !held) return [404, { ok: false, reason: "missing" }];
      // Half written (written again while the commit waited its turn): it waits outside the queue again.
      if (held) return Date.now() < until ? AGAIN : [409, { ok: false, reason: "busy", message: BUSY }];
      // A file no longer of the format its page edits (a Gallery HTML file whose declaration went: a plain page now, 6.3): the
      // operations of the format it was are not replayed into it.
      if (format.accepts && !format.accepts(current)) return [409, { ok: false, reason: "format", message: "这份文件已经不是 Gallery 文档了（它的格式声明变了），这次的修改没有保存" }];
      // An Agent's write the announcement has not told yet is the Agent's still: kept as its version, under review.
      keepTaken(slug, current);
      noted(slug, reviews.look(slug, current));
      // The request's scans (source/blocks.mjs withScans), from its view of the file on: a Markdown file an Agent wrote that no
      // take has matched yet, its units matched to its pages' (rematch.mjs: their view's scan, kept by the last commit, not made
      // again; md-agent-save), then the commit and its put (below).
      const scope = scanScope();
      const before = withScans(() => shown(current, slug, { file: true }), scope); // the file as the page sees it (its format's view)
      const { text: base, changes } = before;
      // The ids it gives, in order: given again where the same commit is applied to a review's baseline.
      const given = [];
      const giving = () => {
        const id = typeof ids === "function" ? ids() : randomBlockId();
        given.push(id);
        return id;
      };
      // The commit on the view, then what of it the format writes into the file (./formats.mjs put: HTML's the text
      // `finish`ed, the kit tags its blocks now need; Markdown's spliced into the .md where it was made).
      let request = { texts, units, touch };
      // Its references' tests (refsOf), one for the commit and its put: the scans they share are those made under the same tests.
      const tests = refsOf(slug);
      const commitOf = (asked) => {
        given.length = 0;
        return withScans(() => withRefs(tests, () => commitEdits({ current: base, markdown: format.id === "markdown", opening: openingSource, ...asked, ids: ids ? giving : false, seal, pageIds, pictures: format.pictures ?? null, alike: format.alikeWords ?? null })));
      };
      const putOf = async (made) => {
        if (made.text === base) return { file: current, view: { text: base }, same: true };
        // What the commit changes stamped with what the format writes of the file itself at its first real edit (Gallery
        // HTML: its Native ID when it has none, main's data-doc-id the head's: 9.5's 6), the page's text the stamped one.
        if (format.stamp) {
          const stamped = format.stamp(made.text, slug);
          if (stamped !== made.text) Object.assign(made, { text: stamped, stamped: true }); // its version and frame then the receipt's (below)
        }
        // The big title renamed: its properties' title the same where it was the old one (a Gallery document's: docs/folders.md
        // "The properties"), in the same write as <title>; its version then the receipt's too.
        if (format.retitled && made.title) {
          const retitled = format.retitled(made.text, made.title);
          if (retitled !== made.text) Object.assign(made, { text: retitled, stamped: true });
        }
        const out = await withRefs(tests, () => format.put(current, before, made.text, slug, { removed: removedOf(slug), step: (run) => stepped(() => withRefs(tests, run)) }));
        pruneRemoved(slug);
        return out;
      };
      // A commit and its put share the request's scans (source/blocks.mjs withScans, `scope`): the base, the result and the file
      // written each scanned once, not three times each. The commit and the put up to the first thing it awaits are one step; a
      // Markdown file's put is answered by its worker after that (bounded.mjs putLater: the server's thread serving the rest
      // meanwhile, md-async-put, 2026-12-16), and what the format makes of the answer (its shown text's scans, the ids it keeps)
      // is a step of the same scope again (format.put's `step`). Once the put is done the scope holds the result's alone
      // (narrowScope: its base and what the put compared let go while the file is written, the review of N1's low): its receipt
      // learnt in it, the scan of the text its pages see after it kept for the next commit (keepScanOf), whose base it is, and
      // the review's replay of the commit given it (reviews.wrote: its rows of the file written read from it, md-agent-save).
      const stepped = (run) => withScans(run, scope);
      const commitAndPut = (asked) => {
        const [result, putting] = stepped(() => {
          const result = commitOf(asked);
          return [result, putOf(result)];
        });
        return [result, putting.finally(() => narrowScope(scope, result.text))];
      };
      let [result, putting] = commitAndPut(request);
      let out = await putting;
      // What the format cannot write exactly (a change Markdown cannot say: put.mjs's refusal; a Gallery HTML commit not written
      // back in place, src/editor/source/in-place/put.mjs: nothing written): the commit again without the changes of the blocks
      // it names, each of those a conflict of its own (`markdown`, `html`: format.refusedReason; its card's 撤销这处改动 the
      // file's words back); refused again, nothing of it.
      let unwritten = null;
      if (out.refused) {
        unwritten = withoutRefused(request, out.refused, base);
        request = unwritten.request;
        [result, putting] = commitAndPut(request);
        out = await putting;
        if (out.refused) {
          unwritten = withoutRefused({ texts, units, touch }, [{ block: null, unit: null }], base);
          request = unwritten.request;
          result = stepped(() => commitOf(request));
          out = { file: current, view: { text: base }, same: true };
        }
      }
      // The answer follows the view of what is written (the format's receipt: HTML's the version and frame of the text
      // finished; Markdown's learnt again of its view where it is not the engine's).
      // (Its answer not worked out: the ids its put kept for a text never written dropped, `written`, before the error goes on.)
      const learnt = () => {
        try {
          return withScans(() => withRefs(textRefs(slug), () => format.receipt(result, out.view.text)), scope);
        } catch (error) {
          if (!out.same) format.written?.(slug, out.file, false);
          throw error;
        }
      };
      // Not its `text` either (the whole text its pages see after it, which no page reads of an answer: its version says it): a
      // Markdown file of 1 MB a text of 3.9 MB in each answer, sent, and kept among the DocumentService's receipts in memory
      // (2,000 of them) and on disk (200 a file), a server holding 2.7 MB more for each save it answered (md-save-memory, 2026-12-16).
      const { title, icon, stamped: _, text: _whole, ...rest } = out.view.text === result.text && !result.stamped ? result : learnt();
      narrowScope(scope, out.view.text); // what its pages see of the file written: the next commit's base, and the review's rows of it
      if (unwritten) {
        const reason = format.refusedReason ?? "markdown";
        rest.texts = [...rest.texts, ...unwritten.texts.map((key) => ({ key, status: "conflict", reason }))];
        rest.units = [...rest.units, ...unwritten.units.map((key) => ({ key, status: "conflict", reason }))];
        log?.(`${slug}: ${unwritten.units.length + unwritten.texts.length} change(s) the file could not take exactly, held on cards (${reason})`);
      }
      // Someone else wrote the file since the page last knew it (`known`: the version its last
      // commit left, or the one it opened on): the page shows their changes once it has nothing
      // left to commit.
      const receipt = { ...rest, foreign: typeof known === "string" && hashOf(base) !== known };
      // `wrote`: whether this commit changed the file (one that changed nothing, all of it already
      // there or refused, wrote no version of its own: the page does not take the file's for one).
      // A natural file it changes nothing in stays as the Agent wrote it. The text the page holds of it is what its
      // pages see of the file from now on (a Markdown file's words the page writes and the file keeps none of).
      if (out.same) {
        format.shows(slug, current, out.view.text);
        keepScanOf(slug, scope, out.view.text);
        return answer({ ok: true, ...receipt, wrote: false, notes: [] });
      }
      const keptBefore = keepVersionTold(slug, current, { kind: "write" }); // as it was: the last one kept, or a write of someone else's no take kept yet
      format.shows(slug, out.file, out.view.text); // what its pages see of the file being written, before its announcement reads it
      // (Its expect refused: someone else wrote the file since it was read, the commit applied again to theirs, its put's ids
      // of a text never written dropped first: writeKept.)
      if (!(await writeKept(slug, out.file, (landed) => (out.splices ? writeUnits(file, current, out, agent === true ? "agent" : "reader", openingSource, landed) : write(file, out.file, { expect: current, landed }, agent === true ? "agent" : "reader"))))) {
        if ((await strictlyRead(file)).encoding) return [422, { ok: false, reason: "encoding", message: NOT_UTF8 }];
        if (attempt === maxMerges) return [409, { ok: false, reason: "busy", message: BUSY }];
        continue;
      }
      keepScanOf(slug, scope, out.view.text); // the text its pages see of the file written (format.shows): the next commit's base
      // As the commit left it: an Agent writing over it right away loses nothing for good. Either not kept, said in the answer's
      // notes (Medium 1 of Astra's review), awaited before it (its receipt holds them: a request sent again written once).
      const keptAfter = keepVersionTold(slug, out.file, { by: agent === true ? "agent" : "reader", kind: "commit" });
      // A review of the Agent's changes: the same commit applied to its baseline, after the answer (their queue),
      // what the file refused left out (`result`: a conflict held on a card stays the reader's to decide).
      // In the request's scope: the file written's view scanned once, by the commit (the job's rows of it), its own scans let go
      // with the job. Queued now (before the announcement of this write takes it: a look after it sees the service's own
      // write), done once the answer is sent (`after`: the turn of the event loop after this returns, its answer on its way):
      // a Markdown baseline's replay is a put of the whole file in the worker and its rows again, some four seconds of 1 MB
      // that the reader waited for before their save was answered (md-agent-save, 2026-12-12). What it ends (the review's
      // state, its pages told) is the same, a moment later; a request that reads the review waits for it in the queue.
      let sent;
      const answered = new Promise((resolve) => (sent = resolve)).then(() => new Promise((resolve) => setImmediate(resolve)));
      noted(slug, reviews.wrote(slug, out.file, (baseline) => {
        let next = 0;
        const rebased = withScans(() => withRefs(refsOf(slug), () => rebaseOnto(baseline, { opening: openingSource, ...request, pageIds, seal, alike: format.alikeWords ?? null, ids: ids ? () => given[next++] ?? (typeof ids === "function" ? ids() : randomBlockId()) : false }, result)));
        return format.retitled && result.title ? format.retitled(rebased, result.title) : rebased; // its properties' title as the file's took it
      }, { scope, after: answered }));
      try {
        // The Agent's natural HTML, now the kit's markup: what the write rewrote of it (a write in place, out.rewrote: the rules
        // of the hunks it spliced; the whole view, every rule).
        const rewrote = out.rewrote ?? changes;
        if (rewrote.length) {
          if (log) log(changeLines(file, rewrote).join("\n"));
          keptRewrite(slug, rewrote);
        }
        // A format of a header (a Gallery document; a Markdown file's title is its own): the title updated said, and <title> not
        // following it where it was another (titleNotes; 5a-I: it said nothing, the D-unit's TITLE_NOTES).
        const notes = [...historyNotes(await keptBefore, await keptAfter), ...(title && format.header ? titleNotes(title) : [])];
        return answer({ ok: true, ...receipt, wrote: true, notes });
      } finally {
        sent();
      }
    }
  }

  // What each document's Markdown put keeps of the units a commit deleted, their source as the file held it, for an
  // undo that puts one back (put.mjs `removed`, stage P2a-2's): one Map a document, each entry kept REMOVED_FOR at most
  // from when a commit's put made it and REMOVED_KEPT of a document at most, the oldest going first (pruned after each
  // put: a delete undone later than that is written from the page's words, as any block made).
  const removedUnits = new Map(); // slug -> { units: Map (put's), made: Map(id -> { entry, at }) }
  const removedOf = (slug) => {
    if (!removedUnits.has(slug)) removedUnits.set(slug, { units: new Map(), made: new Map() });
    return removedUnits.get(slug).units;
  };
  const { kept: removedKept = REMOVED_KEPT, for: removedFor = REMOVED_FOR, now: removedNow = Date.now } = removedLimits;
  const pruneRemoved = (slug, now = removedNow()) => {
    const held = removedUnits.get(slug);
    if (!held) return;
    for (const [id, entry] of held.units) if (held.made.get(id)?.entry !== entry) held.made.set(id, { entry, at: now });
    for (const [id, { at }] of held.made) {
      if (held.units.has(id) && now - at <= removedFor) continue;
      held.made.delete(id);
      held.units.delete(id);
    }
    const oldest = [...held.made].sort((a, b) => a[1].at - b[1].at).map(([id]) => id);
    for (const id of oldest.slice(0, Math.max(0, held.units.size - removedKept))) {
      held.made.delete(id);
      held.units.delete(id);
    }
  };

  // To-dos of report `slug` checked from another page (a card's check, through its folder's runtime:
  // src/server/folder-runtime.mjs setTodos; docs/editor.md "To-dos checked from another
  // page"): `items` ([{ ref, done }], what the page merged of the checks waiting for this document) found in
  // the file as its pages see it (./todos.mjs locateTodos), and those that change it written as one commit
  // through handleCommit, the reader's, as a page's own check is (an attribute op each, the item given an id
  // in passing): kept among the recent versions, merged into an open page as any write it did not make,
  // counted in the record of edits as the reader's. In the queue, once the file is not held (settledRun);
  // an item found where the file holds it is found the same by the commit, which reads it in the same turn.
  // Answers { ok: true, results: [{ ok: true, changed, block } | { ok: false, reason }] } (each item's,
  // in order: `changed` whether it changed what stood before it, `block` the item's id now), or a refusal
  // of them all: 404 missing, 409 busy.
  async function setTodos(slug, items) {
    if (typeof slug !== "string" || !slugPattern.test(slug)) return [404, { ok: false, reason: "missing", message: "找不到这份文档" }];
    if (!Array.isArray(items) || items.length === 0 || items.length > TODO_MOST) return [400, { ok: false, reason: "body" }];
    return settledRun({ slug }, async (body, until) => {
      const { source, held } = await settled(slug);
      if (source === null && !held) return [404, { ok: false, reason: "missing", message: "找不到这份文档" }];
      if (held) return Date.now() < until ? AGAIN : [409, { ok: false, reason: "busy", message: BUSY }];
      const { text } = shown(source, slug, { file: true });
      const spots = locateTodos(slug, source, text, items);
      const { commit, changed } = todoCommit(text, spots);
      const results = spots.map((spot, index) => (spot.reason ? { ok: false, reason: spot.reason } : { ok: true, changed: changed[index], block: spot.unit.blockId ?? null }));
      if (!commit) return [200, { ok: true, results, wrote: false }];
      const version = hashOf(text);
      remember(version, text, slug); // the opening version an item without an id is named in
      const answered = await handleCommit({ slug, opening: version, units: commit.units, touch: commit.touch }, until);
      if (answered === AGAIN) return AGAIN;
      const [status, answer] = answered;
      if (!answer.ok) return [status, answer];
      const statuses = new Map((answer.units ?? []).map((unit) => [unit.key, unit]));
      return [200, {
        ok: true,
        wrote: answer.wrote === true,
        results: results.map((result, index) => {
          if (!result.ok) return result;
          const key = commit.keys.get(spots[index].unit.id);
          if (key === undefined) return result; // it changed nothing in the file (asked back within this write)
          const done = statuses.get(key);
          if (done?.status !== "applied") return { ok: false, reason: done?.reason === "ambiguous" ? "ambiguous" : "changed" };
          return { ...result, block: answer.ids?.[key] ?? result.block };
        }),
      }];
    });
  }

  // A change of the front matter's property table (POST /__gallery/md/properties of a local folder, stage P2d:
  // docs/folders.md "The properties"), no commit of blocks: the format's `properties` on the file as it is now (one
  // whose front matter is not the one the page saw: refused, 409 changed, its card the page's), written as a commit's
  // write is (the file as it was and as it is now kept among its versions, the store's expect, tried again when the
  // file changed meanwhile), the service's own write (its pages told at once). A format with none answers 400.
  async function handleProperties(body, until) {
    const { slug } = body;
    if (typeof slug !== "string" || !slugPattern.test(slug) || typeof format.properties !== "function") return [400, { ok: false, reason: "body" }];
    for (let attempt = 1; ; attempt++) {
      const { source: current, held } = await settled(slug);
      if (current === null && !held) return [404, { ok: false, reason: "missing" }];
      if (held) return Date.now() < until ? AGAIN : [409, { ok: false, reason: "busy", message: BUSY }];
      keepTaken(slug, current);
      const out = await format.properties(current, slug, body);
      if (out.refused) return [409, { ok: false, reason: out.refused }];
      if (out.same) return [200, { ok: true, wrote: false, version: hashOf(shown(current, slug).text), ...out.answer }];
      const keptBefore = keepVersionTold(slug, current, { kind: "write" });
      if (!(await writeKept(slug, out.file, (landed) => write(sourceOf(slug), out.file, { expect: current, landed }, "reader")))) {
        if (attempt === maxMerges) return [409, { ok: false, reason: "busy", message: BUSY }];
        continue;
      }
      const keptAfter = keepVersionTold(slug, out.file, { by: "reader", kind: "commit" });
      // The reader's property is no change of someone else's: the review's baseline takes the same change of its front
      // matter, three ways (stage P2f: what the change changed of the file's front matter put on the baseline's, which
      // someone else may have changed elsewhere; their lines touched, the baseline as it was). Awaited, so that a page
      // under review is answered the baseline's front matter as it is now (`baseline`: its model, null for none), which
      // its property table marks what someone else changed by, never the reader's own change.
      let baseline;
      const job = reviews.wrote(slug, out.file, { file: (base) => format.review?.properties?.(base, out.front ? { from: out.front.before, to: out.front.after } : null) ?? null, seen: (base, ids) => { baseline = format.review?.frontOf?.(base, ids, slug) ?? null; } });
      noted(slug, job);
      await job.catch(() => {});
      const notes = historyNotes(await keptBefore, await keptAfter);
      return [200, { ok: true, wrote: true, version: hashOf(shown(out.file, slug).text), ...out.answer, ...(baseline !== undefined ? { baseline } : {}), ...(notes.length ? { notes } : {}) }];
    }
  }

  // A change of the reader's that is no commit of a page, made by the server for them (stage P4b: a local folder's links
  // written again as the file they name was renamed, docs/folders.md "Files and folders"), for a caller already in the
  // queue: `change(text)` gives { file, splices } (the new text and the splices that made it of `text`: put.mjs keeps its
  // blocks' ids by them, formats.mjs resplice) or null for none. The file not held (waited for a while, else "busy"), its
  // versions before and after kept (the reader's, `kind`), written through `expect`, its review's baseline taking the same
  // change (the reader's words never someone else's), its pages told as for any write of the service's own. Resolves to
  // { ok, wrote, before, after } (written: the text it changed and the text it wrote, which stage P6's 撤销 of a move puts
  // back byte for byte) or { ok: false, reason }. `review(baseline)`: the change its review's baseline takes, when that is
  // not `change` (stage P6's 撤销: the file put back as it was, the baseline by the links alone). `by`: whose it is, the
  // reader's but for a command's (gallery set: "agent", 5a-I), which its version and the record of edits say (writerOf).
  // `base` (B3: a Markdown's source view, kind "source"): the hash of the text the change was made of (the first 16 hex of the
  // SHA-256 of its UTF-8, the source page's `sse`): another text read as the file refused, "changed" (its page's conflict card),
  // nothing written. A write of kind "source" leaves no scan kept of the text its pages saw before (N1's: none of theirs now), and
  // its pages are told it was one (wroteAs: their undo forgotten, Q13).
  async function rewriteFile(slug, change, { kind = "links", review = change, by = "reader", base = null } = {}) {
    if (!documents.valid(slug)) return { ok: false, reason: "missing" };
    for (let attempt = 1; ; attempt++) {
      const { source: current, held } = await whenTaken(slug, Date.now() + 3000);
      if (current === null && !held) return { ok: false, reason: "missing" };
      if (held) return { ok: false, reason: "busy" };
      keepTaken(slug, current);
      noted(slug, reviews.look(slug, current)); // a write no announcement told yet (a command with no server): the Agent's still, under review (5a-I), as renameReport takes it
      if (base !== null && createHash("sha256").update(current).digest("hex").slice(0, 16) !== base) return { ok: false, reason: "changed" };
      const out = change(current);
      if (!out || out.file === current) return { ok: true, wrote: false };
      await format.resplice?.(current, out.file, out.splices ?? [], slug);
      const keptBefore = keepVersionTold(slug, current, { kind: "write" });
      if (!(await writeKept(slug, out.file, (landed) => write(sourceOf(slug), out.file, { expect: current, landed }, by)))) {
        if (attempt >= maxMerges) return { ok: false, reason: "busy" };
        continue;
      }
      const writer = writers.get(slug);
      if (writer?.hash === hashOf(out.file)) writer.kind = kind;
      if (kind === "source") forgetLastScan(scanKey(slug));
      const keptAfter = keepVersionTold(slug, out.file, { by, kind });
      noted(slug, reviews.wrote(slug, out.file, { file: (baseline) => review(baseline) }));
      const notes = historyNotes(await keptBefore, await keptAfter);
      return { ok: true, wrote: true, before: current, after: out.file, ...(notes.length ? { notes } : {}) };
    }
  }

  // A commit sent again (its `request`, the id the page gave it) whose answer is kept: that answer
  // (`again`), or a refusal when it carries other contents; null when none is kept. Asked before the
  // commit waits for a held file too: the answer is the file's no more.
  async function keptAnswer({ slug, opening, texts = [], units = [], touch = [], request: id = null }) {
    if (typeof slug !== "string" || !slugPattern.test(slug) || typeof id !== "string" || !REQUEST_ID.test(id) || ![texts, units, touch].every(Array.isArray)) return null;
    const kept = await mount.answered(slug, id, hashOf(JSON.stringify([opening ?? null, texts, units, touch])), receiptDirectory(slug));
    if (!kept) return null;
    return kept.again ? [200, kept.again] : [409, kept.refused];
  }

  // The reader's saved blocks a write took out with no card raised (the revert check's `replaced`: taken for the writer's
  // replacement; and its `seen`: taken out by a write that saw them), by document, with the review they came in (its
  // `since`): what the bar of the Agent's changes says of what it deleted, 删掉的里有 N 块是你刚写的 (the review's read,
  // `mine`: docs/editor.md "Agent's changes"; the feedback of 2026-11-17, 4b of the UI backlog).
  // Only said: which write raises a card is the revert check's, as before. In memory: a restart forgets them, and the bar
  // does not say it then. Gone with 确认 and 撤回 (kept with its 撤销), and with their review: a new one is another.
  const mine = new Map(); // slug -> { since, ids: Set }
  async function markMine(slug, source, ids) {
    // The write asked of under review first (its announcement may not have told it yet), as a commit takes it. No page is
    // told here (noted): the one asking reads the review as it takes the write in. (Told, agentReplacesNewBlock's third case
    // was shown anew only after 15 s: the burst that write was one of, not the telling; docs/editor.md "Agent's changes".)
    keepTaken(slug, source);
    await reviews.look(slug, source);
    const stamp = await reviews.stamp(slug);
    if (!stamp) return; // nothing under review (a new document's starter filled): no bar to say it
    const since = stamp.slice(0, stamp.lastIndexOf("|"));
    const kept = mine.get(slug);
    const marked = kept?.since === since ? kept.ids : new Set();
    for (const id of ids) marked.add(id);
    mine.set(slug, { since, ids: marked });
  }
  // Those of `slug` taken away (确认, 撤回, the reader's restore of a version): what was kept, for 撤销 to put back.
  const mineGone = (slug) => {
    const kept = mine.get(slug) ?? null;
    mine.delete(slug);
    return kept;
  };

  // Before the page shows someone else's write: which of the texts it committed that write put
  // back as they were (revertedTexts), which blocks it made or moved (revertedUnits: one it replaced is
  // its own change, where it put back nothing else) and which parts its components wrote (revertedParts),
  // answered together (revertCheck), for the reader to decide. Never asked of a file half written
  // (a block of the change not written yet is no block taken out): the question waits for it as a
  // commit does, and is answered busy after that. The reader's blocks it took out with no card raised
  // (`replaced`, `seen`) are kept for the review's bar (markMine).
  async function handleReverted(body, until) {
    const { slug, opening, knew = null, texts = [], units = [], instances = [], pageIds = null, taken = [] } = body;
    if (typeof slug !== "string" || !slugPattern.test(slug) || !Array.isArray(texts) || !Array.isArray(units) || !Array.isArray(instances)) return [400, { ok: false, reason: "body" }];
    const { source, held } = await settled(slug);
    if (held) return Date.now() < until ? AGAIN : [409, { ok: false, reason: "busy", message: BUSY }];
    // One scope of scans for the request (source/blocks.mjs withScans): the check commits on the file's view and asks it again
    // part by part, five scans of one text (md-agent-save, 2026-12-12), taken from what is kept of the view its pages see.
    const scope = scanScope();
    const report = await read(slug, source, { scope }); // as the page sees it
    if (report === null) return [404, { ok: false, reason: "missing" }];
    const { text: current, version } = report;
    const openingSource = typeof opening === "string" && versionPattern.test(opening) ? await recall(opening, slug) : null;
    // The version the page last knew each block it made or moved in (a unit's `knew`, autosave.mjs `keptWith`: the newest a check
    // of its answered about that held the block, kept here as it is answered; else the request's `knew`), where the block stood:
    // a page held by a card shows an older one (revertedUnits `knew`). KNEW_MOST versions at most; each used kept again, the
    // ones used last staying (remember: its snapshot's time touched), so that the writes a standing card sees go by keep it.
    // Not kept (a restart's memory, more than its snapshots since): where the page has them, as before.
    const knewOf = (entry) => (typeof entry?.knew === "string" ? entry.knew : knew);
    const knewTexts = new Map(); // version -> its text
    for (const each of new Set(units.map(knewOf))) {
      if (knewTexts.size >= KNEW_MOST) break;
      if (typeof each !== "string" || !versionPattern.test(each) || each === version) continue;
      const text = await recall(each, slug);
      if (text === null) continue;
      knewTexts.set(each, text);
      remember(each, text, slug);
    }
    const knewSource = knewTexts.size > 0 ? (entry) => knewTexts.get(knewOf(entry)) ?? null : null;
    // A format whose block ids no one else writing the file sees (a Markdown document's shadow ids, matched again to every
    // write: formats.mjs) says nothing by an id being there of what that writer saw (revertedUnits `externalSeesIds`); and a
    // text the page committed is the same as one the file holds as the format holds texts (`alikeWords`: Markdown keeps no
    // space at a text block's edges), so that one put back is found though the page wrote it with such a space.
    const check = withScans(() => withRefs(textRefs(slug), () => revertCheck({ current, opening: openingSource, texts, units, instances, pageIds, taken: Array.isArray(taken) ? taken : [], externalSeesIds: format.externalSeesIds !== false, alike: format.alikeWords, knew: knewSource })), scope);
    remember(version, current, slug); // the version answered about, which the page's next check may say it last knew
    const seen = new Set(check.units.filter((entry) => entry.seen).map((entry) => entry.key));
    const ids = [...check.replaced, ...units.filter((entry) => seen.has(entry?.key) && typeof entry.id === "string" && entry.from === undefined).map((entry) => entry.id)];
    // The review not kept (its folder unwritable, the disk full): the bar's line not said, the check answered all the same,
    // as every other caller of the review does (`noted`); a 500 here held the page's pulls back for as long as it lasted.
    if (ids.length > 0) await markMine(slug, source, ids).catch((error) => log?.(`${slug}: the blocks you wrote among those removed not kept (${error.message})`));
    return [200, { ok: true, version, ...check }];
  }

  // The Agent's changes under review (POST /__gallery/edit/changes, docs/editor.md "Agent's changes"),
  // what the page asks besides `read` (changesAction), in the queue commits run in, never of a file
  // half written: `accept` (确认) ends the review its `stamp` names, refused when a write of the
  // Agent's grew it since; `revert` (撤回) writes its baseline as the file (the Agent's changes gone,
  // the reader's own commits kept, as they were applied to it), and keeps what it wrote over for UNDO_FOR (`undo`: an id); `undo` (撤销) writes that
  // back and the review with it, while the file is still what the revert wrote. Each tells the report's
  // pages (onChanges). `agent`: gallery revert's (src/cli/revert.mjs), the version it leaves the Agent's,
  // and the revert answers the blocks it took back too (`blocks`: changedBlocks of the baseline and the
  // file, the Agent's changes) and the version it kept of what it wrote over (`kept`).
  const UNDO_FOR = 10 * 60 * 1000;
  const undos = new Map(); // id -> { slug, before, after, saved, at, kind ("revert" | "restore") }
  const pruneUndos = () => { for (const [id, entry] of undos) if (Date.now() - entry.at > UNDO_FOR) undos.delete(id); };
  // The version a page is told of `text` written as the file (read()'s: the format's view of the file, the ids it needs kept
  // kept), which the answer of a write of the service's own says, so that the page that asked for it takes the announcement
  // for that write (a Markdown document's view of a text as the file differs from its view as any text: the ids it was given).
  const fileVersion = async (slug, text) => (await read(slug, text).catch(() => null))?.version ?? hashOf(shown(text, slug).text);
  // 撤销 of a revert or a restore (`id`, what it answered), while the file is `current`, still what that
  // wrote: what it wrote over written back, and the review of the Agent's changes as it was then.
  async function undoWrite(slug, id, current, by) {
    pruneUndos();
    const entry = typeof id === "string" ? undos.get(id) : null;
    if (!entry || entry.slug !== slug) return [404, { ok: false, reason: "gone", message: "撤销已经过期" }];
    if (current !== entry.after) return [409, { ok: false, reason: "moved-on", message: entry.kind === "restore" ? "恢复之后文档又改过了，没法撤销" : "撤回之后文档又改过了，没法撤销" }];
    const keptBefore = keepVersionTold(slug, current, { kind: "write" });
    if (!(await write(sourceOf(slug), entry.before, { expect: current }, by))) return [409, { ok: false, reason: "busy", message: BUSY }];
    const keptAfter = keepVersionTold(slug, entry.before, { by, kind: "undo" });
    undos.delete(id);
    await reviews.restore(slug, entry.saved);
    await reviews.wrote(slug, entry.before);
    if (entry.mine) mine.set(slug, entry.mine);
    onChanges(slug);
    return [200, { ok: true, version: await fileVersion(slug, entry.before), ...told(historyNotes(await keptBefore, await keptAfter)) }];
  }
  async function handleChanges(body, until) {
    const { slug, action, stamp = null, undo = null, agent = false } = body;
    if (typeof slug !== "string" || !slugPattern.test(slug) || !["accept", "revert", "undo"].includes(action)) return [400, { ok: false, reason: "body" }];
    const by = agent === true ? "agent" : "reader";
    // A format with no review of its own reverts nothing (a local folder's Markdown has one since stage P3b: its baseline the
    // .md's own text, which a revert writes).
    if (!format.revert && action !== "accept") return [409, { ok: false, reason: "format", message: "这种文档还不能撤回外部修改" }];
    const file = sourceOf(slug);
    const { source: current, held } = await settled(slug);
    if (current === null && !held) return [404, { ok: false, reason: "missing" }];
    if (held) return Date.now() < until ? AGAIN : [409, { ok: false, reason: "busy", message: BUSY }];
    if (action === "undo") return undoWrite(slug, undo, current, by);
    keepTaken(slug, current);
    await reviews.look(slug, current); // a write the announcement has not told yet grows the review first
    const kept = await reviews.snapshot(slug);
    const now = kept?.state?.base ? `${kept.state.since}|${kept.state.writes}` : null;
    if (now === null) return [200, { ok: true, none: true }]; // nothing under review (kept or reverted elsewhere)
    if (now !== stamp) return [409, { ok: false, reason: "changed", message: format.outside ? "文件刚刚又在外部改过，再看一眼" : "Agent 刚刚又改了文档，再看一眼" }];
    if (action === "accept") {
      await reviews.clear(slug);
      mineGone(slug);
      onChanges(slug);
      return [200, { ok: true }];
    }
    // A reader's edit the baseline did not take (changes.mjs `untaken`): writing it would take that edit out too, never done
    // without a word (the first review's mid 2: refused, the reader to undo the Agent's change by hand or keep it).
    if (kept.state.untaken) return [409, { ok: false, reason: "untaken", message: "没法只撤回外部修改：这期间你的修改没能合进用来比较的原稿，撤回会把你的修改也一起拿掉。请保留，或在页面上手动改回" }];
    // Its own identity kept (a Gallery document's Native ID and declaration a baseline of before them lacks: format.carry).
    const base = format.carry ? format.carry(current, kept.base) : kept.base;
    const keptBefore = keepVersionTold(slug, current, { kind: "write" });
    const before = keptBefore.then((told) => told?.id ?? null);
    if (!(await write(file, base, { expect: current }, by))) return [409, refusedAs(current) ?? { ok: false, reason: "busy", message: BUSY }];
    const keptAfter = keepVersionTold(slug, base, { by, kind: "revert" });
    const id = randomBytes(8).toString("hex");
    undos.set(id, { slug, before: current, after: base, saved: kept, at: Date.now(), kind: "revert", mine: mineGone(slug) });
    await reviews.clear(slug);
    await reviews.wrote(slug, base);
    onChanges(slug);
    const taken = agent === true ? blocksOf(slug, base, current, TAKEN_MOST) : null;
    return [200, { ok: true, version: await fileVersion(slug, base), undo: id, ...told(historyNotes(await keptBefore, await keptAfter)), ...(agent === true ? { kept: await before, ...taken } : {}) }];
  }
  // What `now` changed of `then` (two texts of a report's file), as pages see them, a block each
  // (changedBlocks): { counts, blocks } (blocks MOST at most, `more` saying how many more), or no
  // change of a block ({ counts: 0 each, blocks: [] }: ids, white space, the kit's writing); `file` beside them
  // (editor/source/lines.mjs fileFacts: the byte order mark, the line endings, the newline at the end), only where it
  // changed, so a version whose blocks did not (an external write of only CRLF or a BOM) is never said no different
  // (历史版本, MF-6 of the multi-format stages): cheap beside changedBlocks' own read of both
  // texts, one more pass over each, no line-by-line diff.
  const SUMMARY_MOST = 8; // the blocks a version of the list names (the workbench and gallery history say how many more)
  const TAKEN_MOST = 40; // and a revert or a restore of the Agent's says
  const summaries = new Map(); // "<hash> <hash>" -> what blocksOf said, the last few
  function blocksOf(slug, then, now, most = Infinity) {
    const key = `${slug} ${hashOf(then)} ${hashOf(now)} ${most}`;
    if (summaries.has(key)) return summaries.get(key);
    let found = null;
    try {
      found = changedBlocks(shown(then, slug).text, shown(now, slug).text);
    } catch (error) {
      log?.(`history: a version not compared (${error.message})`);
    }
    // Each block with what the editor calls its kind (文本, 标题, 列表项…: the workbench says it in the UI's language).
    const named = (block) => ({ ...block, name: block.title ? "标题" : KIND_NAMES[block.kind] ?? HOST_NAMES[block.kind] ?? "块" });
    const said = found
      ? { counts: found.counts, blocks: found.blocks.slice(0, most).map(named), ...(found.blocks.length > most ? { more: found.blocks.length - most } : {}) }
      : { counts: { added: 0, changed: 0, removed: 0 }, blocks: [] };
    const file = fileFacts(then, now);
    if (file.bom || file.eol || file.finalNewline) said.file = file;
    summaries.set(key, said);
    while (summaries.size > 200) summaries.delete(summaries.keys().next().value);
    return said;
  }

  // ---------- recent versions (历史版本, gallery history: docs/editor.md "Recent versions") ----------
  // The versions kept of report `slug` (history.mjs), oldest first, each with its text; the file as it
  // is now taken first (a write of someone else's no take kept yet is a version of its own).
  async function versionsOf(slug) {
    const { source } = await settled(slug);
    if (source !== null) keepTaken(slug, source);
    await disk;
    const history = stateOf(slug)?.history;
    return { source, versions: history ? await listVersionsIn(history, { text: true }) : [] };
  }
  // `versions`: { ok, current (the file's version now), versions: [{ id, time, version, by, kind, from?,
  // current (the newest, when the file holds it now: an older one of the same text is not), counts,
  // blocks, more? (what it changed of the one before it, its blocks each with `name`, what the
  // editor calls its kind; null for the first), file? (blocksOf's: the byte order mark, the line endings, the newline
  // at the end, only where it changed — never no different when only this changed), view (the address of its page: viewAddress) }], later }, the
  // newest first. What each changed is worked out once (blocksOf) and kept beside the versions
  // (history.mjs summaries.json), the newest first, for LIST_BUDGET at most unless `all` (gallery history):
  // the rest have no counts (`later`: how many), which the list asked again works out next (历史版本 asks
  // until none is left), so a document of many versions, or a long one, opens its list at once. `show`: one of
  // them as its words read ({ ok, id, time, by, kind, rows, more }: textRows). Outside the queue: nothing is
  // written but the take of the file and the summaries.
  async function listHistory(slug, { all = false } = {}) {
    const { source } = await settled(slug);
    if (source === null) return [404, { ok: false, reason: "missing", message: "找不到这份文档" }];
    keepTaken(slug, source);
    await disk;
    const directory = stateOf(slug)?.history ?? null;
    const versions = directory ? await listVersionsIn(directory) : [];
    const current = hashOf(source);
    const kept = directory ? await readSummariesIn(directory) : new Map();
    const texts = new Map(); // id -> its text (null: none reads), read as needed
    const textOf = async ({ id }) => {
      if (!texts.has(id)) texts.set(id, await readVersionIn(directory, id));
      return texts.get(id);
    };
    const said = [];
    const pairs = new Set();
    const started = Date.now();
    let worked = false;
    let later = 0;
    for (let at = versions.length - 1; at >= 1; at--) {
      const pair = `${versions[at - 1].version} ${versions[at].version}`;
      pairs.add(pair);
      if (kept.has(pair)) said[at] = kept.get(pair);
      else if (!all && worked && Date.now() - started >= listBudget) later += 1; // one at least each time: the list asked again gets on
      else {
        const [then, now] = [await textOf(versions[at - 1]), await textOf(versions[at])];
        if (then === null || now === null) continue; // a file that does not read: no counts, nothing kept
        said[at] = blocksOf(slug, then, now, SUMMARY_MOST);
        kept.set(pair, said[at]);
        worked = true;
      }
    }
    if (worked || [...kept.keys()].some((pair) => !pairs.has(pair))) disk = disk.then(() => keepSummariesIn(directory, kept, pairs)).catch(() => {});
    const listed = versions.map((version, at) => ({
      ...version,
      current: at === versions.length - 1 && version.version === current,
      ...(at === 0 ? { counts: null, blocks: [] } : said[at] ?? { blocks: [] }),
      view: viewAddress(slug, version.id),
    }));
    return [200, { ok: true, current, versions: listed.reverse(), later }];
  }
  // A version's page (历史版本's view of it: the preview server's /generated/<slug>.html?present&version=<id>&key=<key>,
  // ../server/routes.mjs): its address carries a key of the token's (an HMAC of the document and the
  // version), for a frame's request carries no token. The list's answer, asked with the token, the Host and
  // the Origin, is where an address comes from; a page of another site guesses none. A key opens that one
  // version alone, and its page writes nothing.
  const viewKey = (slug, id) => createHmac("sha256", token).update(`view\n${slug}\n${id}`).digest("hex").slice(0, 32);
  const viewAddress = (slug, id) => `${base}/generated/${slug}.html?present&version=${encodeURIComponent(id)}&key=${viewKey(slug, id)}`;
  /**
   * The version `id` of report `slug` whose page `key` opens (viewKey): { source (the version's text), text
   * (as its pages see it: read's text, made the same way), marked (that text with what it changed of the version
   * kept before it marked in it, source/changes.mjs markedVersion, for the page to draw: { text, counts }; null for
   * the first, or no block changed) }, or null: a key that is not its, an id that names no version, none kept.
   * Nothing is read but that version's file and the one before it.
   */
  async function versionShown(slug, id, key) {
    if (!states || typeof slug !== "string" || !slugPattern.test(slug) || typeof id !== "string" || typeof key !== "string" || !stateOf(slug)) return null;
    const wanted = Buffer.from(viewKey(slug, id));
    const given = Buffer.from(key);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
    const directory = stateOf(slug).history;
    const source = await readVersionIn(directory, id);
    if (source === null) return null;
    const view = (text) => viewText(slug, text); // shown as written where that does not read, as a version's words are
    const text = view(source);
    let marked = null;
    const listed = await listVersionsIn(directory);
    const at = listed.findIndex((version) => version.id === id);
    const before = at > 0 ? await readVersionIn(directory, listed[at - 1].id) : null;
    if (before !== null) {
      try {
        marked = markedVersion(view(before), text);
      } catch (error) {
        log?.(`history: a version not marked (${error.message})`);
      }
    }
    return { source, text, marked };
  }
  async function showVersion(slug, ref) {
    const { source, versions } = await versionsOf(slug);
    if (source === null) return [404, { ok: false, reason: "missing", message: "找不到这份文档" }];
    const named = versionNamed(versions, ref);
    if (named.refused) return [404, { ok: false, reason: named.refused === "ambiguous" ? "ambiguous" : "version", message: "找不到这个版本", ...(named.candidates ? { candidates: named.candidates } : {}) }];
    const { text, ...version } = named.version;
    let rows = { rows: [], more: 0 };
    try { rows = textRows(shown(text, slug).text); } catch {}
    return [200, { ok: true, ...version, current: version.version === hashOf(source), ...rows }];
  }
  // `changes` (gallery history --changes: what 历史版本 marks on a version's page): what the version `version`
  // names changed of the one kept before it, every block with its words (source/changes.mjs blockChanges):
  // { ok, id, time, version, by, kind, from?, current, previous (the id of the one before it, null for the
  // first), counts (null for the first), blocks }. Outside the queue: nothing is written but the take of the file.
  async function versionChanges(slug, ref) {
    const { source } = await settled(slug);
    if (source === null) return [404, { ok: false, reason: "missing", message: "找不到这份文档" }];
    keepTaken(slug, source);
    await disk;
    const directory = stateOf(slug)?.history ?? null;
    const versions = directory ? await listVersionsIn(directory) : [];
    const named = versionNamed(versions, ref);
    if (named.refused) return [404, { ok: false, reason: named.refused === "ambiguous" ? "ambiguous" : "version", message: "找不到这个版本", ...(named.candidates ? { candidates: named.candidates } : {}) }];
    const at = versions.indexOf(named.version);
    const said = { ok: true, ...named.version, current: at === versions.length - 1 && named.version.version === hashOf(source), previous: at > 0 ? versions[at - 1].id : null };
    if (at === 0) return [200, { ...said, counts: null, blocks: [] }];
    const [then, now] = await Promise.all([readVersionIn(directory, versions[at - 1].id), readVersionIn(directory, named.version.id)]);
    if (then === null || now === null) return [404, { ok: false, reason: "version", message: "找不到这个版本" }];
    const view = (text) => viewText(slug, text);
    let found = null;
    try {
      found = blockChanges(view(then), view(now));
    } catch (error) {
      log?.(`history: a version not compared (${error.message})`);
    }
    return [200, { ...said, ...(found ?? { counts: { added: 0, changed: 0, removed: 0 }, blocks: [] }) }];
  }
  // `restore` (in the queue, never of a file half written): the version `version` names written as the
  // file (the file as it was kept among the versions first, `expect`ing it), as a revert's; answered { ok, version (as pages see it), undo (an id, for
  // UNDO_FOR), kept (the version that holds what it wrote over), restored (the version restored),
  // made (the version it made) }, or { ok, same: true } when the file says it already. The reader's (the
  // workbench's 历史版本) ends the review of the Agent's changes, the reader having said what the
  // document is; the Agent's (`agent`: gallery history --restore) is a write of the Agent's, under review
  // as one is. `undo`: 撤销 of a restore (undoWrite). Each tells the report's pages (onChanges); the
  // write is the service's own, which its pages show at once (a page that asked for it: autosave showOwn).
  async function handleHistory(body, until) {
    const { slug, action, version: ref, undo = null, agent = false } = body;
    const by = agent === true ? "agent" : "reader";
    const file = sourceOf(slug);
    const { source: current, held } = await settled(slug);
    if (current === null && !held) return [404, { ok: false, reason: "missing", message: "找不到这份文档" }];
    if (held) return Date.now() < until ? AGAIN : [409, { ok: false, reason: "busy", message: BUSY }];
    if (action === "undo") return undoWrite(slug, undo, current, by);
    keepTaken(slug, current);
    await disk;
    const history = stateOf(slug)?.history;
    const versions = history ? await listVersionsIn(history, { text: true }) : [];
    const named = versionNamed(versions, ref);
    if (named.refused) return [404, { ok: false, reason: named.refused === "ambiguous" ? "ambiguous" : "version", message: "找不到这个版本", ...(named.candidates ? { candidates: named.candidates } : {}) }];
    const { id: restored, time: restoredAt } = named.version;
    // Its own identity kept (a version from before its Native ID was given: format.carry, the reviews' identity group).
    const text = format.carry ? format.carry(current, named.version.text) : named.version.text;
    if (text === current) return [200, { ok: true, same: true, restored, restoredAt }];
    await reviews.look(slug, current); // a write the announcement has not told yet is the Agent's still
    const saved = await reviews.snapshot(slug);
    const keptBefore = keepVersionTold(slug, current, { kind: "write" });
    if (!(await write(file, text, { expect: current }, by))) return [409, refusedAs(current) ?? { ok: false, reason: "busy", message: BUSY }];
    const keptAfter = keepVersionTold(slug, text, { by, kind: "restore", from: restored });
    const kept = keptBefore.then((told) => told?.id ?? null);
    const made = keptAfter.then((told) => told?.id ?? null);
    const id = randomBytes(8).toString("hex");
    undos.set(id, { slug, before: current, after: text, saved, at: Date.now(), kind: "restore", mine: by === "reader" ? mineGone(slug) : null });
    if (by === "reader") {
      await reviews.clear(slug);
      await reviews.wrote(slug, text);
    } else await reviews.look(slug, text);
    onChanges(slug);
    // The Agent's: what of the file it took back, block by block, as gallery revert's (the blocks the file had that the version has not: added).
    return [200, { ok: true, version: await fileVersion(slug, text), undo: id, kept: await kept, restored, restoredAt, made: await made, ...told(historyNotes(await keptBefore, await keptAfter)), ...(by === "agent" ? blocksOf(slug, text, current, TAKEN_MOST) : {}) }];
  }
  /**
   * What the history asks (POST /__gallery/edit/history, and gallery history without a server): { slug,
   * action: "versions" | "show" | "changes" | "restore" | "undo", version?, undo?, agent?, all? (versions: what every one changed, no LIST_BUDGET) }. [status, answer].
   */
  async function historyAction(body) {
    const { slug, action } = body ?? {};
    if (typeof slug !== "string" || !slugPattern.test(slug) || !["versions", "show", "changes", "restore", "undo"].includes(action)) return [400, { ok: false, reason: "body" }];
    if (action === "versions") return listHistory(slug, { all: body.all === true });
    if (action === "show") return showVersion(slug, body.version);
    if (action === "changes") return versionChanges(slug, body.version);
    // A restore or its undo sent with an id (`request`): answered from its receipt when sent again (the DocumentService's,
    // 1c), refused with other contents; in the file's queue, as the restore.
    const id = typeof body.request === "string" && REQUEST_ID.test(body.request) ? body.request : null;
    if (!id) return settledRun(body, handleHistory);
    const digest = hashOf(JSON.stringify([action, body.version ?? null, body.undo ?? null, body.agent === true]));
    return settledRun(body, async (asked, until) => {
      const kept = await mount.answered(slug, id, digest, receiptDirectory(slug));
      if (kept) return kept.again ? [200, kept.again] : [409, kept.refused];
      const result = await handleHistory(asked, until);
      if (result !== AGAIN && result[0] === 200 && result[1]?.ok) keepReceipt(slug, id, digest, result[1]);
      return result;
    });
  }
  /** What the review of the Agent's changes is asked (POST /__gallery/edit/changes's body, and gallery revert without a server): [status, answer]. */
  async function changesAction(body) {
    // `lines`: the file's lines of the baseline and of the file now (a format whose file is not its view: what changed
    // that shows nowhere on the page, the bar's 查看), outside the queue, as `read`.
    if (body?.action === "lines") {
      if (typeof body.slug !== "string" || !slugPattern.test(body.slug)) return [400, { ok: false, reason: "body" }];
      const report = await readTaken(body.slug, { wait: 0 });
      if (report === null) return [404, { ok: false, reason: "missing" }];
      const lines = await reviews.lines(body.slug, report.source);
      return [200, lines ? { ok: true, ...lines } : { ok: true, none: true }];
    }
    if (body?.action !== "read") return settledRun(body ?? {}, handleChanges);
    if (typeof body.slug !== "string" || !slugPattern.test(body.slug)) return [400, { ok: false, reason: "body" }];
    // One scope of scans for the read and its review (changes.mjs read: the baseline's rows and the file's, its hidden changes'
    // facts and rows of the same two views, md-agent-save).
    const scope = scanScope();
    const report = await readTaken(body.slug, { wait: 0, scope });
    if (report === null) return [404, { ok: false, reason: "missing" }];
    keepSeen(body.slug, report.source);
    const marked = mine.get(body.slug) ?? null;
    const review = await reviews.read(body.slug, report.source, marked, { scope });
    if (marked && (!review.pending || review.since !== marked.since) && mine.get(body.slug) === marked) mine.delete(body.slug); // their review over
    return [200, { ok: true, ...review, ...(review.pending ? { before: beforeAddress(body.slug, review) } : {}) }];
  }
  // The page of a document under review as it was before the Agent's changes (its +N switch off: editor/page/changes/
  // before.mjs; the preview server's /generated/<slug>.html?present&review=<key>&at=<stamp.version>, ../server/routes.mjs),
  // its address in the review's `read` answer: a key of the token's for that document (a frame's request carries no
  // token, as a recent version's: viewKey), and `at` the review and the file it was read of, so that the page loads it
  // again when either changed. What it opens is the review now, whatever `at` says (reviewShown).
  const reviewKey = (slug) => createHmac("sha256", token).update(`review\n${slug}`).digest("hex").slice(0, 32);
  const beforeAddress = (slug, review) => `${base}/generated/${slug}.html?present&review=${reviewKey(slug)}&at=${encodeURIComponent(`${review.stamp}.${review.version}`)}`;
  /**
   * The baseline of report `slug`'s review now, as its pages see it, whose page `key` opens (reviewKey), with what the
   * Agent took out of it marked against the file as the preview takes it (source/changes.mjs markedBefore, for the page
   * to draw: { text }), or null: a key that is not its, nothing under review. Nothing is written.
   */
  async function reviewShown(slug, key) {
    if (typeof slug !== "string" || !slugPattern.test(slug) || typeof key !== "string") return null;
    const wanted = Buffer.from(reviewKey(slug));
    const given = Buffer.from(key);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
    const report = await readTaken(slug, { wait: 0 });
    if (report === null) return null;
    const kept = await reviews.snapshot(slug);
    if (!kept?.state?.base || typeof kept.base !== "string") return null;
    // As its pages saw it (a format whose file is not its view: the baseline's file drawn with its own ids).
    let base = kept.base;
    try {
      base = reviews.baseText(slug, kept) ?? kept.base;
      return markedBefore(base, report.text);
    } catch (error) {
      log?.(`changes: ${slug}: the baseline not marked (${error.message})`);
      return { text: base };
    }
  }
  // The title changed on its page: the notes are the reader's (the page shows them joined, each in the UI's language,
  // editor.mjs committed): the title updated, and <title> (the page's name when it is opened on its own or exported) not
  // following it (`synced` false: it was another before).
  function titleNotes({ synced }) {
    return ["标题已更新", ...(synced ? [] : ["单独打开或导出时的页面名称原本就和标题不同，没有跟着改"])];
  }
  // Rename a report as the page's title edit does (a save of its title block): the h1, and <title> where it holds the old
  // title. For a caller already in the queue.
  // Why a whole write of `text`'s file was refused, where it was for its format (the recheck's low 8: a file no longer a Gallery
  // document, said so, never "the file keeps changing"), or null.
  const refusedAs = (text) => (format.accepts && typeof text === "string" && !format.accepts(text) ? { ok: false, reason: "format", message: NOT_GALLERY } : null);
  // A document's file read as no other than UTF-8 (the reviews' F1 mid 2): { text } or { missing } or { encoding } (bytes that
  // read as none: never written, a lossy reading would write U+FFFD over them).
  async function strictlyRead(file) {
    const bytes = await fs.readFile(file).catch(() => null);
    if (bytes === null) return { missing: true };
    try {
      return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) };
    } catch {
      return { encoding: true };
    }
  }
  // `text` (an edit made on the view `before` of `written`) as the file: written back in place by the format (its put), the
  // rest of the file as it is; null where it cannot be (refused).
  async function putBack(written, before, text, slug) {
    if (text === before.text) return written;
    const tests = refsOf(slug);
    const out = await withRefs(tests, () => format.put(written, before, text, slug, { removed: removedOf(slug), step: (run) => withRefs(tests, run) }));
    return out.refused ? null : out.file;
  }

  // `by`: whose renaming it is, the reader's but for a command's (gallery set --title: "agent", 5a-I): its version says so,
  // and the record of edits counts it so (writerOf); either way no change of the Agent's to review (the baseline takes it).
  async function renameReport(slug, title, { by = "reader" } = {}) {
    const name = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
    if (!name) return { ok: false, reason: "title", message: "标题不能为空" };
    if (!format.header) return { ok: false, reason: "format", message: "这种文档还不能在这里改名" }; // a local folder's Markdown: its file's name
    const file = sourceOf(slug);
    const read = await strictlyRead(file);
    if (read.missing) return { ok: false, reason: "missing" };
    if (read.encoding) return { ok: false, reason: "encoding", message: NOT_UTF8 };
    const written = read.text;
    keepTaken(slug, written);
    noted(slug, reviews.look(slug, written));
    // On its view, then written back in place: its title alone, never the file's old names made new everywhere (F1 low 1).
    const before = shown(written, slug, { file: true });
    const block = findBlocks(before.text).find((candidate) => candidate.kind === "title");
    if (!block) return { ok: false, reason: "no-title", message: "这份文档没有标题" };
    const html = escapeTyped(name);
    const result = applyEdits({ current: before.text, edits: [{ id: block.id, parts: [{ keep: true, html }] }], ids });
    if (!result.ok) return { ok: false, reason: "conflict" };
    // Its properties' title following the big title where it said the old one (a Gallery document's), in the same write.
    const retitle = (text) => (format.retitled && result.title ? format.retitled(text, result.title) : text);
    const next = await putBack(written, before, retitle(result.text), slug);
    if (next === null) return { ok: false, reason: "html", message: "这份文档的标题没法只改那一处，没有改名" };
    if (next !== written && !(await write(file, next, { expect: written }, by))) return refusedAs(written) ?? { ok: false, reason: "changed-again" };
    if (next !== written) {
      keepVersion(slug, next, { by, kind: "rename" });
      noted(slug, reviews.wrote(slug, next, (baseline) => retitle(retitledBase(baseline, html)))); // the reader's renaming is no change of the Agent's
    }
    return { ok: true, title: name, notes: [] };
  }

  // Set a report's page icon from outside its page (the workbench's sidebar, for a document not open there:
  // POST icon), `icon` an icon value (the caller holds it to one) or null for none: the header's div.doc-icon
  // made, changed or taken away as gallery set --icon writes it (natural.mjs headerChanged: the rest of the
  // file as it is), kept among the versions as the reader's. For a caller already in the queue. `by`: as renameReport's
  // (gallery set --icon of a folder's document: "agent").
  async function reiconReport(slug, icon, { by = "reader" } = {}) {
    if (!format.header) return { ok: false, reason: "format", message: "这种文档还不能在这里换图标" }; // a local folder's Markdown: its meta.json
    const file = sourceOf(slug);
    const read = await strictlyRead(file);
    if (read.missing) return { ok: false, reason: "missing" };
    if (read.encoding) return { ok: false, reason: "encoding", message: NOT_UTF8 };
    const written = read.text;
    keepTaken(slug, written);
    noted(slug, reviews.look(slug, written));
    // On its view, then written back in place: its header alone (F1 low 1: the old names elsewhere as written).
    const before = shown(written, slug, { file: true });
    const changed = headerChanged(before.text, { icon });
    if (changed.missing) return { ok: false, reason: "no-title", message: "这份文档没有标题" };
    const next = await putBack(written, before, changed.text, slug);
    if (next === null) return { ok: false, reason: "html", message: "这份文档的页眉没法只改那一处，没有换图标" };
    if (next !== written && !(await write(file, next, { expect: written }, by))) return refusedAs(written) ?? { ok: false, reason: "changed-again" };
    if (next !== written) {
      keepVersion(slug, next, { by, kind: "page-icon" });
      // the reader's icon is no change of the Agent's: the review's baseline takes it too
      noted(slug, reviews.wrote(slug, next, (baseline) => {
        const based = headerChanged(baseline, { icon });
        return based.missing ? baseline : based.text;
      }));
    }
    return { ok: true, icon, notes: [] };
  }

  // Requests run one at a time so two tabs cannot interleave reading and writing the file.
  // A request whose files are not named (an upload, a bookmark, an emoji added): the whole mount held for it (every
  // file of it waits; no other folder's).
  // `handler(body)` with the request checked and its body read (`limit` bytes at most) before it holds the mount: a page sending
  // slowly, or more than it may, holds no file of it (Astra's security review of 2026-12-12, its lows).
  const respond = (handler, limit = maxBody) => async (request, response) => {
    const result = await check(request, limit);
    if (result.error) return sendJson(response, ...result.error);
    const run = mount.whole(() => handler(result.body));
    return run.then(
      ([status, body]) => sendJson(response, status, body),
      (error) => sendJson(response, 500, { ok: false, reason: "write", message: error.message }),
    );
  };

  // A page's request on its report's file (a commit, the revert check): checked,
  // then held back while the file is half written (whenTaken), outside the queue, so that what else
  // runs in it (another page's commit, an upload, an export's hand-in) goes on meanwhile; then handled
  // in the queue (`handler(body, until)`), where a file written half again while the request waited
  // its turn sends it back out to wait (AGAIN), within WAIT in all. What `early(body)` answers (a
  // commit sent again whose answer is kept: no matter of the file) is answered at once.
  const respondSettled = (handler, { early = null } = {}) => async (request, response) => {
    const checked = await check(request);
    if (checked.error) return sendJson(response, ...checked.error);
    const body = checked.body ?? {};
    try {
      const now = early && (await early(body));
      if (now) return sendJson(response, ...now);
      return sendJson(response, ...(await settledRun(body, handler)));
    } catch (error) {
      return sendJson(response, 500, { ok: false, reason: "write", message: error.message });
    }
  };
  // `handler(body, until)` run in the queue once the report's file is not held, as long as it says AGAIN.
  async function settledRun(body, handler) {
    const until = Date.now() + waitFor;
    for (;;) {
      await whenTaken(body.slug, until);
      // In the file's queue (the DocumentService's: files apart in parallel); a request naming no document's slug is the
      // handler's to refuse, in no queue.
      const result = typeof body.slug === "string" && slugPattern.test(body.slug) ? await mount.queue(body.slug, () => handler(body, until)) : await handler(body, until);
      if (result !== AGAIN) return result;
    }
  }

  // The hand-in: before a report is exported (gallery export, the workbench's 导出, the export dialog), what the export is made
  // of, in memory (source/natural.mjs exportedSource: its file as its pages see it, an id for every block that has none, the
  // same ids at every export of the same file, its <title> in step with its title). Since 2a (9.5's 2 of
  // the unified-folders work) it writes nothing of the document's file:
  // an export is no edit, and a click of 导出 makes no diff of the whole file; the export reads the same text by its own
  // `prepare` (exportedSource again, the same ids). What it still does: a report whose ids repeat answers `repeated` (the
  // export fails it, as its check says it, at the file's lines); a reader's hand-in waits for a file half written (busy:
  // nothing exported); and the file is taken as a write of someone else's when it is one (its version kept, its review). For a
  // caller already in the queue; handIn runs in it. Returns { ok: true, text (what the export is made of), changes, added,
  // given, repeated, written: false, title, icon } (`given`: each block an id is given in memory, { id, tag, line }; `title`:
  // { from, to, page } when <title> differs from the h1's; `icon`: as exportedSource says it) or { ok: false, reason, message }.
  async function handInReport(slug, { reader = false } = {}) {
    if (typeof slug !== "string" || !slugPattern.test(slug)) return { ok: false, reason: "missing", message: "找不到这份文档" };
    if (!format.handIn) return { ok: false, reason: "format", message: "这种文档没有导出前的整理" }; // a local folder's Markdown: exported as it is
    const file = sourceOf(slug);
    const { source, held } = reader ? await settled(slug) : { source: file ? await readSource(file) : null, held: false };
    if (source === null) return { ok: false, reason: "missing", message: "找不到这份文档" };
    if (held) return { ok: false, reason: "busy", message: "文件一再被修改（例如 Agent 正在写入），没有导出" };
    keepTaken(slug, source);
    noted(slug, reviews.look(slug, source));
    const made = exportedSource(source, { finish, metadata: null, name: slug });
    return { ok: true, text: made.text, changes: made.changes, added: made.added, given: made.given, repeated: made.repeated, written: false, title: made.title, icon: made.icon };
  }
  // The reader's waits for a file half written outside the queue first, as a commit does.
  const handIn = async (slug, { reader = false } = {}) => {
    if (reader) await whenTaken(slug);
    if (typeof slug !== "string" || !slugPattern.test(slug)) return handInReport(slug, { reader });
    return mount.queue(slug, () => handInReport(slug, { reader }));
  };
  // What a report keeps in its folder: uploads, bookmarks' pictures, the emoji library (media-store.mjs). Its documents found
  // by their places: the caller's (`places`, src/core/documents/place.mjs), else the store's (where the store keeps each
  // document: its folder its base and its resource root; its location revision a stand-in).
  const storePlaces = Object.freeze({
    placeOf: (slug) => (documents.valid(slug) ? makePlace({ fileId: slug, folderId: null, sourcePath: sourceOf(slug), baseDir: folderOf(slug), resourceRoot: folderOf(slug), locationRevision: "store" }) : null),
  });
  const media = createMediaStore({ emojiLibrary, places: places ?? storePlaces });
  // The reader's 批注 (annotations.mjs): checked against the report as its pages see it, never a file
  // half written (what the preview last took of it meanwhile, so it does not wait). A check deletes none (W7): those whose
  // words are gone stay, said by gallery check and gallery export (settleNotes' answer) and listed apart on the page.
  // A 批注's list names a document by its h1 (annotations.mjs describe: no title is kept beside it since 0.5.0).
  // Its versions (W7): an Agent's done keeps the file as it is then, as a take of it is (keepTaken), and 待你确认's 对比 and the
  // reader's own edits copied with the notes read them, as their pages see them (viewText).
  const notesHistory = {
    keep: (slug, source) => keepTaken(slug, source),
    list: async (slug) => {
      const directory = stateOf(slug)?.history;
      return directory ? listVersionsIn(directory) : [];
    },
    read: async (slug, id) => {
      const directory = stateOf(slug)?.history;
      return directory ? readVersionIn(directory, id) : null;
    },
    view: (slug, source) => viewText(slug, source),
  };
  // A Markdown file's (its format's noteKind, md-notes-server; docs/folders.md "Notes on a Markdown file"): its answers say so, each
  // note with the lines of the .md it is on (the format's `places`: worked out in the worker, never written into the file), its
  // check finding words its guessed blocks no longer hold in the whole file (`searchAll`), a file shown as its text answered as kept.
  const noteKind = format.noteKind ?? null;
  const annotations = createAnnotations({
    sourceOf, read: (slug) => readTaken(slug, { wait: 0 }), write, fileOf: notesFileOf, valid: documents.valid, history: notesHistory,
    ...(noteKind ? { kind: noteKind.kind, searchAll: noteKind.searchAll === true, placesOf: (slug, source, args) => noteKind.places(source, slug, args), rawOf: notesWhy,
      ...(typeof noteKind.anchor === "function" ? { anchorOf: (slug, source, args) => noteKind.anchor(source, slug, args) } : {}) } : {}),
    // Its check made in the worker its view is read in (the format's `check`, md-notes-bound), this thread waiting on none of it.
    ...(typeof noteKind?.check === "function" ? { checkOf: (slug, report, args) => noteKind.check(report.source, slug, { ...args, html: report.text }) } : {}),
    // A file shown as its text: its notes' words looked for in its lines in a worker of the format's (`raw`, md-notes-raw), no view of it.
    ...(typeof noteKind?.raw === "function" ? { rawPlacesOf: (slug, file, args) => noteKind.raw(file, slug, args) } : {}),
  });
  // Their own queue, apart from the commits': annotations.json read, checked and written one at a
  // time, while a check of a long report (a parse of it) never holds a commit back.
  let notes = Promise.resolve();
  const inNotes = (job) => {
    const run = notes.then(job);
    notes = run.catch(() => {});
    return run;
  };
  // A change of them (a POST) checked and its body read before it joins their queue; a read checked in it (handleAnnotations).
  const respondNotes = (handler) => async (request, response) => {
    const result = request.method === "GET" ? null : await check(request);
    if (result?.error) return sendJson(response, ...result.error);
    return inNotes(() => handler(request, result?.body)).then(
      ([status, body]) => sendJson(response, status, body),
      (error) => sendJson(response, 500, { ok: false, reason: "write", message: error.message }),
    );
  };
  // The check after the report was written runs once its writes pause (a burst of commits, one check).
  const CHECK_AFTER = 300;
  const checks = new Map(); // slug -> { timer, done, resolve, reject }
  /**
   * The check of report `slug`'s 批注 against its file as the preview takes it now, at once (the one
   * a write put off, CHECK_AFTER, taken instead: it settles with this one), in their queue; then what
   * the writes before kept for the commands (what the preview wrote) on disk. Returns those the check could not place
   * (annotations.mjs unplaced: { lost, ambiguous }, what gallery check and gallery export say), or null (none to check, or
   * the check failed: said in the log; nothing else changes).
   */
  async function settleNotes(slug) {
    const waiting = checks.get(slug);
    if (waiting) {
      clearTimeout(waiting.timer);
      checks.delete(slug);
    }
    const run = inNotes(() => annotations.afterWrite(slug));
    if (waiting) run.then(waiting.resolve, waiting.reject);
    const said = await run.catch((error) => { log?.(`${slug}: annotations not checked: ${error.message}`); return null; });
    await disk;
    return said;
  }
  // A read of them checks the Host and the token, as a commit (a GET carries no Origin).
  const readCheck = (request) => {
    const host = request.headers.host ?? "";
    const port = request.socket.localPort;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return [403, { ok: false, reason: "host" }];
    if (request.headers["x-gallery-token"] !== token) return [403, { ok: false, reason: "token" }];
    return null;
  };
  // GET /__gallery/edit/annotations?slug=[&as=copy[&id=]|notes|review&id=] reads them (checked first), POST changes them.
  async function handleAnnotations(request, body) {
    if (request.method === "GET") {
      const refused = readCheck(request);
      if (refused) return refused;
      const query = new URL(request.url ?? "/", "http://localhost").searchParams;
      const as = query.get("as");
      const slug = query.get("slug");
      if (as === "copy") return annotations.copy(slug, query.get("id"));
      if (as === "notes") return annotations.notes(slug);
      if (as === "review") return annotations.review(slug, query.get("id"));
      return annotations.list(slug);
    }
    return annotations.change(body);
  }

  /**
   * A page's request of route `route` ("commit", "reverted", "changes", "properties", "history") whose body `body` was checked
   * and read already (check()): [status, answer], as the route answers it.
   */
  async function answer(route, body = {}) {
    if (route === "commit") return (await keptAnswer(body)) ?? settledRun(body, handleCommit);
    if (route === "reverted") return settledRun(body, handleReverted);
    if (route === "properties") return settledRun(body, handleProperties);
    if (route === "history") return historyAction(body);
    if (route === "changes") return changesAction(body);
    return [404, { ok: false, reason: "route" }];
  }

  return {
    token,
    answer,
    preview,
    componentsMenu,
    opened,
    check,
    /** The checks of check() before the body (a POST, the exact Host and Origin, the token): null, or the refusal [status, body]; for a request whose body is a file. */
    checkHeaders,
    /** POST /__gallery/edit/upload: a page icon's image, an image, a file or an embed's file, kept in the report's folder. */
    upload: respond(media.upload, maxUpload),
    /** POST /__gallery/edit/emoji-library: a custom emoji added to the library. */
    addEmoji: respond(media.addEmoji),
    /** POST /__gallery/edit/unfurl: a web page's bookmark, its icon and cover kept in the report's folder. */
    unfurl: respond(media.unfurl),
    /** GET and POST /__gallery/edit/annotations: the reader's 批注 of a report (annotations.mjs), in their queue. */
    annotations: respondNotes(handleAnnotations),
    /**
     * A command's ask of the 批注 with no server (3d: a folder runtime's ask, src/server/folder-runtime.mjs): `body` { slug }
     * alone lists them as GET ?as=notes does, else changes them as POST does; in their queue. [status, answer].
     */
    annotationsAction: (body = {}) => inNotes(() => (Object.keys(body).every((key) => key === "slug") ? annotations.notes(body.slug) : annotations.change(body))),
    /**
     * The 批注 of a report checked against it after its file was written (by anyone: the preview's
     * announcement), in their queue, CHECK_AFTER ms after the last write of a burst: settles when done.
     */
    checkAnnotations(slug) {
      let entry = checks.get(slug);
      if (!entry) {
        entry = { timer: 0 };
        entry.done = new Promise((resolve, reject) => Object.assign(entry, { resolve, reject }));
        checks.set(slug, entry);
      }
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        checks.delete(slug);
        inNotes(() => annotations.afterWrite(slug)).then(entry.resolve, entry.reject);
      }, CHECK_AFTER);
      return entry.done;
    },
    /** Why document `slug`'s file is shown as its text, its 批注 listed as kept and none made ({ reason }), or null (notesWhy's). */
    notesWhy: async (slug, options = {}) => (notesWhy ? (await notesWhy(slug, options)) ?? null : null),
    /**
     * A selection of a source page's text as a note's anchor (annotations.mjs fromSource, md-notes-source: { start, end, base }), in
     * their queue: { anchor } or { reason }. Nothing written: the put that keeps it is the caller's (folder-notes.mjs).
     */
    notesAnchor: (slug, selection) => inNotes(() => annotations.fromSource(slug, selection)),
    /** POST /__gallery/edit/frameable: whether a web page lets an embed show it. */
    frameable: respond(media.frameable),
    /** GET /__gallery/edit/emoji-library: the library's emojis. */
    listEmojis: media.listEmojis,
    /** A custom emoji's image of the library, to serve ({ type, body } or null). */
    readEmoji: media.readEmoji,
    /** A request handler (request -> [status, body]) run in the queue commits run in. */
    respond,
    /** Report `slug` as `source` says, kept among its recent versions (history/<slug>/) before something other than a commit writes over it (`meta`: who made it, history.mjs); resolves to the version's id. */
    keepVersion,
    renameReport,
    reiconReport,
    /**
     * A report as its pages see it ({ file, source, text, version, changes }), or null. Options: `scope` (a request's scans:
     * scanScope), `seen: false` (a text its pages do not see: what is kept of theirs left), `file: false` (a text that is not
     * the file now: its view settles nothing of the file's, readTaken's of a file held).
     */
    read,
    /** The scan kept of what document `slug`'s pages see forgotten (its pages gone: the folder's runtime), every document's with no `slug`. */
    forgetScan: (slug) => (slug === undefined ? forgetLastScans(`${engineKey} `) : forgetLastScan(scanKey(slug))),
    /** Where a report's file stands for the preview: { source, held, signs, wait, own } (settle.mjs). */
    settled,
    /**
     * Whose write report `slug`'s file holding `source` is, when it is the service's own last write of it:
     * "reader" (a commit, the reader's hand-in, 撤回, a rename) or "agent" (a commit of a page of the
     * Agent's own, ?agent; the Agent's hand-in, gallery export); null for any other text: no write of the
     * service's, an Agent's or anyone's.
     */
    writerOf: (slug, source) => (typeof source === "string" && writers.get(slug)?.hash === hashOf(source) ? writers.get(slug).by : null),
    /**
     * What made report `slug`'s file holding `source`, when it is the service's own last write of it by rewriteFile (its `kind`:
     * "source", the source view's: B3; "links", "info"…), else null.
     */
    wroteAs: (slug, source) => (typeof source === "string" && writers.get(slug)?.hash === hashOf(source) ? writers.get(slug).kind ?? null : null),
    /** settled(), once the file is not held (half written), or as it stands after WAIT when it still is. */
    whenTaken,
    /** A report as a page is served it: read() of its file once taken, or of what the preview last took while it is held still. */
    readTaken,
    /** readTaken(slug, { wait: 0 })'s report, nothing of the service changed (the data cards': no take, no shadow ids kept). */
    peekTaken,
    /** What the service keeps of the state of report `slug`'s file (settle.mjs state: the tests'). */
    settleState: (slug) => settle.state(slug),
    /** What commits and the reader's hand-ins wrote of the report's natural HTML as the kit's markup since last asked ([{ time, changes }]), taken away. */
    takeRewrites: takeRewritten,
    /** An export's hand-in of a report (what it is made of, in memory: nothing written), in the queue: { ok, text, changes, added, given, repeated, written: false }; `{ reader: true }` the reader's. */
    handIn,
    /** The hand-in, for a caller already in the queue (`{ reader: true }`: the reader's export). */
    handInReport,
    /** A report's 批注 checked against its file now and what is kept for the commands on disk (the hand-in without a server: src/cli/hand-in.mjs); those it could not place, or null. */
    settleNotes,
    /** POST /__gallery/edit/commit */
    commit: respondSettled(handleCommit, { early: keptAnswer }),
    /**
     * A commit the server makes of a report (its body as a page sends one: { slug, opening, texts, units, touch }),
     * for a caller already in the queue, the file not held: [status, answer], or AGAIN while it is (handleCommit).
     */
    handleCommit,
    handleReverted,
    /** A change of a local folder's Markdown front matter for a caller already in the queue (handleProperties: the tests'). */
    handleProperties,
    /** How many deleted units of document `slug` are kept for an undo (put.mjs `removed`, pruned after each put). */
    removedHeld: (slug) => removedUnits.get(slug)?.units.size ?? 0,
    /** To-dos of report `slug` checked from another page (a card's, through its folder's runtime): [status, { ok, results }] (setTodos). */
    setTodos,
    /** POST /__gallery/edit/reverted */
    reverted: respondSettled(handleReverted),
    /** POST /__gallery/md/properties: a change of a local folder's Markdown front matter (handleProperties). */
    properties: respondSettled(handleProperties),
    /** A change of the reader's the server makes of a document's file, for a caller in the queue (rewriteFile: a local folder's links written again). */
    rewriteFile,
    /** The review of the Agent's changes asked (POST /__gallery/edit/changes's body, and gallery revert with no server): [status, answer]. */
    changesAction,
    /** The history asked (POST /__gallery/edit/history's body, and gallery history with no server): [status, answer] (historyAction). */
    historyAction,
    /** A recent version whose page a key from the list opens: { source, text, marked }, or null (versionShown: 历史版本's view). */
    versionShown,
    /** A document's baseline under review, whose page a key from the review's read opens: { text }, or null (reviewShown: the page as it was before the Agent's changes). */
    reviewShown,
    /**
     * The preview took report `slug`'s file as `source` (a page served, a write announced): kept as a
     * version when it is a write of someone else's (keepTaken); resolves, once that is kept too, with
     * whether its review of the Agent's changes started, grew or ended. `starter`: the file as a command
     * that made it left it (gallery new: the folder runtime's keepFile), its first fill no change to
     * review where no take saw the file before (changes.mjs look's `starter`). `run` (C3: ../server/announce.mjs, a run of
     * writes told its pages while it goes on): "early", a take told before the file was quiet, its writer writing on, kept as no
     * version, and no other take of its pages keeps one either (keepSeen: a page served as it takes that telling in, whatever
     * the file holds by then; the review its bar reads; a command's) until the run's announcement once the file is quiet
     * ("quiet", any announcement's), which keeps it: one version for the run as before (30 are kept, so that a minute of
     * writing would push out every one of the reader's recent versions). The service's own takes (a commit's read of the
     * file: its version before) keep theirs as ever.
     */
    noteTaken: async (slug, source, { starter = false, scope = null, run = null } = {}) => {
      if (run === "early") toldEarly.add(slug);
      else if (run !== null) toldEarly.delete(slug);
      const kept = keepSeen(slug, source);
      // Its look's scans in `scope` (a command's take's, its read's too: src/server/folder-runtime.mjs keepFile), else their own;
      // the view its pages see of `source` kept for their next commit when the look scanned it (keepHeldScan: someone else's
      // write, compared with what they saw).
      const held = scope ?? scanScope();
      const moved = await reviews.look(slug, source, { starter, scope: held });
      if (held.size > 0) keepHeldScan(slug, held, withScans(() => viewText(slug, source), held)); // (its view made by the look then)
      await kept;
      return moved;
    },
    /** Whether document `slug` was ever taken by the service (a page served, a write announced: its review knows its file), the review's `known`. */
    known: (slug) => reviews.known(slug),
    /** The hash of document `slug`'s file as the service last took it (its review's seen), null for none. */
    seenHash: (slug) => reviews.seen(slug),
    /** The text of document `slug`'s file as the service last took it (its review's seen.html or seen.md), null for none. */
    seenText: async (slug) => {
      const kept = await reviews.snapshot(slug).catch(() => null);
      return typeof kept?.seen === "string" ? kept.seen : null;
    },
    /** Resolves once the snapshots, versions and reviews of the Agent's changes kept so far are on disk (or failed to be). */
    drain: async () => { await mount.idle(); await Promise.all([...checks.keys()].map(settleNotes)); await notes; await reviews.idle(); await disk; },
    stored: async () => {
      await reviews.idle();
      await disk;
    },
  };
}
