import fs from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { sendJson } from "../shared/http.mjs";
import { localPath, projectBase, projectOfPath } from "../shared/workspace-address.mjs";
import { bareFolderId } from "../shared/project-id.mjs";
import { onPreferencesChanged, preferenceName, preferencesFolder, preferencesSettled } from "../shared/preference-documents.mjs";
import { PREFERENCES_PROJECT, preferencePage } from "../shared/writing-preferences.mjs";
import { SETTINGS_FILE } from "../shared/folders.mjs";
import { createChartSandbox } from "./chart-sandbox.mjs";
import { createDocumentService } from "./document-service.mjs";
import { createDocumentStates } from "./document-states.mjs";
import { createFileRegistry } from "./file-registry.mjs";
import { createFolderRuntime } from "./folder-runtime.mjs";
import { opaqueOrigin } from "./request-guard.mjs";
import { hostAllowed } from "./request-check.mjs";

// 写作偏好's page (5a-E; docs/workbench.md "Writing preferences"): the
// page of the dialog edits a preference's own file, preferences/<名字>.md (the folder preference-documents.mjs reads:
// ~/.gallery/preferences/), as a
// local folder's Markdown page edits its file; no page document of the old layout (.pages/<slug>/) is made, read or
// written any more, and none is deleted.
//
// What it is: a folder runtime (./folder-runtime.mjs) of that folder at a fixed project id (PREFERENCES_PROJECT: never in
// the sidebar, the FolderRegistry, 搜索 or the cards), its records, states and queue its own, apart from every folder's
// (<data>/writing-preferences/: its FileRegistry, DocumentStateStore and DocumentService of that data folder), the Agent's
// changes under no review (the runtime's `reviews` false: a preference has no 待确认的修改). Its documents are the .md files
// right in the folder (its settings' exclude: every other file and folder left out; a hidden one, as in every folder, too).
//
// It reads and writes nothing else (the user's asset folder ~/.gallery holds their looks, blocks and more): the routes a
// preference's page asks for alone are answered (ROUTES; every other one 404), each request naming a document (its page, its
// pictures, its writes) only for a file that is a preference's (a name preference-documents.mjs takes, right in the folder,
// a plain file: no symbolic link, junction or hard link, its real folder the folder's), the folder itself no link either;
// its pictures by the runtime's ResourceResolver (src/core/resources.mjs: a path in the folder, its real path held there,
// no hidden part, a picture's type), written into assets/ beside the preferences (no link either).

/** The folder of Gallery's own data its records, states and queue are kept in (none of any folder's). */
export const preferencesDataDirectory = (data) => path.join(data, "writing-preferences");

const DOC_ROUTE = /^\/generated\/([a-z2-7]{26})\.html$/;
const FILE_ROUTE = /^\/__gallery\/folder\/file\/([a-z2-7]{26})$/;
const EMOJI_ROUTE = /^\/__gallery\/edit\/emoji-library\/[^/]+$/;
// The GETs a preference's page asks for (its stream, its links read, its property bar, the icon picker's emojis and icons).
const READS = new Set(["/__gallery/events", "/__gallery/folder/resolve", "/__gallery/folder/doc", "/__gallery/edit/emoji-library", "/__gallery/edit/icon", "/__gallery/folder/icon"]);
// The POSTs it makes, each naming its document by `slug` (its commits, the revert check, the review's read: none, its
// property bar, a picture pasted, its icon); the "/" menu's custom blocks (none: a Markdown page holds none) names none.
const WRITES = new Set(["/__gallery/edit/commit", "/__gallery/edit/reverted", "/__gallery/edit/changes", "/__gallery/md/properties", "/__gallery/edit/upload", "/__gallery/workspace/icon"]);
const UNNAMED = new Set(["/__gallery/edit/menu"]);
// The most a POST may carry here, read only once its Host, Origin and token are the page's: a picture pasted (its base64)
// the largest, every other one small (the runtime holds each route to its own limit after).
const UPLOAD_LIMIT = 64 * 1024 * 1024;
const BODY_LIMIT = 2 * 1024 * 1024;
// The folder's settings: its .md files right in it its documents, nothing else (Markdown of a dialect of no vault).
const SETTINGS = { version: 1, exclude: ["/*", "!/*.md"], gitignore: false };

const fold = (value) => (process.platform === "win32" || process.platform === "darwin" ? value.toLowerCase() : value);
const samePath = (a, b) => fold(path.resolve(a)) === fold(path.resolve(b));

/**
 * 写作偏好's page runtime: { prefix (its addresses' start, /~<PREFERENCES_PROJECT>), urlOf(id) (the address of preference
 * `id`'s page), handle(request, response) (true when the request was its own: answered), close() }. `data`: Gallery's data
 * folder (its own kept in preferencesDataDirectory(data)); `token`: the server's; `places`: { preferences } where the
 * preference files are (preference-documents.mjs preferencesFolder() when not given: read at each request, so that a
 * folder of another place has a runtime of its own); `charts`, `emojiLibrary` (the custom emojis' folder: the server gives the
 * asset folder's), `logger`, `watch`: as a folder runtime's.
 */
export function createPreferencesRuntime({ data, token = null, places = null, charts = null, emojiLibrary = null, logger = console, watch = true } = {}) {
  const prefix = projectBase(PREFERENCES_PROJECT);
  const folderId = bareFolderId(PREFERENCES_PROJECT);
  const own = preferencesDataDirectory(data);
  const folderOf = () => path.resolve(places?.preferences ?? preferencesFolder());
  let current = null; // { root, real, runtime, states, files, documents }
  let opening = null;
  let closed = false;
  const ownCharts = charts ? null : createChartSandbox({ logger });

  // The folder as a place to mount on: a plain folder (no link, no junction), there now. Its real path, or null.
  async function plainFolder(root) {
    const stat = await fs.lstat(root).catch(() => null);
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) return null;
    return fs.realpath(root).catch(() => null);
  }
  // Which folder is at `root` now (its file id and when it was made): another one there (the folder removed and made again, by
  // the user, a program or a test's reset) is mounted afresh, the watcher of the one gone hearing nothing of it.
  const folderIdentity = (root) => fs.lstat(root, { bigint: true }).then((stat) => `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`, () => null);
  async function open() {
    const root = folderOf();
    if (current && samePath(current.root, root) && (await folderIdentity(root)) === current.identity) return current;
    if (opening) return opening.then(() => open());
    opening = (async () => {
      const before = current;
      current = null;
      await before?.close();
      const identity = await folderIdentity(root);
      const real = await plainFolder(root);
      if (!real || closed) return null;
      const state = path.join(own, "folder");
      await fs.mkdir(state, { recursive: true });
      const settingsFile = path.join(state, SETTINGS_FILE);
      const stored = await fs.readFile(settingsFile, "utf8").then(JSON.parse).catch(() => null);
      if (JSON.stringify(stored?.exclude) !== JSON.stringify(SETTINGS.exclude) || stored?.gitignore !== false) {
        await fs.writeFile(settingsFile, `${JSON.stringify({ ...(stored && typeof stored === "object" ? stored : {}), ...SETTINGS }, null, 2)}\n`);
      }
      const states = createDocumentStates({ data: own });
      const files = createFileRegistry({ data: own, states, logger, rootOf: (key) => (key === folderId ? root : null), replaced: () => false, referenced: () => false });
      void files.load();
      const documents = createDocumentService({ data: own, states, logger });
      const runtime = createFolderRuntime({
        id: PREFERENCES_PROJECT, root, data: own, registry: files, state, token, emojiLibrary, watch, logger, documents, reviews: false, recordEdits: false,
        charts: charts ?? ownCharts,
      });
      // A file's name in the folder, or null (the folder read whole: a rename that changed the case alone).
      const off = onPreferencesChanged((names) => runtime.noticed(names.filter((name) => name === null || (typeof name === "string" && !name.includes("/")))));
      current = {
        root, real, runtime, identity,
        close: async () => { off(); await runtime.close(); await documents.close?.().catch(() => {}); await files.close?.().catch(() => {}); },
      };
      await runtime.ready.catch(() => {});
      return current;
    })().finally(() => { opening = null; });
    return opening;
  }

  // Whether document `docId` of the runtime is a preference's file: a name preference-documents.mjs takes, right in the
  // folder, a plain file of one name (no link, no junction, no hard link), its real folder the folder's real one. A file gone
  // from its name or of two names may be one being renamed (preference-documents.mjs: linked, its old name dropped, this
  // runtime told, in the writers' lock): looked at once more when that is done (a page asked for as the dialog renames it).
  async function preferenceDoc(mounted, docId, again = true) {
    if (typeof docId !== "string" || !/^[a-z2-7]{26}$/.test(docId)) return null;
    const file = mounted.runtime.store()?.fileOf(docId);
    if (!file || !samePath(path.dirname(file), mounted.root) || !/\.md$/.test(path.basename(file))) return null;
    try { preferenceName(path.basename(file, ".md")); } catch { return null; }
    const stat = (await listedAs(mounted, path.basename(file))) ? await fs.lstat(file).catch(() => null) : null;
    if (again && (!stat || (stat.isFile() && !stat.isSymbolicLink() && stat.nlink > 1))) {
      return (await preferencesSettled().then(() => true, () => false)) && !closed ? preferenceDoc(mounted, docId, false) : null;
    }
    if (!stat || stat.isSymbolicLink() || !stat.isFile() || stat.nlink > 1) return null;
    const real = await fs.realpath(file).catch(() => null);
    return real && samePath(path.dirname(real), mounted.real) ? file : null;
  }
  // The folder still the one mounted, a plain folder; its assets/ (where pictures go) no link either.
  async function stillPlain(mounted) {
    const real = await plainFolder(mounted.root);
    if (!real || !samePath(real, mounted.real)) return false;
    const assets = await fs.lstat(path.join(mounted.root, "assets")).catch(() => null);
    return !assets || (!assets.isSymbolicLink() && assets.isDirectory());
  }
  const refuse = (response, status = 404, reason = "missing") => { sendJson(response, status, { ok: false, reason }); return true; };
  // A request read whole (`body`) handed on as one not read yet.
  const replay = (request, body) => Object.assign(Readable.from(body.length ? [body] : []), {
    headers: request.headers, method: request.method, url: request.url, socket: request.socket, httpVersion: request.httpVersion,
  });
  async function readAll(request, limit) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > limit) return null;
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  // A POST of a page of this server: its exact Host and Origin, the token (as the edit service checks its own,
  // src/editor/service.mjs checkHeaders), looked at before anything of its body is read. null, or the refusal [status, reason].
  function postRefused(request) {
    if (request.headers.origin !== `http://${request.headers.host ?? ""}`) return [403, "origin"];
    if (!token || request.headers["x-gallery-token"] !== token) return [403, "token"];
    return null;
  }
  // A GET that names a preference by its name (/preference) or reads a list (mentions): another site's no-cors request
  // (Sec-Fetch-Site cross-site or same-site) refused before the folder is mounted or a name is looked up; a browser saying
  // nothing of it (a command, a test) let through.
  const fromAway = (request) => { const site = request.headers["sec-fetch-site"]; return site !== undefined && site !== "same-origin" && site !== "none"; };
  // Whether `name` is a file's name in the folder as the disk lists it, letter for letter (not another case of it, nor an
  // 8.3 short name: each would be taken for a document of its own).
  const listedAs = async (mounted, name) => (await fs.readdir(mounted.root).catch(() => [])).includes(name);
  async function pass(mounted, request, response, local, search) {
    const asked = request.url;
    request.url = local + search;
    try {
      await mounted.runtime.handle(request, response, (error) => {
        if (!response.headersSent) sendJson(response, 500, { ok: false, reason: "error", message: error?.message ?? String(error) });
      });
    } finally {
      request.url = asked;
    }
    return true;
  }

  async function handle(request, response) {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (projectOfPath(url.pathname) !== PREFERENCES_PROJECT) return false;
    if (closed) return refuse(response, 503, "closing");
    const local = decodeURI(localPath(url.pathname));
    const reading = request.method === "GET" || request.method === "HEAD";
    // Before the folder is mounted, a name looked up or a body read: this computer's address by the server's port (another
    // name for it, a page's of another site by DNS, refused), no opaque origin's request, none from another site of a name
    // or a list (/preference, mentions), a POST only of one of its routes, from a page of this server (Host, Origin, token)
    // and no larger than its route's limit.
    if (!hostAllowed(request)) return refuse(response, 403, "host");
    if (opaqueOrigin(request.headers)) return refuse(response, 403, "origin");
    if (reading && (local === "/preference" || local === "/__gallery/folder/mentions") && fromAway(request)) return refuse(response, 403, "site");
    // "@" and the link box's list: none here (the folder runtime's would read every registered folder's documents).
    if (reading && local === "/__gallery/folder/mentions") return sendJson(response, 200, { ok: true, pages: [] }), true;
    const limit = local === "/__gallery/edit/upload" ? UPLOAD_LIMIT : BODY_LIMIT;
    if (!reading) {
      if (request.method !== "POST" || !(WRITES.has(local) || UNNAMED.has(local))) return refuse(response, request.method === "POST" ? 404 : 405, request.method === "POST" ? "missing" : "method");
      const refused = postRefused(request);
      if (refused) return refuse(response, ...refused);
      if (Number(request.headers["content-length"] ?? 0) > limit) return refuse(response, 413, "too-large");
    }
    const mounted = await open();
    if (!mounted || !(await stillPlain(mounted))) return refuse(response, 404, "preferences");
    // GET /preference?id=preferences/<名字>.md[&…]: the page of that preference, by its file id (its other words kept).
    if (local === "/preference" && reading) {
      const id = url.searchParams.get("id") ?? "";
      let name;
      try {
        if (!id.startsWith("preferences/") || !id.endsWith(".md")) throw new Error("id");
        name = preferenceName(id.slice("preferences/".length, -".md".length));
      } catch { return refuse(response, 404, "missing"); }
      // Only a name the folder lists letter for letter (another case of it, an 8.3 short name, a name of none: 404, no
      // record made of it).
      if (!(await listedAs(mounted, `${name}.md`))) return refuse(response, 404, "missing");
      await mounted.runtime.noticed([`${name}.md`]);
      const docId = mounted.runtime.store()?.idOf(path.join(mounted.root, `${name}.md`));
      if (!docId || !(await preferenceDoc(mounted, docId))) return refuse(response, 404, "missing");
      const rest = new URLSearchParams(url.searchParams);
      rest.delete("id");
      const query = rest.toString().replace(/=(?=&|$)/g, "");
      response.writeHead(302, { Location: `${prefix}/generated/${docId}.html${query ? `?${query}` : ""}`, "Cache-Control": "no-store" });
      response.end();
      return true;
    }
    if (reading) {
      const page = DOC_ROUTE.exec(local)?.[1];
      if (page) {
        // Its page as it is now: none of a version, a review or 隔离预览 (the dialog shows none of them).
        if (["version", "review", "isolated", "key"].some((word) => url.searchParams.has(word))) return refuse(response);
        return (await preferenceDoc(mounted, page)) ? pass(mounted, request, response, local, url.search) : refuse(response);
      }
      const pictured = FILE_ROUTE.exec(local)?.[1];
      if (pictured) return (await preferenceDoc(mounted, pictured)) ? pass(mounted, request, response, local, url.search) : refuse(response);
      if (local === "/__gallery/md/properties") return (await preferenceDoc(mounted, url.searchParams.get("doc"))) ? pass(mounted, request, response, local, url.search) : refuse(response);
      if (READS.has(local) || EMOJI_ROUTE.test(local)) return pass(mounted, request, response, local, url.search);
      return refuse(response);
    }
    const body = await readAll(request, limit);
    if (body === null) return refuse(response, 413, "too-large");
    if (WRITES.has(local)) {
      let slug = null;
      try { slug = JSON.parse(body.toString("utf8"))?.slug ?? null; } catch {}
      if (!(await preferenceDoc(mounted, slug))) return refuse(response);
    }
    const again = replay(request, body);
    const asked = request.url;
    again.url = local + url.search;
    try {
      await mounted.runtime.handle(again, response, (error) => {
        if (!response.headersSent) sendJson(response, 500, { ok: false, reason: "error", message: error?.message ?? String(error) });
      });
    } finally {
      request.url = asked;
    }
    return true;
  }

  return {
    prefix,
    urlOf: (id) => preferencePage(id),
    handle,
    /** The folder runtime now mounted (the tests'), or null. */
    mounted: () => current?.runtime ?? null,
    async close() {
      closed = true;
      await opening?.catch(() => {});
      await current?.close().catch(() => {});
      current = null;
      await ownCharts?.close().catch(() => {});
    },
  };
}

/** Whether `pathname` is one of 写作偏好's page runtime's (its project id's). */
export const isPreferencesPath = (pathname) => projectOfPath(pathname) === PREFERENCES_PROJECT;
