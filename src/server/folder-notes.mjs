import { unwatchFile, watchFile } from "node:fs";
import fs from "node:fs/promises";
import { hashOf } from "../editor/source/html.mjs";
import { sendJson } from "../shared/http.mjs";

// A folder's 批注 (docs/folders.md "Notes on a plain page", docs/editor.md "Annotations"): the routes, the command's ask, the check
// after a write and the news to the pages, for every format that keeps them, each by its own kind. The folder's runtime
// (./folder-runtime.mjs) wires it: it hands a request of one of NOTES_ROUTES here once its own checks passed (the Host, an opaque
// Origin, the method: GET or POST, the first full read or an early route), a command's ask of /__gallery/edit/annotations
// (askedHere), each write its announcer tells (afterWrite) and each page that listens or goes (watch).
//
// One table of kinds, by the format its record says (`formatOf(docId)`: the runtime's store): a Gallery document's, a plain
// page's and, since md-notes-server, a Markdown file's (markdownNotesKind: the Markdown engine's, `why` besides). Each `{ read,
// change, asked, settle?, check?, why? }`:
//   read(request, response, url)  a GET of its notes (the token checked already): [status, answer], or null where it answered itself;
//   change(body)                  a POST's body (read and checked already): [status, answer];
//   asked(body)                   a command's ask with no server (the light mount's: ./file-mount.mjs): { slug } alone lists them,
//                                 else changes them as a POST does: [status, answer];
//   settle(docId)                 the check of them a write put off, taken now (gallery check, gallery export: src/cli/natural.mjs
//                                 previewFileNotes): those it could not place, or null; none, a kind that keeps no such check;
//   check(docId)                  the check after its file was written (by anyone): settles when done; none, a kind whose notes
//                                 are read against its file as they are listed (a plain page's: ./web-notes.mjs);
//   why(docId)                    whether this file can take a note now (the second of three: the format can, its registry
//                                 row's `annotate`; this file now; the page asking, its own commands): { reason } where its
//                                 notes are only listed and handled as kept (a Markdown file shown as its text), else null.
// A format with no row keeps none here: its GET answered 404 "folder", its POST 404 "missing", as before the module was. Another
// kind of note is a row more; the flow does not change.
//
// What runs before a kind is asked, in this order (the security review's of 2026-12-12 on the notes' GET):
//   GET   the token (`token()`, a GET carries no Origin), refused 403 before anything is read, settled or told; then the document's
//         format read from its file (`detect`: the runtime's detectOpened, an .html never by its first 8 KB's hint alone); then its kind;
//   POST  the body read once and checked (`check`: the edit service's, the Host, Gallery's Origin, the token); then `detect` of a
//         string slug; then its kind;
//   settle  the body read once and checked (4096 bytes at most); its kind as its record says now (no detect, as before).
// After each GET, settle and command's ask a kind answered, and each POST past its check (a document of no kind too, as before),
// the pages open here are told (tell); never after a refused one.

/** The pages of a document told its 批注 changed this many ms after the last request of them in a burst (tell; the watch's debounce). */
export const NOTES_SETTLE = 120;
/** How often the 批注 file of a document a page of it listens to is looked at (watch: a stat). */
export const NOTES_POLL = 500;
/** The routes it answers (the runtime's EDIT_ROUTES hold them, and its method check: GET or POST of the first, POST of the second). */
export const NOTES_ROUTES = new Set(["/__gallery/edit/annotations", "/__gallery/edit/settle"]);

/** A store's answer, or a write it could not make (annotations.json refused by the disk) as the edit service says one: 500, JSON. */
export const notesAnswered = (job) => Promise.resolve(job).catch((error) => [500, { ok: false, reason: "write", message: String(error?.message ?? error) }]);

// A body that names a document and asks nothing: a command's list of them (asked), a POST refused (a Gallery document's).
const slugAlone = (body) => Object.keys(body).every((key) => key === "slug");

/**
 * A Gallery document's 批注 (src/editor/annotations.mjs): its edit engine's (`engine()`: the runtime's, null until the folder
 * opened), their queue its own (annotationsAction, settleNotes, checkAnnotations). A POST of a slug alone is refused (400 "body").
 */
export function galleryNotesKind(engine) {
  return {
    read: async (request, response) => {
      await engine().annotations(request, response); // its answer its own (the token and the Host checked again, in their queue)
      return null;
    },
    change: (body) => (slugAlone(body) ? [400, { ok: false, reason: "body" }] : notesAnswered(engine().annotationsAction(body))),
    asked: (body) => notesAnswered(engine().annotationsAction(body)),
    // None before the engine is (the settle route says 404 "folder" then, as it did).
    get settle() {
      const edits = engine();
      return edits ? (docId) => edits.settleNotes(docId) : null;
    },
    check: (docId) => engine().checkAnnotations(docId),
  };
}

/**
 * A Markdown file's 批注 (md-notes-server; docs/folders.md "Notes on a Markdown file"): its edit engine's (`engine()`: the folder's
 * Markdown engine, null until the folder opened), as a Gallery document's (galleryNotesKind: the same routes, queue and check; the
 * engine's format, src/editor/formats.mjs markdownFormat noteKind, says what is a Markdown file's own: the lines of each, the whole
 * file searched); nothing of the .md written by any of it. `why(docId)`: why its file is shown as its text (the engine's notesWhy:
 * past 2 MB, not UTF-8, too slow or too heavy to read), { reason } or null: its notes listed, copied and handled as kept, none made.
 * A put of a selection of its source page (md-notes-source: `put.source` { start, end, base } in place of `put.anchor`, the offsets
 * of the text that page shows of the file whose bytes' hash is `base`) made a note's anchor first (the engine's notesAnchor: the
 * blocks' words it reaches, note-places.mjs sourceAnchor), then kept as any put; refused, nothing kept: 400 "body", 404 "missing",
 * 409 "moved" (`version`: the file is another now), "none" (no block's words there, D7), "raw" (`why`, D6), "costly", "slow".
 */
export function markdownNotesKind(engine) {
  const kind = galleryNotesKind(engine);
  kind.why = async (docId) => (await engine()?.notesWhy?.(docId)) ?? null;
  const { change, asked } = kind;
  const placed = (forward) => async (body) => {
    const put = body?.put;
    if (!put || typeof put !== "object" || put.source === undefined) return forward(body);
    if (put.anchor !== undefined) return [400, { ok: false, reason: "body" }];
    const made = await notesAnswered(engine().notesAnchor(body.slug, put.source));
    if (Array.isArray(made)) return made; // (annotations.json's store refused: as the edit service says it)
    if (!made?.anchor) {
      const reason = made?.reason ?? "slow";
      const status = reason === "body" ? 400 : reason === "missing" ? 404 : 409;
      return [status, { ok: false, reason, ...(made?.why ? { why: made.why } : {}), ...(made?.version ? { version: made.version } : {}) }];
    }
    const { source, ...rest } = put;
    return forward({ ...body, put: { ...rest, anchor: made.anchor } });
  };
  kind.change = placed(change);
  kind.asked = placed(asked);
  return kind;
}

/**
 * A plain page's 批注 (MF-12, ./web-notes.mjs): its store (`store()`: made at its first ask), read with the edit service's token
 * (`token()`). A POST's body is its store's question whatever it holds; a command's { slug } alone lists them.
 */
export function webNotesKind(store, token) {
  return {
    // A GET: the token again, as a Gallery document's read (a GET carries no Origin; the runtime's hostAllowed checked the Host).
    read: async (request, response, url) => {
      if (request.headers["x-gallery-token"] !== token()) return [403, { ok: false, reason: "token" }];
      const docId = url.searchParams.get("slug") ?? "";
      const as = url.searchParams.get("as");
      const id = url.searchParams.get("id");
      return notesAnswered(as === "copy" ? store().copy(docId, id) : as === "notes" ? store().notes(docId) : as === "review" ? store().review(docId, id) : store().list(docId));
    },
    change: (body) => notesAnswered(store().change(body)),
    asked: (body) => {
      const notes = store();
      return notesAnswered(slugAlone(body) ? notes.notes(body.slug) : notes.change(body));
    },
  };
}

/**
 * The folder's 批注: `kinds` { [format id]: kind } (galleryNotesKind, webNotesKind above), `formatOf(docId)` the format its record says
 * now, `detect(docId)` its format read from its file, `check(request, limit?)` the edit service's check of a request with a body,
 * `token()` the edit service's token, `states` the document states (its `for(docId).annotations`: the file they are kept in),
 * `listeners` the runtime's pages listening ({ slug, response }, a Set it changes), `watch` whether their files are looked at,
 * `closed()` whether the runtime closed, `logger` and `root` for what goes wrong.
 */
export function createFolderNotes({ kinds, formatOf, detect, check, token, states, listeners, watch = true, closed = () => false, logger = console, root = "" }) {
  const table = new Map(Object.entries(kinds));
  /** The kind of document `docId`'s notes (its record's format now), or null: it keeps none here. */
  const kindOf = (docId) => table.get(formatOf(docId)) ?? null;
  // The source pages listening (md-notes-source): their streams the source view's own (./folder-source.mjs listen), told of the
  // notes too, as the document's pages are.
  const sources = new Set(); // { slug, response }
  const pages = () => [...listeners, ...sources];
  // The open documents whose notes are told: those of a kind, a page of them listening.
  const openDocs = () => new Set(pages().map((listener) => listener.slug).filter((slug) => slug && kindOf(slug)));

  // 批注 told (5a-J): a document's are in the data folder (documents/<file id>/annotations.json), which nothing watches, where a
  // workspace's beside its doc.html were watched ("notes <version>" to its pages, which read them again where the version is not
  // theirs: doc-annotations-changed). Every write of them goes through the runtime while it runs (its pages' POST and another
  // tab's, gallery notes, which finds the running server and posts to the same route, the check a read of them runs), so after
  // each request of them (and a command's ask, the light mount's) the pages open here are told the version of their document's
  // file where it is not the one told last, NOTES_SETTLE ms after the last of a burst (as the watch's debounce). And a write by
  // anything else, as a workspace's annotations.json was written by an Agent or a tool and its pages followed (the data folder
  // is Gallery's program state, but a file all the same): the file of each document a page of it listens to is looked at every
  // NOTES_POLL ms while one does (watchNotes, with `watch`: a stat, watchFile, which needs no folder there yet, where its
  // documents/<file id>/ is made only once something is kept), a change told the same way.
  const told = new Map(); // file id -> the version its pages were told last
  const watched = new Map(); // file id -> its 批注 file, watched
  let timer = null;
  function watchNotes() {
    const open = closed() ? new Set() : openDocs();
    for (const [docId, file] of watched) {
      if (open.has(docId)) continue;
      unwatchFile(file, tellNotes);
      watched.delete(docId);
    }
    if (!watch) return;
    for (const docId of open) {
      if (watched.has(docId)) continue;
      let file = null;
      try {
        file = states.for(docId).annotations;
      } catch {
        continue;
      }
      watched.set(docId, file);
      watchFile(file, { interval: NOTES_POLL, persistent: false }, tellNotes);
    }
  }
  function tellNotes() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      for (const docId of openDocs()) {
        let file = null;
        try {
          file = states.for(docId).annotations;
        } catch {
          continue;
        }
        const text = await fs.readFile(file, "utf8").catch(() => null);
        const version = text === null ? "" : hashOf(text);
        if (told.get(docId) === version) continue;
        told.set(docId, version);
        for (const listener of pages()) if (listener.slug === docId && !listener.response.destroyed) listener.response.write(`data: notes ${version}\n\n`);
      }
    }, NOTES_SETTLE);
  }

  /** A request of one of NOTES_ROUTES (`url` its URL), its runtime's checks passed: answered, the pages told. */
  async function route(pathname, request, response, url) {
    if (pathname === "/__gallery/edit/annotations") {
      if (request.method === "GET") {
        // Refused first, before anything is read, settled or told (its file's head, a format kept, the notes' check put in line).
        if (request.headers["x-gallery-token"] !== token()) return sendJson(response, 403, { ok: false, reason: "token" });
        const slug = url.searchParams.get("slug") ?? "";
        await detect(slug);
        const kind = kindOf(slug);
        if (!kind) return sendJson(response, 404, { ok: false, reason: "folder" });
        const answer = await kind.read(request, response, url);
        if (answer) sendJson(response, ...answer);
        return tellNotes(); // its other pages told where the file changed (a read's check may write it too)
      }
      if (request.method === "POST") {
        const checked = await check(request);
        if (checked.error) return sendJson(response, ...checked.error);
        const body = checked.body && typeof checked.body === "object" ? checked.body : {};
        if (typeof body.slug === "string") await detect(body.slug);
        const kind = kindOf(body.slug ?? "");
        sendJson(response, ...(kind ? await kind.change(body) : [404, { ok: false, reason: "missing" }]));
        return tellNotes();
      }
      return sendJson(response, 405, { ok: false, reason: "method" }); // (the runtime's method check said so first)
    }
    // A command's (gallery check and gallery export of a file, src/cli/natural.mjs previewFileNotes; 5a-Z), as the old layout's
    // (its settle request, gone with it in 5a-G): a document's 批注 checked against its file as it is now, at once, the check its
    // write put off (some 1.9 s: the announcer's quiet, then the engine's CHECK_AFTER) taken instead, what the writes before kept
    // on disk before the answer, and those the check could not place in the answer (`notes`: { lost, ambiguous }, W7), so that
    // an Agent's command right after its write says them; its pages told. A kind with no such check (and any other document): 404.
    if (pathname === "/__gallery/edit/settle") {
      const checked = await check(request, 4096);
      if (checked.error) return sendJson(response, ...checked.error);
      const slug = checked.body?.slug ?? "";
      const settle = kindOf(slug)?.settle;
      if (!settle) return sendJson(response, 404, { ok: false, reason: "folder" });
      const notes = await settle(slug);
      tellNotes();
      return sendJson(response, 200, { ok: true, ...(notes ? { notes } : {}) });
    }
    return sendJson(response, 404, { ok: false, reason: "unknown" });
  }

  /** A command's ask of /__gallery/edit/annotations with no server: [status, answer], the pages told (a document of no kind: 404). */
  async function asked(body) {
    if (typeof body.slug === "string") await detect(body.slug);
    const kind = kindOf(body.slug ?? "");
    if (!kind) return [404, { ok: false, reason: "folder" }];
    const answer = await kind.asked(body);
    tellNotes(); // its open pages told where the file changed (5a-J)
    return answer;
  }

  /**
   * Document `docId`'s file written (a commit, an Agent, another tab: the announcer's tell): its 批注 go with what was written,
   * those whose words are gone kept as lost (W7), checked by its kind (a burst checked once), its pages told then (5a-J).
   */
  function afterWrite(docId) {
    const kind = kindOf(docId);
    if (kind?.check) kind.check(docId).then(() => tellNotes(), (error) => logger.warn?.(`[gallery] ${root}: ${docId}: annotations not checked: ${error.message}`));
  }

  return {
    routes: NOTES_ROUTES,
    route,
    asked,
    afterWrite,
    /** The 批注 files looked at again: those of the documents a page listens to now (a page that came or went), none once closed. */
    watch: watchNotes,
    /** The pages told, NOTES_SETTLE ms after the last call of a burst. */
    tell: tellNotes,
    /**
     * A source page's stream (the events route with ?view=source, its head written: md-notes-source): told "notes <version>" as a
     * document's pages are, while it is open; its 批注 file looked at as theirs.
     */
    listen(slug, request, response) {
      if (typeof slug !== "string" || !slug) return;
      const page = { slug, response };
      sources.add(page);
      request.on("close", () => {
        sources.delete(page);
        watchNotes();
      });
      watchNotes();
    },
    kindOf,
    /** Why document `docId` takes no new note now ({ reason }: its kind's `why`), or null (a kind with no such reason, or none). */
    why: async (docId) => (await kindOf(docId)?.why?.(docId)) ?? null,
    close() {
      clearTimeout(timer);
      for (const file of watched.values()) unwatchFile(file, tellNotes);
      watched.clear();
    },
  };
}
