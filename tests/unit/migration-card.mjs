import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import nodeFs, { existsSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { internalWorkspace } from "../../src/shared/gallery-paths.mjs";
import { workspaceId } from "../../src/migrations/legacy-ids.mjs";
import { addFolder, folderFacts, foldersShown, readFolders } from "../../src/shared/folders.mjs";
import { planMigration } from "../../src/migrations/plan.mjs";
import { makePlan } from "../../src/migrations/index.mjs";
import { markMigrated, migrationFile, migrationsFolder, writeMigration } from "../../src/migrations/store.mjs";
import { oldColumnsOf, surveyOldContent } from "../../src/migrations/survey.mjs";
import { appOutlineAndFile, withOutlineLock, writeAppOutline } from "../../src/shared/outline.mjs";
import { CARD_FILE, CARD_MIGRATIONS, NOTED_SHOWN, PLAIN_SHOWN, cardOf, changeCardState, migrationFacts, quietOnCard, readCardState } from "../../src/migrations/card.mjs";
import { writeOldDocuments, writeOldWorkspace } from "../fixtures/migration/old-workspace.mjs";

// The workbench's migration card (stage 4a-2; docs/folders.md "The migration
// card"): the old content found by names alone (the default folder an old workspace or holding old documents, the registry's old
// workspaces, the local folders' old documents; a migrated one left out; no document read), a migration's state file as the card
// shows it (a real plan's notes and next; every field missing or of another shape; the engine's next, blockers and their
// documents, the result's history and what the backup alone keeps), the card's own file (稍后, seen), and its route: the host asked of a
// GET, the token of a POST, a change of no shape refused, the workbench's stream told when a state file or the card's file
// changes. Each case in folders of its own; the environment put back at the end.

const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR"].map((name) => [name, process.env[name]]));
const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-migration-card-"));
const quiet = { log() {}, warn() {}, info() {}, error: console.error };
let cases = 0;
// A case's places: its data folder, assets, default folder (not made).
async function scene() {
  const root = path.join(base, `c${++cases}`);
  const data = path.join(root, "data");
  await fs.mkdir(data, { recursive: true });
  process.env.GALLERY_DATA_DIR = data;
  process.env.GALLERY_ASSETS_DIR = path.join(root, "assets");
  process.env.GALLERY_DEFAULT_WORKSPACE = path.join(root, "default");
  return { root, data, defaultRoot: path.join(root, "default"), assets: path.join(root, "assets") };
}
// An old workspace registered the way the old runtime did (<data>/workspaces.json: { version: 1, workspaces: [{ root, seen }] }).
async function registerWorkspace(root, { file }) {
  const known = await fs.readFile(file, "utf8").then((text) => JSON.parse(text), () => ({ version: 1, workspaces: [] }));
  known.workspaces.push({ root: path.resolve(root), seen: new Date().toISOString() });
  await fs.writeFile(file, `${JSON.stringify(known, null, 2)}\n`);
}
const ID = (n) => `m-2026120${n}t080000z-${String(n).padStart(4, "0")}`;
const deadPid = async () => {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((resolve) => child.on("exit", resolve));
  return child.pid;
};

try {
  // ---------- 1. the old content found, by names alone ----------
  {
    const ctx = await scene();
    await writeOldWorkspace(ctx.defaultRoot);
    const other = path.join(ctx.root, "其他工作区");
    await writeOldWorkspace(other, { more: true });
    await registerWorkspace(other, { file: path.join(ctx.data, "workspaces.json") });
    const done = path.join(ctx.root, "迁过的");
    await writeOldWorkspace(done);
    await registerWorkspace(done, { file: path.join(ctx.data, "workspaces.json") });
    await markMigrated(ctx.data, done, ID(1));
    const library = path.join(ctx.root, "资料");
    await writeOldDocuments(library, [["a", "旧的甲"], ["笔记/b", "旧的乙"]]);
    await fs.writeFile(path.join(library, "说明.md"), "# 说明\n");
    // A plain page with the data file of its name (MF-16d): no old document, by the one rule the scan and the migration go by.
    await fs.mkdir(path.join(library, "看板"), { recursive: true });
    await fs.writeFile(path.join(library, "看板", "report.html"), '<!doctype html><html><head><title>看板</title></head><body><div id="app"></div></body></html>');
    await fs.writeFile(path.join(library, "看板", "report.json"), '{"rows":[1,2]}');
    await addFolder(library, { file: path.join(ctx.data, "folders.json") });
    const plain = path.join(ctx.root, "普通");
    await fs.mkdir(plain, { recursive: true });
    await fs.writeFile(path.join(plain, "a.md"), "# A\n");
    await addFolder(plain, { file: path.join(ctx.data, "folders.json") });

    const reads = [];
    const saved = { readFile: fs.readFile, open: fs.open, readFileSync: nodeFs.readFileSync, openSync: nodeFs.openSync, createReadStream: nodeFs.createReadStream };
    fs.readFile = (file, ...rest) => { reads.push(String(file)); return saved.readFile(file, ...rest); };
    fs.open = (file, ...rest) => { reads.push(String(file)); return saved.open(file, ...rest); };
    nodeFs.readFileSync = (file, ...rest) => { reads.push(String(file)); return saved.readFileSync(file, ...rest); };
    nodeFs.openSync = (file, ...rest) => { reads.push(String(file)); return saved.openSync(file, ...rest); };
    nodeFs.createReadStream = (file, ...rest) => { reads.push(String(file)); return saved.createReadStream(file, ...rest); };
    let found;
    try {
      found = await surveyOldContent({ data: ctx.data });
    } finally {
      Object.assign(fs, { readFile: saved.readFile, open: saved.open });
      Object.assign(nodeFs, { readFileSync: saved.readFileSync, openSync: saved.openSync, createReadStream: saved.createReadStream });
    }
    // No document read but, of a folder (no workspace) holding a pair of names, its .html's first 64 KB (MF-16d: the one rule,
    // src/core/documents/legacy.mjs legacySource, so that the card counts no plain page with its data): never a doc.json, nor
    // anything of a workspace's documents (counted by their names, the old runtime's rule).
    const documentRead = reads.filter((file) => /^(doc|report)\.json$/i.test(path.basename(file)) || /annotations\.json$|outline\.json$/i.test(file) || /\.md$/i.test(file));
    assert.deepEqual(documentRead, [], `no document read: ${documentRead.join(", ")}`);
    const pagesRead = [...new Set(reads.filter((file) => /^(doc|report)\.html$/i.test(path.basename(file))).map((file) => path.relative(ctx.root, file).split(path.sep).join("/")))].sort();
    assert.deepEqual(pagesRead, ["资料/a/doc.html", "资料/看板/report.html", "资料/笔记/b/doc.html"], `a pair's .html alone, outside a workspace: ${pagesRead.join(", ")}`);
    assert.deepEqual(found.workspaces.map(({ name, documents, default: isDefault, ws }) => ({ name, documents, default: isDefault, ws })), [
      { name: "default", documents: 3, default: true, ws: workspaceId(ctx.defaultRoot) },
      { name: "其他工作区", documents: 7, default: false, ws: workspaceId(other) },
    ], "the default folder's old workspace first, then the registry's; the migrated one left out");
    assert.equal(found.defaultFolder, null, "a default folder that is an old workspace is said as one");
    assert.equal(found.folders.length, 1, "the folder of plain Markdown not listed");
    assert.equal(found.folders[0].documents, 2, "both old documents of the folder, one of them a level down");
    assert.equal(found.folders[0].root, path.resolve(library));
    assert.equal(found.total, 3 + 7 + 2);
    // The server's FileRegistry tells a folder's old documents when it knows them.
    const known = await surveyOldContent({ data: ctx.data, legacyIn: (entry) => (path.resolve(entry.root) === path.resolve(plain) ? 1 : null) });
    assert.deepEqual(known.folders.map((each) => each.documents), [2, 1], "a folder the registry tells is counted as it says");

    // Where the old workspaces stand among the sidebar's columns (5a-G: survey.mjs oldColumnsOf, shared/outline.mjs appOutlineAndFile's
    // `old`; the sidebar draws an old workspace's section at its column, the design of 4a-2): the old ones and the migrated, by
    // names alone; the outline answers the other old workspace's column ({ id, workspace }), never the default one's (我的文档 is
    // drawn first) nor a migrated one's.
    const wsOther = workspaceId(other);
    assert.deepEqual(await oldColumnsOf({ data: ctx.data }), {
      workspaces: [{ ws: workspaceId(ctx.defaultRoot), root: path.resolve(ctx.defaultRoot), default: true }, { ws: wsOther, root: path.resolve(other), default: false }],
      migrated: [{ ws: workspaceId(done), root: path.resolve(done), default: false }],
    });
    const [lib, plainColumn] = foldersShown({ columns: true });
    const shown = async () => (await appOutlineAndFile({ old: await oldColumnsOf({ data: ctx.data }) })).outline.groups.map((group) => (group.workspace ? `old:${group.workspace}` : group.id));
    const write = (groups) => withOutlineLock(() => writeAppOutline({ groups, children: { "": [] } }));
    const fileGroups = async () => JSON.parse(await fs.readFile(path.join(ctx.data, "workbench.json"), "utf8")).groups.map((group) => (group.workspace ? `old:${group.workspace}` : group.id));
    assert.deepEqual(await shown(), ["docs", `old:${wsOther}`, lib, plainColumn], "no file: the old workspace's column where the outline of before put it (before the folders' new ones)");
    assert.deepEqual((await appOutlineAndFile()).outline.groups.map(({ id }) => id), ["docs", lib, plainColumn], "asked with no `old` (a writer that knows none): none");
    // The workbench writes its columns back with the old one among them (a folder's dragged above it): kept there.
    await write([{ id: "docs" }, { id: lib, folder: lib }, { id: wsOther, workspace: wsOther }, { id: plainColumn, folder: plainColumn }]);
    assert.deepEqual(await shown(), ["docs", lib, `old:${wsOther}`, plainColumn], "where it was written");
    // A writer that knows no old column (its columns alone): the old one stays right after the column it followed.
    await write([{ id: "docs" }, { id: plainColumn, folder: plainColumn }, { id: lib, folder: lib }]);
    assert.deepEqual(await fileGroups(), ["docs", plainColumn, lib, `old:${wsOther}`], "kept after 资料, which it followed");
    await write([{ id: "docs" }, { id: wsOther, workspace: wsOther }, { id: plainColumn, folder: plainColumn }, { id: lib, folder: lib }]);
    assert.deepEqual(await shown(), ["docs", `old:${wsOther}`, plainColumn, lib]);
    // Migrated (its gallery.json gone, the folder registered, migrated.json saying so, as run.mjs does): the folder's column where
    // the workspace's stood, not last as a new one; the default workspace's (no column in the file) right after 文档's, first.
    const migrate = async (root, n) => {
      await fs.rm(path.join(root, "gallery.json"), { force: true });
      const before = new Set(foldersShown({ columns: true }));
      await addFolder(root, { file: path.join(ctx.data, "folders.json") });
      await markMigrated(ctx.data, root, ID(n));
      return foldersShown({ columns: true }).find((id) => !before.has(id));
    };
    const otherColumn = await migrate(other, 3);
    assert.deepEqual(await shown(), ["docs", otherColumn, plainColumn, lib], "the migrated workspace's folder where its column stood");
    const mine = await migrate(ctx.defaultRoot, 4);
    assert.deepEqual(await shown(), ["docs", mine, otherColumn, plainColumn, lib], "我的文档 migrated: first, where its section was");
    // Moved since (written where the reader dragged it): where it was moved to.
    await write([{ id: "docs" }, { id: plainColumn, folder: plainColumn }, { id: mine, folder: mine }, { id: lib, folder: lib }, { id: otherColumn, folder: otherColumn }]);
    assert.deepEqual(await shown(), ["docs", plainColumn, mine, lib, otherColumn], "a column the reader moved stays where it was moved");
  }
  // The default folder holding old documents, no workspace: said apart (3c leaves it unregistered); once registered, a local folder's.
  {
    const ctx = await scene();
    await writeOldDocuments(ctx.defaultRoot, [["甲", "甲"], ["乙", "乙"]]);
    let found = await surveyOldContent({ data: ctx.data });
    assert.deepEqual(found.defaultFolder, { root: path.resolve(ctx.defaultRoot), documents: 2 });
    assert.deepEqual(found.workspaces, []);
    await markMigrated(ctx.data, ctx.defaultRoot, ID(2));
    found = await surveyOldContent({ data: ctx.data });
    assert.equal(found.defaultFolder, null, "migrated: no longer old content");
    assert.equal(found.total, 0);
    // Nothing at all: an empty answer, the default folder missing.
    const empty = await scene();
    assert.deepEqual(await surveyOldContent({ data: empty.data }), { workspaces: [], defaultFolder: null, folders: [], total: 0 });
  }

  // ---------- 2. a state file as the card shows it ----------
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "ws");
    await writeOldWorkspace(ws, { more: true });
    const record = await planMigration({ paths: [ws], data: ctx.data, assets: ctx.assets });
    const card = cardOf(record);
    assert.equal(card.status, "planned");
    assert.equal(card.sources.length, 1);
    assert.equal(card.sources[0].kind, "workspace");
    assert.equal(card.sources[0].name, "ws");
    assert.equal(card.sources[0].subpages, 1, "the nested sidebar kept as subpages: one document in its page's folder");
    assert.equal(card.sources[0].collection, undefined, "no collection");
    assert.equal(card.docs.find((doc) => doc.title === "三季度数据附录")?.to, "季度经营报告/三季度数据附录.html", "the subpage beside its page, in the folder of its name");
    assert.deepEqual(card.counts, { documents: 7, migrating: 7, notMigrated: 0, assets: 1, history: 0, annotations: 1, pages: 0, links: card.counts.links });
    assert.deepEqual(card.docs.map((doc) => doc.state), ["warn", "warn", "warn", "warn", "ok", "ok", "ok"], "those that need a word first");
    const by = (title, code) => card.docs.find((doc) => doc.title === title && doc.notes.some((note) => note.code === code))?.notes.find((note) => note.code === code);
    assert.deepEqual(by("客户 A: 访谈", "renamed"), { code: "renamed", why: ["illegal"], from: "客户 A: 访谈", chars: ":" });
    assert.deepEqual(by("roadmap", "renamed"), { code: "renamed", why: ["taken"], from: "roadmap", caseOf: "Roadmap" }, "a name taken by another in case alone says which");
    assert.deepEqual(by("周会纪要", "renamed"), { code: "renamed", why: ["taken"], from: "周会纪要" });
    assert.deepEqual(by("季度经营报告", "left"), { code: "left", files: ["report/notes.txt"] }, "the user's own file left where it is");
    assert.equal(card.docs.find((doc) => doc.title === "客户 A: 访谈").to, "客户 A 访谈.html");
    assert.ok(card.backup && card.backup.files > 0 && card.backup.same === true && Number.isFinite(card.backup.free));
    assert.equal(card.result, null);
    assert.deepEqual(card.next, { action: "confirm", id: record.id }, "a plan of no next written: worked out as the engine does (store.mjs nextOf)");
    assert.equal(card.blocked, null);
    assert.deepEqual(card.blockers, []);

    // A document not migrated (a problem): an error, first, said by its problem.
    const broken = structuredClone(record);
    broken.sources[0].documents[5].problem = "unreadable";
    const brokenCard = cardOf(broken);
    assert.equal(brokenCard.docs[0].state, "err");
    assert.deepEqual(brokenCard.docs[0].notes, [{ code: "problem", problem: "unreadable" }]);
    assert.equal(brokenCard.counts.notMigrated, 1);
    assert.equal(brokenCard.counts.migrating, 6);

    // Many documents: every one that needs a word listed (up to NOTED_SHOWN), PLAIN_SHOWN of the rest, the rest counted.
    const many = structuredClone(record);
    const plainDoc = many.sources[0].documents.find((doc) => !doc.renamed && !(doc.left ?? []).length);
    many.sources[0].documents = [...many.sources[0].documents, ...Array.from({ length: PLAIN_SHOWN + 5 }, (_, index) => ({ ...plainDoc, key: `x${index}`, title: `第 ${index} 篇` }))];
    const manyCard = cardOf(many);
    assert.equal(manyCard.docs.filter((doc) => doc.state === "ok").length, PLAIN_SHOWN);
    assert.equal(manyCard.plain, 3 + 5, "the documents that need no word past PLAIN_SHOWN counted");
    assert.equal(manyCard.more, 0);
    assert.ok(NOTED_SHOWN >= 100);
  }
  // Tolerated: no record, a record of no id, every field missing, fields of another shape, a status or step not known.
  {
    assert.equal(cardOf(null), null);
    assert.equal(cardOf({ status: "done" }), null);
    assert.equal(cardOf([]), null);
    const bare = cardOf({ id: ID(3) });
    assert.equal(bare.status, "failed", "a status not known is said as a failure (nothing can be told of it)");
    assert.equal(bare.step, "plan");
    assert.deepEqual(bare.sources, []);
    assert.deepEqual(bare.docs, []);
    assert.deepEqual(bare.counts, { documents: 0, migrating: 0, notMigrated: 0, assets: 0, history: 0, annotations: 0, pages: 0, links: 0 });
    for (const field of ["backup", "blocked", "owner", "progress", "reason", "result", "places", "created", "updated"]) assert.equal(bare[field], null, field);
    assert.deepEqual(bare.next, { action: "resume", id: ID(3) });
    assert.deepEqual(bare.blockers, []);
    const odd = cardOf({ id: ID(3), status: "sleeping", step: 7, sources: "no", backup: [], reason: { message: 12 }, progress: { done: "a" }, result: { documents: "x", folders: {}, changed: [null, { root: "r", files: { "gallery.json": "renamed" } }] }, owner: { via: "telepathy" }, found: { skipped: [{ path: 1 }] } });
    assert.equal(odd.status, "failed");
    assert.equal(odd.step, "plan");
    assert.deepEqual(odd.sources, []);
    assert.equal(odd.backup, null);
    assert.deepEqual(odd.reason, { code: "error", message: "", files: [], id: null, documents: [], folders: [] });
    assert.deepEqual(odd.progress, { step: null, done: 0, count: 0, doc: null });
    assert.equal(odd.result.documents, 0);
    assert.deepEqual(odd.result.folders, []);
    assert.equal(odd.result.history, null);
    assert.deepEqual([odd.result.backupOnly, odd.result.backupOnlyShown, odd.result.notTaken], [0, 0, 0]);
    assert.ok(!("changed" in odd.result) && !("unregistered" in odd.result), "what changed in the middle, what was not registered: gallery migrate --status's");
    assert.deepEqual(odd.owner, { via: "command", started: null, alive: true, by: null }, "an owner of no process number is taken as alive (nothing tells it ended)");
    assert.deepEqual(odd.skipped, [{ path: "1", reason: "" }]);
    // The engine's fields after its review (docs/folders.md "Migration", the state file): next, the stable codes of a blocker and
    // a reason, a blocked workspace's documents, the result's history and what is in the backup alone (counted: the card's
    // 迁移报告 line is counts, the report itself gallery migrate --status's; the user's of 2026-12-10).
    const later = cardOf({
      id: ID(4), status: "planned", step: "plan",
      next: { action: "replan", id: ID(4) },
      blockers: [{ code: "problems", message: "工作区里有一篇迁不了", root: "D:/ws", documents: [{ html: "D:/ws/a/doc.html", title: "甲", problem: "unreadable" }, "D:/ws/b/doc.html", { title: "no file" }] }, { code: "holds-folder", message: "…", folders: ["D:/ws/sub"] }],
      blocked: { code: "problems", message: "工作区里有一篇迁不了", root: "D:/ws", documents: [{ html: "D:/ws/a/doc.html", title: "甲", problem: "unreadable" }] },
      result: {
        documents: 3, history: { kept: 5, dropped: 4, documents: [{ path: "D:/ws/甲.html", dropped: 4 }] }, unregistered: [{ root: "D:/ws", refused: "overlap", over: "D:/" }],
        backupOnly: [
          { what: "trash", root: "D:/ws", path: "B/.gallery/trash", count: 2 }, { what: "review", path: "B/changes", count: 1, pending: ["D:/ws/甲.html"] }, { what: "page", path: "B/pages/x", kept: "A/pages/x" }, "preferences.md", { path: "no what" },
          // Another workspace's: its own pack (said), Gallery's own two packs (whole or merged by block: never said), the records that go with something (never said).
          { what: "component", path: "B/files/0/components/mine", why: "not-default" }, { what: "page", path: "B/files/0/pages/home", why: "not-default" },
          { what: "component", path: "B/files/0/components/gallery", why: "not-default" }, { what: "component", path: "B/files/0/components/gallery-soft", why: "not-default", shipped: true },
          { what: "component", block: "gallery/countdown", why: "not-taken" }, { what: "component", file: "countdown/x.css", path: "B/files/0/components/gallery-soft/countdown", why: "not-taken" },
          { what: "settings", path: "B/files/0/gallery.json", why: "not-default", left: ["components"] }, { what: "blocks", path: "B/files/0/.gallery/blocks.json", why: "not-default" }, { what: "page-state", path: "B/state/pages/home", why: "not-default" },
        ],
      },
    });
    assert.deepEqual(later.next, { action: "replan", id: ID(4) });
    assert.deepEqual(later.blocked, { code: "problems", id: null, root: "D:/ws", documents: [{ html: "D:/ws/a/doc.html", title: "甲", problem: "unreadable" }], folders: [], message: "工作区里有一篇迁不了" });
    assert.deepEqual(later.blockers.map((each) => [each.code, each.documents.length, each.folders]), [["problems", 2, []], ["holds-folder", 0, ["D:/ws/sub"]]]);
    assert.deepEqual(later.result.history, { kept: 5, dropped: 4 });
    assert.equal(later.result.backupOnly, 3 + 9, "all the backup alone holds (an entry of no what passed over): the 清理 sentence's");
    assert.equal(later.result.backupOnlyShown, 3 + 2, "Gallery's own packs and the inner records not counted on the card");
    assert.equal(later.result.notTaken, 2, "of another workspace's, its own pack and page");
    // A plan's source of another workspace: what is not taken, by kind and name (the plan card's one line), Gallery's own packs
    // and the inner records never among them (the user's of 2026-12-10: gallery migrate --status says those, the card does not).
    const ops = [["component", "components/mine"], ["component", "components/gallery"], ["component", "components/gallery-soft"], ["page", "pages/home"], ["keys", ".gallery/keys.json"], ["settings", "gallery.json"], ["blocks", ".gallery/blocks.json"], ["page-state", ".gallery/state/pages/home"], ["extension-data", ".gallery/extensions/ext1"]]
      .map(([what, from]) => ({ what, from, action: "left", why: "not-default" }));
    const notTaken = cardOf({ id: ID(4), status: "planned", sources: [{ root: "D:/展示", kind: "workspace", globals: { ops: [...ops, { what: "preference", from: "preferences.md", action: "copy" }] } }] }).sources[0].notTaken;
    assert.deepEqual(notTaken, [{ what: "component", name: "mine" }, { what: "page", name: "home" }, { what: "keys", name: "keys.json" }]);
    assert.equal(quietOnCard({ what: "component", block: "gallery-soft/kanban" }), true);
    assert.equal(quietOnCard({ what: "component", path: "B/files/0/components/mine" }), false);
    // Of another migration in its commit: resume that one; a paused one's reason its id and documents kept.
    const inCommit = cardOf({ id: ID(4), status: "planned", blocked: { code: "in-commit", id: ID(6) } });
    assert.deepEqual(inCommit.next, { action: "resume", id: ID(6) }, "worked out where the record has none");
    assert.deepEqual(cardOf({ id: ID(4), status: "paused", step: "stage", reason: { code: "changed", files: ["a"] } }).next, { action: "replan", id: ID(4) });
    assert.deepEqual(cardOf({ id: ID(4), status: "paused", step: "commit", reason: { code: "changed" } }).next, { action: "resume", id: ID(4) }, "paused in its commit: run again whatever the code");
    assert.deepEqual(cardOf({ id: ID(4), status: "done", next: { action: "walk" } }).next, { action: "none", id: null }, "an action not known: worked out");
    // A run whose process ended: not alive (the card says it stopped).
    const pid = await deadPid();
    assert.equal(cardOf({ id: ID(5), status: "running", step: "stage", owner: { via: "command", pid, started: "2026-12-08T08:00:00.000Z" } }).owner.alive, false);
    assert.equal(cardOf({ id: ID(5), status: "running", step: "stage", owner: { via: "server", pid: process.pid } }).owner.alive, true);
  }

  // ---------- 3. the card's own file ----------
  {
    const ctx = await scene();
    assert.deepEqual(await readCardState(ctx.data), { later: null, seen: {} }, "none yet");
    const one = await changeCardState(ctx.data, { later: ["D:/a"] });
    assert.deepEqual(one.later.roots, ["D:/a"]);
    assert.ok(one.later.at);
    const two = await changeCardState(ctx.data, { later: ["D:/b", "D:/a"] });
    assert.deepEqual(two.later.roots, ["D:/a", "D:/b"], "稍后 on more: added, once each");
    assert.equal((await changeCardState(ctx.data, { again: true })).later, null, "shown again");
    await changeCardState(ctx.data, { seen: { id: ID(1), status: "planned" } });
    await changeCardState(ctx.data, { seen: { id: ID(1), status: "done" } });
    assert.deepEqual((await readCardState(ctx.data)).seen, { [ID(1)]: "done" });
    for (let n = 0; n < 55; n++) await changeCardState(ctx.data, { seen: { id: `m-20261101t0800${String(n).padStart(2, "0")}z-0000`, status: "done" } });
    const seen = (await readCardState(ctx.data)).seen;
    assert.equal(Object.keys(seen).length, 50, "the oldest dropped");
    assert.ok(!(ID(1) in seen));
    for (const bad of [{}, null, { later: "D:/a" }, { later: [1] }, { again: "yes" }, { seen: { id: "x", status: "done" } }, { seen: { id: ID(1), status: "asleep" } }]) {
      await assert.rejects(changeCardState(ctx.data, bad), (error) => error.code === "BODY", JSON.stringify(bad));
    }
    const file = path.join(migrationsFolder(ctx.data), CARD_FILE);
    assert.equal(JSON.parse(await fs.readFile(file, "utf8")).version, 1);
    // A file of no shape, or of fields of another: read as none.
    await fs.writeFile(file, "{ not json");
    assert.deepEqual(await readCardState(ctx.data), { later: null, seen: {} });
    await fs.writeFile(file, JSON.stringify({ later: { roots: [1, "D:/c"] }, seen: { [ID(2)]: "asleep", nope: "done", [ID(3)]: "paused" } }));
    assert.deepEqual(await readCardState(ctx.data), { later: { at: null, roots: ["D:/c"] }, seen: { [ID(3)]: "paused" } });
  }

  // ---------- 4. migrationFacts: the newest first, superseded ones left out, CARD_MIGRATIONS at most ----------
  {
    const ctx = await scene();
    await writeOldDocuments(ctx.defaultRoot, [["甲", "甲"]]);
    const record = (n, status) => ({ kind: "gallery-migration", version: 1, id: ID(n), created: `2026-12-0${n}T08:00:00.000Z`, updated: `2026-12-0${n}T08:00:00.000Z`, status, step: "plan", sources: [] });
    await writeMigration(ctx.data, record(1, "done"));
    await writeMigration(ctx.data, record(2, "superseded"));
    for (const n of [3, 4, 5, 6, 7, 8]) await writeMigration(ctx.data, record(n, n === 8 ? "planned" : "failed"));
    await fs.writeFile(path.join(migrationsFolder(ctx.data), `${ID(9)}.json`), "{ broken");
    const facts = await migrationFacts({ data: ctx.data });
    assert.equal(facts.found.defaultFolder.documents, 1);
    assert.deepEqual(facts.card, { later: null, seen: {} });
    assert.equal(facts.migrations.length, CARD_MIGRATIONS);
    assert.equal(facts.migrations[0].id, ID(8), "the newest first");
    assert.ok(!facts.migrations.some((each) => each.id === ID(2)), "superseded left out");
    assert.ok(existsSync(migrationFile(ctx.data, ID(1))), "nothing removed");
  }

  // ---------- 5. the route: GET the facts (the host asked), POST the card's changes (the token asked), the stream told ----------
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "旧工作区");
    await writeOldWorkspace(ws);
    await registerWorkspace(ws, { file: path.join(ctx.data, "workspaces.json") });
    const { startProductionServer } = await import("../../src/server/production.mjs");
    const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    const heard = [];
    let stream = null;
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
      const route = `${origin}/__gallery/workspace/migration`;
      const post = (body, token = info.token, from = origin) => fetch(route, { method: "POST", headers: { Origin: from, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
      const get = (host) => new Promise((resolve, reject) => {
        const request = http.get({ host: "127.0.0.1", port: server.port, path: "/__gallery/workspace/migration", headers: { Host: host } }, (response) => {
          let body = "";
          response.on("data", (chunk) => { body += chunk; });
          response.on("end", () => resolve({ status: response.statusCode, body: body ? JSON.parse(body) : null }));
        });
        request.on("error", reject);
      });
      // The workbench's stream: told "migration" when the card's file or a state file changes.
      stream = http.get({ host: "127.0.0.1", port: server.port, path: "/__gallery/events?workspace", headers: { Host: `127.0.0.1:${server.port}` } }, (response) => {
        response.setEncoding("utf8");
        response.on("data", (chunk) => heard.push(chunk));
      });
      stream.on("error", () => {});
      const told = async (what) => {
        for (let tries = 0; tries < 100; tries++) {
          if (heard.join("").includes("data: migration")) return true;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert.fail(`the stream told "migration" when ${what}: ${heard.join("")}`);
      };

      const got = await get(`127.0.0.1:${server.port}`);
      assert.equal(got.status, 200);
      assert.equal(got.body.on, true);
      assert.deepEqual(got.body.found.workspaces.map((each) => [each.name, each.documents]), [["旧工作区", 3]]);
      assert.deepEqual(got.body.migrations, []);
      assert.equal((await get(`localhost:${server.port}`)).status, 200);
      assert.equal((await get(`attacker.example:${server.port}`)).status, 403, "another host refused (DNS rebinding)");
      assert.equal((await post({ later: [ws] }, "wrong")).status, 403, "the token asked");
      assert.equal((await post({ later: [ws] }, info.token, "http://attacker.example")).status, 403, "another origin refused");
      assert.equal((await post({ nothing: true })).status, 400, "a change of no shape");
      heard.length = 0;
      const later = await post({ later: [ws] });
      assert.equal(later.status, 200);
      assert.deepEqual((await later.json()).card.later.roots, [ws]);
      assert.deepEqual(JSON.parse(await fs.readFile(path.join(migrationsFolder(ctx.data), CARD_FILE), "utf8")).later.roots, [ws]);
      await told("the card's file changed");
      // A state file written by gallery migrate (another process): followed, the stream told, the GET's migrations with it.
      heard.length = 0;
      const plan = await makePlan({ paths: [ws] });
      await told("a state file was written");
      const after = await get(`127.0.0.1:${server.port}`);
      assert.deepEqual(after.body.migrations.map((each) => [each.id, each.status, each.counts.documents]), [[plan.id, "planned", 3]]);
      assert.deepEqual(after.body.card.later.roots, [ws]);
      assert.equal((await readMigrationStatus(ctx.data, plan.id)), "planned", "the card ran nothing");
      // The done card's 显示 beside its backup: { reveal: id } shows the backup its own state file names (never a path the page
      // sends), only a done migration's whose backup is there; the token and the origin asked as every POST's.
      const browserBefore = process.env.GALLERY_NO_SYSTEM_OPEN;
      process.env.GALLERY_NO_SYSTEM_OPEN = "1"; // reveal.mjs opens no file manager here
      try {
        assert.equal((await post({ reveal: plan.id })).status, 404, "a plan's: no backup to show");
        assert.equal((await post({ reveal: "../../outside" })).status, 404, "no migration's id");
        assert.equal((await post({ reveal: ws })).status, 404, "a path is no id");
        assert.equal((await post({ reveal: plan.id }, "wrong")).status, 403, "the token asked");
        const backup = path.join(ctx.root, "a backup");
        await fs.mkdir(backup, { recursive: true });
        await writeMigration(ctx.data, { ...plan, status: "done", step: "keep", result: { documents: 3, backup } });
        const shown = await post({ reveal: plan.id });
        const said = await shown.json();
        assert.deepEqual([shown.status, said.path, said.opened], [200, backup, false], JSON.stringify(said));
        await writeMigration(ctx.data, { ...plan, status: "done", step: "keep", result: { documents: 3, backup }, backup: { ...plan.backup, cleared: true } });
        assert.equal((await post({ reveal: plan.id })).status, 404, "a backup cleared: nothing to show");
        assert.deepEqual(JSON.parse(await fs.readFile(path.join(migrationsFolder(ctx.data), CARD_FILE), "utf8")).later.roots, [ws], "the card's own file untouched");
      } finally {
        if (browserBefore === undefined) delete process.env.GALLERY_NO_SYSTEM_OPEN;
        else process.env.GALLERY_NO_SYSTEM_OPEN = browserBefore;
      }
    } finally {
      stream?.destroy();
      await server.close();
    }
  }

  // ---------- 6. 开始迁移: POST /__gallery/migrate { source } (a source the survey found, never a path), its refusals; an old
  // workspace's addresses the page that says so (no runtime of it opened: before, while and after a migration), its other
  // requests 410 old; the folder made registered with its collection's mark (no column), shown when added again; an old
  // workspace migrated from the card as any, the server having no home of its own ----------
  {
    const ctx = await scene();
    const wsRoot = path.join(ctx.root, "报告");
    await writeOldWorkspace(wsRoot);
    await registerWorkspace(wsRoot, { file: path.join(ctx.data, "workspaces.json") });
    // A workspace with a document that will not migrate (no <head>): the whole workspace refused (blocked), nothing run.
    const broken = path.join(ctx.root, "坏的");
    await writeOldWorkspace(broken);
    await fs.mkdir(path.join(broken, "bad"), { recursive: true });
    await fs.writeFile(path.join(broken, "bad", "doc.html"), "<html><body><p>没有 head</p></body></html>\n");
    await fs.writeFile(path.join(broken, "bad", "doc.json"), `${JSON.stringify({ title: "坏的一篇", type: "report" })}\n`);
    await registerWorkspace(broken, { file: path.join(ctx.data, "workspaces.json") });
    const { startProductionServer } = await import("../../src/server/production.mjs");
    let server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    let page = null;
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
      const start = (body, { token = info.token, from = origin, type = "application/json" } = {}) => fetch(`${origin}/__gallery/migrate`, { method: "POST", headers: { Origin: from, "Content-Type": type, "X-Gallery-Token": token }, body: JSON.stringify(body) });
      const wsId = workspaceId(wsRoot), brokenId = workspaceId(broken);
      assert.equal((await start({ source: wsId }, { token: "wrong" })).status, 403, "the token asked");
      assert.equal((await start({ source: wsId }, { from: "http://attacker.example" })).status, 403, "another origin refused");
      assert.ok((await start({ source: wsId }, { type: "text/plain" })).status >= 400, "a body of another type refused");
      for (const source of [wsRoot, path.join(ctx.root, "别处"), "ws-000000", "fp-0000000000", "../报告", ""]) {
        const refused = await start({ source });
        assert.equal(refused.status, 404, `not a source found: ${source}`);
        assert.equal((await refused.json()).reason, "source");
      }
      // Blocked: planned (the card shows the plan and why), not run.
      const blocked = await start({ source: brokenId });
      assert.equal(blocked.status, 409);
      const said = await blocked.json();
      assert.equal(said.reason, "problems", "a document that will not migrate refuses the whole workspace");
      const plan = JSON.parse(await fs.readFile(migrationFile(ctx.data, said.id), "utf8"));
      assert.equal(plan.status, "planned");
      assert.equal(plan.by, "workbench", "a plan the card made says so");
      assert.ok(existsSync(path.join(broken, "gallery.json")) && existsSync(path.join(broken, "report", "doc.html")), "nothing of the blocked workspace moved");
      // An old workspace's addresses: its runtime never opened, a page's and a stream's GET the page that says so (410), any
      // other request 410 old.
      for (const address of [`/~${wsId}/generated/report.html`, `/~${wsId}/__gallery/events?slug=report`, `/~${wsId}/__gallery/workspace/info`]) {
        const old = await fetch(`${origin}${address}`);
        assert.equal(old.status, 410, `an old workspace's address: ${address}`);
        assert.match(old.headers.get("content-type") ?? "", /^text\/html/);
        assert.match(await old.text(), /旧版工作区/);
      }
      const oldPost = await fetch(`${origin}/~${wsId}/__gallery/workspace/outline`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: "{}" });
      assert.equal(oldPost.status, 410);
      assert.equal((await oldPost.json()).reason, "old");
      const until = async (what, ok, tries = 200) => {
        for (let i = 0; i < tries; i++) {
          if (await ok()) return;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert.fail(what);
      };
      const started = await start({ source: wsId });
      assert.equal(started.status, 202);
      const { id } = await started.json();
      const again = await start({ source: wsId });
      assert.equal(again.status, 409, "a source being migrated here refused");
      assert.deepEqual(await again.json(), { ok: false, reason: "busy", id, message: "这处内容正在迁移" });
      await until("the migration done", async () => (await readMigrationStatus(ctx.data, id)) === "done", 1200);
      const record = JSON.parse(await fs.readFile(migrationFile(ctx.data, id), "utf8"));
      assert.equal(record.by, "workbench");
      // The old workspace's requests, after the migration as before it: 410 (an address a reader may have kept), never a runtime of it.
      const old = await fetch(`${origin}/~${wsId}/__gallery/workspace/info`);
      assert.equal(old.status, 410);
      assert.match(old.headers.get("content-type") ?? "", /^text\/html/);
      // A page's address of it (its document's, its root), GET and HEAD, after the migration too: the page that says so (410).
      await saysOldPage(origin, wsId, "after it");
      // A save of a page open since before the upgrade: 410 old; its stream's GET the page that says so.
      const save = await fetch(`${origin}/~${wsId}/__gallery/edit/commit`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: "{}" });
      assert.equal(save.status, 410, "after it, a save of a page of before");
      assert.equal((await save.json()).reason, "old");
      assert.equal((await fetch(`${origin}/~${wsId}/__gallery/events?slug=report`)).status, 410, "after it, a page of before's stream");
      // The result's map has the document's new file, in the folder the workspace became.
      const moved = record.result?.map?.find((each) => each.slug === "report");
      assert.equal(moved?.title, "季度经营报告");
      assert.ok(moved.fileId && moved.path.endsWith(".html") && existsSync(moved.path), `the new file, as the result's map has it: ${JSON.stringify(moved)}`);
      const project = String(moved.folder).startsWith("fp-") ? moved.folder : `fp-${moved.folder}`;
      // A workspace with nesting: its subpages in its pages' folders (docs/folders.md "Migration": the sidebar), its folder a column
      // of its own (no collection, none of its mark); the result says how many subpages and that the order was written.
      const file = path.join(ctx.data, "folders.json");
      const entry = readFolders({ file }).folders.find((each) => path.resolve(each.root) === path.resolve(wsRoot));
      assert.ok(entry && !entry.collection, "registered, no collection's mark");
      assert.equal(project, `fp-${entry.id}`, "the folder the result's map names");
      assert.ok(foldersShown({ registry: readFolders({ file }), columns: true }).includes(project), "a column of its own");
      assert.equal(folderFacts(readFolders({ file }))[project].collection, undefined);
      assert.deepEqual(record.result.subpages, [{ root: record.sources[0].root, count: 1, order: true }]);
      assert.equal(cardOf(record).result.subpages, 1, "the card's done page: how many subpages");
      assert.deepEqual(cardOf(record).result.folders.map((each) => each.subpages), [1], "each folder's line: its own subpages");
      assert.ok(existsSync(path.join(wsRoot, "季度经营报告", "三季度数据附录.html")), "the subpage in its page's folder");
      assert.deepEqual(await addFolder(wsRoot, { file, show: true }), { id: project, root: entry.root, added: false }, "added again: already added");
    } finally {
      page?.destroy();
      await server.close();
    }
    // An old workspace registered while a server runs: the app host's home is the app root (a path never made: G9), and the old
    // one is migrated from the card as any other, by this server (there is no runtime of it to stop).
    const own = path.join(ctx.root, "自己的");
    await writeOldWorkspace(own);
    await registerWorkspace(own, { file: path.join(ctx.data, "workspaces.json") });
    server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
      assert.equal(path.resolve(info.server.home), path.resolve(internalWorkspace()), "the app host's home");
      assert.ok(!existsSync(internalWorkspace()), "never made (G9)");
      const card = await (await fetch(`${origin}/__gallery/workspace/migration`)).json();
      assert.ok(card.found.workspaces.some((each) => each.ws === workspaceId(own)), "the card names it");
      const taken = await fetch(`${origin}/__gallery/migrate`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify({ source: workspaceId(own) }) });
      assert.equal(taken.status, 202);
      const { id } = await taken.json();
      for (let i = 0; i < 1200 && (await readMigrationStatus(ctx.data, id)) !== "done"; i++) await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(await readMigrationStatus(ctx.data, id), "done", "migrated by this server");
      assert.ok(!existsSync(path.join(own, "gallery.json")), "its workspace's marker gone: migrated in place");
      assert.equal((await fetch(`${origin}/__gallery/workspace/info`)).status, 200, "the app host as it was");
    } finally {
      await server.close();
    }
  }
  // ---------- 7. the security review of 4a-2: one folder however spelt (H1: a workspace registered through a junction; the
  // default folder an old workspace named through one, the app host having no home of its own), a run of this server's that ended with its state file
  // unwritten (L1), a second plan of a workspace being migrated (L2), the card's facts asked from away (L5), a folder whose
  // collection is gone (L4) ----------
  {
    const ctx = await scene();
    const real = path.join(ctx.root, "real");
    const link = path.join(ctx.root, "link");
    const wsReal = path.join(real, "报告");
    await writeOldWorkspace(wsReal);
    nodeFs.symlinkSync(real, link, "junction");
    const wsLink = path.join(link, "报告");
    await registerWorkspace(wsLink, { file: path.join(ctx.data, "workspaces.json") });
    const linkId = workspaceId(wsLink), realId = workspaceId(nodeFs.realpathSync.native(wsReal));
    assert.notEqual(linkId, realId, "two spellings, two ids");
    // The plan: by its real path; the registry's spelling kept as an alias, the ids of both.
    const planned = await planMigration({ paths: [wsLink], data: ctx.data, assets: ctx.assets });
    const source = planned.sources[0];
    assert.equal(source.root, nodeFs.realpathSync.native(wsReal), "planned by its real path");
    assert.ok((source.aliases ?? []).some((alias) => path.resolve(alias) === path.resolve(wsLink)), `the registry's spelling an alias: ${JSON.stringify(source.aliases)}`);
    assert.deepEqual([...source.workspaceIds].sort(), [linkId, realId].sort(), "both ids");
    assert.deepEqual(cardOf({ ...planned, id: ID(7) }).sources[0].workspaceIds.sort(), [linkId, realId].sort(), "the card is told both");
    const { startProductionServer } = await import("../../src/server/production.mjs");
    const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    let page = null;
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
      const start = (body) => fetch(`${origin}/__gallery/migrate`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) });
      const until = async (what, ok, tries = 200) => {
        for (let i = 0; i < tries; i++) {
          if (await ok()) return;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        assert.fail(what);
      };
      // L5: the facts read by the workbench's own page (same-origin), a command (no such header); never from away.
      const facts = (headers = {}) => new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port: server.port, path: "/__gallery/workspace/migration", headers: { Host: `127.0.0.1:${server.port}`, ...headers } }, (response) => { response.resume(); resolve(response.statusCode); }).on("error", reject));
      assert.equal(await facts(), 200, "a command's read");
      assert.equal(await facts({ "Sec-Fetch-Site": "same-origin" }), 200, "the workbench's read");
      assert.equal(await facts({ "Sec-Fetch-Site": "cross-site" }), 403, "another site's no-cors read refused");
      assert.equal(await facts({ "Sec-Fetch-Site": "same-site" }), 403, "another port's read refused");
      assert.equal(await facts({ Origin: "http://attacker.example" }), 403, "another origin refused");
      assert.equal(await facts({ Origin: origin }), 200, "its own origin");
      // The registry's spelling an old workspace's address (no runtime of it opened), then 开始迁移 { source: its id }.
      assert.equal((await fetch(`${origin}/~${linkId}/__gallery/workspace/info`)).status, 410, "the junction's spelling: the old address's page");
      const started = await start({ source: linkId });
      assert.equal(started.status, 202);
      const { id } = await started.json();
      // A second 开始迁移, and a second plan of the same workspace run by its id ({ id }, an Agent's): busy (H1, L2).
      const again = await start({ source: linkId });
      assert.equal(again.status, 409, "a second 开始迁移 of it refused");
      assert.equal((await again.json()).reason, "busy");
      const second = await writeMigration(ctx.data, await planMigration({ paths: [wsReal], data: ctx.data, assets: ctx.assets }));
      const other = await start({ id: second.id, from: "workbench" });
      assert.equal(other.status, 409, "another plan of it refused while it runs");
      assert.deepEqual(await other.json(), { ok: false, reason: "busy", id, message: "这处内容正在迁移" });
      // Its requests by the other spelling: the old address's page, while it runs as before it.
      assert.equal((await fetch(`${origin}/~${linkId}/__gallery/workspace/info`)).status, 410, "the junction's spelling answered 410 while it runs");
      await saysOldPage(origin, linkId, "while it runs");
      await until("the migration done", async () => (await readMigrationStatus(ctx.data, id)) === "done", 1200);
      assert.equal((await fetch(`${origin}/~${linkId}/__gallery/workspace/info`)).status, 410, "after: 410 old");
      const moved = JSON.parse(await fs.readFile(migrationFile(ctx.data, id), "utf8")).result?.map?.find((each) => each.slug === "report");
      assert.ok(moved?.fileId && existsSync(moved.path), `its new file: ${JSON.stringify(moved)}`);
      const registry = JSON.parse(await fs.readFile(path.join(ctx.data, "workspaces.json"), "utf8"));
      assert.ok(!registry.workspaces.some((each) => path.resolve(each.root).toLowerCase() === path.resolve(wsLink).toLowerCase()), "the registry's spelling taken away");
      const marks = JSON.parse(await fs.readFile(path.join(migrationsFolder(ctx.data), "migrated.json"), "utf8")).roots.map((each) => path.resolve(each.root).toLowerCase());
      assert.ok(marks.includes(path.resolve(wsLink).toLowerCase()) && marks.includes(nodeFs.realpathSync.native(wsReal).toLowerCase()), "migrated.json names both");
      // L1: a running record of this very process that is none of the server's runs (it ended with its state file unwritten):
      // not running (the card says it stopped), never busy.
      const stuckRoot = path.join(ctx.root, "卡住的");
      await writeOldWorkspace(stuckRoot);
      await registerWorkspace(stuckRoot, { file: path.join(ctx.data, "workspaces.json") });
      const stuck = await planMigration({ paths: [stuckRoot], data: ctx.data, assets: ctx.assets });
      await writeMigration(ctx.data, { ...stuck, status: "running", step: "backup", owner: { pid: process.pid, nonce: "x", via: "server", started: new Date().toISOString() } });
      const told = await (await fetch(`${origin}/__gallery/workspace/migration`)).json();
      assert.equal(told.migrations.find((each) => each.id === stuck.id)?.owner?.alive, false, "the card: its run gone");
      const stuckStart = await start({ source: workspaceId(stuckRoot) });
      assert.notEqual((await stuckStart.clone().json()).reason, "busy", "never busy for it");
      const stuckRun = await stuckStart.json();
      if (stuckRun.id) await until("the new run's end", async () => !["running", "planned"].includes(await readMigrationStatus(ctx.data, stuckRun.id)), 1200);
    } finally {
      page?.destroy();
      await server.close();
    }
    // L4: a folder a collection shows has no column while the collection is there; its collection gone, a column again (a
    // migration planned before 0.5.0's subpages registered a nested workspace's folder so: src/migrations/run.mjs; none now).
    const file = path.join(ctx.data, "folders.json");
    assert.ok(!readFolders({ file }).folders.some((each) => each.collection), "a migration now marks no folder with a collection");
    const marked = path.join(ctx.root, "marked");
    await fs.mkdir(marked, { recursive: true });
    await addFolder(marked, { file, collection: "c-old" });
    const hidden = readFolders({ file }).folders.find((each) => each.collection);
    assert.ok(hidden, "a folder of a collection");
    const project = `fp-${hidden.id}`;
    assert.ok(!foldersShown({ registry: readFolders({ file }), columns: true }).includes(project), "no column");
    assert.ok(!foldersShown({ registry: readFolders({ file }), columns: true, collections: new Set([hidden.collection]) }).includes(project), "no column while its collection is there");
    assert.ok(foldersShown({ registry: readFolders({ file }), columns: true, collections: new Set() }).includes(project), "its collection gone: a column");
  }
  // H1: the default folder an old workspace named through a junction: an Agent's plan of it by its real path, its plan run from
  // the card ({ id }) migrating it here (no workspace is the app host's own, so there is no runtime of it to be stopped first).
  {
    const ctx = await scene();
    const real = path.join(ctx.root, "real");
    const link = path.join(ctx.root, "link");
    await writeOldWorkspace(path.join(real, "Gallery"));
    nodeFs.symlinkSync(real, link, "junction");
    const home = path.join(link, "Gallery");
    process.env.GALLERY_DEFAULT_WORKSPACE = home;
    const { startProductionServer } = await import("../../src/server/production.mjs");
    const server = await startProductionServer({ port: 0, web: null, signals: false, log: quiet });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
      const start = (body) => fetch(`${origin}/__gallery/migrate`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) });
      const card = await (await fetch(`${origin}/__gallery/workspace/migration`)).json();
      assert.ok(card.found.workspaces.length, "the card names the old workspace");
      const plan = await makePlan({ paths: [] });
      assert.equal(plan.sources[0].root, nodeFs.realpathSync.native(path.join(real, "Gallery")), "an Agent's plan: the real path");
      const viaId = await start({ id: plan.id, from: "workbench" });
      assert.equal(viaId.status, 202, "its plan run from the card");
      for (let i = 0; i < 1200 && (await readMigrationStatus(ctx.data, plan.id)) !== "done"; i++) await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(await readMigrationStatus(ctx.data, plan.id), "done");
      assert.ok(!existsSync(path.join(real, "Gallery", "gallery.json")), "migrated in place, by its real path");
      assert.ok(!existsSync(internalWorkspace()), "the app host's home never made (G9)");
      assert.equal((await fetch(`${origin}/__gallery/workspace/info`)).status, 200, "the app host as it was");
    } finally {
      await server.close();
    }
  }
  console.log(`Checked the migration card (stage 4a-2): the old content found by names alone (the default folder's old workspace, the registry's, a local folder's old documents, a migrated one left out, the default folder's old documents, nothing), no document read; a real plan's notes (a name no system takes, taken, in case alone, a user's file left), a problem first, ${PLAIN_SHOWN} plain ones listed; every field missing or of another shape, a status not known, 4a-1's later fields, a run whose process ended; the card's own file (稍后, seen kept to 50, changes of no shape refused, a broken file); the newest ${CARD_MIGRATIONS} migrations, superseded left out; the route's host, token and origin, a change refused, the stream told, 显示 of a done migration's backup alone (by its state file, never a path; cleared, nothing); 开始迁移 from a source found (never a path), blocked and busy, an old workspace's addresses the page that says so (410; a page's address, GET and HEAD, so while and after a migration too), its other requests 410 old (a save, a stream), the result's map naming the new file, a nested workspace's folder a column of its own (its subpages beside their pages, no collection); one folder however spelt (a workspace registered through a junction: planned by its real path with the other spelling an alias and both ids, a second start and another plan of it busy, the result's map naming its new file, the registry's spelling taken away, migrated.json naming both; the default folder named through a junction migrated from its plan's id, the app host having no home of its own; an old workspace registered while a server runs migrated from the card), a run of this server's gone with its state file left running (not busy, its owner not alive), the card's facts never read from away, a folder whose collection is gone given a column.`);
} finally {
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await fs.rm(base, { recursive: true, force: true }).catch(() => {});
}

async function readMigrationStatus(data, id) {
  return JSON.parse(await fs.readFile(migrationFile(data, id), "utf8")).status;
}

// Workspace `ws`'s page addresses (a document's, with ?present, its root with and without the slash) asked as a browser's tab does,
// a GET and a HEAD: the page that says it is an old workspace's (410, HTML, its own policy framed by this server alone, no-store),
// none of the document's words; the HEAD without a body. `when` says which moment.
async function saysOldPage(origin, ws, when) {
  for (const address of [`/~${ws}/generated/report.html`, `/~${ws}/generated/report.html?present`, `/~${ws}/`, `/~${ws}`]) {
    const got = await fetch(`${origin}${address}`, { cache: "no-store" });
    assert.equal(got.status, 410, `${when}, a page's address: ${address}`);
    assert.match(got.headers.get("content-type") ?? "", /^text\/html/, `${when}: ${address}`);
    assert.match(got.headers.get("content-security-policy") ?? "", /default-src 'none'.*frame-ancestors 'self'/, `${when}: ${address}`);
    assert.equal(got.headers.get("cache-control"), "no-store", `${when}: ${address}`);
    const text = await got.text();
    assert.match(text, /这是旧版工作区的地址/, `${when}: ${address}`);
    assert.ok(!text.includes("三季度收入"), `${when}, none of its words: ${address}`);
    const head = await fetch(`${origin}${address}`, { method: "HEAD", cache: "no-store" });
    assert.equal(head.status, 410, `${when}, a HEAD: ${address}`);
    assert.match(head.headers.get("content-type") ?? "", /^text\/html/, `${when}, a HEAD: ${address}`);
    assert.equal(await head.text(), "", `${when}, a HEAD without a body: ${address}`);
  }
}
