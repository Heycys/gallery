import { moveAcross } from "../shared/move-across.mjs";
import { listPreferenceDocuments, changePreferenceDocuments, preferenceFile, preferencesHintShown } from '../shared/preference-documents.mjs';
import { preferencePage } from '../shared/writing-preferences.mjs';
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { serviceLocation } from "../shared/service-location.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { sendJson } from "../shared/http.mjs";
import { pageLangOf } from "../shared/file-language.mjs";
import { said, saying } from "../shared/i18n/index.mjs";
import { appOutlineAndFile, isOldColumn, validOutline, withOutlineLock, withoutOldColumns, writeAppOutline, writeHead, writtenAs } from "../shared/outline.mjs";
import { storedHead } from "../shared/sidebar-head.mjs";
import { changeFavorites, readFavorites } from "../shared/favorites.mjs";
import { openInEditor, openableFile } from "./external-editor.mjs";
import { previewGrantFacts } from "../shared/preview-store.mjs";
import { recentFacts } from "../shared/recent-files.mjs";
import { folderToOpen, reveal } from "./reveal.mjs";
import { linkValue, ownAddress } from "../shared/web-links.mjs";
import { layoutOf, slugPattern } from "../shared/places.mjs";
import { createPage, headOf, listPages, newPageSlug, pageFiles, pageTrashEntries, readPageMeta, renamePage, setPageMeta, trashIdPattern } from "../shared/pages.mjs";
import { iconKind } from "../shared/emoji/icon-value.mjs";
import { editExtension, extensionSource, listExtensions } from "../shared/extensions.mjs";
import { tidyQuery } from "../shared/search.mjs";
import { windowSet } from "../shared/window-settings.mjs";
import { createIndex } from "./index.mjs";
import { createPresence, describeTab } from "./presence.mjs";
import { addFolder, folderEntry as registeredFolder, folderFacts, folderKey, folderRefusal, folderRoot, folderStateDirectory, foldersEnabled, forgetFolder, looseFacts, readFolders, readdFolderRoot, rejoinFolderRoot, rootReplaced } from "../shared/folders.mjs";
import { overlapSaid } from "../shared/overlap-said.mjs";
import { dataDirectory, globalPlaces, internalWorkspace } from "../shared/gallery-paths.mjs";
import { markWelcomeSeen, welcomeDue, WELCOME_TOUR } from "../shared/welcome.mjs";
import { FOLDER_ENTRY, bareFolderId, folderProjectId, isFolderEntry, isFolderId } from "../shared/project-id.mjs";

// The workbench's global commands, the app host's (src/server/app-routes.mjs: /__gallery/workspace/<name>; docs/workbench.md):
// the sidebar's columns (workbench.json of the data folder: shared/outline.mjs appOutlineAndFile, writeAppOutline; each a local
// folder's, an extension's or the user's, no entry under any) and its head (新建, 搜索 and the custom pages, in the order POST
// head writes: shared/sidebar-head.mjs), the custom pages (shared/pages.mjs: 新建页面, renamed, given an icon, trashed and
// restored with kind "page", the home page as any other), the trash (the custom pages' of the data folder, and every added
// folder's entries, prefixed with the folder's id: 恢复 and 永久删除 of those go to the folder's runtime, workspace/api.ts post), 收藏
// (shared/favorites.mjs), the local folders (添加本地文件夹…, 移除这一栏, a folder whose root changed), the extensions' columns
// (POST extension-edit), 设置 › 组件列表 (components, pack-install), 写作偏好 (preferences, preference-edit, instructions), what a
// block reads of the folders' documents (GET query: the facts, ./index.mjs), the search of the folders' documents, gallery status
// (presence, status), info and stop. A document's own commands (new, copy, rename, move, trash, export…) are each its folder
// runtime's (src/server/folder-runtime.mjs), none here.
// Its GETs need this server's exact Host; every change is checked and queued like a save (src/server/request-check.mjs: Host,
// Origin, the token, JSON) and answered { ok, … } or { ok: false, reason, message } (a message with parts filled in carries its
// text and values too: shared/i18n said()).

// A new page's lang for the UI's language the workbench gives (shared/i18n LANGUAGES): en or zh-CN, else
// none (the file language's: shared/file-language.mjs).
const pageLang = pageLangOf;
// The most a POST pack-install carries: a pack's zip of 24 MB in base64 (a larger one is installed by its path).
const PACK_BODY = 32 * 1024 * 1024;
// The most a POST icon-theme-install carries: a .vsix of 64 MB in base64 (src/server/icon-themes.mjs's limit of a package).
const THEME_BODY = 90 * 1024 * 1024;

/**
 * edits: the request checks (src/server/request-check.mjs: token, check, respond). library: the registered folders' documents by
 * their file ids (src/server/document-library.mjs: has, setTodos), for POST todo of a card's row. server: what this server is, for
 * info and POST stop: { kind: "cli" (one a gallery command started) or "dev" (npm run dev's), version (Gallery's), stop() (close
 * it and end its process, once the stop's answer is sent), sandbox, home }. components: 设置 › 组件列表
 * (src/server/component-settings.mjs), { read(), write(change), install(body) }. changed(): the sidebar's things were written (the
 * server tells the workbench's event stream). index: the facts a block reads of the folders' documents (./index.mjs createIndex),
 * one of its own with no documents when none is given. web: what the server asks of the web (src/editor/unfurl.mjs, wired by
 * src/server/): { frameable(url) -> { frameable, reason? } }; none, every page is taken as frameable. projects: the server's
 * projects (src/server/projects.mjs access: folderSearch). presence: what the workbench tabs reported of what they have open
 * (./presence.mjs); one of its own when none is given. POST presence takes a tab's report, GET status gives them (gallery status).
 * records: who the folders' files are, as the server's FileRegistry has them (src/server/file-registry.mjs): { get(file id) -> its record,
 * loose() -> those of the files opened by themselves }; none, no file known.
 * folders: what the server does for 添加本地文件夹… ({ preview(root), pick({ title, start }), defaultFolder(), favorites? }:
 * src/server/folder-scan.mjs, folder-picker.mjs, default-folder.mjs, favorite-files.mjs). iconThemes: 设置 › 组件列表 › 文件图标
 * (src/server/icon-themes.mjs createIconThemes: list, current, page, use, remove, install); none, Gallery 原生 alone.
 * The custom pages, the extensions and the head are named by Gallery's own root (./../shared/gallery-paths.mjs internalWorkspace,
 * a path never made, whose places are the global ones: shared/places.mjs layoutOf).
 */
// `trash`: the server's per-item limit and system bin (src/server/trash-policy.mjs fitsGallery and releaseTrashEntry,
// src/server/system-trash.mjs systemTrash), handed in as the folders' hooks are: the workbench imports no server module
// (tests/unit/boundaries.mjs). Without them a page always stays in Gallery's trash, and its entry is never deleted here.
export function createWorkspaceService({ trash = null, edits, library = null, server = { kind: "dev", version: null, stop: null }, components = null, changed = () => {}, index = null, web = null, projects = {}, presence = createPresence(), windows = null, records = { get: () => null, loose: () => [] }, folders = { preview: async () => ({ documents: 0, folders: 0, gitignored: 0, obsidian: false, cut: false }), pick: async () => ({ ok: false, reason: "none" }), defaultFolder: () => null }, oldColumns = null, iconThemes = null }) {
  const root = internalWorkspace();
  // The custom pages thrown away: the data folder's trash/ (shared/places.mjs layoutOf's pageTrash).
  const pageTrashDirectory = () => layoutOf(root).pageTrash;
  const facts = index ?? createIndex({ root: null, read: async () => null });
  const failure = (status, reason, message) => [status, { ok: false, reason, ...saying(message) }];
  // Why a folder cannot be added (shared/folders.mjs folderRefusal), said as 添加本地文件夹…'s card says it.
  const folderRefused = (refusal) => {
    const { reason } = refusal;
    const message = {
      relative: "请填文件夹的完整路径",
      missing: "找不到这个文件夹，或者读不了它",
      file: "这是一个文件，请填它所在的文件夹",
      drive: "不能添加整个磁盘，请选其中的一个文件夹",
      home: "不能添加整个用户文件夹，请选其中的一个文件夹",
      data: "这是 Gallery 自己存数据的文件夹，不能添加",
      // Gallery's asset folder, and an old workspace (0.4's), which an Agent migrates.
      assets: "这是 Gallery 存放全局资产的文件夹，不能添加",
      legacy: "这是旧版 Gallery 的文件夹，让 Agent 迁移成新格式以后再添加",
      workspace: "这是旧版 Gallery 的文件夹，让 Agent 迁移成新格式以后再添加",
    }[reason] ?? (reason === "overlap" ? overlapSaid(refusal) : "不能添加这个文件夹");
    return failure(409, reason, message);
  };

  // What the sidebar is told of the default folder (stage 3c, docs/folders.md "One entry"): { unified: { internal: true (the app
  // host's: no folder's runtime is Gallery's own), default: the default folder ({ root, id: its project id while registered, old:
  // an old Gallery folder there, left for gallery migrate, unregistered, never marked: the sidebar's low line says so }:
  // src/server/default-folder.mjs defaultFolderFacts) } }.
  const unifiedFacts = () => ({ unified: { internal: true, default: folders.defaultFolder?.() ?? null } });
  // The stored 收藏 (shared/favorites.mjs), the entries of folders' documents named as their files are now (stage 3f: the server's
  // folders.favorites renames a stale one in favorites.json first; a service with none reads them as stored).
  const storedFavorites = () => (folders.favorites ? folders.favorites.read() : readFavorites());
  const readJson = (file) => fs.readFile(file, "utf8").then(JSON.parse).catch(() => null);
  const exists = (target) => fs.access(target).then(() => true, () => false);
  // The folders the last eight folder-previews said they could not read, by the root each answered: what `reveal` shows of a folder not
  // added yet (its `preview`).
  const unreadSaid = new Map();
  // A local folder's document's entry ("~fp-<folder id>/<file id>"): { id, doc }, or null.
  const folderEntry = (entry) => {
    const match = FOLDER_ENTRY.exec(String(entry ?? ""));
    return match ? { id: match[1], doc: match[2] } : null;
  };
  // The file a tab of the workbench shows and the folder it is in, for gallery status, which tells an Agent where to write: a local
  // folder's document (~fp-<folder id>/<file id>: docs/folders.md) its file in the folder, as its registry has it; a custom page
  // ("@<slug>") its page.html in the asset folder.
  const folderDocumentFile = (id, fileId) => {
    const root = folderRoot(id);
    const record = root ? records.get(fileId) : null;
    return record && record.folderId === bareFolderId(id) && record.state === "present" && !record.trashed ? path.join(root, ...record.relativePath.split("/")) : null;
  };
  const openFacts = (record) => {
    const page = record.kind === "page";
    const name = record.entry.replace(/^@/, "");
    const local = folderEntry(name);
    if (local) {
      const file = page ? null : folderDocumentFile(local.id, local.doc);
      return { file, workspace: file ? folderRoot(local.id) : null };
    }
    if (!page || !slugPattern.test(name)) return { file: null, workspace: null };
    return { file: path.resolve(pageFiles(name, root).html), workspace: path.resolve(globalPlaces().assets) };
  };

  // ---------- the outline ----------
  // shared/outline.mjs: workbench.json's columns, each change made under the outline's lock, which a gallery command writing it
  // with no server running takes too; every write told (`changed`: the workbench's event stream hears it, so that an open
  // workbench shows what a command or another tab did).
  const saveOutline = async (value) => {
    await writeAppOutline(value);
    changed();
  };
  const locked = (task) => withOutlineLock(task);
  // The outline with the old workspaces' columns among its own (`oldColumns`: the server's, src/migrations/survey.mjs oldColumnsOf;
  // shared/outline.mjs withOldColumns: the sidebar draws an old workspace's section where its column stands, 5a-G), none in the
  // sandbox or with the local folders off (no section is drawn then); one that does not read: none.
  const outlineNow = async () => appOutlineAndFile({ old: oldColumns && !server.sandbox && foldersEnabled() ? await oldColumns().catch(() => null) : null });

  // ---------- the trash ----------
  // The custom pages': <data>/trash/<id>/page the page's folder as it was, entry.json { id, kind: "page", slug, title, at, parent:
  // "", index: -1 } (shared/pages.mjs pageTrashEntries).
  const entryOf = async (id) => {
    const page = await readJson(path.join(pageTrashDirectory(), id, "entry.json"));
    return page?.kind === "page" ? page : null;
  };
  // A local folder's own trash (docs/folders.md "Files and folders", stage P4b): <data>/folders/<id>/trash/<entry>/entry.json,
  // listed with its id and slug prefixed with the folder's (恢复 and 永久删除 go to the folder's runtime, workspace/api.ts post),
  // kind "folder-doc" (a document's file), "folder-dir" (a folder) or "folder-file" (a file no document is: loose-files), its title
  // the name it had, its path where it was. Read here,
  // with no runtime made. r7-trash-fix: a folder off the sidebar (移除这一栏, the old one of 重新添加: forgotten, its state kept)
  // keeps its entries listed, `away` "removed" (its root is no registered folder's) or "replaced" (another folder is registered at
  // it now), `folderName` and `folderRoot` its last root (the registry's forgotten entry's, else the one entry.json kept), none
  // when neither says: every data folder of <data>/folders/ is read, so that one the forgotten list no longer names (another
  // forgotten at its path since) is listed all the same, and a registered one (added back, its id with it) once, as its own.
  // 恢复 of one away is the workbench's to refuse (it says to add the folder back first; its address has no runtime: 404 folder),
  // 移到系统回收站 the service's (`destroy { entry }`).
  const folderTrash = async () => {
    if (!foldersEnabled() || server.sandbox) return [];
    const registry = readFolders();
    const registered = new Map(registry.folders.map((entry) => [entry.id, entry.root]));
    const forgotten = new Map(registry.forgotten.map((entry) => [entry.id, entry.root]));
    const kept = (await fs.readdir(path.join(dataDirectory(), "folders")).catch(() => [])).filter((name) => isFolderId(folderProjectId(name)) && !registered.has(name));
    const lists = await Promise.all([...registered.keys(), ...kept].map(async (bare) => {
      const id = folderProjectId(bare);
      const trash = path.join(folderStateDirectory(id), "trash");
      const names = (await fs.readdir(trash).catch(() => [])).filter((name) => trashIdPattern.test(name));
      const entries = await Promise.all(names.map((name) => readJson(path.join(trash, name, "entry.json"))));
      return entries.filter((entry) => entry && typeof entry.path === "string" && Array.isArray(entry.docs) && entry.id).map((entry) => {
        const listed = {
          id: `~${id}/${entry.id}`, kind: entry.kind === "folder-dir" || entry.kind === "folder-file" || entry.kind === "folder-page" ? entry.kind : "folder-doc", slug: `~${id}/${entry.docs[0]?.id ?? entry.id}`,
          title: String(entry.title ?? ""), parent: "", index: -1, at: Number(entry.at) || 0, folder: id, path: entry.path,
        };
        if (registered.has(bare)) return listed;
        const root = forgotten.get(bare) ?? (typeof entry.root === "string" && path.isAbsolute(entry.root) ? path.resolve(entry.root) : null);
        const replaced = root !== null && [...registered.values()].some((each) => folderKey(each) === folderKey(root));
        return { ...listed, away: replaced ? "replaced" : "removed", ...(root ? { folderName: path.basename(root) || root, folderRoot: root } : {}) };
      });
    }));
    return lists.flat();
  };
  // An entry of a folder's own trash (`~fp-<folder id>/<entry>`, folderTrash's id) whose entry.json reads: its folder, or null.
  const folderEntryDirectory = async (value) => {
    const match = typeof value === "string" ? /^~(fp-[a-z2-7]{26})\/([a-z0-9]+-[a-z0-9]+)$/.exec(value) : null;
    if (!match || !isFolderId(match[1]) || !trashIdPattern.test(match[2])) return null;
    const directory = path.join(folderStateDirectory(match[1]), "trash", match[2]);
    const entry = await readJson(path.join(directory, "entry.json"));
    return entry && entry.id === match[2] && typeof entry.path === "string" && Array.isArray(entry.docs) ? directory : null;
  };
  const listedTrash = async () => [...(await pageTrashEntries(root)), ...(await folderTrash())].sort((a, b) => b.at - a.at);
  // A custom page's folder moved whole into the trash, its entry of kind "page" (parent "" and index -1: a page has no place in a
  // column; its row's place in the sidebar's head stays in the outline file, where it goes back to when it is restored). The home
  // page as any other.
  // Just enough for the short-lived Undo action, never included in the trash list.
  const pageUndos = new Map();
  async function trashPage(slug, limitMB) {
    const meta = await readPageMeta(slug, root);
    if (!meta) return failure(404, "missing", "找不到这个页面");
    const source = pageFiles(slug, root).folder;
    if (limitMB !== undefined && trash && !(await trash.fits(limitMB, source))) {
      const bin = trash.bin();
      const result = await bin.put(source);
      if (!result.ok) return failure(409, "recycle", await fs.lstat(source).catch(() => null)
        ? "系统回收站无法接收，页面仍保留在原处。" : "无法确认移动结果，请检查系统回收站。");
      const undo = result.handle ? randomBytes(12).toString("hex") : null;
      if (undo) {
        pageUndos.set(undo, { slug, bin, handle: result.handle });
        setTimeout(() => pageUndos.delete(undo), 10 * 60 * 1000).unref();
      }
      return [200, { ok: true, where: "system", undo }];
    }
    const id = `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const bin = pageTrashDirectory();
    const entry = { id, kind: "page", slug, title: meta.title, at: Date.now(), parent: "", index: -1 };
    await fs.mkdir(bin, { recursive: true });
    await fs.mkdir(path.join(bin, id));
    try {
      // Make the recovery information durable before moving any bytes out of the asset folder.
      await writeAtomic(path.join(bin, id, "entry.json"), `${JSON.stringify(entry, null, 2)}\n`);
      const { left } = await moveAcross(source, path.join(bin, id, "page"), { noReplace: true });
      if (left.length) return failure(409, "cleanup", "原文件夹未能清理干净，完整页面已保存在 Gallery 回收区。");
    } catch (error) {
      // The copy failed before it was installed. Only discard our metadata and an empty directory.
      await fs.unlink(path.join(bin, id, "entry.json")).catch(() => {});
      await fs.rmdir(path.join(bin, id)).catch(() => {});
      if (error.code === "CHANGED") return failure(409, "changed", "复制时页面有改动，原文件已保留，请重试。");
      throw error;
    }
    return [200, { ok: true, entry }];
  }
  // The slug a custom page comes back from the trash under: its own when no page and no other entry of the trash holds it, else the
  // next free one (<slug>-2, -3…: a page's address goes by its folder name, and a page under the slug of one thrown away would open
  // at its address).
  const restoredSlug = async (entry) => {
    const binned = new Set((await pageTrashEntries(root)).filter(({ id }) => id !== entry.id).map(({ slug }) => slug));
    for (let number = 1; ; number++) {
      const slug = number === 1 ? entry.slug : `${entry.slug}-${number}`;
      if (!binned.has(slug) && !(await exists(pageFiles(slug, root).folder))) return slug;
    }
  };
  // A custom page back from the trash, under its slug, or the next free one when a page took it meanwhile (its main's data-page-id
  // then says the new one).
  async function restorePage(entry) {
    const from = path.join(pageTrashDirectory(), entry.id, "page");
    const slug = await restoredSlug(entry);
    await fs.mkdir(layoutOf(root).customPages, { recursive: true });
    const { left } = await moveAcross(from, pageFiles(slug, root).folder, { noReplace: true });
    // The restored page is complete. Never offer a partially cleaned old folder as a second page.
    // A held file or a later write in the old location must survive the cleanup.
    const old = path.dirname(from);
    if (left.length) await fs.rename(path.join(old, "entry.json"), path.join(old, "restored.json"));
    else {
      await fs.unlink(path.join(old, "entry.json"));
      await fs.rmdir(old).catch(() => {});
    }
    if (slug !== entry.slug) {
      const { html } = pageFiles(slug, root);
      const text = await fs.readFile(html, "utf8").catch(() => null);
      const next = text?.replace(`data-page-id="${entry.slug}"`, `data-page-id="${slug}"`);
      if (text !== null && next !== text) await writeAtomic(html, next);
    }
    return [200, { ok: true, page: await readPageMeta(slug, root), entry: { ...entry, slug } }];
  }

  // Whether a web page lets frames show it, asked of the web (`web`), each address's answer kept an hour (the workbench asks
  // before it shows an embed of it). A question under way is kept as it goes: two asking at once ask the site once.
  const framed = new Map();
  function frameableOf(url) {
    const kept = framed.get(url);
    if (kept && Date.now() - kept.at < 3600_000) return kept.answer;
    const answer = web ? web.frameable(url).catch(() => ({ frameable: true, reason: "unknown" })) : Promise.resolve({ frameable: true, reason: "unknown" });
    if (framed.size >= 500) framed.delete(framed.keys().next().value);
    framed.set(url, { at: Date.now(), answer });
    void answer.then(result => {
      if (["auth", "unknown"].includes(result.reason) && framed.get(url)?.answer === answer) framed.delete(url);
    });
    return answer;
  }

  // The new place of folder column `id` (the column's folder) in `current` (appOutlineAndFile's outline), right after column
  // `after` (none, or one not there: where it is), or first when `first`: the columns written when that is not what the file holds.
  async function placeColumn(id, { after = null, first = false } = {}) {
    return locked(async () => {
      const { outline: current, stored } = await outlineNow();
      const index = current.groups.findIndex((group) => group.folder === id);
      if (index < 0) return null; // 50 columns already: none made
      const moved = current.groups[index];
      const others = current.groups.filter((group) => group !== moved);
      const anchor = typeof after === "string" ? others.findIndex((group) => group.id === after) : -1;
      const groups = first ? [moved, ...others] : anchor < 0 ? current.groups : [...others.slice(0, anchor + 1), moved, ...others.slice(anchor + 1)];
      const next = { ...current, groups };
      if (!writtenAs(next, stored)) await saveOutline(next);
      return moved.id;
    });
  }

  // ---------- commands ----------
  const GET = {
    // The preference files, and whether the dialog's first-open note shows (`hint`: not closed yet).
    preferences: async () => [200, { ok: true, items: await listPreferenceDocuments(), hint: preferencesHintShown() }],
    // What the reader has open in the browser (gallery status): each workbench tab that reported lately, the one used last
    // first, each with the file it shows, whether it is saved, and where the caret or the selection is (./presence.mjs).
    // Only with the token (a GET carries no Origin): the words of a selection are the reader's.
    status: async () => {
      const at = presence.now();
      const open = await Promise.all(presence.list().map(async (record) => describeTab(record, await openFacts(record), at)));
      return [200, { ok: true, open, last: open[0] ?? null }];
    },
    // What the workbench needs to begin: the commands, and the token its requests carry (a page of
    // this origin can read it anyway, from any preview page; other sites cannot, and the Host check
    // keeps DNS rebinding out). And which server this is, as its announcement says it
    // (shared/preview-server.mjs): its process, home and data directory, which `gallery open` verifies
    // against the announcement it found before it gives this server's address for a document; its
    // kind, and the Gallery it is (`gallery`: its version).
    info: async () => [200, {
      ok: true, version: 1, gallery: server.version, token: edits.token, commands: [...Object.keys(POST)],
      server: { pid: process.pid, home: path.resolve(server.home ?? root), data: serviceLocation().data, version: server.version, kind: server.kind, sandbox: server.sandbox },
    }],
    // The sidebar: its columns ({ version: 2, groups }: shared/outline.mjs appOutlineAndFile, no entry under any), the custom pages
    // in the sidebar's order ([{ slug, title, icon, defaultCards, hint }]: shared/pages.mjs listPages), the head's rows in their
    // order (`head`: "new", "search" and "@<slug>" of each page, shared/sidebar-head.mjs), what the trash holds (the custom pages'
    // and the folders'), the columns the extensions provide ([{ id, title, icon?, entries (a tree of { id, title, icon?, url?,
    // children? }), count, error? (said(): why the file does not read, with no entries) }]: shared/extensions.mjs), whether this
    // is a sandbox, 收藏, and the local folders (docs/folders.md: whether they are on, shared/folders.mjs foldersEnabled, and what
    // each registered one's column says, { name, root, there }; the files opened by themselves, listed under 临时文件; the
    // default folder: unifiedFacts; none in the sandbox), and the file icon theme in use ({ id, stamp }: GET icon-theme reads it).
    async outline() {
      const { outline: { version, groups } } = await outlineNow();
      const [pages, trash, provided] = await Promise.all([listPages(root), listedTrash(), listExtensions(root)]);
      const extensions = provided.map(({ id, file, revision, title, icon, entries, count, error, owner, column }) => ({ id, file, revision, title, ...(icon ? { icon } : {}), entries, count, ...(error ? { error: saying(error) } : {}), ...(owner ? { owner, column } : {}) }));
      const head = await headOf(root, pages);
      const local = foldersEnabled() && !server.sandbox ? { on: true, list: folderFacts(), loose: looseFacts(records.loose()), ...unifiedFacts() } : { on: false, list: {}, loose: {} };
      // Sidebar rows are lazy. Include collisions even if the second file is hidden or its folder is slow.
      const addresses = local.on && library?.pageAddresses?.(Object.keys(local.list));
      if (addresses) local.pageConflicts = addresses.conflicts;
      // The preview grants (the media plan's P7: a picture, a PDF, a sound, a video opened by its path in no folder), and the
      // sidebar's 临时文件, which lists the loose documents and the grants the user opened, the most recent first ({ limit, hidden, ids }:
      // shared/recent-files.mjs recentFacts; the others are still the workbench's to open in a tab, never listed).
      if (local.on) {
        local.previews = previewGrantFacts();
        local.recent = recentFacts({ loose: records.loose });
      }
      const iconTheme = iconThemes?.current() ?? { id: "gallery", stamp: "" };
      return [200, { ok: true, outline: { version, groups }, pages, head, trash, extensions, sandbox: server.sandbox, favorites: await storedFavorites(), folders: local, iconTheme: { id: iconTheme.id, stamp: iconTheme.stamp } }];
    },
    trash: async () => [200, { ok: true, entries: await listedTrash() }],
    // Whether the workbench shows the welcome tour as it opens (docs/workbench.md "The welcome tour"; shared/welcome.mjs): { show,
    // version }: `show` while this machine has not seen the tour's version (hints.json of the data folder), never in a sandbox or
    // under GALLERY_NO_WELCOME; `version` the tour's, which POST welcome marks seen.
    welcome: async () => [200, { ok: true, show: welcomeDue(root, { sandbox: server.sandbox }), version: WELCOME_TOUR }],
    // What a block reads of the folders' documents (?kind=todos|recent|stats|activity|table, &options=<JSON>: the kit's
    // workspace.query): { ok, kind, data, at } (./index.mjs query). Read alone, by any page of this server, as the search is.
    async query(query) {
      let options;
      try {
        options = JSON.parse(query.get("options") ?? "{}");
      } catch {
        return [400, { ok: false, reason: "options", message: "options is JSON" }];
      }
      return facts.query(query.get("kind") ?? "", options);
    },
    // 设置 › 组件列表: the packages and the built-in blocks, each with its switches.
    components: async (query) => [200, { ok: true, ...components.read({ pack: query.get("pack") }) }],
    // 设置 › 组件列表 › 文件图标 (gallery icon-theme list): the themes (Gallery 原生 first), the one in use (shared/icon-themes.mjs
    // iconThemeList).
    "icon-themes": async () => [200, { ok: true, ...(iconThemes?.list() ?? { themes: [{ id: "gallery", label: "Gallery 原生", builtin: true }], current: "gallery", stamp: "" }) }],
    // A theme as the sidebar and the tabs draw it (?id=: shared/icon-themes.mjs pageTheme), null for Gallery 原生 or one not there.
    "icon-theme": async (query) => [200, { ok: true, theme: iconThemes?.page(query.get("id") ?? "") ?? null }],
    // 复制底稿路径 of a custom page (?slug=&kind=page: the page's ⋯ menu): where its page.html is on this computer, as the system
    // writes a path (backslashes on Windows), the file an Agent edits.
    async source(query) {
      const slug = query.get("slug") ?? "";
      if (query.get("kind") !== "page" || !slugPattern.test(slug)) return failure(404, "missing", "找不到这个页面");
      const file = path.resolve(pageFiles(slug, root).html);
      if (!(await exists(file))) return failure(404, "missing", "找不到这个页面");
      return [200, { ok: true, path: file }];
    },
    // 搜索文档 (?q=): the local folders' documents whose title or text holds the words (one phrase, case alike), those whose title
    // does first, then the most hits; each with how many times its text holds them and its first hits as snippets (docs/folders.md
    // "Search": each folder's index, read in the background from the first search on, a moment given it here). `doc` is what the
    // workbench lists them by (it has read no level of the folder maybe; one with no record, docs/folders.md "Files used", its name and place alone: opened by its path), `pending` how many documents are still to read (the
    // workbench asks again while some are), `scanning` that a folder's first full read is still on its way (C1: 结果不完整), `partial`
    // that a folder's reads did not reach all of it (①: its documents there found by none; the panel says so, never asks again for it).
    // 0.5.4: `cloud`, `room` and `named` how many documents were looked for by their names alone (only in the cloud; past what the search
    // keeps of a folder; nothing can be written), `more` that more documents hold the words than are listed, `looking` that a folder is
    // still looking (asked again). `by`: the panel asking (any word of its own): its question before is given up for this one.
    async search(query) {
      const words = tidyQuery(query.get("q") ?? "");
      if (!words) return [200, { ok: true, results: [] }];
      const local = !server.sandbox && foldersEnabled() && projects.folderSearch ? await projects.folderSearch(words, { wait: 400, asker: /^[\w-]{1,40}$/.test(query.get("by") ?? "") ? query.get("by") : null }) : { results: [], pending: 0 };
      const found = local.results.map((result) => ({ slug: `~${result.folder}/${result.doc.id ?? result.doc.path}`, title: result.titled, count: result.count, hits: result.hits, doc: { ...result.doc, title: result.title, folder: result.folder } }));
      found.sort((a, b) => Number(b.title) - Number(a.title) || b.count - a.count);
      const said = Object.fromEntries(["pending", "scanning", "partial", "cloud", "room", "named", "looking"].filter((name) => local[name]).map((name) => [name, local[name]]));
      return [200, { ok: true, results: found.slice(0, 50), ...said, ...(local.more || found.length > 50 ? { more: true } : {}) }];
    },
    // 快速打开 (?q=&all=<folder ids>, A8; docs/folders.md "Quick open"): the local folders' files whose name or path holds the words
    // (each word, case alike: a file's name before its path), best first, at most 50 (?limit= fewer), each with the folder it is in:
    // `doc` its row where it has a record (what the workbench opens it by), else its `path` and `format` (the workbench opens it by
    // its path). Only names are read: no index is waited for, so `pending` says a folder's registry was not open yet, its first read or
    // the walk of its names still on its way, or a folder did not answer in time (the workbench asks again), `cut` that a walk of the
    // disk stopped at its limit, `more` that more answered than are listed and `partial` (①) as the search's; `roots` (2.1 of the 0.5.2
    // file tree) each folder asked and how far ({ id, name, state: "waiting", "running", "partial", "complete", coverage? }: projects.mjs
    // folderNames). `all` names the folders whose 全部文件 are on there: their files with no record are listed too; with no words only
    // those are warmed. `previews=1`: every other folder's pictures, PDFs, sounds and videos too (by their names, each with its `preview`
    // kind: docs/folders.md "Previews"), warmed likewise.
    async names(query) {
      const words = tidyQuery(query.get("q") ?? "");
      const all = new Set((query.get("all") ?? "").split(",").filter(Boolean));
      const previews = query.get("previews") === "1";
      const limit = Math.min(50, Math.max(1, Number.parseInt(query.get("limit") ?? "50", 10) || 50));
      const local = !server.sandbox && foldersEnabled() && projects.folderNames ? await projects.folderNames(words, { all, previews, limit }) : { results: [], pending: false, cut: false };
      const found = local.results.map((result) => (result.doc ? { ...result, slug: `~${result.folder}/${result.doc.id}` } : result));
      found.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
      return [200, { ok: true, results: found.slice(0, limit), ...(local.pending ? { pending: true } : {}), ...(local.cut ? { cut: true } : {}), ...(local.more || found.length > limit ? { more: true } : {}), ...(local.partial ? { partial: true } : {}), ...(local.roots?.length ? { roots: local.roots } : {}) }];
    },
  };

  const POST = {
    // The welcome tour closed (×, Esc, its last slide's 开始使用; or seen again from 设置 › 关于 Gallery): `version` (the one GET
    // welcome said) marked seen in hints.json of the data folder, never lowered (shared/welcome.mjs markWelcomeSeen).
    async welcome({ version } = {}) {
      return [200, { ok: true, version: await markWelcomeSeen(root, { version }) }];
    },
    // Document excerpts go through the same origin and token checks as the editor.
    async 'preference-previews'() {
      try {
        const items = await listPreferenceDocuments({ preview: true });
        return [200, { ok: true, items: items.map(({ id, name, enabled, preview }) => ({ id, name, enabled, preview })) }];
      } catch (error) { return failure(409, 'preferences', error); }
    },
    async 'preference-edit'(body) {
      try {
        const result = await changePreferenceDocuments(body);
        changed();
        return [200, { ok: true, ...result }];
      } catch (error) { return failure(409, 'preferences', error); }
    },
    // An extension's own entries stay in its sidebar.json; rename, reorder and deletion share this path, under the outline's lock.
    async "extension-edit"({ id, ...change }) {
      const source = await extensionSource(root, id);
      const result = await locked(() => editExtension(source?.root ?? root, id, change));
      if (!result.ok) return failure(result.status, result.reason, result.error);
      if (result.written) changed();
      return [200, { ok: true }];
    },
    // The sidebar's columns, whole ({ outline: { groups, children: each column's top, empty } }), with `base`: the outline it
    // changed (as it read or last wrote it). Written only while the outline still reads as `base` (looked at under the lock), else
    // nothing is written and 409 stale says so: a gallery command or another tab wrote it since, and the columns made from the
    // ones before would undo that; the workbench reads it again and makes its change on what it reads (workspace/store.ts
    // updateMeta). With no `base`, written as it is. A column named as one of the old workspaces' the file keeps (never shown:
    // shared/outline.mjs storedOf) is refused (which would lose it: the security review of 5a-A, L3).
    async outline({ outline: value, base }) {
      // The old workspaces' columns it holds (as the outline answered them: { id, workspace }) checked against the outline's, the
      // rest as any outline (validOutline makes no column an old workspace's): their tops left out of `children` with them, as the
      // workbench gives each column it draws one (withoutOldColumns).
      const own = withoutOldColumns;
      if (!validOutline(own(value)) || (base !== undefined && !validOutline(own(base)))) return failure(400, "outline", "文档目录的结构不对：每份文档只能出现一次");
      const written = await locked(async () => {
        const { outline: current, held } = await outlineNow();
        const olds = new Map(current.groups.filter(isOldColumn).map((group) => [group.id, group.workspace]));
        if (value.groups.some((group) => (isOldColumn(group) ? olds.get(group.id) !== group.workspace : held.has(group.id) || olds.has(group.id)))) return "foreign";
        if (base !== undefined && !writtenAs(base, current)) return false;
        await saveOutline(value);
        return true;
      });
      if (written === "foreign") return failure(400, "outline", "文档目录的结构不对：每份文档只能出现一次");
      if (!written) return failure(409, "stale", "文档目录刚在别处改过");
      const { outline: { version, groups } } = await outlineNow();
      return [200, { ok: true, outline: { version, groups } }];
    },

    // The user's standing instructions to Agents (写作偏好, the workbench's 设置): where the page that edits preference
    // `preference` (preferences/<名字>.md; the first when none is named) is, the file itself (5a-E: 写作偏好's own runtime,
    // src/server/preferences-runtime.mjs).
    async instructions({ preference }) {
      const items = await listPreferenceDocuments();
      const item = preference ? items.find(item => item.id === preference) : items[0];
      if (!item) return failure(404, 'missing', '找不到写作偏好');
      return [200, { ok: true, preference: item.id, url: preferencePage(item.id) }];
    },

    // A switch of 设置 › 组件列表: { id, hidden?, shown?, disabled?, unlisted?, net? } (net: the consent dialog's, a block let
    // online or taken back), or a pack's, { pack, enabled }, written to the global settings and in use as this answers.
    async components({ id, hidden, shown, disabled, unlisted, net, pack, enabled }) {
      try {
        return [200, { ok: true, ...(await components.write(pack !== undefined ? { pack, enabled } : { id, hidden, shown, disabled, unlisted, net })) }];
      } catch (error) {
        return failure(409, "components", error);
      }
    },

    // 设置 › 组件列表 › 文件图标's switches (gallery icon-theme use, off, remove): { use: <id> } (Gallery 原生: "gallery") the theme
    // in use, or { remove: <id> } an imported one taken away (Gallery 原生 in its place where it was in use); the list as it is after.
    async "icon-themes"({ use, remove }) {
      if (!iconThemes) return failure(404, "unknown");
      try {
        const listed = typeof remove === "string" ? await iconThemes.remove(remove) : await iconThemes.use(typeof use === "string" ? use : "");
        changed();
        return [200, { ok: true, ...listed }];
      } catch (error) {
        if (!error.code) throw error;
        return failure(409, error.code, error);
      }
    },

    // The sidebar's head rows in the order a drag left them (`order`: "new", "search", "@<slug>", each once:
    // shared/sidebar-head.mjs storedHead), written into the outline file under its lock, every other thing
    // of it as it was; the workbench's stream hears it (every tab, every browser shows that order).
    async head({ order }) {
      const head = storedHead(order);
      if (!head) return failure(400, "head", "侧栏头部的顺序不对");
      await locked(() => writeHead(head));
      changed();
      return [200, { ok: true, head: await headOf(root, await listPages(root)) }];
    },

    // A blank custom page (the sidebar's 新建页面: shared/pages.mjs createPage with `blank`), titled `title`
    // (the workbench gives 未命名页面 in the UI's language, which its row's field is typed over at once), its
    // slug page-<an id: newPageSlug>, its row in the sidebar's head right after page `after`'s (a page's
    // menu's 新建页面), else last, its page's lang "en" when the UI is English (`language`). An Agent writes it.
    async "new-page"({ title, after = null, language }) {
      const name = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
      if (!name || name.length > 200) return failure(400, "title", "标题不能是空的，也不能超过 200 个字");
      if (after !== null && (typeof after !== "string" || !slugPattern.test(after))) return failure(400, "body", "请求格式不对");
      const slug = await newPageSlug(root);
      await createPage(slug, name, { root, blank: true, after, ...(pageLang(language) ? { lang: pageLang(language) } : {}) });
      changed();
      return [200, { ok: true, page: await readPageMeta(slug, root) }];
    },

    // A custom page's title (kind "page": its page.json's title alone, page.html is the Agent's). A document's is its folder
    // runtime's.
    async rename({ slug, title, kind = "document" }) {
      if (typeof slug !== "string" || !slugPattern.test(slug)) return failure(400, "slug", "文档名不对");
      if (kind !== "page") return failure(404, "missing", "找不到这份文档");
      let page;
      try {
        page = await renamePage(slug, title, root);
      } catch {
        return failure(400, "title", "标题不能是空的，也不能超过 200 个字");
      }
      return page ? [200, { ok: true, page }] : failure(404, "missing", "找不到这个页面");
    },

    // A custom page's icon chosen in the sidebar (a row's icon: docs/workbench.md "The sidebar", **Row icons**): kind "page", its
    // page.json's icon alone (setPageMeta, as gallery page set --icon), an emoji or an icon of the 图标 tab, or null for none.
    // Answers { page } as the list shows it. A document's is its folder runtime's.
    async icon({ slug, icon = null, kind = "document" }) {
      if (typeof slug !== "string" || !slugPattern.test(slug)) return failure(400, "slug", "文档名不对");
      if (kind !== "page") return failure(404, "missing", "找不到这份文档");
      const type = icon === null ? "none" : iconKind(icon);
      if (!type || type === "image" || (type !== "none" && /["<>&]/.test(icon))) return failure(400, "icon", "这不是一个图标");
      const page = await setPageMeta(slug, { icon }, root);
      return page ? [200, { ok: true, page }] : failure(404, "missing", "找不到这个页面");
    },

    // The sidebar's 收藏 as a gallery command (gallery favorite) and the workbench's browsers share them (shared/favorites.mjs): {
    // add?, remove? } entries "~fp-<folder id>/<file id>", named as their files are now (the stored entries too, first, so that one
    // taken out by the name the sidebar knows is found), one added only when its file is one of an added folder's documents
    // (folders.favorites: the server's, src/server/favorite-files.mjs; with none, never added), written under the outline's lock.
    // Answers { favorites } and tells the workbench's stream.
    async favorite({ add = [], remove = [] }) {
      const entries = (list) => Array.isArray(list) && list.length <= 1000 && list.every((entry) => typeof entry === "string" && entry.length <= 300);
      if (!entries(add) || !entries(remove)) return failure(400, "body", "请求格式不对");
      const now = (entry) => (isFolderEntry(entry) && folders.favorites ? folders.favorites.canonical(entry) : entry);
      add = add.map(now);
      remove = remove.map(now);
      if (add.some((entry) => !isFolderEntry(entry) || !folders.favorites?.addable(entry))) return failure(404, "missing", "找不到这份文档");
      await storedFavorites();
      const result = await changeFavorites({ add, remove });
      if (result.changed) changed();
      return [200, { ok: true, ...result }];
    },

    // A custom page to the trash (kind "page": its folder moved whole, the home page as any other). A document's is its folder
    // runtime's.
    async trash({ slug, kind = "document", limitMB }) {
      if (typeof slug !== "string" || !slugPattern.test(slug) || kind !== "page") return failure(404, "missing", "找不到这份文档");
      return trashPage(slug, limitMB);
    },

    async restore({ id }) {
      const undo = pageUndos.get(id);
      if (undo) {
        const back = await undo.bin.restore(undo.handle);
        if (!back.ok) return failure(409, back.reason, back.reason === "taken" ? "已有同名页面，未覆盖现有页面。" : "系统回收站里已经没有它了");
        pageUndos.delete(id);
        return [200, { ok: true, page: await readPageMeta(undo.slug, root) }];
      }
      const entry = typeof id === "string" && trashIdPattern.test(id) ? await entryOf(id) : null;
      if (!entry) return failure(404, "missing", "回收区里没有这一项");
      return restorePage(entry);
    },

    // `entry`: an entry of a folder's own trash (`~fp-<folder id>/<entry>`) the workbench lists while the folder is off the sidebar
    // (folderTrash's `away`; its own address has no runtime then): handed whole to the system's bin as the folder's runtime hands
    // one (src/server/folder-runtime.mjs destroyEntry), never deleted.
    async destroy({ id, entry: away = null }) {
      if (away !== null) {
        const directory = await folderEntryDirectory(away);
        if (!directory) return failure(404, "missing", "回收区里没有这一项");
        if (!trash) return failure(409, "recycle", "系统回收站无法接收，此项仍保留在 Gallery 回收区。");
        return trash.release(directory);
      }
      const entry = typeof id === "string" && trashIdPattern.test(id) ? await entryOf(id) : null;
      if (!entry) return failure(404, "missing", "回收区里没有这一项");
      if (!trash) return failure(409, "recycle", "系统回收站无法接收，此项仍保留在 Gallery 回收区。");
      return trash.release(path.join(pageTrashDirectory(), id));
    },

    // 添加本地文件夹… (docs/folders.md): the folder at `path` registered (shared/folders.mjs addFolder: refused as folder-preview
    // refuses), its column put right after the column `after` (the one whose ⋯ menu it was opened from), or last; one registered
    // already only answered (`existing`: the workbench goes to its column), but one a migration's collection shows with no column
    // of its own (4a, 9.7's 8): given its column now, as a new one is (`show`). Refused as folder-preview refuses (folderRefused),
    // the card staying open.
    async "folder-add"({ path: written, after = null }) {
      if (!foldersEnabled() || server.sandbox) return failure(403, "folders", server.sandbox ? "沙盒里不能添加本地文件夹" : "本地文件夹关着（设了 GALLERY_FOLDERS=0）");
      let added;
      try {
        added = await addFolder(written, { show: true });
      } catch (error) {
        if (error.refusal) return folderRefused(error.refusal);
        throw error;
      }
      const placed = added.added || added.shown === true;
      const column = await placeColumn(added.id, { after: placed ? after : null });
      changed();
      if (!column) return failure(409, "full", said("侧边栏最多 {0} 栏，放不下这个文件夹了", 50));
      return [200, { ok: true, id: added.id, column, root: added.root, existing: !placed }];
    },

    // 移除这一栏 (a local folder's column's ··· menu, stage P4b): the folder forgotten by the registry alone (shared/folders.mjs
    // forgetFolder): no file touched, Gallery's state of it (history, icons, its trash, its settings) kept, so that added again
    // it is all there. Its column goes from the outline as the registry no longer has it (shared/outline.mjs withFolders).
    // Answers { ok, root, after } (`after`: the column before it, where 撤销 adds it back).
    async "folder-remove"({ id }) {
      if (server.sandbox) return failure(403, "folders", "沙盒里不能移除本地文件夹");
      const folder = typeof id === "string" ? folderRoot(id) : null;
      if (!folder) return failure(404, "missing", "找不到这个本地文件夹");
      const { outline: current } = await outlineNow();
      const at = current.groups.findIndex((group) => group.folder === id);
      const after = at > 0 ? current.groups[at - 1].id : null;
      await forgetFolder(id);
      changed();
      return [200, { ok: true, root: folder, after }];
    },

    // A local folder whose root is another folder now than the one added (shared/folders.mjs rootReplaced: renamed away and
    // another made at its path), its column asking: `action` "rejoin" (接回: the folder there taken as the one it was, its
    // records and history joined to its files) or "readd" (重新添加: the one it was forgotten, its state kept, and the folder
    // there added as a new one, its column where the old one's was). Answers { ok, id (the column's folder now), column }.
    async "folder-root"({ id, action }) {
      if (server.sandbox) return failure(403, "folders", "沙盒里不能改本地文件夹");
      if (action !== "rejoin" && action !== "readd") return failure(400, "action", "不认得这个操作");
      const entry = typeof id === "string" ? registeredFolder(id) : null;
      if (!entry) return failure(404, "missing", "找不到这个本地文件夹");
      if (!rootReplaced(entry)) return [200, { ok: true, id, column: null }];
      if (action === "rejoin") {
        await rejoinFolderRoot(id);
        changed();
        return [200, { ok: true, id, column: null }];
      }
      const { outline: before } = await outlineNow();
      const at = before.groups.findIndex((group) => group.folder === id);
      const after = at > 0 ? before.groups[at - 1].id : null;
      const made = await readdFolderRoot(id);
      if (!made) return failure(409, "missing", "这个文件夹现在读不到");
      const column = await placeColumn(made.id, after === null ? { first: true } : { after });
      changed();
      return [200, { ok: true, id: made.id, column }];
    },
  };

  // Checked as a change (Host, Origin, the token) but run outside the queue: what may take long (a folder's read, the system's
  // dialog, a site's answer) holds back no save.
  const OUTSIDE = {
    // gallery settings' settings that a browser keeps for itself (../server/window-settings.mjs): { set } asked of every window open
    // ({}: what they are now), answered { windows: [{ app, values }] }; { answer, app, values } a window's own answer to it.
    async "window-settings"(body) {
      if (!windows) return failure(404, "unknown");
      if (typeof body.answer === "string") return [200, { ok: true, heard: windows.answer(body) }];
      const set = windowSet(body.set);
      return set ? [200, { ok: true, windows: await windows.ask(set) }] : failure(400, "body", "请求格式不对");
    },
    // 添加本地文件夹…'s preview, before anything is registered: how many Markdown files the folder at `path` holds and in
    // how many folders, how many files and folders its .gitignore files pass over, and whether it looks like an Obsidian
    // vault (`folders.preview`: the server's src/server/folder-scan.mjs, which reads only); refused as a folder that cannot be
    // added is (folderRefused), but one registered already, which answers `existing` (the card then goes to its column); one a
    // migration's collection shows with no column (4a, 9.7's 8) previewed as a new one: adding it gives it its column. The count
    // takes a second at most and stops once the request is gone (`signal`): { counted: false } then (previewFolder).
    async "folder-preview"({ path: written }, { signal = null } = {}) {
      if (!foldersEnabled() || server.sandbox) return failure(403, "folders", server.sandbox ? "沙盒里不能添加本地文件夹" : "本地文件夹关着（设了 GALLERY_FOLDERS=0）");
      const registry = readFolders();
      const refusal = await folderRefusal(written, { registry });
      if (refusal?.reason === "added" && !folderFacts(registry)[refusal.id]?.collection) return [200, { ok: true, existing: true, root: refusal.root }];
      const seen = async (root) => {
        const count = await folders.preview(root, undefined, { signal });
        const paths = Object.values(count.unread ?? {}).flatMap(({ gaps }) => gaps.map((gap) => gap.path));
        unreadSaid.delete(root);
        if (paths.length) unreadSaid.set(root, new Set(paths));
        if (unreadSaid.size > 8) unreadSaid.delete(unreadSaid.keys().next().value);
        return [200, { ok: true, root, ...count }];
      };
      if (refusal?.reason === "added") return seen(refusal.root);
      if (refusal) return folderRefused(refusal);
      return seen(path.resolve(String(written).trim().replace(/^"(.*)"$/, "$1")));
    },
    // A distinct command: an older server must never interpret a warm-up as a click.
    async "folder-pick-prepare"() {
      if (!foldersEnabled() || server.sandbox) return failure(403, "folders", server.sandbox ? "沙盒里不能添加本地文件夹" : "本地文件夹关着（设了 GALLERY_FOLDERS=0）");
      await folders.preparePick?.();
      return [200, { ok: true }];
    },
    // 选择文件夹 of 添加文件夹…'s card (stage 3c): the system's own folder dialog, opened by the server on this computer
    // (`folders.pick`: src/server/folder-picker.mjs), `start` the folder it opens at (what the card's path box holds, when it names
    // one), `title` the dialog's (the page's words, in its language): { ok, path } chosen, else { ok, reason: cancel (closed), none
    // (no dialog on this computer), busy (one open already), failed } (no failure: the card says nothing but for none and failed).
    async "folder-pick"({ start = "", title = "" } = {}) {
      if (!foldersEnabled() || server.sandbox) return failure(403, "folders", server.sandbox ? "沙盒里不能添加本地文件夹" : "本地文件夹关着（设了 GALLERY_FOLDERS=0）");
      const picked = await folders.pick({ title: typeof title === "string" && title.trim() ? title.trim().slice(0, 80) : "Gallery", start: typeof start === "string" ? start.slice(0, 1000) : "" });
      return [200, picked.ok ? { ok: true, path: picked.path } : { ok: true, reason: picked.reason }];
    },
    // Whether the page at `url` lets other pages show it in a frame (X-Frame-Options, CSP's
    // frame-ancestors: src/editor/unfurl.mjs frameable), kept an hour: { frameable, reason? }. An address
    // of this Gallery's own is said as one that refuses ("own").
    async frameable({ url }, { port }) {
      const address = typeof url === "string" ? linkValue({ url, title: "-" }) : { refused: "url" };
      if (address.refused) return failure(400, "url", "这不是一个网址");
      if (ownAddress(address.value.url, port)) return [200, { ok: true, frameable: false, reason: "own" }];
      return [200, { ok: true, ...(await frameableOf(address.value.url)) }];
    },
    // Show in the system's file manager: a local folder (`folder` its id) or a file or folder in it (`path`, relative, posix), a
    // preference's file (`preference`), a custom page's folder (`page`); a folder folder-preview said it could not read (`preview` the
    // root it answered, `path`), none it did not say. `inside` (打开本地文件夹): of a local folder or a folder in it alone, opened with
    // what it holds showing; the others are shown selected where they are.
    async reveal({ page, preference, folder, preview, path: relative, inside = false }) {
      let target = null;
      if (inside) {
        const at = typeof folder === "string" ? folderRoot(folder) : null;
        target = at ? await folderToOpen(at, typeof relative === "string" ? relative : "") : null;
      }
      else if (typeof folder === "string") {
        const at = folderRoot(folder);
        const parts = typeof relative === "string" ? relative.split("/").filter(Boolean) : [];
        target = at && !parts.some((part) => part === "." || part === "..") ? path.join(at, ...parts) : null;
      }
      else if (typeof preview === "string") target = unreadSaid.get(preview)?.has(relative) ? path.join(preview, ...relative.split("/")) : null;
      else if (typeof preference === 'string') {
        try { target = await preferenceFile(preference); } catch { return failure(404, 'missing', '找不到这个文件夹'); }
      }
      else if (typeof page === "string") target = slugPattern.test(page) ? pageFiles(page, root).folder : null;
      if (!target || !(await exists(target))) return failure(404, "missing", "找不到这个文件夹");
      return [200, { ok: true, path: target, ...(await reveal(target, { inside: Boolean(inside) })) }];
    },
    // 在外部编辑器中打开 (docs/folders.md "Open in an external editor"): the file `path` (relative, posix, a file of a format
    // `folders.formatOf` names, or a picture's, a PDF's, a sound's, a video's: 用默认程序打开, the system's own program alone) of a local folder (`folder`, its id), by the program settings.json of the data folder names or the system's
    // own (./external-editor.mjs): { ok, path, opened, why? } as reveal answers (a message of its own, said(), when why is a refusal), `line` the
    // number {line} of the settings' arguments is. A request names a file, never a program or arguments. Not in a sandbox.
    async "external-editor"({ folder, path: relative, line }) {
      if (server.sandbox) return failure(403, "sandbox", "沙盒里不能打开外部编辑器");
      const found = await openableFile(typeof folder === "string" ? folderRoot(folder) : null, relative, { allowed: folders.formatOf });
      if (found.refused) return failure(found.refused.status, found.refused.reason, found.refused.message);
      // A file of a "configured" format (a script, a program's source: its row's open.external) only by the program the reader's own config names.
      return [200, { ok: true, path: found.file, ...(await openInEditor(found.file, { line, external: found.external ?? "system" })) }];
    },
    // A workbench tab's report of what it has open (./presence.mjs): outside the queue, a heartbeat waits behind no save.
    async presence(body) {
      const taken = presence.report(body);
      return taken.ok ? [200, { ok: true }] : failure(400, "body", "请求格式不对");
    },
  };

  // The reads that need the token as well as the Host (a GET carries no Origin to check): what the reader has open.
  const TOKENED = new Set(["status"]);

  // Answer /__gallery/workspace/<name>.
  function handle(request, response, name) {
    if (request.method === "GET" && Object.hasOwn(GET, name)) {
      const host = request.headers.host ?? "";
      const port = request.socket.localPort;
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return sendJson(response, 403, { ok: false, reason: "host" });
      if (TOKENED.has(name) && request.headers["x-gallery-token"] !== edits.token) return sendJson(response, 403, { ok: false, reason: "token" });
      return GET[name](new URL(request.url ?? "/", "http://localhost").searchParams).then(([status, body]) => sendJson(response, status, body), (error) => sendJson(response, ...failure(500, "read", error)));
    }
    // POST stop (gallery stop, and a command replacing an older Gallery's server): checked as any
    // change, answered in the queue (the saves before it done), then the server closes and its
    // process ends. npm run dev's server is stopped where it runs (409).
    if (request.method === "POST" && name === "stop") {
      return edits.respond(async (checkedRequest) => {
        const checked = await edits.check(checkedRequest);
        if (checked.error) return checked.error;
        if (server.kind !== "cli" || typeof server.stop !== "function") return failure(409, "dev", "这是 npm run dev 的服务器：在运行它的地方停止它");
        response.once("finish", () => server.stop());
        return [200, { ok: true, pid: process.pid }];
      })(request, response);
    }
    // POST pack-install (设置 › 组件列表's 导入: src/server/component-settings.mjs install): { path } of a pack's folder
    // or zip on this computer, or { zip } its bytes in base64 (选择文件…), a larger body than a change's; checked
    // and queued as any change, a refusal said with why (409).
    if (request.method === "POST" && name === "pack-install") {
      return edits.respond(async (checkedRequest) => {
        const checked = await edits.check(checkedRequest, PACK_BODY);
        if (checked.error) return checked.error;
        if (!components?.install) return failure(404, "unknown");
        try {
          return [200, { ok: true, ...components.install(checked.body ?? {}) }];
        } catch (error) {
          if (!error.code) throw error;
          return failure(409, error.code, error);
        }
      }, { limit: PACK_BODY })(request, response);
    }
    // POST icon-theme-install (设置 › 组件列表 › 文件图标's 导入, gallery icon-theme import: src/server/icon-themes.mjs): { path } of a
    // .vsix, a zip or an extension's folder on this computer, or { zip, name } a .vsix's bytes in base64 (选择 .vsix 文件…), { use }
    // to use it at once; a larger body than a change's, checked and queued as any change, a refusal said with why (409).
    if (request.method === "POST" && name === "icon-theme-install") {
      return edits.respond(async (checkedRequest) => {
        const checked = await edits.check(checkedRequest, THEME_BODY);
        if (checked.error) return checked.error;
        if (!iconThemes?.install) return failure(404, "unknown");
        try {
          const installed = await iconThemes.install(checked.body ?? {});
          changed();
          return [200, { ok: true, ...installed }];
        } catch (error) {
          if (!error.code) throw error;
          return failure(409, error.code, error);
        }
      }, { limit: THEME_BODY })(request, response);
    }
    // POST todo (workspace.setTodo: the page's ./editor/page/todo-writes.mjs, a card's row of a folder's document by its file id:
    // 3e): checked as any change, { slug, items: [{ ref, done }] }, written by its folder's engine as one commit of the reader's
    // (library.setTodos), which waits for a file half written outside the queue as a commit does: never inside respond's turn,
    // which it would wait behind.
    if (request.method === "POST" && name === "todo") {
      return (async () => {
        const checked = await edits.check(request);
        if (checked.error) return checked.error;
        const { slug, items } = checked.body ?? {};
        if (typeof slug !== "string" || !slugPattern.test(slug) || !Array.isArray(items)) return [400, { ok: false, reason: "body" }];
        if (library && (await library.has(slug))) return (await library.setTodos(slug, items)) ?? failure(404, "missing", "找不到这份文档");
        return failure(404, "missing", "找不到这份文档");
      })().then(([status, body]) => sendJson(response, status, body), (error) => sendJson(response, ...failure(500, "write", error.message)));
    }
    const context = { port: request.socket.localPort };
    if (request.method === "POST" && Object.hasOwn(POST, name)) {
      return edits.respond(async (checkedRequest) => {
        const checked = await edits.check(checkedRequest);
        if (checked.error) return checked.error;
        return POST[name](checked.body && typeof checked.body === "object" ? checked.body : {}, context);
      })(request, response);
    }
    if (request.method === "POST" && Object.hasOwn(OUTSIDE, name)) {
      // One of these may outlast its reader (folder-preview's count): `signal` aborted once the request is gone unanswered.
      const gone = new AbortController();
      response.once?.("close", () => { if (!response.writableFinished) gone.abort(); });
      if (response.destroyed) gone.abort();
      return (async () => {
        const checked = await edits.check(request);
        if (checked.error) return checked.error;
        return OUTSIDE[name](checked.body && typeof checked.body === "object" ? checked.body : {}, { ...context, signal: gone.signal });
      })().then(([status, body]) => sendJson(response, status, body), (error) => sendJson(response, ...failure(500, "read", error)));
    }
    // A POST of no command here (one of the old workspaces' too: title, move, create…) is checked like any before it is
    // answered 404, so another site learns nothing of which commands there are.
    if (request.method === "POST") {
      return edits.check(request).then((checked) => (checked.error ?? [404, { ok: false, reason: "unknown" }]), (error) => failure(500, "read", error))
        .then(([status, body]) => sendJson(response, status, body));
    }
    return sendJson(response, 404, { ok: false, reason: "unknown" });
  }

  // `run`: a command as a POST runs it, [status, body], with no request (the tests'); it answers no command that needs a request.
  const run = (name, body, context = {}) => (Object.hasOwn(POST, name) ? POST[name](body ?? {}, { wait: true, ...context }) : Promise.resolve(failure(404, "unknown", "没有这个命令")));
  return { handle, run };
}
