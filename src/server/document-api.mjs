import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { legacyDocument } from "../migrations/refs.mjs";
import { documentRef, parseDocumentRef } from "../shared/document-ref.mjs";
import { folderEntry, folderKey, readFolders } from "../shared/folders.mjs";
import { sendJson } from "../shared/http.mjs";
import { noteJson } from "../shared/note-json.mjs";
import { pageId } from "../shared/page-links.mjs";
import { defaultFolderPath } from "../shared/places.mjs";
import { bareFolderId, folderProjectId } from "../shared/project-id.mjs";
import { readRecent } from "../shared/recent-files.mjs";

// The documents as an extension reads them (0.5.2; docs/workbench.md "Extensions: documents, notes and the selection",
// skills/gallery/references/extensions.md "Documents, notes and the selection"): three GETs of the one service, read only, never in
// a save's queue, each refused unless it carries the data folder's token (x-gallery-token: a GET carries no Origin, the token is the
// door, as the workbench service's TOKENED routes; the Host is ./request-check.mjs hostAllowed's, checked by ./projects.mjs before
// any route). No answer holds an absolute path: a folder's document's `path` is from its folder's root, a file opened by itself's
// its file's name alone.
//   GET /__gallery/documents/resolve?ref=   (a reference's words, or its object as JSON) what a reference names now (shared/document-ref.mjs parseDocumentRef: a folder's
//        document, a file opened by itself, a file id, a workbench address, an old workspace's): { ok, ref, fileId, folder, loose,
//        path, title, format, version, via, actions }, or { ok: false, reason: "ref" | "missing" | "rebind", message }
//   GET /__gallery/documents/list?folder=&cursor=&limit=   the documents the columns list, by folder and path, `limit` a page
//        (LIST_PAGE, LIST_MOST at most), `cursor` the next page's (null: the last); no folder: every registered folder's, then the
//        files opened by themselves of 临时文件 (shared/recent-files.mjs); `coverage` what of each folder the reads reached
//   GET /__gallery/documents/notes?ref=   a document's 批注 as `gallery notes <file> --json` lists them (shared/note-json.mjs), all of
//        them (open and resolved), with the file's version
// A file id goes to the record that has it now (the FileRegistry's resolve: a merged one's to the one it was merged into, `via:
// "merged"`); its folder is the record's (a file moved to another folder keeps its file id: the ref's folder follows). An old
// workspace's document is the one a done migration's record says it became (../migrations/refs.mjs legacyDocument), only where
// exactly one did (`via: "migration"`); none or several: "rebind" (the extension asks the user again), never a guess by its title,
// a name alike or what a file holds.

/** A page of list's at most, and when none is asked. */
export const LIST_MOST = 200;
export const LIST_PAGE = 100;
/** How long list waits for a folder's first full read (ms) before it answers with what is read so far (its coverage "running"). */
export const LIST_WAIT = 5000;
/** A file past this many bytes has no version (cli/locate.mjs versionOfFile's limit). */
const VERSION_MOST = 64_000_000;

const ROUTES = new Set(["/__gallery/documents/resolve", "/__gallery/documents/list", "/__gallery/documents/notes"]);

const MESSAGES = {
  ref: "这不是 Gallery 认得的文档引用：给文件夹里的文档的 ~fp-<文件夹 id>/<文件 id>、单独打开的文件的 ~fp-<文件 id>/<文件 id>、文件 id、工作台的地址，或旧工作区的 { ws, slug }",
  missing: "找不到这份文档：它被删掉、移出了 Gallery 登记的文件夹，或者它的文件夹不在了",
  page: "这个地址对应不到唯一的一份文档：用 ~fp-<文件夹 id>/<文件 id> 或文件 id",
  rebind: "旧工作区的这份文档对不上迁移记录（没有迁移、迁移记录里没有它，或有不止一份）：请用户重新选一次文档，存下回答里的 fileId",
  folder: "没有登记这个本地文件夹",
};
const refused = (status, reason, message = MESSAGES[reason]) => [status, { ok: false, reason, message }];
// ?ref=: a reference's words, or an object of one as JSON (a binding kept as { ws, slug }, the route, { fileId }).
const refAsked = (url) => {
  const asked = url.searchParams.get("ref") ?? "";
  if (!/^\s*\{/.test(asked)) return asked;
  try {
    return JSON.parse(asked);
  } catch {
    return asked;
  }
};
// What `ask()` resolves to, or null where it throws or rejects (a runtime of before without the method among them).
const quiet = (ask) => Promise.resolve().then(ask).catch(() => null);
// A file's name with no extension (a document's title where nothing else names it).
const bareName = (relative) => relative.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");

/** What a document of format `format` can be asked of here: its words read, its notes listed, an export. */
export function actionsOf(format) {
  if (format === "gallery-html" || format === "markdown") return ["read", "notes", "export"];
  if (format === "web-html") return ["read", "notes"];
  return ["read"];
}

/** The version of file `file` (the first 16 hex of its bytes' sha-256: gallery status's and read's), or null (not there, too large). */
export async function versionOfBytes(file) {
  try {
    if ((await fs.stat(file)).size > VERSION_MOST) return null;
    return createHash("sha256").update(await fs.readFile(file)).digest("hex").slice(0, 16);
  } catch {
    return null;
  }
}

/**
 * The routes: `token` the data folder's (a function: it may be read again), `files` the FileRegistry, `library` the documents of the
 * folders (./document-library.mjs: its pageAddresses), `runtimeOf(projectId)` a folder's runtime or a file opened by itself's
 * (./projects.mjs resolveFolder; null where there is none), `data` the data folder (the migrations' records, 临时文件's list).
 */
export function createDocumentApi({ token, files, library, runtimeOf, data, listWait = LIST_WAIT }) {
  const tokenNow = typeof token === "function" ? token : () => token;

  const folderOf = (folderId) => {
    const entry = folderEntry(folderId);
    if (!entry) return null;
    const mine = (() => {
      try {
        return folderKey(entry.root) === folderKey(defaultFolderPath());
      } catch {
        return false;
      }
    })();
    return { id: folderProjectId(entry.id), name: path.basename(entry.root) || entry.root, ...(mine ? { default: true } : {}) };
  };
  const present = (record) => Boolean(record) && record.state === "present" && !record.trashed;

  /** The file id a link's page id names (its folder `folder`, or its folder's first eight `key`, or neither), or null. */
  function fileOfPage({ page, folder, key }) {
    const inFolder = (project) => {
      const bare = bareFolderId(project);
      if (folderEntry(project)) {
        const found = files.records(bare).filter((record) => present(record) && pageId(record.fileId) === page);
        return found.length === 1 ? found[0].fileId : null;
      }
      const loose = files.get(bare);
      return loose && loose.folderId === null && present(loose) && pageId(bare) === page ? bare : null;
    };
    if (folder) return inFolder(folder);
    if (key) {
      const projects = readFolders().folders.map((entry) => folderProjectId(entry.id)).filter((project) => project.startsWith(`fp-${key}`));
      if (projects.length === 1) return inFolder(projects[0]);
    }
    const entry = library?.pageAddresses?.()?.resolve(page) ?? null;
    if (!entry || (key && !entry.startsWith(`~fp-${key}`))) return null;
    return entry.slice(entry.indexOf("/") + 1);
  }

  /**
   * What `value` (a reference: parseDocumentRef's) names now: { record, via } (the FileRegistry's record, present), or a refusal
   * [status, answer].
   */
  async function located(value) {
    const parsed = parseDocumentRef(value);
    if (!parsed) return refused(400, "ref");
    let fileId = null;
    let via = "current";
    if (parsed.kind === "page") {
      fileId = fileOfPage(parsed);
      if (!fileId) return refused(404, "missing", MESSAGES.page);
    } else if (parsed.kind === "legacy") {
      const ids = await legacyDocument(data, parsed.ws, parsed.name);
      if (ids.length !== 1) return refused(404, "rebind");
      fileId = ids[0];
      via = "migration";
    } else fileId = parsed.fileId;
    const now = files.resolve(fileId);
    if (!now) return refused(404, parsed.kind === "legacy" ? "rebind" : "missing");
    if (now !== fileId && via === "current") via = "merged";
    const record = files.get(now);
    if (!present(record)) return refused(404, parsed.kind === "legacy" ? "rebind" : "missing");
    if (record.folderId !== null && !folderEntry(record.folderId)) return refused(404, "missing");
    return { record, via };
  }

  /** Record `record`'s runtime (its folder's, or its own as a file opened by itself), opened; null for none. */
  async function runtimeFor(record) {
    const runtime = await quiet(() => runtimeOf(folderProjectId(record.folderId ?? record.fileId)));
    if (!runtime) return null;
    await runtime.opened;
    return runtime;
  }

  /** A document's facts as resolve answers them (no absolute path), its runtime `runtime`. */
  async function factsOf(record, runtime) {
    const { fileId } = record;
    const loose = record.folderId === null;
    const listed = await quiet(() => runtime.factsOf(fileId));
    const format = listed?.format ?? record.format ?? null;
    const title = (await quiet(() => runtime.titleOf(fileId))) ?? bareName(record.relativePath);
    const place = files.placeOf(fileId);
    return {
      ref: documentRef(fileId, record.folderId),
      fileId,
      folder: loose ? null : folderOf(record.folderId),
      loose,
      path: loose ? path.basename(record.relativePath) : listed?.path ?? record.relativePath,
      title,
      format,
      version: place ? await versionOfBytes(place.sourcePath) : null,
    };
  }

  async function resolve(url) {
    const found = await located(refAsked(url));
    if (Array.isArray(found)) return found;
    const runtime = await runtimeFor(found.record);
    if (!runtime) return refused(404, "missing");
    const facts = await factsOf(found.record, runtime);
    return [200, { ok: true, ...facts, via: found.via, actions: actionsOf(facts.format) }];
  }

  async function notes(url) {
    const found = await located(refAsked(url));
    if (Array.isArray(found)) return found;
    const runtime = await runtimeFor(found.record);
    if (!runtime?.notesOf) return refused(404, "missing");
    const { fileId } = found.record;
    const [status, answer] = await runtime.notesOf(fileId);
    // A refusal's own words passed on, but never a 500's: its message is an error's of the disk (./folder-notes.mjs notesAnswered:
    // "EPERM: …, open '<the data folder>\documents\…\annotations.json'"), which names an absolute path.
    if (!answer?.ok) return [status === 200 ? 409 : status, { ok: false, reason: answer?.reason ?? "notes", ...(status >= 500 ? { message: "批注没能读出来" } : answer?.message ? { message: answer.message } : {}) }];
    const place = files.placeOf(fileId);
    const kind = answer.kind === "web" ? "web" : answer.kind === "markdown" ? "markdown" : "gallery-html";
    return [200, {
      ok: true, ref: documentRef(fileId, found.record.folderId), fileId, kind,
      version: place ? await versionOfBytes(place.sourcePath) : null,
      notes: (Array.isArray(answer.items) ? answer.items : []).map((item) => noteJson(kind, item)),
      ...(answer.why ? { why: answer.why } : {}),
    }];
  }

  // What of folder `project` the reads reached, its runtime `runtime` (null: not there): { id, name, there, complete, state, … }.
  const coverageOf = (project, runtime) => {
    const named = folderOf(project) ?? { id: project, name: project };
    if (!runtime) return { ...named, there: false, complete: false, state: "unknown" };
    const coverage = runtime.coverage?.("") ?? { state: "unknown" };
    return { ...named, there: true, complete: coverage.state === "complete", ...coverage };
  };
  const settle = (promise) => Promise.race([Promise.resolve(promise).catch(() => {}), new Promise((done) => setTimeout(done, listWait).unref?.())]);

  async function list(url) {
    const asked = url.searchParams.get("folder");
    const limitText = url.searchParams.get("limit");
    const limit = limitText === null || limitText === "" ? LIST_PAGE : Math.min(LIST_MOST, Math.max(1, Number.parseInt(limitText, 10) || LIST_PAGE));
    const cursorText = url.searchParams.get("cursor") ?? "";
    const start = /^\d{1,9}$/.test(cursorText) ? Number(cursorText) : cursorText ? -1 : 0;
    if (start < 0) return refused(400, "cursor", "cursor 只能是上一页回答里的 cursor");
    const registered = readFolders().folders.map((entry) => folderProjectId(entry.id));
    if (asked !== null && !registered.includes(asked)) return refused(404, "folder");
    const projects = asked !== null ? [asked] : registered;
    const items = [];
    const folders = [];
    // Each folder's runtime opened in turn, then their first full reads waited for together: LIST_WAIT once in all, not once a
    // folder (four folders still read held the first page 20 s).
    const runtimes = [];
    for (const project of projects) {
      const runtime = await quiet(() => runtimeOf(project));
      if (runtime) await runtime.opened;
      runtimes.push(runtime);
    }
    await settle(Promise.all(runtimes.map((runtime) => (runtime ? Promise.resolve(runtime.ready).catch(() => {}) : null))));
    for (const [at, project] of projects.entries()) {
      const runtime = runtimes[at];
      folders.push(coverageOf(project, runtime));
      for (const doc of runtime?.listedDocuments?.() ?? []) items.push({ project, fileId: doc.id, path: doc.path, format: doc.format, folderId: bareFolderId(project) });
    }
    // 临时文件: the files opened by themselves its list names (a preview grant's picture or PDF is no document), present.
    if (asked === null) {
      for (const { id } of readRecent({ data, loose: () => files.records(null) }).recent) {
        const record = /^[a-z2-7]{26}$/.test(id) ? files.get(id) : null;
        if (record && record.folderId === null && present(record)) items.push({ project: folderProjectId(id), fileId: id, path: path.basename(record.relativePath), format: record.format ?? null, folderId: null });
      }
    }
    const page = items.slice(start, start + limit);
    const shown = [];
    for (const item of page) {
      // Its runtime (its folder's, opened above; a file opened by itself's own, made now): its title, a loose file's format as shown.
      const runtime = await quiet(() => runtimeOf(item.project));
      if (runtime) await runtime.opened;
      const title = (runtime && (await quiet(() => runtime.titleOf(item.fileId)))) || bareName(item.path);
      const format = item.folderId === null && runtime ? (await quiet(() => runtime.factsOf(item.fileId)))?.format ?? item.format : item.format;
      shown.push({ ref: documentRef(item.fileId, item.folderId), fileId: item.fileId, folder: item.folderId === null ? null : item.project, loose: item.folderId === null, path: item.path, title, format });
    }
    const next = start + limit < items.length ? String(start + limit) : null;
    return [200, { ok: true, items: shown, cursor: next, total: items.length, coverage: { complete: folders.every((each) => each.complete), folders } }];
  }

  /** Request `request` answered when it is one of the routes (true), else false (the next handler's). */
  async function handle(request, response) {
    const url = new URL(request.url, "http://localhost");
    if (!ROUTES.has(url.pathname)) return false;
    if (request.method !== "GET") {
      request.resume();
      sendJson(response, 405, { ok: false, reason: "method" });
      return true;
    }
    if (request.headers["x-gallery-token"] !== tokenNow()) {
      sendJson(response, 403, { ok: false, reason: "token" });
      return true;
    }
    if ((url.searchParams.get("ref") ?? "").length > 4000) {
      sendJson(response, ...refused(400, "ref"));
      return true;
    }
    const answer = url.pathname.endsWith("/resolve") ? await resolve(url) : url.pathname.endsWith("/notes") ? await notes(url) : await list(url);
    sendJson(response, ...answer);
    return true;
  }

  return { handle, routes: ROUTES };
}
