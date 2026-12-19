import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../shared/files.mjs";
import { processRuns } from "../shared/preview-server.mjs";
import { isShippedId } from "../shared/shipped-blocks.mjs";
import { assetName, nameOfTitle } from "./names.mjs";
import { STATUSES, STEPS, idsOfSource, listMigrations, migrationsFolder, nextOf, runHeld } from "./store.mjs";
import { surveyOldContent } from "./survey.mjs";

// What the workbench's migration card reads (4a-2; docs/folders.md "The
// migration card"): the old content found (./survey.mjs, by names alone), the migrations' state files (./store.mjs, written by
// gallery migrate: the card reads them, never writes them, and runs nothing) made into what the card shows (cardOf), and the
// card's own small file, <data>/migrations/card.json: { version: 1, later: { at, roots } | null (稍后: the note of these old
// workspaces not shown again; only the low entries stay), seen: { <migration id>: <status> } (the card shown and put away at that
// status: not popped up again; a status since is shown again) }.
//
// A state file is read as docs/folders.md "Migration" names its fields; one it lacks, or of another shape, is passed over (4a-1's
// engine may grow): a field not there is null, a list not there empty.

export const CARD_FILE = "card.json";
/** How many migrations the card is told of, the newest first (superseded ones left out). */
export const CARD_MIGRATIONS = 5;
/** How many of a plan's documents that need no word are listed (the rest counted): every one that needs a word is. */
export const PLAIN_SHOWN = 40;
/** At most this many documents that need a word listed (the rest counted). */
export const NOTED_SHOWN = 400;
/** How many migrations the card's seen list keeps (the oldest dropped). */
const SEEN_KEPT = 50;

const ILLEGAL = /[\\/:*?"<>|]/g;
const list = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === "string" ? value : null);
const count = (value) => (Number.isFinite(value) ? value : 0);
const object = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : null);
const posixDir = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");

/**
 * The notes of planned document `doc` of source `docs` (all the source's): what the card says of it, each a code with what it
 * needs to be said (gallery migrate --status's report says them too). A document not migrated is said by its problem alone.
 */
export function notesOf(doc, docs) {
  if (doc.problem) return [{ code: "problem", problem: String(doc.problem) }];
  const notes = [];
  const renamed = object(doc.renamed);
  if (renamed) {
    const why = list(renamed.why).map(String);
    const from = text(renamed.from) ?? text(doc.title) ?? "";
    const note = { code: "renamed", why, from };
    if (why.includes("illegal")) note.chars = [...new Set(from.match(ILLEGAL) ?? [])].join("");
    // Taken by another name that differs in case alone (the disk tells no case apart on Windows and macOS): which one.
    if (why.includes("taken")) {
      const wanted = `${nameOfTitle(from, doc.slug).name}.html`;
      const other = docs.find((each) => each !== doc && typeof each.name === "string" && each.name !== wanted && each.name.toLowerCase() === wanted.toLowerCase());
      if (other) note.caseOf = text(other.title) ?? other.name.replace(/\.html$/i, "");
    }
    notes.push(note);
  }
  // Pictures renamed because their name was taken in the folder's assets/ (each is given its document's name before it as a rule: that is no rename to say);
  // the folder its new file's (a subpage's: its page's folder), else the one its old folder is in.
  const name = text(doc.name);
  const stem = name ? name.replace(/\.html$/i, "") : null;
  const dir = text(doc.dir) ?? "";
  const parent = text(doc.target) ? posixDir(doc.target) : posixDir(dir);
  const moved = [];
  for (const asset of list(doc.assets)) {
    const from = text(asset?.from);
    const to = text(asset?.to);
    if (!from || !to || !stem) continue;
    const inner = from.startsWith(`${dir ? `${dir}/` : ""}assets/`) ? from.slice(`${dir ? `${dir}/` : ""}assets/`.length) : null;
    const got = to.startsWith(`${parent ? `${parent}/` : ""}assets/`) ? to.slice(`${parent ? `${parent}/` : ""}assets/`.length) : null;
    if (inner && got && got !== assetName(stem, inner)) moved.push({ from: inner, to: got });
  }
  if (moved.length) notes.push({ code: "assets", renamed: moved });
  if (list(doc.left).length) notes.push({ code: "left", files: list(doc.left).map(String) });
  if (doc.state?.review === "pending") notes.push({ code: "review" });
  if (doc.long === true) notes.push({ code: "long" });
  const unresolved = list(doc.links?.unresolved).length;
  if (unresolved) notes.push({ code: "unresolved", count: unresolved });
  if (list(doc.notes).includes("meta-unreadable")) notes.push({ code: "meta" });
  if (list(doc.notes).includes("both")) notes.push({ code: "both" });
  return notes;
}

// What the card leaves to gallery migrate --status (the user's of 2026-12-10, of the report the card opened: 这个密密麻麻的大段
// 文字是不会有人看的): Gallery's own two packs (gallery, gallery-soft: the new Gallery brings its own) and the records that go with
// something else (a custom page's state, the packs' install record, gallery.json's settings, an extension's settings, a 写作偏好's
// page, the state of a page replaced, the dismissed hints) are never in what the card counts as not taken or as in the backup alone.
const INNER = new Set(["page-state", "blocks", "settings", "extension-data", "preference-page", "replaced-state", "hints"]);
// The scope of a block pack's entry: a plan's op (`from` components/<scope>), a result's (`path` its folder in the backup), a block
// of a pack merged by block (`block` <scope>/<name>), a file of one (`file`, its `path` in the pack's folder).
function scopeOf(each) {
  if (typeof each.block === "string") return each.block.split("/")[0];
  const at = text(each.path) ?? text(each.from) ?? "";
  return path.basename(each.file ? path.dirname(at) : at);
}
/** Whether `each` (a plan's global op, or an entry of a result's backupOnly) is one the card does not count (above). */
export function quietOnCard(each) {
  if (!object(each)) return true;
  if (INNER.has(each.what)) return true;
  return each.what === "component" && (each.shipped === true || isShippedId(scopeOf(each)));
}
const notTakenEntry = (each) => each.why === "not-default" || each.why === "not-taken";

const ORDER = { err: 0, warn: 1, ok: 2 };
const NEXT_ACTIONS = ["confirm", "wait", "resume", "replan", "none"];

// What a record asks for next (its `next`: store.mjs nextOf), as written, or worked out as the engine works it out where it is not.
function nextShape(record) {
  const next = object(record.next);
  if (next && NEXT_ACTIONS.includes(next.action)) return { action: next.action, id: text(next.id) };
  try {
    const worked = nextOf({ ...record, reason: object(record.reason), blocked: object(record.blocked) });
    return { action: worked.action, id: text(worked.id) };
  } catch {
    return { action: "none", id: null };
  }
}
// A workspace's documents that cannot be migrated (a blocker's or a reason's `documents`, code `problems`).
const documentsOf = (value) => list(value).map((each) => (typeof each === "string" ? { html: each, title: null, problem: null } : object(each) ? { html: text(each.html) ?? text(each.path) ?? "", title: text(each.title), problem: text(each.problem) } : null)).filter((each) => each?.html);
// A blocker (`blocked`, each of `blockers`) as the card says it: by its code, never by the command's words in `message`.
const blockerOf = (value) => (object(value) ? { code: text(value.code) ?? "error", id: text(value.id), root: text(value.root), documents: documentsOf(value.documents), folders: list(value.folders).map(String), message: text(value.message) } : null);

/**
 * Migration record `record` (a state file) as the card shows it: { id, status, step, created, updated, sources: [{ root, kind,
 * name, default, register, folder: { id, root } | null, workspaceId, workspaceIds (every id it is known by: its other spellings'
 * too, the security review of 4a-2, H1), subpages (how many of its documents go into their page's folder: the old sidebar's nesting), problems: [{ code, folders }], documents, weblinks: { name, count, skipped } | null }], counts: { documents, migrating, notMigrated, assets, history, annotations, pages, links }, docs: [{ key,
 * title, icon, from, to, state: "err" | "warn" | "ok", notes }] (those that need a word first), plain (how many more need none),
 * more (how many more that need a word), skipped, backup, blocked, blockers, next: { action, id }, owner: { via, started, alive } |
 * null, progress, reason, result, places }. Null for a record that is no migration's. `alive(record)`: whether its run goes on
 * (the server's own answer for a run of its own, whose process is the server: the security review of 4a-2, L1), else its claim
 * held in the data folder the record names (./store.mjs runHeld: its process running and, where it beats, touching it), or its
 * owner's process running where the record names none.
 */
export function cardOf(record, { alive = null } = {}) {
  if (!object(record) || typeof record.id !== "string") return null;
  const sources = list(record.sources).filter(object);
  const docs = [];
  const counts = { documents: 0, migrating: 0, notMigrated: 0, assets: 0, history: 0, annotations: 0, pages: 0, links: 0 };
  for (const source of sources) {
    const all = list(source.documents).filter(object);
    for (const doc of all) {
      const notes = notesOf(doc, all);
      const state = doc.problem ? "err" : notes.length ? "warn" : "ok";
      counts.documents++;
      if (doc.problem) counts.notMigrated++;
      else counts.migrating++;
      counts.assets += list(doc.assets).length;
      counts.history += count(doc.state?.history?.versions);
      if (doc.state?.annotations) counts.annotations++;
      counts.links += count(doc.links?.relinked) + count(doc.links?.addresses);
      // A subpage (under its page in the old sidebar: in its page's folder now) says so: the card shows the folder it goes into too.
      docs.push({ key: text(doc.key) ?? `${source.index}:${doc.dir}`, title: text(doc.title) ?? text(doc.slug) ?? "", icon: text(doc.icon), from: text(doc.html), to: text(doc.target), state, notes, ...(text(doc.parent) && text(doc.target)?.includes("/") ? { subpage: true } : {}) });
    }
    counts.pages += list(source.globals?.ops).filter((op) => op?.what === "page" && op.action !== "left").length;
  }
  const sorted = docs.map((doc, index) => ({ doc, index })).sort((a, b) => ORDER[a.doc.state] - ORDER[b.doc.state] || a.index - b.index).map(({ doc }) => doc);
  const noted = sorted.filter((doc) => doc.state !== "ok");
  const plain = sorted.filter((doc) => doc.state === "ok");
  const backup = object(record.backup);
  const owner = object(record.owner);
  const progress = object(record.progress);
  const reason = object(record.reason);
  return {
    id: record.id,
    status: STATUSES.includes(record.status) ? record.status : "failed",
    step: STEPS.includes(record.step) ? record.step : "plan",
    created: text(record.created),
    updated: text(record.updated),
    sources: sources.map((source) => ({
      root: text(source.root) ?? "",
      kind: source.kind === "workspace" || source.kind === "folder" || source.kind === "document" ? source.kind : "folder",
      name: path.basename(text(source.root) ?? ""),
      default: source.default === true,
      register: text(source.register),
      folder: object(source.folder) ? { id: text(source.folder.id), root: text(source.folder.root) } : null,
      workspaceId: text(source.workspaceId),
      workspaceIds: idsOfSource(source),
      subpages: count(source.tree?.nested),
      problems: list(source.problems).filter(object).map((problem) => ({ code: String(problem.code ?? ""), folders: list(problem.folders).map(String) })),
      documents: list(source.documents).length,
      // What of its global things is not taken (another workspace's: globals.mjs, the security review of 5a-G, 8), what each is and
      // its name, the card's one line of them; Gallery's own packs and the inner records left out (quietOnCard): the command says those.
      notTaken: list(source.globals?.ops).filter((op) => object(op) && op.action === "left" && op.why === "not-default" && !quietOnCard(op)).map((op) => ({ what: String(op.what), name: path.basename(text(op.from) ?? "") })),
      // Its web links, written as one Markdown file in its folder (name: its file, count: how many it lists, skipped: those that did not read).
      weblinks: object(source.weblinks) && text(source.weblinks.name) ? { name: text(source.weblinks.name), count: count(source.weblinks.count), skipped: list(source.weblinks.skipped).length } : null,
    })),
    counts,
    docs: [...noted.slice(0, NOTED_SHOWN), ...plain.slice(0, PLAIN_SHOWN)],
    more: Math.max(0, noted.length - NOTED_SHOWN),
    plain: Math.max(0, plain.length - PLAIN_SHOWN),
    skipped: list(record.found?.skipped).filter(object).map((each) => ({ path: String(each.path ?? ""), reason: String(each.reason ?? "") })),
    backup: backup ? { root: text(backup.root), same: backup.same === true, chosen: backup.chosen === true, bytes: count(backup.bytes), staging: count(backup.staging), files: count(backup.files), free: Number.isFinite(backup.free) ? backup.free : null, cleared: text(backup.cleared) } : null,
    // What keeps a plan from running (`blockers`, `blocked` the first): another migration in its commit (`in-commit`, its id), a
    // workspace's documents that cannot be migrated (`problems`), registered folders in the way (`holds-folder`, `in-folder`), the
    // backup's place (`backup-place`). The card says each by its code, never by the command's words in `message`.
    blocked: blockerOf(record.blocked),
    blockers: list(record.blockers).map(blockerOf).filter(Boolean),
    // What to do next (`next`: confirm, wait, resume, replan, none; `id` the migration to run, another one's for `in-commit`).
    next: nextShape(record),
    // Planned by the migration card's 开始迁移 (the server's: "workbench"), else by gallery migrate (null): what the card says of it.
    by: record.by === "workbench" ? "workbench" : null,
    // A run whose process is gone (ended in the middle while this server ran on): the card says it stopped, as the next start will.
    owner: owner ? { via: owner.via === "server" ? "server" : "command", started: text(owner.started), alive: alive ? alive(record) : !Number.isInteger(owner.pid) ? true : typeof record.places?.data === "string" ? runHeld(record.places.data, record.id) : processRuns(owner.pid), by: owner.by === "workbench" ? "workbench" : null } : null,
    progress: progress ? { step: text(progress.step), done: count(progress.done), count: count(progress.count), doc: text(progress.doc) } : null,
    reason: reason ? { code: String(reason.code ?? "error"), message: text(reason.message) ?? "", files: list(reason.files).map(String), id: text(reason.id), documents: documentsOf(reason.documents), folders: list(reason.folders).map(String) } : null,
    result: resultOf(record.result, docs),
    places: object(record.places) ? { data: text(record.places.data), assets: text(record.places.assets) } : null,
  };
}

// A done migration's result as the card says it (docs/folders.md "Migration": result): what was made (the folders, how many
// documents are subpages now) and the counts of its one line of the report; the report itself is gallery migrate --status's (the user's of
// 2026-12-10: the card's report, opened, was 密密麻麻的大段文字).
function resultOf(result, docs) {
  if (!object(result)) return null;
  // What is in the backup alone, what --clear takes away for good (the old trash, the versions that would not convert, the reviews
  // archived, the receipts and snapshots, the old 说明 page, a global thing not taken): all of it (the --clear sentence lists it
  // first), what the card counts of it (quietOnCard's left out), and of that what was not taken (another workspace's, `why`).
  const alone = list(result.backupOnly).filter((each) => object(each) && text(each.what));
  const shown = alone.filter((each) => !quietOnCard(each));
  return {
    documents: count(result.documents),
    notMigrated: docs.filter((doc) => doc.state === "err").length,
    renamed: docs.filter((doc) => doc.notes.some((note) => note.code === "renamed")).length,
    assetsRenamed: docs.reduce((sum, doc) => sum + (doc.notes.find((note) => note.code === "assets")?.renamed.length ?? 0), 0),
    left: docs.reduce((sum, doc) => sum + (doc.notes.find((note) => note.code === "left")?.files.length ?? 0), 0),
    // Each folder with the subpages of its own source (a migration of several sources: each its own line).
    folders: list(result.folders).filter(object).map((each) => ({ root: text(each.root), id: text(each.id), register: text(each.register), subpages: list(result.subpages).filter((nest) => object(nest) && text(nest.root) && text(each.root) && text(nest.root).toLowerCase() === text(each.root).toLowerCase()).reduce((total, nest) => total + count(nest.count), 0) })),
    subpages: list(result.subpages).filter(object).reduce((total, each) => total + count(each.count), 0),
    backup: text(result.backup),
    // The versions carried and those that would not convert (in the backup alone).
    history: object(result.history) ? { kept: count(result.history.kept), dropped: count(result.history.dropped) } : null,
    backupOnly: alone.length,
    backupOnlyShown: shown.length,
    notTaken: shown.filter(notTakenEntry).length,
  };
}

// ---------- the card's own file ----------

const cardFile = (data) => path.join(migrationsFolder(data), CARD_FILE);

/** The card's own state (above): { later, seen }. */
export async function readCardState(data) {
  try {
    const value = JSON.parse(await fs.readFile(cardFile(data), "utf8"));
    const later = object(value?.later) && Array.isArray(value.later.roots) ? { at: text(value.later.at), roots: value.later.roots.filter((root) => typeof root === "string") } : null;
    const seen = Object.fromEntries(Object.entries(object(value?.seen) ?? {}).filter(([id, status]) => typeof status === "string" && STATUSES.includes(status) && /^m-/.test(id)));
    return { later, seen };
  } catch {
    return { later: null, seen: {} };
  }
}

/**
 * The card's state changed by `change`: { later: [roots] } (稍后 on these), { again: true } (the note shown again), { seen: { id,
 * status } }. Written whole (the server's alone writes it). Resolves to the state after, or throws code BODY for a change of no shape.
 */
export async function changeCardState(data, change) {
  const state = await readCardState(data);
  if (Array.isArray(change?.later) && change.later.every((root) => typeof root === "string")) state.later = { at: new Date().toISOString(), roots: [...new Set([...(state.later?.roots ?? []), ...change.later])] };
  else if (change?.again === true) state.later = null;
  else if (object(change?.seen) && typeof change.seen.id === "string" && /^m-/.test(change.seen.id) && STATUSES.includes(change.seen.status)) {
    delete state.seen[change.seen.id];
    state.seen[change.seen.id] = change.seen.status;
    const ids = Object.keys(state.seen);
    for (const id of ids.slice(0, Math.max(0, ids.length - SEEN_KEPT))) delete state.seen[id];
  } else throw Object.assign(new Error("not a change of the migration card"), { code: "BODY" });
  await fs.mkdir(migrationsFolder(data), { recursive: true });
  await writeAtomic(cardFile(data), `${JSON.stringify({ version: 1, ...state }, null, 1)}\n`);
  return state;
}

/**
 * Everything the card is told (GET /__gallery/workspace/migration): { found (surveyOldContent's), card (readCardState's),
 * migrations: [cardOf …] (the newest first, CARD_MIGRATIONS at most, superseded ones left out) }. `legacyIn`, `platform`, `env`:
 * surveyOldContent's; `alive`: cardOf's.
 */
export async function migrationFacts({ data, legacyIn = null, platform = process.platform, env = process.env, alive = null } = {}) {
  const [found, card, records] = await Promise.all([surveyOldContent({ data, legacyIn, platform, env }), readCardState(data), listMigrations(data)]);
  const migrations = records.filter((record) => record.status !== "superseded").slice(0, CARD_MIGRATIONS).map((record) => cardOf(record, { alive })).filter(Boolean);
  return { found, card, migrations };
}
