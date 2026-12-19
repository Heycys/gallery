import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { galleryBlocks } from "../formats/gallery-html/blocks.mjs";
import { blockLines, countedText } from "../formats/markdown/lines.mjs";
import { FOLDER_READ_LIMIT } from "../shared/folders.mjs";
import { TEXT_INLINE_LIMIT, TEXT_LIMITED_LIMIT } from "../shared/text-tiers.mjs";
import { SOURCE_PLUGINS } from "./folder-text.mjs";

// 源码视图 (A5 of the workbench plan; docs/folders.md "Source view", docs/workbench.md "Source view"): a document's own file shown as
// it is on the disk, read only, beside its document view: a Markdown's or a Gallery document's source, a plain .html's source, a
// CSV's or JSONL's raw lines (the registry's rows whose `views` name "source" or "raw": ./folder-text.mjs SOURCE_PLUGINS). Its page
// is the text page (src/editor/page/text-view/) in its shown tier, served by the folder's runtime at
// /~fp-<id>/generated/<doc id>.html?view=source (or ?view=raw), its text read through the text routes with `source: true`
// (./folder-text.mjs: up to 20 MB whole, past that a window of lines at a time).
//
// Nothing of the file is written by it, nor of what Gallery keeps of it: no version kept, no history, the document's format not
// detected again (the runtime's detectOpened), the engine's shadow ids never settled (its block table reads the view as it is:
// markdownView with no `file`), the file never formatted nor numbered anew. What it adds here:
//   - its own stream: GET /__gallery/events?slug=<doc id>&view=source tells "source <hash>", the hash of the bytes its page reads
//     (the text page's `sse`: of the bytes up to 20 MB, else of their size and time), on connecting and as the file changes
//     (tell: the watcher's batch, the service's own writes). Never one of the document's listeners: a page of the source alone
//     opens nothing of the engine's (no announcement, no version kept of someone else's write);
//   - POST /__gallery/folder/source-lines { slug }: its blocks by their lines ({ ok, sse, lines: [{ id, startLine, endLine }] | null }:
//     a Markdown's by its view's units, a Gallery document's by its data-block-id elements; src/formats/markdown/lines.mjs
//     blockLines), by which the workbench keeps the reader's place as it changes view: the top block to its first line, the top
//     line to its block (unitAtLine). None for a file past FOLDER_READ_LIMIT, or one whose view is too costly to make;
//   - GET /__gallery/folder/source-raw?slug=<doc id>[&download=1][&most=<bytes>]: the file's bytes as they are (复制内容 asks with
//     `most`, the 1 MB it puts on the clipboard, answered 413 past it; 保存一份副本… with `download`, its name the file's), read
//     through the runtime's read (a file reached through a link none), a request another site started refused;
//   - POST /__gallery/folder/source-edit { slug, version, request, base, units } (B3: a Markdown's source edited; B4: a CSV's and a
//     JSONL's raw lines): the source page's units of the file's text (src/shared/text-units.mjs unitsOfChanges, its saver's batch,
//     src/editor/page/text-view/saving.mjs) written by the writer of the document's format (`editors[format]`: { limit, why(docId,
//     read), write(docId, { base, units }) }: ./markdown-source-edit.mjs is the Markdown's, ./folder-data-source.mjs rawSourceEditor
//     a CSV's and a JSONL's, through the data file's own queue inside this one, ./folder-data.mjs rawEdit), in the file's queue (`queue`: the
//     DocumentService's mount, as every write of the file), a request sent again answered from its receipt (`receipts`: the mount's
//     answered and keep, by the digest of its base and units: the same answer; other contents refused). What this route holds for
//     every format: the file read (up to the writer's `limit`), whether its source edits now (the writer's `why`: none, 400
//     { reason: "format", why }), the text the units are of (`base`, the hash of the bytes the page holds: another one answered as a
//     conflict "changed", nothing written, the version of the file now with it, as the text surface's commit answers one); the
//     writer's write; the answer { ok, version (the DocumentService's of the bytes written: versionOf), wrote, conflicts, editable,
//     why, size, tier, view, notes? } (whether the text written edits there still, as a read would say: the writer's `why` again);
//     a refusal of the writer's ("units", "source-large", "raw-large": its own limit; "held", a data file appended to a moment ago:
//     the page waits and sends it again, saving.mjs WAITED) a conflict of that reason, nothing written; "busy" 409 (the file held
//     half written past the writer's wait: the page sends it again); then `after(docId)` (the runtime: its search index,
//     its document pages told, their undo forgotten for a write of the source: docs/editor.md "A write of the Markdown's source") and
//     this module's own listeners told the bytes now (tell). The source view's edit right is the page's, never asked here (B2's
//     gate, src/editor/page/text-view/gate.mjs: one view of a file writes at a time in this browser; Q14 of the plan: no lease).

const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
/** The faces a document's source view has (the address's ?view=). */
export const SOURCE_FACES = Object.freeze(["source", "raw"]);
/** The face of the source view of a document of format `format` ("source", "raw"), or null where it has none. */
export const faceOfFormat = (format) => SOURCE_PLUGINS[format]?.face ?? null;

// Why a document view is held read only (B2, docs/workbench.md "Handing a file over"): the source view's words kept in this browser
// only as the reader changed views (stored), its page told no version (version), words a source view no longer open left (drafts).
// A data file's table view (B4) is held so by its raw view's words alike (face "raw": src/editor/page/data-view/held.mjs).
const HELD_WHY = new Set(["stored", "version", "drafts"]);
/**
 * The document view a handover holds read only (B2): the address's ?hold=<face>&why=<why> (`params`, its URLSearchParams) of a
 * document whose source view is of face `face` (faceOfFormat's: "source", a Markdown's or a Gallery document's; "raw", a CSV's or
 * JSONL's, B4): { from, why } (a why it does not know read "version"), else null. A document's page is its read-only page (the folder
 * runtime's documentPage, the pipeline frozenPage's is: no editor, its live script), a line on top saying why and the way to the
 * source view (src/editor/page/folder-page.mjs), the words that wait on its card; a data file's, its table read only till its raw
 * view's words are written or dropped (src/editor/page/data-view/held.mjs).
 */
export function heldAsked(params, face) {
  const from = params?.get?.("hold") ?? null;
  if (!from || from !== face || !SOURCE_FACES.includes(from)) return null;
  const why = params.get("why");
  return { from, why: HELD_WHY.has(why) ? why : "version" };
}

// A source edit's request id (the page's: saving.mjs randomId), its base (16 hex), a unit ({ start, end, text }).
const REQUEST_ID = /^[\w-]{8,64}$/;
const BASE = /^[a-f0-9]{16}$/;
const unitShaped = (unit) => Boolean(unit) && Number.isInteger(unit.start) && Number.isInteger(unit.end) && typeof unit.text === "string";
// The reasons a written source no longer edits that the page has words of (text-view/index.mjs whySaid): B3's, B4's.
const WHY_SAID = new Set(["link", "vcs", "unknown", "costly", "long-line", "raw-large", "raw-encoding", "read"]);
// A conflict "changed" (someone else wrote the file since the page read it), as the DocumentService's commit says one.
const conflictOf = (reason) => [{ key: null, status: "conflict", reason }];

/**
 * The source view of a folder's runtime: `store` (fileOf, recordOf), `textOf(docId, { limit })` the runtime's read, `viewOf(docId,
 * read)` a Markdown document's view as it is (the engine's units and shadow ids, nothing settled), `logger`; for its edits (B3):
 * `editors` (by format), `queue(docId, run)`, `receipts` ({ answered(docId, id, digest), keep(docId, id, digest, answer) }),
 * `versionOf(docId, bytes)` (the DocumentService's version of those bytes), `after(docId)` (above). Returns { faceOf, listen,
 * tell, lines, raw, version, editsOf, edit }.
 */
export function createFolderSource({ store, textOf, viewOf, logger = console, editors = {}, queue = (docId, run) => run(), receipts = null, versionOf = async () => null, after = () => {} }) {
  const listeners = new Set(); // { slug, response }
  const told = new Map(); // doc id -> the version its listeners were told last
  const formatOf = (docId) => store.recordOf(docId)?.format ?? null;
  const faceOf = (docId) => faceOfFormat(formatOf(docId));

  // The version of doc `docId`'s file as its source page reads it (./folder-text.mjs state's `sse` of the same read), "" for none.
  async function version(docId) {
    const read = await Promise.resolve(textOf(docId, { limit: TEXT_LIMITED_LIMIT })).catch(() => null);
    if (!read) return "";
    return read.bytes ? hashOf(read.bytes) : hashOf(`${read.stat.size} ${read.stat.mtimeMs}`);
  }
  const write = (listener, line) => {
    if (!listener.response.destroyed) listener.response.write(`data: ${line}\n\n`);
  };

  // What a source page is told of whether its file's source edits (folder-text.mjs state, B3): null where its format's source never
  // edits (an HTML's, until a later stage), else { why: null (it edits) | its writer's why }.
  async function editsOf(docId, read) {
    const editor = editors[formatOf(docId)] ?? null;
    if (!editor) return null;
    return { why: await editor.why(docId, read) };
  }
  // The file now as an edit's answer says it when nothing was written: its version, with a conflict of `reason` (none: no conflict).
  async function unwritten(docId, editor, reason = null) {
    const read = await textOf(docId, { limit: editor.limit }).catch(() => null);
    const version = read?.bytes ? await versionOf(docId, read.bytes) : null;
    return { ok: true, version, wrote: false, conflicts: reason ? conflictOf(reason) : [] };
  }
  const tellOwn = (docId) => tellNow(docId).catch((error) => logger.warn?.(`[gallery] ${docId}: its source pages not told (${error.message})`));

  /** Doc `docId`'s file may have changed: its source pages told its version when it is another. */
  async function tellNow(docId) {
    if (![...listeners].some((listener) => listener.slug === docId)) return;
    const now = await version(docId);
    if (told.get(docId) === now) return;
    told.set(docId, now);
    for (const listener of listeners) if (listener.slug === docId) write(listener, `source ${now}`);
  }

  return {
    faceOf,
    version,
    editsOf,
    /** A source page's stream (the events route, its head written): told the version now, and each one after. */
    async listen(slug, request, response) {
      const listener = { slug, response };
      listeners.add(listener);
      request.on("close", () => listeners.delete(listener));
      if (typeof slug !== "string" || !faceOf(slug)) return;
      const now = await version(slug);
      told.set(slug, now);
      write(listener, `source ${now}`);
    },
    tell: tellNow,
    // Source/raw pages listen separately from rendered documents, including for their reading preferences.
    openSlugs: () => new Set([...listeners].map(({ slug }) => slug)),
    tellLook(slug, line) {
      for (const listener of listeners) if (listener.slug === slug) write(listener, line);
    },
    /** POST /__gallery/folder/source-edit { slug, version, request, base, units } (above): [status, answer]. */
    async edit(body) {
      const slug = body?.slug;
      const format = typeof slug === "string" ? formatOf(slug) : null;
      if (!format || !faceOfFormat(format)) return [404, { ok: false, reason: "missing" }];
      const editor = editors[format] ?? null;
      if (!editor) return [400, { ok: false, reason: "format" }];
      const { request, base, units } = body;
      if (typeof request !== "string" || !REQUEST_ID.test(request) || typeof base !== "string" || !BASE.test(base) || !Array.isArray(units) || units.length === 0 || !units.every(unitShaped)) return [400, { ok: false, reason: "body" }];
      const digest = hashOf(JSON.stringify([base, units.map(({ start, end, text }) => [start, end, text])]));
      const kept = (await receipts?.answered(slug, request, digest)) ?? null;
      if (kept) return kept.again ? [200, kept.again] : [409, kept.refused];
      return queue(slug, async () => {
        // Answered while it waited for the queue (the same request sent again, the first one's answer kept meanwhile).
        const again = (await receipts?.answered(slug, request, digest)) ?? null;
        if (again) return again.again ? [200, again.again] : [409, again.refused];
        const read = await textOf(slug, { limit: editor.limit });
        if (!read) return [404, { ok: false, reason: "missing" }];
        const why = await editor.why(slug, read);
        if (why) return [400, { ok: false, reason: "format", why }];
        if (hashOf(read.bytes) !== base) return [200, await unwritten(slug, editor, "changed")];
        const out = await editor.write(slug, { base, units });
        if (!out.ok) {
          if (out.reason === "missing") return [404, { ok: false, reason: "missing" }];
          if (out.reason === "busy") return [409, { ok: false, reason: "busy" }];
          return [200, await unwritten(slug, editor, out.reason ?? "changed")];
        }
        if (!out.wrote) {
          const answer = { ...(await unwritten(slug, editor)), editable: true, why: null, size: read.bytes.length, tier: "edit", view: false };
          receipts?.keep(slug, request, digest, answer);
          return [200, answer];
        }
        const bytes = Buffer.from(out.text, "utf8");
        const versionNow = await versionOf(slug, bytes);
        // Whether the text written edits there still (a text the reader made too costly to read: read only from now on, said).
        // Said as the page says a reason (text-view/index.mjs whySaid): its own where it has words of it, else "source" (B4's: a line
        // past 1 MB typed into a CSV's or JSONL's raw lines, its dialect read again as another encoding).
        const whyNow = await editor.why(slug, { text: out.text, problem: null, bytes, stat: { size: bytes.length, nlink: read.stat.nlink } });
        const said = whyNow === null ? null : WHY_SAID.has(whyNow) ? whyNow : "source";
        const answer = { ok: true, version: versionNow, wrote: true, conflicts: [], editable: whyNow === null, why: said, size: bytes.length, tier: "edit", view: false, ...(out.notes?.length ? { notes: out.notes } : {}) };
        receipts?.keep(slug, request, digest, answer);
        try {
          await after(slug);
        } catch (error) {
          logger.warn?.(`[gallery] ${slug}: its pages not told of its source's write (${error.message})`);
        }
        await tellOwn(slug);
        return [200, answer];
      });
    },
    /** POST /__gallery/folder/source-lines { slug } (above): [status, answer]. */
    async lines(body) {
      const slug = body?.slug;
      const format = typeof slug === "string" ? formatOf(slug) : null;
      if (!format || !faceOfFormat(format)) return [404, { ok: false, reason: "missing" }];
      const read = await textOf(slug, { limit: TEXT_LIMITED_LIMIT });
      if (!read) return [404, { ok: false, reason: "missing" }];
      const sse = read.bytes ? hashOf(read.bytes) : hashOf(`${read.stat.size} ${read.stat.mtimeMs}`);
      if (read.problem || read.stat.size > FOLDER_READ_LIMIT) return [200, { ok: true, sse, lines: null }];
      try {
        if (format === "gallery-html") {
          const { md } = countedText(read.text);
          return [200, { ok: true, sse, lines: blockLines(md, galleryBlocks(md)) }];
        }
        if (format === "markdown") {
          const view = await viewOf(slug, read);
          if (!view || view.costly || !Array.isArray(view.units)) return [200, { ok: true, sse, lines: null }];
          return [200, { ok: true, sse, lines: blockLines(view.md, view.units.map((unit, ordinal) => ({ id: unit.id ?? view.ids?.[ordinal] ?? null, start: unit.start, end: unit.end }))) }];
        }
      } catch (error) {
        logger.warn?.(`[gallery] ${slug}: its blocks not found by their lines (${error.message})`);
      }
      return [200, { ok: true, sse, lines: null }];
    },
    /** GET /__gallery/folder/source-raw (above): answered here (true), or not this route's (false). */
    async raw(request, response, url, { sendJson, isText }) {
      const site = request.headers["sec-fetch-site"];
      if (site !== undefined && site !== "same-origin" && site !== "none") return sendJson(response, 403, { ok: false, reason: "origin" });
      const slug = url.searchParams.get("slug");
      const record = slug ? store.recordOf(slug) : null;
      // A text document without a separate source view can only request a bounded clipboard read.
      const clipboard = url.searchParams.get("most") === String(TEXT_INLINE_LIMIT) && !url.searchParams.has("download");
      if (!record || !(faceOfFormat(record.format) || (clipboard && isText?.(slug)))) return sendJson(response, 404, { ok: false, reason: "missing" });
      const read = await textOf(slug, { limit: clipboard ? TEXT_INLINE_LIMIT : TEXT_LIMITED_LIMIT });
      if (!read) return sendJson(response, 404, { ok: false, reason: "missing" });
      const most = url.searchParams.has("most") ? Number(url.searchParams.get("most")) : NaN; // (none: Number(null) would be 0)
      if (Number.isFinite(most) && most >= 0 && read.stat.size > most) return sendJson(response, 413, { ok: false, reason: "large", size: read.stat.size });
      const name = String(record.name || slug).replace(/[\u0000-\u001f\u007f]/g, "");
      const headers = {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        ...(url.searchParams.get("download") === "1" ? { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}` } : {}),
      };
      // Past 20 MB its bytes are never read whole here: sent as the file streams them (the runtime's read found it, no link on its way).
      if (!read.bytes) {
        const file = store.fileOf(slug);
        if (!file) return sendJson(response, 404, { ok: false, reason: "missing" });
        response.writeHead(200, headers); // (no length: a file another program grows is sent as it streams)
        if (request.method === "HEAD") return response.end();
        const stream = createReadStream(file);
        stream.on("error", () => response.destroy());
        stream.pipe(response);
        return;
      }
      response.writeHead(200, { ...headers, "Content-Length": String(read.bytes.length) });
      response.end(request.method === "HEAD" ? undefined : read.bytes);
    },
  };
}
