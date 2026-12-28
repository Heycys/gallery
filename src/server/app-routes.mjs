import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { createPageService, blockOn, pageWriterOf } from "../editor/page-service.mjs";
import { hashOf } from "../editor/source.mjs";
import { frameable } from "../editor/unfurl.mjs";
import { createMediaStore } from "../editor/media-store.mjs";
import { ASSETS, mhchemSourcePath, publicFileOf, publicPathOf } from "../render/assets.mjs";
import { renderPageHtml, withPageAssets } from "../render/page-html.mjs";
import { writeSharedAssets } from "../render/pipeline.mjs";
import { writeSurface } from "../render/surface-build.mjs";
import { placeAll, settleDocument } from "../render/report-tree.mjs";
import { browserDirectory, kitPublicDirectory, kitSourceDirectory, pageModulesDirectory, release } from "../shared/paths.mjs";
import { sendJson, serve, serveFound } from "../shared/http.mjs";
import { escapeMarkup, scriptJson } from "../shared/escape.mjs";
import { currentCatalog, problemIn, settingsLine } from "../shared/component-catalog.mjs";
import { inLanguage, languageScript, t } from "../shared/i18n/index.mjs";
import { ICON_PICKER_ROUTE } from "../shared/icon-picker.mjs";
import { announcePreviewServer, galleryVersion } from "../shared/preview-server.mjs";
import { ATTRIBUTE, PACKAGE_ID } from "../shared/components/installed.mjs";
import { COMPONENTS_FOLDER, EXTENSIONS_FOLDER, PAGES_FOLDER, isSlugName, slugPattern } from "../shared/places.mjs";
import { homeCardsNew, isBlankPage, isPageFile, listPages, pageFiles, pageHintShown, pageMetaNow, pageVersion, PAGE_FILES } from "../shared/pages.mjs";
import { shippedBlocks } from "../shared/shipped-blocks.mjs";
import { COLUMNS_FOLDER, SIDEBAR_FILE } from "../shared/extension-sidebar.mjs";
import { extensionColumnIds } from "../shared/extensions.mjs";
import { invalidateExtension } from "../shared/extension-manifest.mjs";
import { dropGoneExtensions } from "../shared/outline.mjs";
import { isExtensionId } from "../shared/outline-shape.mjs";
import { readPage, servedPage } from "../shared/page-cards.mjs";
import { FACT_KINDS } from "../shared/workspace-query.mjs";
import { ownerOnlyFolder } from "../shared/files.mjs";
import { globalPlaces, internalWorkspace } from "../shared/gallery-paths.mjs";
import { PURPOSE, resolveResource, resourcesIn, servingHeaders } from "../core/resources.mjs";
import { createTransferService } from "../transfer/service.mjs";
import { createWorkspaceService } from "../workbench/service.mjs";
import { fitsGallery, releaseTrashEntry } from "./trash-policy.mjs";
import { systemTrash } from "./system-trash.mjs";
import { sharedActivity } from "../workbench/activity.mjs";
import { createIndex } from "../workbench/index.mjs";
import { extensionEvents } from "./extensions.mjs";
import { dropGuardScript, keepFocusScript, linkGuardScript, workspaceScript } from "./page-pipeline.mjs";
import { createAssetNews, newsName } from "./asset-news.mjs";
import { createUpdates } from "./updates.mjs";
import { watchGlobalPlaces } from "./watch.mjs";
import { createWindowSettings } from "./window-settings.mjs";
import { createCatalogWatch } from "./catalog-watch.mjs";
import { serveComponentFile } from "./component-route.mjs";
import { createComponentSettings } from "./component-settings.mjs";
import { servePageAsset } from "./media-route.mjs";
import { serveIcon } from "./icon-route.mjs";
import { createNetRoute, localHop } from "./net-route.mjs";
import { projectHtml } from "./project-html.mjs";
import { formatById, formatOf, loadFormat } from "../formats/registry.mjs";
import { previewFolder } from "./folder-scan.mjs";
import { pickFolder, prepareFolderPicker } from "./folder-picker.mjs";
import { defaultFolderFacts } from "./default-folder.mjs";
import { createFileList, packageStamps, stampOf } from "./stamps.mjs";
import { createChartSandbox } from "./chart-sandbox.mjs";
import { opaqueOrigin } from "./request-guard.mjs";
import { webFrame, workbenchPolicy } from "./web-frame.mjs";
import { createIconThemes } from "./icon-themes.mjs";
import { ICON_THEMES_FOLDER, themePicture } from "../shared/icon-themes.mjs";
import { NONCE_MARK, nonceKeeper, nonced, readOwnPage, trustOwnPage, trustedDoor, trustedPageFolders, trustView } from "./trusted-page.mjs";
import { createRequestCheck, hostAllowed } from "./request-check.mjs";

// Gallery's app host (stage 5a-A; docs/folders.md "The app host"): what the one HTTP service
// (./projects.mjs) answers at its root, holding no workspace and no document. Its things are the user's global ones
// (shared/gallery-paths.mjs globalPlaces: the asset folder ~/.gallery/ and the data folder), read by the helpers that name them by
// a root through the internal workspace's path (`appRoot`: shared/gallery-paths.mjs internalWorkspace, whose layoutOf names the
// global places: shared/places.mjs), a path no one ever makes (G9: <data>/workspace is never created). What it answers:
// - / the workbench (src/workbench/app/), its page the host's (`workbenchPage`), and its event stream (/__gallery/events?workspace:
//   "workspace <stamp>" the sidebar's lists changed, "updated <key>" a page someone else wrote, "folder <id>…" a local folder's tree,
//   "migration" the migration card's facts, "extensions <id>", "window-settings <id> <set>" (./window-settings.mjs), and every page's "components", "settings" and "data <kind>");
// - /__gallery/workspace/<command> the workbench's global commands (src/workbench/service.mjs in its app mode: the outline's columns,
//   the sidebar's head, the custom pages, 设置 › 组件列表, 写作偏好's list, favorites, the folders added and removed, the trash of the
//   custom pages and of the folders, gallery status, stop); a document's commands are its folder's runtime's (./folder-runtime.mjs);
// - /pages/<slug> a custom page (shared/pages.mjs, the asset folder's pages/), its cards' writes /__gallery/pages/<slug>/*
//   (src/editor/page-service.mjs), its own files /pages/<slug>/assets/<file>; /__gallery/components/* a component package's file;
//   /__gallery/net a custom block's context.fetch (./net-route.mjs);
// - the editor's browser modules (/__gallery/edit/(v/<stamp>/)src/…), the emoji data, mhchem, the kit's files by their stamp, the
//   page icons (/__gallery/edit/icon), the icon picker's frame, the emoji library (/__gallery/edit/emoji-library: the asset folder's);
// - /__gallery/web-frame a web page the workbench shows; /__gallery/transfer/upload a file for a folder's 导入 (taken by its id by the
//   folder's runtime: src/transfer/uploads.mjs);
// - an old address (/generated/<slug>.html, a workspace's /~ws-…/: ./projects.mjs; kept for a reader's bookmark of 0.4 and a page
//   open since before the upgrade) a page that says it is an old workspace's and that the migration card migrates it (oldAddressPage).
// No /generated/<slug>.html, no /__gallery/edit/commit or any document route, no tree, drafts, web links, document trash, version
// pages or watch of a workspace: none is the app host's. Every POST is checked as a save is (./request-check.mjs: the token, the
// Host, the Origin, JSON) and its writes hold their own file locks; every request is first held to its Host (DNS rebinding) and
// refused from an opaque origin (a sandboxed frame).

const sourceDirectory = browserDirectory;
// Browser modules the preview page imports, served by their path under src/ (/__gallery/edit/src/<path>),
// so their relative imports (the editor's of src/shared/ and of its components) resolve as on disk:
// the editor's page modules (with its tools' folders, two deep: clipboard/import/), the components' descriptions and page modules
// (never a component's file.mjs nor components/files.mjs, which are the server's) and src/shared/
// with the kit's component descriptions (src/shared/components/), the emoji module
// (src/shared/emoji/, whose data its modules fetch: emojiData), the UI's language
// (src/shared/i18n/), a table's core (src/shared/grid/), the scrollbar the kit draws (src/shared/scrollbar/: a data
// file's table and a workbook's sheet draw it too) and the visual block's (src/shared/visual/: an AI answer's cards a paste
// converts, cards.mjs). Nothing else is served. They are read from src/ (the release's copy of these
// files alone: browser/, paths.mjs browserDirectory).
// A page imports them under the stamp of them all (/__gallery/edit/v/<stamp>/src/<path>: ./stamps.mjs,
// read from the files as the page is served; the release's from its release.json), and the browser
// keeps them for good under it: a page opened again, or another report's, asks for none of them (231
// modules, which no-store had it fetch and compile again on every page). Saving one makes a new stamp,
// so the next page asks for them all again under it, never for one kept from before. A module asked
// for under a stamp that is no longer theirs (a page served a moment before the save) is answered as
// it is now: no page is served under that stamp again. By their path alone (a page served before the
// stamps) they are never kept.
export const browserModule = /^\/__gallery\/edit\/(v\/[a-f0-9]{16}\/)?src\/((?:shared(?:\/components|\/emoji|\/i18n|\/grid|\/scrollbar|\/visual)?\/|editor\/(?:page|components)(?:\/[a-z]+(?:-[a-z]+)*){0,2}\/(?!files?\.mjs))[a-z]+(?:-[a-z]+)*\.mjs)$/;
export const emojiData = /^\/__gallery\/edit\/(?:v\/[a-f0-9]{16}\/)?src\/(shared\/emoji\/data\/[a-z]+(?:-[a-z]+)*\.(json|bin))$/;
/** The folders of the editor's browser modules (the dev server watches them: a module saved is a new stamp, and its pages are told). */
export const browserDirectories = [path.join(sourceDirectory, "editor", "page"), path.join(sourceDirectory, "editor", "components"), path.join(sourceDirectory, "shared")];
/** Whether a file is a browser module the route serves (what a stamp of the editor's modules reads, and what the release build copies). */
export const servedModule = (file) => browserModule.test(`/__gallery/edit/src/${path.relative(sourceDirectory, file).split(path.sep).join("/")}`);
/** Whether a file is of the emoji data the route serves. */
export const servedEmojiData = (file) => emojiData.test(`/__gallery/edit/src/${path.relative(sourceDirectory, file).split(path.sep).join("/")}`);
// The kit is made from its sources, the components' descriptions (the runtime bundles them), the tables' shared rules
// (shared/grid/: a data file's page and a database read a column's kind alike) and the scrollbar it draws (shared/scrollbar/,
// a data file's page's too): the source checkout's, which the dev server
// watches (the release's kit is built once, into the package).
export const kitSources = [kitSourceDirectory, path.join(sourceDirectory, "shared", "components"), path.join(sourceDirectory, "shared", "grid"), path.join(sourceDirectory, "shared", "scrollbar")];
// The text surface's sources (src/editor/surface/, ../render/surface-build.mjs): one saved builds the surface alone, by its stamp,
// and its pages are told (the review of MF-3, its sixteenth: none was watched, and a kit file saved built it again whole).
export const surfaceSources = path.join(sourceDirectory, "editor", "surface");
/** What the dev server watches besides the workspace (Vite's watcher: ./index.mjs). */
export const sourceWatched = [kitSourceDirectory, surfaceSources, ...browserDirectories];

const eventsRoute = "/__gallery/events";
// A4: the most 「全部文件」 levels an "entries" event names (more: none named, every one listed read again).
const ENTRIES_NAMED = 64;
// The routes of files read alone (handle: a GET or a HEAD, any other method refused): a page's asset, a block's file, a picture of
// the emoji library, a file icon theme's picture, the editor's modules, mhchem, the emoji data (the kit's files by ASSETS).
const STATIC_READS = [/^\/pages\/[^/]+\/assets\/[^/]+$/, /^\/__gallery\/components\//, /^\/__gallery\/edit\/emoji-library\/[^/]+$/, /^\/__gallery\/icon-themes\//, browserModule, /^\/__gallery\/edit\/mhchem\.js$/, emojiData];
const slugText = slugPattern.source.slice(1, -1);
const customPageRoute = new RegExp(`^/pages/(${slugText})$`);
const pageServiceRoute = new RegExp(`^/__gallery/pages/(${slugText})/(cards|library|hint|picture)$`);
/** An old workspace document's page at the root (/generated/<slug>.html): an old address (oldAddressPage). */
export const oldDocumentRoute = new RegExp(`^/generated/(${slugText})\\.html$`);
const noStore = { "Cache-Control": "no-store" };
const forGood = { "Cache-Control": "max-age=31536000, immutable" };

/**
 * Where a request for the workbench (a GET or HEAD of / or /index.html) by the name localhost is sent: http://127.0.0.1:<port>
 * with its path and query (the browser keeps the fragment), else null: the workbench uses one canonical origin (localhost can
 * resolve to [::1], which another program may own).
 */
export function toLoopback(request) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const port = request.socket?.localPort;
  if (!port || request.headers?.host !== `localhost:${port}`) return null;
  const url = new URL(request.url || "/", "http://localhost");
  return url.pathname === "/" || url.pathname === "/index.html" ? `http://127.0.0.1:${port}${url.pathname}${url.search}` : null;
}

// A block's context.fetch on any page this server serves (the kit's runtime/net.js asks by doc-net-fetch): the net route answers.
export const netAnswer = `window.addEventListener("doc-net-fetch", (event) => {
        event.preventDefault();
        event.detail.answer(fetch("/__gallery/net", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(event.detail.ask) }).then((response) => response.json()));
      });`;
// A page's stream connected again after it was lost: each kind of the workspace's facts told as changed (the blocks that read one
// read it again); the first connection tells nothing.
export const dataAgain = `let lost = false;
      events.onerror = () => { lost = true; };
      events.onopen = () => {
        if (!lost) return;
        lost = false;
        for (const kind of ${JSON.stringify(FACT_KINDS)}) window.dispatchEvent(new CustomEvent("doc-workspace-change", { detail: kind }));
      };`;

// A custom page's live script: it listens on ?page=<slug> and shows the page again,
// through the workbench when it is in one (__galleryEditReload: custom-page.mjs, a new page swapped in
// once drawn), else itself, on "page <version>" when that is not the version it was served (page.html
// or page.json changed), on "assets" (the kit changed), on "asset <file>=<stamp>" (a file of its own assets/
// written again, whole and quiet: ./asset-news.mjs; a page loaded anew asks for its pictures again, and is sent
// the new bytes: media-route.mjs) and on "components <stamp> <ids>" when it holds
// an instance of a package that changed (one said with no ids: of any), as a document's page does, the
// instances held in a template counted (a card of a block turned off, or of documents alone, which then
// runs once it is turned on again or its places take page: shared/page-cards.mjs servedPage);
// "settings" is told to its scripts (doc-settings-changed: its six lists, the consents to the net among
// them, which the kit's net.js starts an instance again by), and "data <kind>" (what the workspace holds
// changed: src/workbench/index.mjs) to the kit as doc-workspace-change, which tells the blocks that read
// that kind. Any other message changes nothing: a page never reloads for what it does not know. A page whose board edits
// (src/editor/page/board/: __galleryPageChanged) is handed a "page" message instead: what its own writes
// made is no change of someone else's, and it shows the page again once nothing of it waits.
export const pageReloadScript = (slug, version, stamp) => `<script>
    (() => {
      document.currentScript.remove();
      ${netAnswer}
      let catalog = "${stamp}";
      const holds = (ids) => {
        const named = ids === undefined ? "[${ATTRIBUTE}]" : ids.split(",").filter(Boolean).map((id) => '[${ATTRIBUTE}="' + id + '"]').join() || ":not(*)";
        return Boolean(document.querySelector(named)) || [...document.querySelectorAll("template[data-ge-held]")].some((held) => held.content.querySelector(named));
      };
      const again = () => (window.__galleryEditReload ? window.__galleryEditReload() : location.reload());
      const events = new EventSource("${eventsRoute}?page=${slug}");
      ${dataAgain}
      events.onmessage = (event) => {
        const [kind, next, ids, more, consents, unlisted, packs, listed] = event.data.split(" ");
        if (kind === "page") return void (window.__galleryPageChanged ? window.__galleryPageChanged(next) : next !== "${version}" && again());
        if (kind === "assets" || kind === "asset") return void again();
        if (kind === "settings") return void window.dispatchEvent(new CustomEvent("doc-settings-changed", { detail: { hidden: next ? next.split(",") : [], disabled: ids ? ids.split(",") : [], shown: more ? more.split(",") : [], net: consents ? consents.split(",") : [], unlisted: unlisted ? unlisted.split(",") : [], packsOff: packs ? packs.split(",") : [], listed: listed ? listed.split(",") : [] } }));
        if (kind === "data") return void window.dispatchEvent(new CustomEvent("doc-workspace-change", { detail: next ?? "" }));
        if (kind !== "components") return;
        if (document.readyState === "loading") return void document.addEventListener("DOMContentLoaded", () => events.onmessage(event), { once: true });
        if (next === catalog) return;
        catalog = next;
        if (holds(ids)) again();
      };
    })();
  </script>`;

/**
 * What a change at `file` of the asset folder `assets` (~/.gallery/) is to the app host: { page, name } for a file of a custom page's
 * folder, pages/<slug>/ (`name` the file's when it is right in it: page.html, page.json…; null for the folder itself or what is
 * deeper); { extension, name, columns?, folder? } for a file of an extension's folder, extensions/<id>/ (as a page's; `columns` for
 * what is in its columns/, `folder` for the folder itself); { packages: true } for what is under components/; null for anything else
 * (a dot name, a path outside).
 */
export function assetChangeOf(assets, file) {
  const parts = path.relative(assets, file).split(path.sep);
  if (parts[0] === ".." || path.isAbsolute(parts[0]) || parts[0] === "") return null;
  const fold = (name) => (process.platform === "win32" ? name.toLowerCase() : name);
  const rest = parts.slice(2);
  if (fold(parts[0]) === EXTENSIONS_FOLDER && parts.length >= 2 && isExtensionId(parts[1])) {
    if (rest.some((part) => part.startsWith("."))) return null;
    return { extension: parts[1], name: rest.length === 1 ? rest[0] : null, ...(rest.length >= 1 && fold(rest[0]) === COLUMNS_FOLDER ? { columns: true } : {}), ...(rest.length ? {} : { folder: true }) };
  }
  if (fold(parts[0]) === PAGES_FOLDER && parts.length >= 2 && isSlugName(parts[1])) return rest.some((part) => part.startsWith(".")) ? null : { page: parts[1], name: rest.length === 1 ? rest[0] : null };
  if (fold(parts[0]) === COMPONENTS_FOLDER && !parts.slice(1).some((part) => part.startsWith("."))) return { packages: true };
  return null;
}

/**
 * The page an old address answers with (a workspace document's /generated/<slug>.html, anything of a workspace's /~ws-<id>/): that it
 * was an old Gallery's workspace, opened in the workbench from its folder once migrated, the workbench's migration card being where
 * it is migrated (a link to it). Its words in both languages, the UI's shown (languageScript, its nonce the policy's).
 */
export function oldAddressPage(response, { status = 410 } = {}) {
  const words = (code) => inLanguage(code, () => ({
    title: t("这是旧版工作区的地址"),
    body: t("这是旧版 Gallery 工作区里的文档地址。迁移以后，在文件夹里打开它。"),
    link: t("打开 Gallery，在迁移卡片里迁移"),
  }));
  const zh = words("zh"), en = words("en");
  const nonce = randomBytes(16).toString("base64");
  // Its link the whole window's (target _top): opened in a workbench's tab, the workbench itself, not another one inside the tab.
  // Followed by its script (the window's location set, a click with no key held): the workbench stops a navigation of it that a
  // link of a frame starts (shared/link-guard.mjs guardNavigation, 5a-Q2's review), never one a script of a frame of its own makes.
  // One CSP header, its own, holding frame-ancestors 'self' (http.mjs FRAMED_BY's: a frame of another site's refused; the security
  // review of 5a-A, L2: the spread FRAMED_BY's was overwritten by this key).
  const said = (code, { title, body, link }) => `<div class="${code}"><h1>${escapeMarkup(title)}</h1><p>${escapeMarkup(body)}</p><p><a href="/" target="_top" data-home>${escapeMarkup(link)}</a></p></div>`;
  const home = `document.addEventListener("click", (event) => { const link = event.target.closest && event.target.closest("a[data-home]"); if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return; event.preventDefault(); window.top.location.assign("/"); });`;
  const body = `<!doctype html><html><head><meta charset="utf-8"><title>Gallery</title>
<script nonce="${nonce}">${languageScript()}</script>
<script nonce="${nonce}">${home}</script>
<style nonce="${nonce}">:root { color-scheme: light dark; } body { font: 15px/1.6 system-ui, sans-serif; color: #37352f; background: #fff; max-width: 34em; margin: 18vh auto 0; padding: 0 24px; } h1 { font-size: 20px; font-weight: 600; } a { color: #2383e2; } @media (prefers-color-scheme: dark) { body { color: #d4d4d4; background: #191919; } a { color: #529cca; } } html[data-ge-language="en"] .zh, html:not([data-ge-language="en"]) .en { display: none; }</style>
</head><body>${said("zh", zh)}${said("en", en)}</body></html>`;
  return serve(response, { status, type: "text/html; charset=utf-8", headers: { ...noStore, "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'` }, body });
}

/**
 * The app host's routes, made by ./projects.mjs (createProjects's `home`):
 *   handle(request, response, next)  answers a request, or passes it to `next` (the host's: Vite, or the release's static files)
 *   changed(event, file, native)     a file of the source checkout's kit or editor changed (the dev server's watcher: ./index.mjs);
 *                                    native, the fs.watch event ("rename" or "change"), from the asset folder's watch alone;
 *                                    the asset folder's, settings.json and workbench.json are followed here (watchGlobalPlaces)
 *   listening(port)                  the server listens: announced in <data>/server.json (its home the app root)
 *   close()                          the announcement taken away, the streams ended
 * and what ./projects.mjs tells it: refresh(), updated(key), folderChanged(id), tellData(kinds), migrationChanged(),
 * appearanceChanged(); `edits` the request checks (./request-check.mjs: its token, check, respond), `workspace` the workbench's
 * service, `activity` the record of edits (<data>/activity.json: the folders' runtimes count their documents' edits into it, 5a-D).
 * Options: `token`, `logger`, `kind`, `workbenchPage`, `presence`, `records` (who the folders' files are: ../workbench/service.mjs), `closeServer`, `exit`, `charts`,
 * `library`, `favoriteFiles`, `projects` (what the workbench's search asks of the folders), `onWorkspaceChange`, `announceServer`;
 * `oldColumns()`: where the old workspaces stand among the sidebar's columns (src/migrations/survey.mjs oldColumnsOf: the
 * workbench's outline draws each one's migration section there, 5a-G);
 * `onCatalog(lines)`: the catalog changed (its "components <stamp> <ids>" and "settings …" lines, as its own pages are told them),
 * for the folders' Gallery documents' pages, which listen on their folder's stream (./projects.mjs: each runtime's tellCatalog).
 */
export function createAppRoutes({
  token, logger = console, kind = "dev", workbenchPage = null, presence = undefined, records = undefined, closeServer = async () => {}, exit = () => process.exit(0),
  charts = null, library = null, favoriteFiles = null, projects = undefined, onWorkspaceChange = () => {}, announceServer = true, onCatalog = () => {},
  oldColumns = null,
} = {}) {
  const appRoot = internalWorkspace(); // a path only: never made (G9)
  const global = globalPlaces();
  ownerOnlyFolder(global.data);
  const edits = createRequestCheck({ token });
  const ownCharts = charts ? null : createChartSandbox({ logger });
  const chartSandbox = charts ?? ownCharts;
  const door = trustedDoor(chartSandbox);
  const log = (text) => logger.info?.(`[gallery] ${text}`);
  const listeners = new Set();
  const timers = new Map();
  const debounce = (key, task) => {
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(task, 120));
  };
  const tellExtension = (id) => { for (const listener of listeners) if (listener.workspace) listener.response.write(`data: extensions ${id}\n\n`); };
  extensionEvents.on("change", tellExtension);
  // Every page told that the kit or the editor changed ("assets").
  const tellAssets = () => { for (const listener of listeners) if (listener.slug || listener.page) listener.response.write("data: assets\n\n"); };
  const notifyPage = (page, version) => { for (const listener of listeners) if (listener.page === page) listener.response.write(`data: page ${version}\n\n`); };
  const tellWorkspace = () => debounce("workspace", () => {
    for (const listener of listeners) if (listener.workspace) listener.response.write(`data: workspace ${Date.now()}\n\n`);
  });
  const workspaceChanged = () => { tellWorkspace(); onWorkspaceChange(appRoot); };
  const tellUpdated = (key) => { for (const listener of listeners) if (listener.workspace) listener.response.write(`data: updated ${key}\n\n`); };
  // A custom page someone else wrote (an Agent's page.html: never the page service's own write, nor Gallery's): "updated @<slug>".
  const updates = createUpdates((name) => tellUpdated(name));
  // The record of edits (the heat map's), in the data folder: the one the folders' runtimes record into (a process's: sharedActivity);
  // and the facts a block reads of the folders' documents (the library's).
  const activity = sharedActivity({ data: global.data });
  const facts = createIndex({ root: null, read: async () => null, folders: activity, library, across: Boolean(library) });
  const toTell = new Set();
  const tellData = (kinds) => {
    for (const each of kinds) toTell.add(each);
    if (toTell.size === 0) return;
    debounce("data", () => {
      const told = [...toTell];
      toTell.clear();
      for (const listener of listeners) if (listener.slug || listener.page) for (const each of told) listener.response.write(`data: data ${each}\n\n`);
    });
  };
  let forget = null;
  let stopping = null;
  const sandbox = process.env.GALLERY_SANDBOX;
  const stop = () => (stopping ??= (async () => {
    for (const listener of listeners) listener.response.end();
    listeners.clear();
    const closing = closeServer().catch(() => {});
    if (sandbox) await closing;
    else await Promise.race([closing, new Promise((resolve) => setTimeout(resolve, 3000))]);
    await activity.close();
    await forget?.().catch(() => {});
    await transfer.close();
    exit();
  })());
  const windows = createWindowSettings({
    tell: (message) => { for (const listener of listeners) if (listener.workspace) listener.response.write(`data: ${message}\n\n`); },
    listening: () => [...listeners].filter((listener) => listener.workspace).length,
  });
  const workspace = createWorkspaceService({
    projects, presence, records, windows,
    trash: { fits: fitsGallery, release: releaseTrashEntry, bin: systemTrash },
    server: { kind, version: galleryVersion, stop, sandbox, home: appRoot },
    edits, library,
    components: createComponentSettings({ root: appRoot, taken: () => catalog.taken() }),
    changed: workspaceChanged,
    index: facts,
    web: { frameable },
    // formatOf: the files POST external-editor opens are the ones of a format the folders list (src/formats/registry.mjs).
    folders: { preview: previewFolder, pick: pickFolder, preparePick: prepareFolderPicker, defaultFolder: () => defaultFolderFacts(), formatOf, ...(favoriteFiles ? { favorites: favoriteFiles } : {}) },
    oldColumns,
    iconThemes: createIconThemes(() => global),
  });
  // 导入's upload (/__gallery/transfer/upload) alone: a folder's runtime takes the file by its id (/__gallery/folder/import).
  const transfer = createTransferService({ edits });
  const netRoute = createNetRoute({ root: appRoot, hop: process.env.GALLERY_TEST_NET ? localHop(Number(process.env.GALLERY_TEST_NET)) : null, log });
  const pagesService = createPageService({
    root: appRoot, edits, stateDirectory: global.pageState, catalogTaken: () => catalog.taken(), log,
    shown: (html, slug, folder) => projectHtml(withPageAssets(html, slug, folder), ""),
  });
  // The asset folder's custom emojis (the icon picker's 自定义 tab): listed, added (a POST checked, one after another), read.
  const media = createMediaStore({ emojiLibrary: global.emojiLibrary });

  const modules = createFileList(browserDirectories, servedModule);
  const editorStamp = () => packageStamps?.editor ?? modules.files().then(stampOf);
  const kitStamp = (asset) => packageStamps?.kit?.[asset.id] ?? stampOf([publicFileOf(asset)]);

  // A custom page as it is served (read from the asset folder's pages/).
  const customPage = async (slug) => {
    const files = pageFiles(slug, appRoot);
    const read = readOwnPage(files.html, trustedPageFolders());
    if (read === null) return null;
    const text = read.text;
    const meta = await fs.readFile(files.json, "utf8").catch(() => "");
    const [editor, kit] = await Promise.all([editorStamp(), Promise.all(ASSETS.map(kitStamp))]);
    const stamps = new Map(ASSETS.map((asset, index) => [asset, kit[index]]));
    const held = currentCatalog();
    const version = pageVersion(text, meta);
    const trusted = read.trusted;
    const own = trusted ? trustOwnPage(settleDocument(text)) : { html: settleDocument(text), handlers: [] };
    const shown = servedPage(own.html, { blockOf: (id) => blockOn(held, id) });
    const blocks = Object.fromEntries([...new Set(readPage(text).cards.map(({ block }) => block).filter(Boolean))].map((id) => [id, blockOn(held, id)]));
    const rendered = renderPageHtml(shown, { slug, folder: files.folder, kit: (asset) => `${publicPathOf(asset)}?v=${stamps.get(asset)}`, nonce: NONCE_MARK, frames: !trusted }).html;
    let html = trusted ? rendered : trustView(rendered).html;
    const pageMeta = pageMetaNow(slug, appRoot);
    const hint = pageHintShown(slug, appRoot);
    const defaults = pageMeta?.defaultCards === true;
    const blank = isBlankPage(text);
    const named = (id) => held.packages.get(id)?.name ?? shippedBlocks().find((block) => block.id === id)?.title ?? null;
    const news = defaults ? homeCardsNew(appRoot, readPage(text).cards.map(({ block }) => block)).map((block) => ({ block, name: named(block) })) : [];
    const map = scriptJson({ slug, title: pageMeta?.title ?? slug, token: edits.token, version, blocks, ...(hint ? { hint } : {}), ...(defaults ? { defaults } : {}), ...(news.length ? { news } : {}), ...(blank ? { blank } : {}) });
    html = placeAll(html, [
      { where: "head-start", text: nonceKeeper },
      { where: "head-end", text: nonced(`<script type="application/json" data-ge-page data-doc-dev>${map}</script>`, 1) },
      { where: "head-end", text: nonced(pageReloadScript(slug, version, held.stamp), 1) },
      { where: "head-end", text: nonced(`<script data-doc-dev>${languageScript()}</script>`, 1) },
      { where: "head-end", text: workspaceScript },
      { where: "head-end", text: dropGuardScript },
      { where: "head-end", text: linkGuardScript },
      { where: "head-end", text: keepFocusScript },
      { where: "head-end", text: nonced(`<script type="module" src="/__gallery/edit/v/${editor}/src/editor/page/custom-page.mjs" data-doc-dev></script>`, 1) },
    ]);
    return { html, handlers: own.handlers };
  };

  // The frame of the sidebar's icon picker (src/shared/icon-picker.mjs): an empty page that loads the editor's picker.
  const iconPickerPage = async () => nonced(`<!doctype html><html><head><meta charset="utf-8"><title>Gallery</title>
<style>html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }</style>
${nonceKeeper}
<script data-doc-dev>${languageScript()}</script>
<script type="module" src="/__gallery/edit/v/${await editorStamp()}/src/editor/page/icon-frame.mjs"></script>
</head><body></body></html>`, 3);

  // Gallery is open, or opening, in a window: the reader of Markdown files kept ready meanwhile (src/formats/markdown/bounded.mjs
  // keepWarm; asked again as each window opens), so that the first file opened does not wait for it to start.
  let shellAt = -Infinity; // when a workbench page was last served: its stream comes a moment later
  const windowOpen = () => [...listeners].some((listener) => listener.workspace) || performance.now() - shellAt < 30_000;
  function readyToRead() {
    shellAt = performance.now();
    setImmediate(() => void loadFormat(formatById("markdown")).then((adapter) => adapter.keepWarm(windowOpen)).catch(() => {}));
  }

  async function handle(request, response, next) {
    try {
      if (!hostAllowed(request)) return sendJson(response, 403, { ok: false, reason: "host" });
      if (opaqueOrigin(request.headers)) return sendJson(response, 403, { ok: false, reason: "origin" });
      const loopback = toLoopback(request);
      if (loopback) return serve(response, { status: 302, headers: { Location: loopback, ...noStore } });
      const url = new URL(request.url || "/", "http://localhost");
      const pathname = decodeURI(url.pathname);
      // What only reads (the stream of news, an icon, a file of a page, a block's, the editor's modules, the kit's, the emoji data)
      // answers a GET (and a HEAD, the stream excepted) alone: any other method is refused before anything is read or held open
      // (Astra's security review of 2026-12-12, its lows).
      const reading = request.method === "GET" || request.method === "HEAD";
      const readOnly = () => serve(response, { status: 405, type: "application/json; charset=utf-8", headers: { Allow: "GET, HEAD", ...noStore }, body: JSON.stringify({ ok: false, reason: "method" }) });
      if (pathname === eventsRoute) {
        if (request.method !== "GET") return serve(response, { status: 405, type: "application/json; charset=utf-8", headers: { Allow: "GET", ...noStore }, body: JSON.stringify({ ok: false, reason: "method" }) });
        response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
        response.write("retry: 3000\n\n");
        const listener = { slug: url.searchParams.get("slug"), page: url.searchParams.get("page"), workspace: url.searchParams.has("workspace"), response };
        listeners.add(listener);
        if (listener.workspace) readyToRead();
        const { stamp, settings } = currentCatalog();
        response.write(`data: components ${stamp}\n\n`);
        response.write(`data: ${settingsLine(settings)}\n\n`);
        request.on("close", () => listeners.delete(listener));
        return;
      }
      if (pathname === "/__gallery/net") return netRoute.handle(request, response);
      if (pathname === "/__gallery/edit/emoji-library") {
        if (request.method === "POST") {
          return edits.respond(async (checkedRequest) => {
            const checked = await edits.check(checkedRequest);
            return checked.error ?? media.addEmoji(checked.body);
          })(request, response);
        }
        const [status, body] = await media.listEmojis();
        return sendJson(response, status, body);
      }
      // A page icon as one image, by its value: an emoji's, a glyph's, an icon's; a picture of a folder's document (its file id: the library's).
      if (pathname === "/__gallery/edit/icon") {
        if (!reading) return readOnly();
        const value = url.searchParams.get("value") ?? "";
        const slug = url.searchParams.get("slug");
        const place = library && slug ? await library.placeOf(slug).catch(() => null) : null;
        return serveIcon(request, response, { value, place, tab: url.searchParams.has("tab") });
      }
      if (pathname === ICON_PICKER_ROUTE && request.method === "GET") return door.send(response, await iconPickerPage(), request);
      if (!reading && (STATIC_READS.some((route) => route.test(pathname)) || ASSETS.some((asset) => publicPathOf(asset) === pathname))) return readOnly();
      if (await servePageAsset(pathname, response, { root: appRoot, request })) return;
      if (await serveComponentFile(pathname, url.searchParams.get("v"), response, { root: appRoot })) return;
      const libraryFile = pathname.match(/^\/__gallery\/edit\/emoji-library\/([^/]+)$/)?.[1];
      if (libraryFile) {
        const image = await media.readEmoji(libraryFile);
        return serveFound(response, image?.body, { type: image?.type, headers: { ...servingHeaders("asset", libraryFile), "Cache-Control": "no-cache" } });
      }
      // A picture of an imported file icon theme (the asset folder's icon-themes/<id>/icons/…: shared/icon-themes.mjs themePicture), as
      // an emoji of the library is served (an image, sandboxed, never sniffed); kept for good by the theme's stamp (?v=) it is asked with.
      const [, themeId, themeFile] = pathname.match(/^\/__gallery\/icon-themes\/([^/]+)\/(.+)$/) ?? [];
      if (themeId) {
        let file = null;
        try {
          file = themePicture(decodeURIComponent(themeId), themeFile.split("/").map(decodeURIComponent).join("/"), global);
        } catch {}
        const body = file ? await fs.readFile(file).catch(() => null) : null;
        return serveFound(response, body, { headers: { ...servingHeaders("asset", file ?? "none.svg"), ...(url.searchParams.has("v") ? forGood : { "Cache-Control": "no-cache" }) } });
      }
      const transferCommand = pathname.match(/^\/__gallery\/transfer\/([a-z]+)$/)?.[1];
      if (transferCommand) return transferCommand === "upload" ? transfer.handle(request, response, "upload") : sendJson(response, 404, { ok: false, reason: "unknown" });
      const [, pageSlug, pageWhat] = pathname.match(pageServiceRoute) ?? [];
      if (pageSlug) return pagesService.handle(request, response, pageSlug, pageWhat);
      const command = pathname.match(/^\/__gallery\/workspace\/([a-z]+(?:-[a-z]+)*)$/)?.[1];
      if (command) return workspace.handle(request, response, command);
      const [, stamped, editorFile] = pathname.match(browserModule) ?? [];
      if (editorFile) {
        // The release's page modules are one file each, with all they import (pageModulesDirectory); any other module, and the
        // source checkout's, is served as it is.
        const body = (pageModulesDirectory && (await fs.readFile(path.join(pageModulesDirectory, editorFile), "utf8").catch(() => null)))
          ?? (await fs.readFile(path.join(sourceDirectory, editorFile), "utf8").catch(() => null));
        return serveFound(response, body, { type: "text/javascript; charset=utf-8", headers: stamped ? forGood : noStore });
      }
      const kitAsset = url.searchParams.has("v") && ASSETS.find((asset) => publicPathOf(asset) === pathname);
      if (kitAsset) {
        const body = await fs.readFile(publicFileOf(kitAsset)).catch(() => null);
        return serveFound(response, body, { type: pathname.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8", headers: forGood });
      }
      if (pathname === "/__gallery/edit/mhchem.js") {
        const body = await fs.readFile(mhchemSourcePath).catch(() => null);
        return serveFound(response, body, { type: "text/javascript; charset=utf-8", headers: noStore });
      }
      const [, emojiFile, emojiKind] = pathname.match(emojiData) ?? [];
      if (emojiFile) {
        const body = await fs.readFile(path.join(sourceDirectory, emojiFile)).catch(() => null);
        return serveFound(response, body, { type: emojiKind === "json" ? "application/json; charset=utf-8" : "application/octet-stream", headers: { "Cache-Control": "max-age=86400" } });
      }
      // Any other of the editor's routes is a document's (its folder's runtime): none here.
      if (pathname.startsWith("/__gallery/edit/")) return sendJson(response, 404, { ok: false, reason: "unknown" });
      const shell = pathname === "/" || pathname === "/index.html"; // the workbench's page: the host's (dev), or the built one (./static.mjs)
      if (shell) readyToRead();
      if (workbenchPage && shell) {
        await door.ready(request);
        return serve(response, { type: "text/html; charset=utf-8", headers: { ...noStore, "Content-Security-Policy": workbenchPolicy(chartSandbox?.origin) }, body: await workbenchPage(url.pathname, request) });
      }
      if (pathname === "/__gallery/web-frame" && (request.method === "GET" || request.method === "HEAD")) return webFrame(response, url.searchParams.get("url"));
      const custom = pathname.match(customPageRoute)?.[1];
      if (custom) {
        const shown = await customPage(custom);
        if (shown === null) return next();
        await door.ready(request);
        return door.send(response, projectHtml(shown.html, ""), request, { base: "", handlers: shown.handlers });
      }
      if (oldDocumentRoute.test(pathname) && (request.method === "GET" || request.method === "HEAD")) return oldAddressPage(response);
      next();
    } catch (error) {
      next(error);
    }
  }

  // A file of a custom page's assets/ written again, told its pages ("asset <file>=<stamp>"), which show the page again; its name
  // encoded as a document's is (newsName, 5a-Q: a line break in a name, which a Mac's or Linux's file may hold, would otherwise end
  // the line, and what follows it be a message of the stream's own).
  const assetNews = createAssetNews({
    tell: (key, file, stamp) => {
      for (const listener of listeners) if (key.startsWith("@") && listener.page === key.slice(1)) listener.response.write(`data: asset ${newsName(file)}=${stamp}\n\n`);
    },
  });
  const noLoad = ({ id, problem, off }) => off || logger.warn?.(`[gallery] custom block ${id} does not load: ${problemIn("en", problem)}`);
  const catalog = createCatalogWatch({
    root: appRoot,
    tell({ stamp, problems, settings }, ids) {
      for (const id of ids) if (problems.has(id)) noLoad(problems.get(id));
      const lines = [`components ${stamp} ${ids.filter((id) => PACKAGE_ID.test(id)).join(",")}`, settingsLine(settings)];
      for (const { response } of listeners) for (const line of lines) response.write(`data: ${line}\n\n`);
      onCatalog(lines); // the folders' Gallery documents' pages listen on their folder's stream, not this one
    },
  });
  for (const problem of currentCatalog().problems.values()) noLoad(problem);
  // Each custom page's page.html as this one starts: what the record of pages someone else wrote compares the next write with.
  listPages(appRoot).then(async (pages) => {
    updates.know(pages.map(({ slug }) => `@${slug}`));
    for (const { slug } of pages) updates.seed(`@${slug}`, await fs.readFile(pageFiles(slug, appRoot).html, "utf8").then(hashOf, () => null));
  }).catch(() => {});
  // The extensions' columns (a sidebar.json, a file of columns/): the workbench told when they changed; the columns of extensions
  // gone taken out of the outline file (shared/outline.mjs dropGoneExtensions), as the server starts and as news of them comes.
  let columns = extensionColumnIds(appRoot).then((ids) => ids.join("/"), () => "");
  let sidebarWritten = false;
  const dropGone = () => dropGoneExtensions().catch((error) => logger.warn?.(`[gallery] the columns of removed extensions not taken out of the outline: ${error.message}`));
  dropGone();
  const extensionNews = (name) => {
    sidebarWritten ||= name === SIDEBAR_FILE;
    debounce("extensions", async () => {
      const told = sidebarWritten;
      sidebarWritten = false;
      const before = await columns;
      columns = extensionColumnIds(appRoot).then((ids) => ids.join("/"), () => before);
      if (told || (await columns) !== before) workspaceChanged();
      await dropGone();
    });
  };
  const switched = () => extensionNews(null);
  extensionEvents.on("change", switched);
  // settings.json written: the catalog looked at again (a block's switch, a consent) and the workbench's list read again (the custom pages' order).
  const settingsWritten = () => {
    catalog.changed();
    workspaceChanged();
  };
  const inSource = (file, directories) => !release && directories.some((directory) => file.startsWith(directory + path.sep));
  const inFolder = (file, folder) => {
    const within = path.relative(folder, file);
    return within !== "" && !within.startsWith("..") && !path.isAbsolute(within);
  };
  /**
   * A file changed: of the asset folder (its components/, pages/, extensions/, preferences/), or the source checkout's kit or editor.
   * `native`: the asset folder's watch's own word for it (./watch.mjs watchAssetFolder: "rename" or "change"), none from elsewhere.
   */
  function changed(event, file, native) {
    if (event === "reset") {
      modules.changed();
      catalog.changed();
      workspaceChanged();
      extensionNews(SIDEBAR_FILE);
      return;
    }
    if (inFolder(file, global.assets) || path.resolve(file) === path.resolve(global.assets)) {
      const relative = path.relative(global.assets, file).split(path.sep).join("/");
      if (relative === EXTENSIONS_FOLDER) return void extensionNews(SIDEBAR_FILE);
      // (Of preferences/ its files alone: 写作偏好's list.)
      if (/^preferences(?:\/[^/.][^/]*)?$/.test(relative)) workspaceChanged();
      // (Of icon-themes/ a theme's folder or its theme.json: 设置 › 组件列表 › 文件图标's list and the theme the sidebar draws.)
      if (new RegExp(`^${ICON_THEMES_FOLDER}(?:/[^/.][^/]*(?:/theme\\.json)?)?$`).test(relative)) workspaceChanged();
      const change = assetChangeOf(global.assets, file);
      if (change?.page) {
        const { page, name } = change;
        if (name && isPageFile(name)) debounce(`page:${page}`, async () => {
          const files = pageFiles(page, appRoot);
          const [text, meta] = await Promise.all([fs.readFile(files.html, "utf8").catch(() => null), fs.readFile(files.json, "utf8").catch(() => "")]);
          if (text !== null) notifyPage(page, pageVersion(text, meta));
          updates.heard(`@${page}`, text === null ? null : hashOf(text), ["page", "gallery"].includes(pageWriterOf(files.html, text)));
        });
        if (name === PAGE_FILES.json || (name === PAGE_FILES.html && /^(add|unlink)$/.test(event)) || (name === null && /^(add|unlink)Dir$/.test(event))) workspaceChanged();
        if (name === null && /^(add|change|unlink)$/.test(event)) {
          const folder = pageFiles(page, appRoot).folder;
          const within = path.relative(folder, file).split(path.sep).join("/");
          if (resolveResource(resourcesIn(folder), within, PURPOSE.file).allowed) assetNews(`@${page}`, file, within);
        }
        return;
      }
      if (change?.columns) return void extensionNews(SIDEBAR_FILE);
      // An extension's folder itself, there and said "change" (not added, removed or renamed): its entries changed, and each is
      // told on its own, so it is no change of the extension (no new revision: its script not reloaded, its backend not
      // restarted). Windows says it of the folder when columns/ is made or taken away (its backend's, GALLERY_EXTENSION_COLUMNS:
      // the new revision restarted the backend at the monitor's next tick, server/extensions.mjs, once it made the folder), and
      // at the first look into the folder of entries added while no watch was on. Its columns are compared as for the folder's
      // other news (extensionNews(null)).
      if (change?.folder && event === "addDir" && native === "change") return void extensionNews(null);
      if (change?.extension) {
        invalidateExtension(path.join(global.extensions, change.extension));
        debounce(`extension:${change.extension}`, () => tellExtension(change.extension));
        if (change.name === SIDEBAR_FILE || change.name === null) extensionNews(change.name);
        return;
      }
      if (change?.packages) catalog.changed();
      return;
    }
    if (/^(add|unlink)(Dir)?$/.test(event) && inSource(file, browserDirectories)) modules.changed();
    if (inSource(file, kitSources)) {
      debounce("kit", async () => {
        try {
          // The kit's bundles built again; the text surface by its own stamp (its sources' watch is below).
          await writeSharedAssets({ fresh: true, surfaceFresh: false });
          tellAssets();
        } catch (error) {
          logger.error?.(`[gallery] shared kit rebuild failed: ${error.message}`);
        }
      });
    } else if (inSource(file, [surfaceSources])) {
      debounce("surface", async () => {
        try {
          if ((await writeSurface(kitPublicDirectory)).built) tellAssets();
        } catch (error) {
          logger.error?.(`[gallery] text surface rebuild failed: ${error.message}`);
        }
      });
    } else if (inSource(file, browserDirectories)) {
      debounce("editor", () => tellAssets());
    }
  }
  const globalWatch = watchGlobalPlaces(global, { assets: (event, file, native) => changed(event, file, native), settings: settingsWritten, workbench: () => workspaceChanged() });

  async function listening(port) {
    if (announceServer) forget = await announcePreviewServer({ home: appRoot, port, token: edits.token, kind });
  }
  async function close() {
    extensionEvents.off("change", tellExtension);
    extensionEvents.off("change", switched);
    for (const listener of listeners) listener.response.end();
    listeners.clear();
    globalWatch.close();
    for (const timer of timers.values()) clearTimeout(timer);
    assetNews.close();
    catalog.close();
    await activity.close();
    await forget?.().catch(() => {});
    forget = null;
    await transfer.close();
    await ownCharts?.close();
  }
  const folderChanged = (id) => { for (const listener of listeners) if (listener.workspace) listener.response.write(`data: folder ${id}\n\n`); };
  // A4: the 「全部文件」 levels of folder `id` that changed (`dirs`, relative paths, "" the root, written "."; each encoded), every one
  // it listed when none is named (null, or more than ENTRIES_NAMED): "entries <id>[ <dir>…]" (src/workbench/app/state/folders.ts).
  const entriesChanged = (id, dirs) => {
    const named = Array.isArray(dirs) && dirs.length <= ENTRIES_NAMED ? dirs.map((dir) => (dir === "" ? "." : encodeURIComponent(dir))) : [];
    for (const listener of listeners) if (listener.workspace) listener.response.write(`data: entries ${[id, ...named].join(" ")}\n\n`);
  };
  const migrationChanged = () => { for (const listener of listeners) if (listener.workspace) listener.response.write("data: migration\n\n"); };

  return {
    handle, changed, listening, close, stop, edits, workspace, transfer, activity, refresh: tellWorkspace, updated: tellUpdated, folderChanged, entriesChanged, tellData, migrationChanged,
    appearanceChanged() { workspaceChanged(); },
    get listeners() { return listeners.size; },
    get workbenchListeners() { return [...listeners].filter((listener) => listener.workspace).length; },
  };
}
