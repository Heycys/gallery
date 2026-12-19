import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { identityParts } from "../core/documents/identity.mjs";
import { newFileId, newFolderId, newNativeId, nativeIdOf } from "../core/ids.mjs";
import { hashOf } from "../editor/source/html.mjs";
import { lookOf, ownLookOf } from "../shared/document-look.mjs";
import { folderKey, readFolders } from "../shared/folders.mjs";
import { fileLanguage } from "../shared/file-language.mjs";
import { internalWorkspace } from "../shared/gallery-paths.mjs";
import { folderProjectId } from "../shared/project-id.mjs";
import { folderNameRefusal } from "../shared/subpages.mjs";
import { baseOf, checkConversion, convertDocument, driveOf, isGalleryFile } from "./convert.mjs";
import { planGlobals } from "./globals.mjs";
import { defaultFolderPath, workspaceId } from "./legacy-ids.mjs";
import { readRegistry } from "./legacy-registry.mjs";
import { GALLERY_FOLDER, SKIPPED, WORKSPACE_FILE, exists, filesUnder, folderDocuments, fromPosix, oldDocumentIn, readJsonFile, sha256Of, stateOf, throughLink, toPosix, workspaceDocuments, workspaceGlobals, workspaceLinkNames, workspaceLinks, workspaceMark, workspaceOutline } from "./legacy.mjs";
import { assetName, longPath, nameOfTitle, namesIn } from "./names.mjs";
import { MIGRATION_KIND, STATE_VERSION, idsOfSource, listMigrations, newMigrationId } from "./store.mjs";
import { oldTree, storedTree, treeSource } from "./tree.mjs";
import { planWebLinks } from "./weblinks.mjs";

/** Why a document is not migrated (`problem`), as the command says it (the card says its own by the code). */
export const PROBLEM_SAID = Object.freeze({
  unreadable: "读不出来",
  head: "没有 <head>",
  structure: "没有 main.doc-page（不是 Gallery 文档的结构）",
  verify: "转换以后和原文对不上",
  linked: "它的文件经过联接或符号链接，在别的地方",
  source: "它所在的文件夹迁不了",
});

// The first two steps of the protocol (7.5): 发现 and 计划 (4a, docs/folders.md "Migration"). Reads alone, and writes
// nothing but what the caller does with the record it makes (the state file: ./store.mjs).
//
// 发现: what `gallery migrate [路径]` names, or, with no path, every old thing of this computer: the default folder when it is
// an old workspace, every workspace of the registry (workspaces.json) that is one, every registered local folder holding old
// documents. A path names a workspace (its gallery.json Gallery's), a folder holding old documents at any depth (a project's,
// a local folder's: no gallery.json of its own), or one old document (its folder, or its doc.html). Gallery's own workspace in
// the data folder (<data>/workspace: the old runtime's with the switch on) is never one (said, if it holds documents).
//
// 计划: for each source, each document's new file (in place: <slug>/doc.html → <标题>.html in the folder <slug>/ is in), its
// attachments' new names (<slug>/assets/x → assets/<标题>-x), what stays (materials/, the user's files), its state (history
// made new files, 批注, what is archived, what is dropped), its links, a planned file id and Native ID; a workspace's global
// things (./globals.mjs), its sidebar (nesting kept as a collection), what becomes of its registration; what cannot be migrated
// and why; the backup (where, how much) — and the digest of every source file read (size and time, the documents' content
// hashed), which the run checks before it commits.

const sum = (values) => values.reduce((total, value) => total + value, 0);
const posixDir = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const joinRel = (dir, name) => (dir ? `${dir}/${name}` : name);
const realOf = async (target) => fs.realpath(target).catch(() => path.resolve(target));
const within = (inner, outer, platform) => {
  const relative = path.relative(folderKey(outer, platform), folderKey(inner, platform));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
};
const same = (a, b, platform) => folderKey(a, platform) === folderKey(b, platform);
// The look the documents of workspace `root` showed where their own doc.json said nothing (0.4.3's workspaceLook): the user's
// one default (appearance.json of data folder `data`, which the migration leaves where it is, the same after) once it was
// chosen; until then the workspace's own, gallery.json's `look` (its 应用到全部文档 before the default was the user's,
// 2026-11-11), which nothing keeps after (gallery.json goes; settings.json, where its keys are merged, is read for no look).
// That one is given to each of its documents under their own choices (planSource), so that each looks as it did.
async function workspaceShownLook(root, data) {
  const global = await readJsonFile(path.join(data, "appearance.json"));
  if (global && typeof global.look === "object" && !Array.isArray(global.look)) return {};
  return lookOf(workspaceMark(root).value?.look);
}
// A document's look for its new file (convert.mjs writes it as gallery:look): its own choices (ownLookOf: a default too) over
// `shared` (workspaceShownLook's), null for none.
const lookFor = (own, shared) => {
  const look = { ...lookOf(shared), ...ownLookOf(own) };
  return Object.keys(look).length ? look : null;
};
const isoOf = (value) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);

/** The places of the migration's context: { data, assets, platform, defaultFolder, internal, language (the file language: the words it writes into files) }. */
export function migrationContext({ data, assets, platform = process.platform, env = process.env } = {}) {
  return { data, assets, platform, language: fileLanguage(env), defaultFolder: path.resolve(defaultFolderPath({ env })), internal: path.resolve(internalWorkspace({ env })) };
}

// ---------- 发现 ----------

/**
 * The sources `paths` names (none: this computer's), and what was passed over: { sources: [{ root, kind: "workspace" |
 * "folder" | "document", only (a document's dir, kind document), folder: { id (project id), root } (the registered local
 * folder it is in or is), default (the default folder) }], skipped: [{ path, reason }] }.
 */
export async function discover(paths, ctx) {
  const { platform } = ctx;
  const registered = readFolders({ file: path.join(ctx.data, "folders.json") }).folders;
  const folderOf = (root) => registered.find((entry) => same(entry.root, root, platform) || within(root, entry.root, platform)) ?? null;
  const sources = [];
  const skipped = [];
  const add = (source) => {
    if (sources.some((each) => same(each.root, source.root, platform) && each.only === source.only)) return;
    sources.push(source);
  };
  const internal = async (root) => same(await realOf(root), await realOf(ctx.internal), platform);
  const defaultReal = await realOf(ctx.defaultFolder);
  const registeredRoots = readRegistry({ file: path.join(ctx.data, "workspaces.json") }).workspaces.map(({ root }) => path.resolve(root));
  // A workspace root's other spellings, kept beside it (`aliases`): the default folder's and the registry's that are this folder
  // by their real paths (a junction, a symbolic link, an 8.3 name, the case). migrated.json marks each, the registry's entry
  // of each is taken away, and the plan names their workspace ids (`workspaceIds`), which the server's routes, the pages of
  // it and the workbench know it by (the security review of 4a-2, H1).
  const spellingsOf = async (root, named) => {
    const out = [];
    for (const each of [named, ctx.defaultFolder, ...registeredRoots]) {
      if (same(each, root, platform) || out.some((other) => same(other, each, platform))) continue;
      if (same(await realOf(each), root, platform)) out.push(path.resolve(each));
    }
    return out;
  };
  // Each root by its real path (the review of 4a, M6: a workspace named through a junction was registered by its real path and
  // its files by paths leaving it); the default folder's other spelling kept beside it (migrated.json names both).
  const asWorkspace = async (named) => {
    const root = await realOf(named);
    if (await internal(root)) {
      if ((await workspaceDocuments(root)).length) skipped.push({ path: root, reason: "internal" });
      return;
    }
    const entry = folderOf(root);
    const isDefault = same(root, defaultReal, platform) || same(root, ctx.defaultFolder, platform);
    const aliases = await spellingsOf(root, named);
    add({ root, kind: "workspace", folder: entry ? { id: folderProjectId(entry.id), root: entry.root } : null, default: isDefault, ...(aliases.length ? { aliases } : {}) });
  };
  if (paths.length) {
    for (const written of paths) {
      const typed = await realOf(path.resolve(String(written).trim().replace(/^"(.*)"$/, "$1")));
      const stat = await fs.stat(typed).catch(() => null);
      if (!stat) {
        skipped.push({ path: typed, reason: "missing" });
        continue;
      }
      const dir = stat.isDirectory() ? typed : path.dirname(typed);
      if (!stat.isDirectory() && !/^(?:doc|report)\.html$/i.test(path.basename(typed))) {
        skipped.push({ path: typed, reason: "not-old" });
        continue;
      }
      if (stat.isDirectory() && workspaceMark(dir).ours) {
        await asWorkspace(dir);
        continue;
      }
      const names = await fs.readdir(dir).catch(() => []);
      // An old document, by the one rule (src/core/documents/legacy.mjs legacySource; ./legacy.mjs oldDocumentIn): in an old
      // workspace a folder holding doc.html (or report.html) alone is one, as the old runtime listed it; anywhere else only both
      // files of a pair whose .html reads as one (a <main class="doc-page">, no gallery:format), never at a registered folder's
      // root (folderDocuments' rule, the folder scan's). A lone doc.html or report.html (MF-16c), one with a data file of its name
      // beside it (MF-16d: a dashboard's report.html and report.json) is a plain page: a document of it planned here was none
      // that folderDocuments then found, or one it could not migrate (no main.doc-page), a dead end either way.
      const parent = path.dirname(dir);
      const inWorkspace = workspaceMark(parent).ours;
      const named = await oldDocumentIn(dir, names, { workspace: inWorkspace, root: registered.some((entry) => same(entry.root, dir, platform)) });
      if (named) {
        if (inWorkspace) {
          skipped.push({ path: dir, reason: "in-workspace", workspace: parent });
          continue;
        }
        const entry = folderOf(parent);
        add({ root: parent, kind: "document", only: path.basename(dir), folder: entry ? { id: folderProjectId(entry.id), root: entry.root } : null, default: false });
        continue;
      }
      if (!stat.isDirectory()) {
        skipped.push({ path: typed, reason: "not-old" });
        continue;
      }
      const docs = await folderDocuments(dir);
      if (!docs.length) {
        skipped.push({ path: dir, reason: "nothing" });
        continue;
      }
      const entry = folderOf(dir);
      add({ root: dir, kind: "folder", folder: entry ? { id: folderProjectId(entry.id), root: entry.root } : null, default: false });
    }
    return { sources, skipped };
  }
  if (workspaceMark(ctx.defaultFolder).ours) await asWorkspace(ctx.defaultFolder);
  for (const { root } of readRegistry({ file: path.join(ctx.data, "workspaces.json") }).workspaces) {
    if (workspaceMark(root).ours) await asWorkspace(root);
  }
  for (const entry of registered) {
    if (!(await exists(entry.root))) continue;
    // A workspace in the folder is migrated as one (folderDocuments looks into none); the folder's other old documents too.
    const docs = await folderDocuments(entry.root);
    if (docs.length) add({ root: entry.root, kind: "folder", folder: { id: folderProjectId(entry.id), root: entry.root }, default: false });
  }
  return { sources, skipped };
}

// ---------- 计划 ----------

/**
 * A plan of the sources `paths` names (planMigration's record, below), for data folder `data`, asset folder `assets`. `now`,
 * `platform`, `env`: the tests'. Resolves to the record (not written: the caller writes it).
 */
export async function planMigration({ paths = [], data, assets, now = Date.now(), platform = process.platform, env = process.env, backup = null } = {}) {
  const ctx = migrationContext({ data, assets, platform, env });
  const found = await discover(paths, ctx);
  const nativeIds = new Set();
  const sources = [];
  for (const [index, source] of found.sources.entries()) sources.push(await planSource({ ...source, index }, ctx, nativeIds));
  const documents = sources.flatMap((source) => source.documents);
  const record = {
    kind: MIGRATION_KIND,
    version: STATE_VERSION,
    id: newMigrationId(now),
    created: new Date(now).toISOString(),
    updated: new Date(now).toISOString(),
    status: "planned",
    step: "plan",
    asked: paths.map((each) => path.resolve(each)),
    platform,
    places: { data: path.resolve(data), assets: path.resolve(assets) },
    found: {
      sources: sources.length,
      workspaces: sources.filter((source) => source.kind === "workspace").length,
      documents: documents.length,
      migrating: documents.filter((doc) => !doc.problem).length,
      assets: sum(documents.map((doc) => doc.assets.length)),
      history: sum(documents.map((doc) => doc.state.history?.versions ?? 0)),
      skipped: found.skipped,
    },
    sources,
    digest: null,
    backup: null,
    progress: null,
    reason: null,
    result: null,
  };
  record.digest = await digestOf(record);
  record.backup = await backupPlan(record, ctx, backup);
  record.blockers = await blockersOf(record, { data, platform });
  record.blocked = record.blockers[0] ?? null;
  return record;
}

/**
 * Why plan `record` cannot run now, the most important first ([] where it can): each { code, message, ... } (the card says its
 * own by the code; the command, `message`). What the plan saw, made again before the run begins and as its commit begins
 * (./run.mjs: what changed meanwhile):
 *   holds-folder  a source holds a local folder registered (one file would be two folders'): { folders }
 *   problems      a workspace holding a document that will not migrate: the whole workspace refused (taken apart, it would
 *                 leave that document in a folder that is no workspace any more): { documents: [{ html, title, problem }] }
 *   backup-place  the backup's folder in a source, or in a registered local folder (it would be listed, synced, migrated)
 *   in-commit     another migration of one of these sources is in the middle of its commit: { id }
 * `context`: { data, platform, self (this migration's id: not one in its commit) }.
 */
export async function blockersOf(record, { data, platform = record.platform ?? process.platform, self = record.id } = {}) {
  const out = [];
  const registered = readFolders({ file: path.join(data, "folders.json") }).folders;
  for (const source of record.sources) {
    const holds = registered.filter((entry) => within(entry.root, source.root, platform) && !same(entry.root, source.root, platform));
    if (holds.length) out.push({ code: "holds-folder", root: source.root, folders: holds.map((entry) => entry.root), message: `${source.root} 里面有已经添加的本地文件夹 ${holds.map((entry) => entry.root).join("、")}（一个文件不能归两个文件夹管）：先在 Gallery 里移除那个文件夹，或只迁移它外面的文档，再重新运行 gallery migrate` });
    // To be registered, and a local folder registered since that is it or holds it: the plan's registration no longer holds.
    const over = source.register === "add" ? registered.find((entry) => same(entry.root, source.root, platform) || within(source.root, entry.root, platform)) : null;
    if (over) out.push({ code: "in-folder", root: source.root, folders: [over.root], message: `计划之后，${source.root} ${same(over.root, source.root, platform) ? "被添加成了本地文件夹" : `所在的 ${over.root} 被添加成了本地文件夹`}：重新运行 gallery migrate 做一份新计划` });
  }
  for (const source of record.sources) {
    if (source.kind !== "workspace") continue;
    const bad = source.documents.filter((doc) => doc.problem && doc.problem !== "source");
    if (!bad.length) continue;
    const documents = bad.map((doc) => ({ html: fromPosix(source.root, doc.html), title: doc.title, problem: doc.problem }));
    out.push({
      code: "problems",
      root: source.root,
      documents,
      message: `工作区 ${source.root} 里有 ${bad.length} 篇文档迁不了（${bad.slice(0, 5).map((doc) => `${doc.html}：${PROBLEM_SAID[doc.problem] ?? doc.problem}`).join("；")}${bad.length > 5 ? "…" : ""}），整个工作区先不迁（迁了它，这几篇就留在一个不再是工作区的文件夹里）。可以修好这几篇的 HTML（Gallery 文档要有 <head> 和 <main class="doc-page">），或先把它们的文件夹移出工作区，再重新运行 gallery migrate`,
    });
  }
  const backup = record.backup?.root;
  if (backup) {
    const inside = record.sources.find((source) => within(backup, source.root, platform) || same(backup, source.root, platform));
    const folder = registered.find((entry) => within(backup, entry.root, platform) || same(backup, entry.root, platform));
    if (inside || folder) out.push({ code: "backup-place", root: backup, message: `备份的位置 ${backup} 在${inside ? `要迁的文件夹 ${inside.root}` : `已经添加的本地文件夹 ${folder.root}`}里面（备份会被当成文档列出、同步，甚至被再迁一次）：--backup 换一个在它们外面的文件夹，再重新运行 gallery migrate` });
  }
  const key = (root) => folderKey(root, platform);
  const roots = new Set(record.sources.map((source) => key(source.root)));
  for (const each of await listMigrations(data).catch(() => [])) {
    if (each.id === self || !["running", "paused", "failed"].includes(each.status) || (each.step !== "commit" && each.step !== "keep")) continue;
    if (!each.sources?.some((source) => roots.has(key(source.root)))) continue;
    out.push({ code: "in-commit", id: each.id, message: `迁移 ${each.id} 已经提交了一半（同一个文件夹）：先运行 gallery migrate --run ${each.id} 把它做完` });
  }
  return out;
}

// The title an old document had: its doc.json's, else its <title>, else its first heading's words, else its folder's name.
function titleOf(meta, text, slug) {
  if (typeof meta.title === "string" && meta.title.trim()) return meta.title.trim();
  const parts = identityParts(text);
  if (parts.title && parts.title.trim()) return parts.title.replace(/\s+/g, " ").trim();
  const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(text)?.[1]?.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  return heading || slug;
}

// What source `source` plans: its documents (each to its new file), its links, its global things, its sidebar, its folder.
async function planSource(source, ctx, nativeIds) {
  const { platform } = ctx;
  const root = source.root;
  const workspace = source.kind === "workspace";
  const all = workspace ? await workspaceDocuments(root) : await folderDocuments(root);
  const picked = source.kind === "document" ? all.filter((doc) => doc.dir === source.only) : all;
  const legacyInstructions = workspace ? picked.filter((doc) => doc.instructions) : [];
  const docs = picked.filter((doc) => !doc.instructions);
  const problems = [];
  // Its registration: a workspace is added as a local folder (after its gallery.json goes); one in a registered folder is that
  // folder's already; one holding a registered folder cannot be (one file would be two folders'): not migrated.
  const registered = readFolders({ file: path.join(ctx.data, "folders.json") }).folders;
  const holds = registered.filter((entry) => within(entry.root, root, platform));
  if (holds.length) problems.push({ code: "holds-folder", folders: holds.map((entry) => entry.root) });
  const register = source.folder ? "within" : workspace ? "add" : "none";
  const folderId = source.folder?.id ?? (register === "add" ? folderProjectId(newFolderId()) : null);
  const folderRoot = source.folder?.root ?? (register === "add" ? root : null);
  const sharedLook = workspace ? await workspaceShownLook(root, ctx.data) : {};

  // Names taken in each folder a new file goes into: what is there, and what the plan gives.
  const taken = new Map(); // dir (posix, of root) -> namesIn
  const namesAt = async (dir) => {
    if (!taken.has(dir)) taken.set(dir, namesIn(await fs.readdir(fromPosix(root, dir)).catch(() => []), { platform }));
    return taken.get(dir);
  };
  const assetTaken = new Map(); // dir/assets path key -> Set of keys
  const assetKeys = async (dir) => {
    if (!assetTaken.has(dir)) {
      const links = [];
      const there = await filesUnder(fromPosix(root, joinRel(dir, "assets")), { links });
      assetTaken.set(dir, new Set([...there, ...links].map((each) => (platform === "win32" || platform === "darwin" ? each.normalize("NFC").toLowerCase() : each.normalize("NFC")))));
    }
    return assetTaken.get(dir);
  };
  const keyOf = (relative) => (platform === "win32" || platform === "darwin" ? relative.normalize("NFC").toLowerCase() : relative.normalize("NFC"));

  // The old sidebar's nesting kept as it was (the user's of 2026-12-17: 用户之前是怎么放置的那么迁移或就还是一模一样的): a document
  // under another in any column becomes a subpage, in the folder beside its page named as the page is (方案.html and 方案/; ./tree.mjs
  // reads the tree from wherever 0.4.x kept it). The documents planned parents first, each in the old sidebar's order.
  const wsId = workspace ? workspaceId(root, platform) : null;
  const wsIds = workspace ? [...new Set([wsId, ...(source.aliases ?? []).map((alias) => workspaceId(alias, platform))])] : null;
  const treeAt = workspace ? await treeSource(source, ctx) : null;
  const tree = treeAt ? oldTree({ primary: storedTree(treeAt.primary), secondary: storedTree(treeAt.secondary), ids: wsIds, home: treeAt.home }) : { order: [], parentOf: new Map() };
  const bySlug = new Map(docs.map((doc) => [doc.slug, doc]));
  // A document's page: the nearest document above it (a web link a document sat under is none: its documents go to the link's page).
  const pageOf = new Map();
  for (const doc of docs) {
    const seen = new Set([doc.slug]);
    let up = tree.parentOf.get(doc.slug) ?? null;
    while (up !== null && !bySlug.has(up) && !seen.has(up)) {
      seen.add(up);
      up = tree.parentOf.get(up) ?? null;
    }
    pageOf.set(doc.slug, up !== null && bySlug.has(up) && !seen.has(up) ? up : null);
  }
  const kidsOf = new Map();
  const rank = new Map(tree.order.map((slug, index) => [slug, index]));
  const byRank = (a, b) => (rank.get(a.slug) ?? Infinity) - (rank.get(b.slug) ?? Infinity) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  for (const doc of docs) {
    const page = pageOf.get(doc.slug);
    if (page !== null) kidsOf.set(page, [...(kidsOf.get(page) ?? []), doc]);
  }
  const ordered = [];
  const placed = new Set();
  const visit = (doc) => {
    if (placed.has(doc.slug)) return;
    placed.add(doc.slug);
    ordered.push(doc);
    for (const kid of [...(kidsOf.get(doc.slug) ?? [])].sort(byRank)) visit(kid);
  };
  for (const doc of docs.filter((each) => pageOf.get(each.slug) === null).sort(byRank)) visit(doc);
  for (const doc of docs) visit(doc); // a loop of pages (none in a tree read once each): planned at the top
  // What no folder of subpages may be named (the column passes it over, or it is the attachments'): ../shared/subpages.mjs.
  const refuse = (name) => folderNameRefusal(name, { passed: (relative) => SKIPPED.has(relative.slice(relative.lastIndexOf("/") + 1).toLowerCase()) });
  const planned = new Map(); // slug -> its entry, once planned (its page's before its own)

  const documents = [];
  for (const doc of ordered) {
    const dir = doc.dir;
    const page = pageOf.get(doc.slug) === null ? null : planned.get(pageOf.get(doc.slug)) ?? null;
    // Its folder: its page's subpages' folder (beside its page's new file, named as it is); a page left with none (names.mjs
    // takePage: no name its folder may have, said as the page's rename "folder"), its page's level; else the one its old folder is in.
    const parent = page?.target ? (page.folder ? joinRel(posixDir(page.target), page.folder) : posixDir(page.target)) : posixDir(dir);
    const htmlRel = joinRel(dir, doc.html);
    const htmlFile = fromPosix(root, htmlRel);
    const entry = { key: `${source.index}:${dir}`, slug: doc.slug, dir, html: htmlRel, json: doc.json ? joinRel(dir, doc.json) : null, problem: null, notes: [], ...(page?.target && page.folder ? { parent: page.key } : {}) };
    // Its folder or its source reached through a link (a junction, a symbolic link): never taken away, so never migrated.
    if ((await throughLink(root, htmlRel)) || (doc.json && (await throughLink(root, entry.json)))) {
      documents.push({ ...entry, problem: "linked", title: doc.meta?.title || doc.slug, assets: [], left: [], linked: [], state: {}, remove: [] });
      continue;
    }
    const bytes = await fs.readFile(htmlFile).catch(() => null);
    const stat = await fs.stat(htmlFile).catch(() => null);
    if (!bytes) {
      documents.push({ ...entry, problem: "unreadable", title: doc.slug, assets: [], left: [], linked: [], state: {}, remove: [] });
      continue;
    }
    const text = bytes.toString("utf8");
    const title = titleOf(doc.meta, text, doc.slug);
    const { name: stem, why } = nameOfTitle(title, doc.slug);
    const names = await namesAt(parent);
    // Its name and its subpages' folder's together: neither there already (a file, a folder, another document's new name or old
    // folder: one the commit empties counts too), its own old folder alone left to it; a page with subpages, a name a folder may
    // have (build, assets: numbered, `folder`). A document with none is told apart from the folders it would pair with all the
    // same, so that none is paired by chance after.
    const ownFolder = posixDir(dir) === parent ? dir.slice(dir.lastIndexOf("/") + 1) : null;
    const took = names.takePage(stem, ".html", { own: ownFolder, kids: kidsOf.has(doc.slug), refuse });
    const fileName = took.name;
    const target = joinRel(parent, fileName);
    const finalStem = fileName.slice(0, -".html".length);
    why.push(...took.why);
    // Its folder's files: the source and its metadata, its 批注, its assets (moved), the rest (stays); any reached through a link
    // (the review of 4a, H4) stays where it is, said.
    const ownLinks = [];
    const own = await filesUnder(fromPosix(root, dir), { links: ownLinks });
    const assets = [];
    const keys = await assetKeys(parent);
    const left = [];
    const linked = ownLinks.map((relative) => joinRel(dir, relative));
    const remove = [htmlRel, ...(entry.json ? [entry.json] : [])];
    let annotations = null;
    for (const relative of own) {
      const lower = relative.toLowerCase();
      if (lower === doc.html.toLowerCase() || (doc.json && lower === doc.json.toLowerCase())) continue;
      if (lower === "annotations.json") {
        annotations = joinRel(dir, relative);
        remove.push(annotations);
        continue;
      }
      if (lower.startsWith("assets/")) {
        const inner = relative.slice("assets/".length);
        let name = assetName(finalStem, inner);
        for (let number = 2; keys.has(keyOf(name)); number++) {
          const ext = path.posix.extname(name);
          name = `${assetName(finalStem, inner).slice(0, ext ? -ext.length : undefined)} ${number}${ext}`;
        }
        keys.add(keyOf(name));
        const from = joinRel(dir, relative);
        const fileStat = await fs.stat(fromPosix(root, from)).catch(() => null);
        assets.push({ from, to: joinRel(parent, `assets/${name}`), size: fileStat?.size ?? 0, modified: fileStat ? Math.round(fileStat.mtimeMs) : null });
        remove.push(from);
        continue;
      }
      left.push(joinRel(dir, relative));
    }
    // Its Native ID: the one its head has, if no other document planned has it; else a new one.
    const had = nativeIdOf(identityParts(text).metas.find((meta) => meta.name === "gallery:id")?.content);
    const nativeId = had && !nativeIds.has(had) ? had : newNativeId();
    nativeIds.add(nativeId);
    const created = isoOf(doc.meta.created) ?? (stat?.birthtimeMs > 0 ? new Date(stat.birthtimeMs).toISOString() : stat ? new Date(stat.mtimeMs).toISOString() : null);
    const state = workspace ? await planState(root, doc.slug, annotations, linked) : { annotations: Boolean(annotations), history: null, review: null };
    documents.push({
      ...entry,
      title,
      target,
      name: fileName,
      renamed: why.length ? { from: title, why: [...new Set(why)] } : null,
      long: longPath(fromPosix(root, target)),
      fileId: newFileId(),
      nativeId,
      created,
      // Its old file's time, which the new file keeps (run.mjs placeFile): 最近编辑 orders by a file's time, and a migration is no edit.
      modified: stat ? Math.round(stat.mtimeMs) : null,
      description: typeof doc.meta.description === "string" ? doc.meta.description : null,
      look: lookFor(doc.meta.look, sharedLook),
      icon: typeof doc.meta.icon === "string" ? doc.meta.icon : null,
      both: doc.both || undefined,
      metaReads: doc.metaReads,
      size: bytes.length,
      sha256: sha256Of(bytes),
      assets,
      left,
      linked,
      remove,
      annotations,
      state,
      // A folder not registered (register "none"): a document with state to carry (its 批注) registered as a file opened by
      // itself, its state kept under its file id (3p's adoptLoose takes it into the folder once the folder is added): the review
      // of 4a, M5, 批注 never left in the backup alone.
      ...(register === "none" && annotations ? { loose: true } : {}),
      // Its subpages' folder's name (beside it: joinRel(its folder, this)), for a page with documents under it.
      ...(kidsOf.has(doc.slug) && took.folder ? { folder: took.folder } : {}),
    });
    planned.set(doc.slug, documents.at(-1));
    if (doc.both) documents.at(-1).notes.push("both");
    if (!doc.metaReads && doc.json) documents.at(-1).notes.push("meta-unreadable");
  }

  // Each document converted and checked here already (convert.mjs checkConversion), with the moves of the documents migrated
  // alone: one that will not convert, or whose conversion does not keep it, is not migrated, and the others' links to it are
  // written for where it stays (made again until no document is given up: the review of 4a, H2: they were made with its move
  // first, and the run, which makes them without it, never matched the plan's hash).
  for (let round = 0; round < 8; round++) {
    const live = documents.filter((doc) => !doc.problem && doc.target);
    const facts = factsFor({ root, source: { ...source, workspaceId: wsId, workspaceIds: wsIds }, documents: live, platform });
    let given = false;
    for (const doc of live) {
      const text = await fs.readFile(fromPosix(root, doc.html), "utf8");
      const made = convertDocument(text, facts(doc));
      if (made.problem) {
        doc.problem = made.problem;
        given = true;
        continue;
      }
      const wrong = isGalleryFile(made.text, doc.nativeId) ? checkConversion(text, made.text, facts(doc), { renamed: made.renamed }) : ["format"];
      if (wrong.length) {
        doc.problem = "verify";
        doc.wrong = wrong.slice(0, 10);
        given = true;
        continue;
      }
      doc.converted = { sha256: sha256Of(Buffer.from(made.text, "utf8")), size: Buffer.byteLength(made.text), renamed: made.renamed || undefined };
      doc.links = made.links;
    }
    if (!given) break;
  }
  // A document not migrated takes back the names it was given (nothing of it moves).
  for (const doc of documents.filter((each) => each.problem)) {
    doc.target = null;
    doc.assets = [];
    doc.remove = [];
    doc.left = [];
    delete doc.converted;
    delete doc.links;
    delete doc.loose;
    delete doc.folder; // its subpages still go into the folder of its name (an ordinary folder then: no page beside it)
  }

  // The subpages' folders the plan makes (`subfolders`: { dir, own } each; own: a page's old folder it is, emptied by the commit,
  // which no other file may be in the way of; else it must be free when the commit starts: run.mjs) and the old sidebar's order of
  // each level (`order`: [{ dir, docs: [keys], folders: [names] }], what the run writes in the folder's order.json with the files'
  // ids: those the old sidebar did not list after them, by name).
  const live = documents.filter((doc) => !doc.problem && doc.target);
  const byKey = new Map(documents.map((doc) => [doc.key, doc]));
  const subfolders = new Map();
  for (const doc of live) {
    const page = doc.parent ? byKey.get(doc.parent) : null;
    if (!page) continue;
    const dir = posixDir(doc.target);
    if (!subfolders.has(keyOf(dir))) subfolders.set(keyOf(dir), { dir, own: keyOf(dir) === keyOf(page.dir), page: page.slug });
  }
  const order = [];
  if (treeAt) {
    const levels = new Map();
    const levelOf = (dir) => {
      if (!levels.has(keyOf(dir))) levels.set(keyOf(dir), { dir, docs: [], folders: [] });
      return levels.get(keyOf(dir));
    };
    const ranked = (list) => [...list].filter((each) => rank.has(each.slug)).sort((a, b) => rank.get(a.slug) - rank.get(b.slug));
    for (const doc of ranked(live)) levelOf(posixDir(doc.target)).docs.push(doc.key);
    for (const { dir, page } of ranked([...subfolders.values()].map((each) => ({ ...each, slug: each.page })))) levelOf(posixDir(dir)).folders.push(dir.slice(dir.lastIndexOf("/") + 1));
    order.push(...levels.values());
  }

  const plan = {
    index: source.index,
    root,
    kind: source.kind,
    default: source.default || undefined,
    ...(source.aliases?.length ? { aliases: source.aliases } : {}),
    workspaceId: wsId,
    ...(wsIds && wsIds.length > 1 ? { workspaceIds: wsIds } : {}),
    register,
    folder: folderId ? { id: folderId, root: folderRoot } : null,
    problems,
    documents: problems.length ? documents.map((doc) => ({ ...doc, problem: doc.problem ?? "source" })) : documents,
    instructions: legacyInstructions.map((doc) => doc.dir),
  };
  if (workspace) {
    plan.links = await workspaceLinks(root);
    plan.linkNames = await workspaceLinkNames(root);
    // Its own outline.json as it is (the default workspace's is the shared tree, which a later migration of another workspace
    // reads from this record once the backup is cleared: ./tree.mjs).
    plan.outline = await workspaceOutline(root);
    // Where its old sidebar's tree was read (./tree.mjs treeSource: "own", "shared", "backup", "record"; the file, the migration
    // whose backup or record it was), how many documents it nests (subpages), how many of its own were under another workspace's
    // (at its top now: `lifted`), how many of another's were under its own (`strangers`: theirs to move, at their own top).
    plan.tree = {
      from: treeAt.from,
      ...(treeAt.file ? { file: treeAt.file } : {}),
      ...(treeAt.migration ? { migration: treeAt.migration } : {}),
      nested: live.filter((doc) => doc.parent && byKey.get(doc.parent)).length,
      ...(tree.lifted ? { lifted: tree.lifted } : {}),
      ...(tree.strangers ? { strangers: tree.strangers } : {}),
    };
    if (subfolders.size) plan.subfolders = [...subfolders.values()].map(({ dir, own }) => ({ dir, own }));
    if (order.length) plan.order = order;
    // Its web links, written as one Markdown file in its folder (./weblinks.mjs): null for a workspace with none; in the old
    // sidebar's order (the tree read above, not its own file's: out of date for a workspace not the default one).
    const view = { "": [] };
    for (const slug of tree.order) {
      const parent = tree.parentOf.get(slug) ?? "";
      (view[parent] ??= []).push(slug);
    }
    plan.weblinks = await planWebLinks(root, { language: ctx.language, platform, outline: { children: view } });
    // Which documents use each custom block (a pack merged by block says them where its block is kept as it was).
    const uses = new Map();
    for (const doc of documents.filter((each) => !each.problem)) {
      const text = await fs.readFile(fromPosix(root, doc.html), "utf8").catch(() => "");
      for (const [, name] of text.matchAll(/\bdata-doc-component\s*=\s*["']([^"']+)["']/g)) {
        if (!uses.has(name)) uses.set(name, []);
        if (!uses.get(name).includes(doc.target)) uses.get(name).push(doc.target);
      }
    }
    plan.globals = await planGlobals(root, await workspaceGlobals(root, { isDefault: Boolean(source.default) }), ctx, { uses, isDefault: Boolean(source.default) });
    const linked = [];
    await workspaceRemovals(plan, { linked });
    if (linked.length) plan.linked = linked.slice(0, 200);
  }
  return plan;
}

/**
 * The facts a conversion of a document of source `source` is made with (convertDocument's, checkConversion's), for the
 * documents migrated `documents` (each with its target and assets): the plan's and the run's (the same both times).
 */
export function factsFor({ root, source, documents, platform = process.platform }) {
  const keyOf = (relative) => (platform === "win32" || platform === "darwin" ? relative.normalize("NFC").toLowerCase() : relative.normalize("NFC"));
  const moves = new Map();
  const targets = new Map();
  const bySlug = new Map();
  const removed = new Set();
  const landing = new Set();
  for (const doc of documents) {
    moves.set(keyOf(doc.html), doc.target);
    targets.set(keyOf(doc.target), doc.nativeId);
    bySlug.set(doc.slug.toLowerCase(), doc.target);
    landing.add(keyOf(doc.target));
    for (const asset of doc.assets) {
      moves.set(keyOf(asset.from), asset.to);
      landing.add(keyOf(asset.to));
    }
    for (const relative of doc.remove) removed.add(keyOf(relative));
  }
  const base = baseOf(root);
  const drive = driveOf(root);
  const isFile = (relative) => {
    try {
      return statSync(fromPosix(root, relative)).isFile();
    } catch {
      return false;
    }
  };
  return (doc) => ({
    nativeId: doc.nativeId,
    description: doc.description,
    look: doc.look,
    from: doc.html,
    to: doc.target,
    base,
    drive,
    // A file that moves: where it goes. Any other (a picture the document names that is not there, an old version's deleted
    // one): null, the reference written to lead where it led (from the new file's place).
    moved: (relative) => moves.get(keyOf(relative)) ?? null,
    targetOf: (relative) => targets.get(keyOf(relative)) ?? null,
    addressOf: (ws, slug) => (source.kind === "workspace" && (idsOfSource(source).includes(ws) || (ws === null && source.default)) ? bySlug.get(slug) ?? null : null),
    exists: isFile,
    // After the commit: a file put there by it, or one there now that it does not take away.
    present: (relative) => landing.has(keyOf(relative)) || (!removed.has(keyOf(relative)) && isFile(relative)),
  });
}

// What becomes of document `slug`'s state in workspace `root` (6.0's kinds; 7.5):
//   history              each version made a Gallery HTML file (its head stamped, its links as the document's), kept under
//                        its new hash (<time>-<new hash>.html; a `from` of a restore named anew); one that will not convert
//                        (no head, no main.doc-page) left out; summaries.json not carried (made again)
//   annotations          carried (documents/<file id>/annotations.json): its anchors are block ids and words, kept
//   rewrites, dropped    carried as they are
//   changes              the review: archived (in the backup), never carried (its baseline is the old file's view); a
//                        pending review (base.html) said in the plan
//   receipts, snapshots  dropped (in the backup): no request of an old page is ever answered again by the new file
async function planState(root, slug, annotations, linked) {
  const dirs = await stateOf(root, slug, { linked });
  const count = async (dir) => (dir ? (await filesUnder(dir, { links: linked })).length : 0);
  const versions = dirs.history ? (await fs.readdir(dirs.history).catch(() => [])).filter((name) => /\.html$/i.test(name)).length : 0;
  const review = dirs.changes ? ((await exists(path.join(dirs.changes, "base.html"))) ? "pending" : "seen") : null;
  return {
    history: dirs.history ? { versions } : null,
    annotations: Boolean(annotations),
    rewrites: await count(dirs.rewrites),
    dropped: await count(dirs["dropped-annotations"]),
    review,
    receipts: await count(dirs.receipts),
    snapshots: await count(dirs.snapshots),
  };
}

// ---------- the digest ----------

/**
 * The digest of what plan `record` read (`files`: their list, [{ path (absolute), size, mtimeMs, sha256? }]): each document's
 * source and metadata hashed, every other file by its size and time. What the run computes again before it commits.
 */
export async function sourceFiles(record) {
  const files = [];
  const look = async (absolute, hash = false) => {
    const stat = await fs.stat(absolute).catch(() => null);
    if (!stat?.isFile()) return files.push({ path: absolute, size: -1, mtimeMs: 0 });
    files.push({ path: absolute, size: stat.size, mtimeMs: Math.round(stat.mtimeMs), ...(hash ? { sha256: sha256Of(await fs.readFile(absolute)) } : {}) });
  };
  for (const source of record.sources) {
    for (const doc of source.documents) {
      if (doc.problem) continue;
      await look(fromPosix(source.root, doc.html), true);
      if (doc.json) await look(fromPosix(source.root, doc.json), true);
      for (const relative of doc.remove) if (relative !== doc.html && relative !== doc.json) await look(fromPosix(source.root, relative));
      // Its state, but what an old page writes as it is opened or answered (receipts, snapshots, the review's baseline):
      // what the commit does not carry (archived in the backup; written later: its newer copy kept there too), so no reason to
      // give up a plan (the review of 4a, M1).
      if (source.kind === "workspace") {
        for (const [kind, dir] of Object.entries(await stateOf(source.root, doc.slug))) {
          if (UNCARRIED.has(kind)) continue;
          for (const relative of await filesUnder(dir)) await look(path.join(dir, relative));
        }
      }
    }
    if (source.kind === "workspace") {
      await look(path.join(source.root, WORKSPACE_FILE), true);
      for (const name of ["outline.json", "links.json", "keys.json", "blocks.json", "hints.json"]) await look(path.join(source.root, GALLERY_FOLDER, name));
      // The web links it reads (a change after the plan makes a new plan: the Markdown made of them would be out of date).
      for (const relative of source.weblinks?.files ?? []) await look(fromPosix(source.root, relative), true);
      // The old sidebar's tree where it was read from another workspace's file (./tree.mjs: the default one's, or its backup's copy).
      if (typeof source.tree?.file === "string" && source.tree.from !== "own") await look(source.tree.file, true);
    }
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The state of a document the commit does not carry (archived in the backup alone): not in the digest. */
export const UNCARRIED = new Set(["receipts", "snapshots", "changes"]);

export async function digestOf(record) {
  const hash = createHash("sha256");
  for (const file of await sourceFiles(record)) hash.update(`${file.path}\t${file.size}\t${file.mtimeMs}\t${file.sha256 ?? ""}\n`);
  return hash.digest("hex");
}

// ---------- the backup ----------

/**
 * Where the backup goes, and how much it takes (9.7's 10: the same disk, outside the project): <data>/backups/<id>/ when the data
 * folder is on the disk of every source, else beside the first source (<its parent>/.gallery-backup-<id>/), or `chosen`
 * (--backup). { root, same (on the sources' disk), bytes (what the backup copies), staging (what the staged files take, in
 * the data folder), free (the disk's free bytes, null where not known), files }.
 */
export async function backupPlan(record, ctx, chosen = null) {
  let bytes = 0;
  let files = 0;
  let staging = 0;
  for (const source of record.sources) {
    for (const doc of source.documents) {
      if (doc.problem) continue;
      bytes += doc.size;
      files += doc.remove.length;
      for (const asset of doc.assets) bytes += asset.size;
      staging += doc.converted?.size ?? doc.size;
      if (source.kind === "workspace") {
        for (const dir of Object.values(await stateOf(source.root, doc.slug))) {
          for (const relative of await filesUnder(dir)) {
            const size = (await fs.stat(path.join(dir, relative)).catch(() => null))?.size ?? 0;
            bytes += size;
            staging += size;
          }
        }
      }
    }
    if (source.kind === "workspace") {
      for (const relative of [...(await workspaceRemovals(source)), ...(source.weblinks?.files ?? [])]) {
        bytes += (await fs.stat(fromPosix(source.root, relative)).catch(() => null))?.size ?? 0;
        files++;
      }
    }
  }
  const devOf = async (target) => (await fs.stat(target).catch(() => null))?.dev ?? null;
  const first = record.sources[0]?.root ?? null;
  let root;
  if (chosen) root = path.resolve(chosen, record.id);
  else {
    const dataDev = await devOf(ctx.data) ?? (await devOf(path.dirname(ctx.data)));
    const sameDisk = first && (await Promise.all(record.sources.map((source) => devOf(source.root)))).every((dev) => dev !== null && dev === dataDev);
    root = !first || sameDisk ? path.join(ctx.data, "backups", record.id) : path.join(path.dirname(first), `.gallery-backup-${record.id}`);
  }
  let free = null;
  for (let at = root; ; at = path.dirname(at)) {
    const stats = await fs.statfs(at).catch(() => null);
    if (stats) {
      free = Number(stats.bavail) * Number(stats.bsize);
      break;
    }
    if (path.dirname(at) === at) break;
  }
  // The disk the backup is on: its nearest folder there now.
  let dev = null;
  for (let at = root; dev === null; at = path.dirname(at)) {
    dev = await devOf(at);
    if (path.dirname(at) === at) break;
  }
  const sameAsSources = first ? dev !== null && dev === (await devOf(first)) : true;
  return { root, same: sameAsSources, chosen: Boolean(chosen), bytes, staging, files, free };
}

/**
 * The files of workspace `source` the commit takes away besides its documents' (each backed up first): gallery.json, the whole of
 * .gallery/, the global things recognised (./globals.mjs moves a copy where they go now), the old 说明 page's folder. Relative,
 * posix.
 */
export async function workspaceRemovals(source, { linked = null } = {}) {
  const root = source.root;
  const list = [];
  // What a link reaches is never taken (the review of 4a, H4): the link stays, `linked` gets it.
  const file = async (relative) => {
    if (!(await exists(fromPosix(root, relative)))) return [];
    if (await throughLink(root, relative)) {
      linked?.push(relative);
      return [];
    }
    return [relative];
  };
  const under = async (relative) => {
    if (!(await exists(fromPosix(root, relative)))) return [];
    if (await throughLink(root, relative)) {
      linked?.push(relative);
      return [];
    }
    const links = [];
    const files = (await filesUnder(fromPosix(root, relative), { links })).map((each) => `${relative}/${each}`);
    linked?.push(...links.map((each) => `${relative}/${each}`));
    return files;
  };
  list.push(WORKSPACE_FILE);
  list.push(...(await under(GALLERY_FOLDER)));
  const globals = source.globals?.found ?? {};
  for (const scope of globals.components ?? []) list.push(...(await under(`components/${scope}`)));
  for (const slug of globals.pages ?? []) list.push(...(await under(`pages/${slug}`)));
  for (const id of globals.extensions ?? []) list.push(...(await under(`extensions/${id}`)));
  if (globals.preferences) list.push(...(await file("preferences.md")));
  for (const name of globals.namedPreferences ?? []) list.push(...(await file(`preferences/${name}`)));
  for (const dir of source.instructions ?? []) list.push(...(await under(dir)));
  return [...new Set(list)].filter(Boolean);
}

export { toPosix, hashOf };
