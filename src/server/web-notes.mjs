import fs from "node:fs/promises";
import path from "node:path";
import { hashOf } from "../editor/source.mjs";
import { asideOf, cleanItem, unknownIds } from "../shared/annotations.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { cleanAgain, moveStatus, statusOf } from "../shared/note-status.mjs";
import { WEB_NOTE_LIMITS, cleanWebAnchor, cleanWebItem, copyIn, readWebItems, sourceState, webItemsText, webNoteId } from "../shared/web-notes.mjs";
import { editsFrom } from "../editor/annotations-review.mjs";
import { wholeFrom } from "../editor/history.mjs";
import { readerEdits, reviewRows } from "./web-notes-review.mjs";

// The reader's 批注 of a plain page, on the server (MF-12; docs/folders.md "Notes on a plain page"): its state's annotations.json
// (documents/<file id>/annotations.json, the file a Gallery document's notes have: they follow the file id through a rename, a
// move, the bin and back), read, checked and written here, one change at a time. Nothing of them is in the page.
//
// A note is made, changed and deleted by the host page's requests (Gallery's own page, the token's: never by anything the frame
// says), by gallery notes (done, undone, remove) and by the workbench (全部删除, 删除已完成, 撤销). Its anchor's words are the
// page's own, as the frame read them; where they are in the file is the server's: read from the file's text (`places`: the parse
// worker's, src/formats/web-html/notes.mjs) as the note is made, and again whenever the file's version is not the one it was
// read at (`checked`), so that a list, gallery notes and 复制批注 say the line they are on now, or that the file no longer has them
// (`static` once they were found there), or that a script of the page's wrote them (never found), or that the file was not read
// at this version (`unread`: past 2 MB, not UTF-8, or past the worker's time: tried again once the file changes, never at each
// request). A note is never deleted by a check: words a script writes, and words a reader still wants to see, are found by the
// frame in the page as it stands; one not found there is listed apart (找不到原来的位置), its words and text still to read and to
// delete. What the file holds of a Gallery document's 批注 (the same file id: a Gallery document whose declaration was dropped
// reads as a plain page) is kept as it is, after this store's own (asideOf). One queue for each document: a page slow to read
// holds its own notes' requests alone.
//
// fileOf(docId): its annotations.json; read(docId): { text, version } (its file's text, strictly UTF-8, 2 MB at most, else text
// null; version the mount's "h:…" of its bytes) or null (no such document); places(text, anchors): [{ line, column, offset,
// occurrence?, of?, moved? } | { ambiguous } | null] or null (not read); titleOf(docId), pathOf(docId): what 复制批注 and gallery
// notes name it by; valid(docId).
//
// W2: a note's anchor keeps the hint of where its words were among the
// page's as it was made (../shared/web-locate.mjs), stamped with the version of the page the reader saw (`shown`, the page's
// word: kept only where it is the file's version then, else none); the file is read with the hint's place and path only at that
// version. A note whose words the file has at several places it cannot tell apart keeps `ambiguous` (no line); one whose words
// were found edited `moved` (the line of what they became). `repoint` puts a note's anchor on other words (the reader's pick
// or new selection), its text, status and created as they were.
//
// W6 (3.5, 3.6): where a note stands in being acted on is its `status` (../shared/note-status.mjs): gallery notes done resolves it
// (已完成, the file's version then kept beside it; since 2026-12-16 with no 待你确认 between), the reader's resolve (标为已完成) too,
// their reopen (恢复为未处理) opens it again. 复制批注 and gallery notes take the open ones (gallery notes --all every one), each with
// what the reader added; 删除已完成 takes the resolved ones. `as=review&id=` answers what was 待你确认's 对比 (no page asks it since
// 2026-12-16): the file's lines around the
// note's, the version its anchor was taken at against the one the Agent said it acted on at (`history`: the file's recent
// versions, folder-web.mjs createWebHistory: { keep(docId, text), list(docId), read(docId, id) }; none kept: said). 复制批注
// also says what the reader changed in Gallery since it last took the notes (`copied`, kept in annotations.json; the versions
// by the reader after the later of that and the last version of anyone else's: ./web-notes-review.mjs readerEdits).

const COMMAND_REMOVED_FOR = 2 * 60 * 1000;
/**
 * An anchor as the file's reading is asked it at version `version` of the file: its hint's place and path (and which of its
 * element's texts) only where the hint was taken on that version (W2, W3's review); an element's (W5) says whether so (`fresh`).
 */
export function askedAt(anchor, version) {
  const hint = anchor.hint;
  const fresh = Boolean(hint?.version && hint.version === version);
  const element = anchor.target ? { fresh } : {};
  if (!hint) return { ...anchor, ...element };
  return { ...anchor, ...element, hint: { of: hint.of, rival: hint.rival, reach: hint.reach, ...(fresh ? { occurrence: hint.occurrence, path: hint.path, ...(hint.text != null ? { text: hint.text } : {}) } : {}), ...(hint.marks ? { marks: hint.marks } : {}) } };
}
/**
 * What 复制批注 and gallery notes say of an element's or an area's note beside its words (W5): its target, its element's kind and
 * selector, the path it was at on the page, an area's place, that its words go on, the page's words of it a script wrote.
 */
export const elementFields = (anchor) => (anchor?.target ? {
  target: anchor.target,
  element: { kind: anchor.element.kind, tag: anchor.element.tag, selector: anchor.element.selector ?? null },
  path: anchor.hint?.path ?? null,
  ...(anchor.area ? { area: anchor.area } : {}),
  ...(anchor.element.more ? { more: true } : {}),
  ...(anchor.scripted?.length ? { scripted: anchor.scripted } : {}),
  ...(anchor.readdressed ? { readdressed: true } : {}),
} : {});
// The file whole, its folder made first (documents/<file id>/ is made only once something is kept there).
const writeMade = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await writeAtomic(file, text);
};

export function createWebNotes({ fileOf, read, places, titleOf = async () => "", pathOf = () => "", valid = () => true, write = writeMade, now = Date.now, history = null }) {
  const commandRemoved = new Map(); // doc id -> { at, items }: what gallery notes remove took last, offered back as 撤销
  const queues = new Map(); // doc id -> its last job's promise (each document's requests one after another, apart from the others')
  const inQueue = (docId, job) => {
    const key = typeof docId === "string" ? docId : "";
    const run = (queues.get(key) ?? Promise.resolve()).then(job, job);
    const tail = run.catch(() => {});
    queues.set(key, tail);
    void tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
    return run;
  };
  const ok = (docId) => typeof docId === "string" && valid(docId);

  async function load(docId) {
    const text = await fs.readFile(fileOf(docId), "utf8").catch(() => null);
    return { text, items: text === null ? [] : readWebItems(text) };
  }
  // How many of a Gallery document's 批注 the file holds besides (they are not this store's to list: said, so that gallery notes
  // can say why a page that had them shows none).
  const othersIn = (text, items) => asideOf(text, cleanItem, items).length;
  // The file as `items` say, what it held of a Gallery document's 批注 kept after them (asideOf: one file, read as a plain page
  // now, a Gallery document before or after: an Agent's write that dropped its declaration); no file once neither has any.
  async function store(docId, items, before, copy = copyIn(before)) {
    const text = webItemsText(items, asideOf(before, cleanItem, items), copy);
    if (text !== before) {
      if (text === null) await fs.rm(fileOf(docId), { force: true });
      else await write(fileOf(docId), text);
    }
    return text === null ? "" : hashOf(text);
  }

  // Where each of `items` is in the file as it is now, for those read at another version (or `all`): the items, changed where it
  // changed. A file not read (its text none: past 2 MB or not UTF-8; or the worker's answer none: past its time, too deep, gone) is
  // `unread` at this version, kept as checked: read again once the file changes, never at each request (MF-12's review: a page
  // made slow to read held every request of its folder's notes for the worker's 8 s, again and again).
  async function located(docId, items, page, { all = false } = {}) {
    if (!page) return items;
    const stale = items.filter((item) => all || item.anchor.checked !== page.version);
    if (stale.length === 0) return items;
    // The hint's place and path told only at the version it was taken on (the rest of it everywhere: how far another place agreed,
    // and what its element is, W3's review: ../formats/web-html/twins.mjs).
    const asked = (anchor) => askedAt(anchor, page.version);
    const found = page.text === null ? null : await places(page.text, stale.map((item) => asked(item.anchor))).catch(() => null);
    const now = new Map(stale.map((item, index) => [item.id, found ? found[index] ?? null : undefined]));
    return items.map((item) => {
      if (!now.has(item.id)) return item;
      const got = now.get(item.id);
      const anchor = { ...item.anchor };
      delete anchor.unread;
      delete anchor.ambiguous;
      delete anchor.moved;
      delete anchor.scripted;
      delete anchor.readdressed;
      // Not read, or (an element's, W5's review #3) of a tag the page has too many of to check each: unread, never a script's.
      if (got === undefined || got?.unread === true) return { ...item, anchor: { ...anchor, source: null, unread: true, checked: page.version } };
      if (got && Number.isSafeInteger(got.ambiguous)) return { ...item, anchor: { ...anchor, source: null, ambiguous: got.ambiguous, static: true, checked: page.version } };
      const source = got ? { line: got.line, column: got.column, offset: got.offset, ...(got.of > 1 ? { occurrence: got.occurrence, of: got.of } : {}) } : null;
      // An element's (W5): the page's words of it the file has not (a script's), as of this version.
      const scripted = source && anchor.target && Array.isArray(got.scripted) && got.scripted.length ? { scripted: got.scripted.slice(0, 3) } : {};
      // Found by its other attributes where a script changed its address (W5's review #4).
      const readdressed = source && anchor.target && got.readdressed === true ? { readdressed: true } : {};
      return { ...item, anchor: { ...anchor, source, ...(got?.moved ? { moved: true } : {}), ...scripted, ...readdressed, static: anchor.static || source !== null, checked: page.version } };
    });
  }

  // The notes, each read where its file's version moved on (written when that changed them): { items, version, page }.
  async function checked(docId) {
    const loaded = await load(docId);
    const page = await read(docId).catch(() => null);
    if (!page) return { missing: true, items: loaded.items, version: loaded.text === null ? "" : hashOf(loaded.text) };
    const items = await located(docId, loaded.items, page);
    const version = items === loaded.items ? (loaded.text === null ? "" : hashOf(loaded.text)) : await store(docId, items, loaded.text);
    return { items, version, page, others: othersIn(loaded.text, items), copy: copyIn(loaded.text) };
  }

  /**
   * What the reader changed in Gallery since the notes were last copied (`copy`: { copied, ISO, or "": never; copiedVersion, the
   * version of the file that copy was of }), of the file's recent versions: those by the reader after the later of that copy's
   * version and the last one of anyone else's (an Agent's write, the first kept), the file as it is kept first (a write of another
   * program's not kept yet is that last one: ../editor/annotations-review.mjs editsFrom). Nothing when the history says none, or
   * does not end at the file as it is (not kept: past 2 MB, not UTF-8); `unsure` where the stretch reaches back past what the
   * history may have thinned away (an Agent's version gone there would be told as the reader's: W7b's review). { edited, more,
   * unsure? } (readerEdits).
   */
  async function editsSince(docId, page, copy) {
    if (!history || !page || page.text === null) return { edited: [], more: 0 };
    try {
      await history.keep(docId, page.text);
      const versions = await history.list(docId);
      if (versions.length < 2 || `h:${versions.at(-1).version}` !== page.version) return { edited: [], more: 0 };
      const start = editsFrom(versions, { ...copy, whole: wholeFrom(versions.length) });
      if (start.unsure) return { edited: [], more: 0, unsure: true };
      if (start.from < 0 || start.from === versions.length - 1) return { edited: [], more: 0 };
      const before = await history.read(docId, versions[start.from].id);
      if (before === null) return { edited: [], more: 0, unsure: true };
      return readerEdits(before, page.text);
    } catch {
      return { edited: [], more: 0 };
    }
  }

  /**
   * GET annotations?slug=&as=review&id= (W6, 3.6: 待你确认's 对比): the file's lines around the note's words, the version its
   * anchor was taken at (`anchor.version`) against the one an Agent said it acted on at (`reviewVersion`): { ok, id, status,
   * reviewAt, line (of the earlier version: where its words were; null where they are no line of it), rows, near, changed } or,
   * either version not kept (thinned away, a file past 2 MB, none said), { ok, id, status, reviewAt, rows: null }.
   */
  const review = (docId, id) => inQueue(docId, async () => {
    if (!ok(docId) || typeof id !== "string") return [400, { ok: false, reason: "body" }];
    const result = await checked(docId);
    if (result.missing) return [404, { ok: false, reason: "missing" }];
    const item = result.items.find((each) => each.id === id);
    if (!item) return [404, { ok: false, reason: "ids", ids: [id] }];
    const said = { ok: true, id, status: statusOf(item), ...(item.reviewAt ? { reviewAt: item.reviewAt } : {}) };
    const from = item.anchor.version;
    const to = item.reviewVersion;
    const textAt = async (version) => {
      if (!version) return null;
      if (version === result.page.version && result.page.text !== null) return result.page.text;
      if (!history) return null;
      const kept = (await history.list(docId).catch(() => [])).findLast((each) => `h:${each.version}` === version);
      return kept ? history.read(docId, kept.id).catch(() => null) : null;
    };
    const [before, after] = await Promise.all([textAt(from), textAt(to)]);
    if (before === null || after === null) return [200, { ...said, rows: null }];
    // Where its words were in the earlier version (the hint's place and path told at the version it was taken on, as `located`).
    const found = (await places(before, [askedAt(item.anchor, from)]).catch(() => null))?.[0];
    const line = Number.isSafeInteger(found?.line) ? found.line : null;
    return [200, { ...said, line, ...reviewRows(before, after, line) }];
  });

  const removedByCommand = (docId) => {
    const taken = commandRemoved.get(docId);
    if (taken && now() - taken.at > COMMAND_REMOVED_FOR) commandRemoved.delete(docId);
    return commandRemoved.get(docId);
  };
  const answer = (docId, { items, version }) => ({ ok: true, kind: "web", version, items, ...(removedByCommand(docId) ? { commandRemoved: removedByCommand(docId) } : {}) });

  /** GET annotations?slug=: { ok, kind: "web", version, items } (each read against the file where it moved on). */
  const list = (docId) => inQueue(docId, async () => {
    if (!ok(docId)) return [400, { ok: false, reason: "body" }];
    const result = await checked(docId);
    if (result.missing) return [404, { ok: false, reason: "missing" }];
    return [200, answer(docId, result)];
  });

  /**
   * GET annotations?slug=&as=copy (复制批注, the open ones; &id=: that one alone, whatever its status: 复制这一条给 Agent) and
   * &as=notes (gallery notes, every one, with its status, times): { ok, kind: "web", title, path, items: [{ id, quote, prefix,
   * suffix, line, column, state, count, occurrence, of, text, again? }] } (a copy's each with its id too, for the Agent's gallery
   * notes done once it acted on it) in the file's order (those with a line first, by it;
   * then the rest as they were made). `count`: of an ambiguous one, how many places; `occurrence` and `of`: of one with a line
   * among several places of the same words, which (from 0) of how many; `again` what the reader added as they sent it back. A
   * copy also says what the reader changed in Gallery since the notes were last copied (`edited`, `editedMore`: editsSince;
   * `editedUnsure`: which cannot be told), and keeps when it was and the version of the file it was of (`copied`, `copiedVersion`).
   */
  const describe = (docId, { all = false, id = null } = {}) => inQueue(docId, async () => {
    if (!ok(docId)) return [400, { ok: false, reason: "body" }];
    const result = await checked(docId);
    if (result.missing) return [404, { ok: false, reason: "missing" }];
    if (id !== null && !result.items.some((item) => item.id === id)) return [404, { ok: false, reason: "ids", ids: [String(id)] }];
    const listed = result.items.filter((item) => all || (id !== null ? item.id === id : statusOf(item) === "open"))
      .map((item, index) => ({ item, index, at: item.anchor.source ? item.anchor.source.offset : Infinity }))
      .sort((a, b) => a.at - b.at || a.index - b.index)
      .map(({ item }) => ({
        id: item.id,
        quote: item.anchor.quote,
        prefix: item.anchor.prefix,
        suffix: item.anchor.suffix,
        ...elementFields(item.anchor),
        line: item.anchor.source?.line ?? null,
        column: item.anchor.source?.column ?? null,
        state: sourceState(item.anchor),
        ...(item.anchor.ambiguous ? { count: item.anchor.ambiguous } : {}),
        ...(item.anchor.source?.of > 1 ? { occurrence: item.anchor.source.occurrence, of: item.anchor.source.of } : {}),
        text: item.text,
        ...(item.again ? { again: item.again } : {}),
        ...(all ? { status: statusOf(item), created: item.created, updated: item.updated, version: item.anchor.version, offset: item.anchor.source?.offset ?? null } : {}),
        ...(all && item.reviewAt ? { reviewAt: item.reviewAt } : {}),
        ...(all && item.resolvedAt ? { resolvedAt: item.resolvedAt } : {}),
      }));
    let edits = {};
    if (!all) {
      const { edited, more, unsure } = await editsSince(docId, result.page, result.copy);
      edits = { ...(edited.length ? { edited } : {}), ...(more ? { editedMore: more } : {}), ...(unsure ? { editedUnsure: true } : {}) };
      // When the notes were copied, and the version of the file this copy was of: the reader's edits after it are the next copy's
      // (written beside the notes, as they are now).
      const current = await load(docId);
      const copiedVersion = /^h:([a-f0-9]{16})$/.exec(result.page.version ?? "")?.[1] ?? "";
      if (current.text !== null) await store(docId, current.items, current.text, { copied: new Date(now()).toISOString(), copiedVersion });
    }
    return [200, { ok: true, kind: "web", title: (await titleOf(docId).catch(() => "")) || "", path: pathOf(docId) ?? "", items: listed, ...edits, ...(result.others ? { others: result.others } : {}) }];
  });

  /**
   * POST annotations: { slug, put: item, shown } (a page's: id, text, anchor { kind: "web", quote, prefix, suffix, hint }; made,
   * or its text changed: an anchor's words are never changed by a put; the page's id on other words than its note's, or one the
   * file's Gallery 批注 hold, refused: 409 id; sent again as it was, nothing changed; `shown` the version of the page the reader
   * saw, the hint's), { slug, repoint: { id, anchor }, shown } (W2: the note's anchor put on other words, as a put makes one;
   * its text, status and created kept), { slug, remove: id }, { slug, clear: true }, { slug, done: [id] } (an Agent acted on
   * them: resolved, 已完成, the file's version now kept beside each; W6), { slug, undone: [id] } (open), { slug, resolve: [id] }
   * (the reader's 标为已完成: resolved), { slug, reopen: [id], again? } (the reader's 恢复为未处理: open; `again` a word added,
   * as 没改好 sent before 2026-12-16), { slug, removeIds: [id] }, { slug, removeDone: true } (the resolved ones; `removed` in the answer, for 撤销),
   * { slug, restore: [item] } (put back as they were, never over a newer text of the same one). `by: "command"` on a removal keeps
   * what it took for 2 minutes (`commandRemoved` in the answers: the page offers 撤销). An id no note has refuses the request
   * (404 ids), nothing written; a page holds at most WEB_NOTE_LIMITS.notes. Answers as list.
   */
  const change = (body) => inQueue(body?.slug, async () => {
    const docId = body?.slug;
    if (!ok(docId)) return [400, { ok: false, reason: "body" }];
    const page = await read(docId).catch(() => null);
    if (!page) return [404, { ok: false, reason: "missing" }];
    const loaded = await load(docId);
    let items = loaded.items;
    let removed = null;
    // A page's new anchor, the server's fields its own: the hint stamped with the version the reader saw where that is the file's.
    const anchorOf = (made) => {
      const hint = made.hint ? { hint: { ...made.hint, version: typeof body.shown === "string" && body.shown === page.version ? page.version : "" } } : {};
      const words = { ...made };
      delete words.hint;
      return { ...words, ...hint, version: page.version, static: false, source: null, checked: "" };
    };
    if (body.repoint !== undefined) {
      const id = body.repoint?.id;
      const known = typeof id === "string" ? items.find((item) => item.id === id) : null;
      if (!known) return [404, { ok: false, reason: "ids", ids: [typeof id === "string" ? id : ""] }];
      const made = cleanWebAnchor(body.repoint?.anchor, { page: true });
      if (!made) return [400, { ok: false, reason: "item" }];
      const [item] = await located(docId, [{ ...known, updated: new Date(now()).toISOString(), anchor: anchorOf(made) }], page, { all: true });
      items = items.map((other) => (other.id === id ? item : other));
      commandRemoved.delete(docId);
    } else if (body.put !== undefined) {
      const known = items.find((item) => item.id === body.put?.id);
      // The page makes a note's id (W1): a save answered and its answer lost
      // is sent again as it was. A put that brings words (a page's new note) on a known id is that note again only with the same
      // words; other words, or an id the file's Gallery 批注 hold aside (asideOf: one of them would be dropped), are another
      // note's id: refused (409 id), nothing written. A known note's text as it is kept changes nothing (its time as it was).
      // An id it has not without words (a note's text, the note gone meanwhile) is refused as a remove of one is (404 ids).
      const words = body.put?.anchor === undefined ? null : cleanWebAnchor(body.put.anchor, { page: true });
      if (!known && body.put?.anchor === undefined && webNoteId(body.put?.id)) return [404, { ok: false, reason: "ids", ids: [body.put.id] }];
      const taken = known
        ? words && (words.quote !== known.anchor.quote || words.prefix !== known.anchor.prefix || words.suffix !== known.anchor.suffix)
        : asideOf(loaded.text, cleanItem, items).some((other) => other.id === body.put?.id);
      if (taken) return [409, { ok: false, reason: "id" }];
      if (known) {
        const made = cleanWebItem({ ...known, text: body.put?.text }, new Date(now()).toISOString());
        if (!made) return [400, { ok: false, reason: "item" }];
        // New words are a new request (W6): open again; the same words saved again keep where it stands.
        if (made.text !== known.text) {
          const item = moveStatus({ ...made, created: known.created }, "rewritten");
          items = items.map((other) => (other.id === item.id ? item : other));
        }
      } else {
        if (items.length >= WEB_NOTE_LIMITS.notes) return [409, { ok: false, reason: "full" }];
        const made = cleanWebItem({ id: body.put?.id, text: body.put?.text, anchor: body.put?.anchor }, new Date(now()).toISOString(), { page: true }); // open: a page's word on where it stands is none
        if (!made) return [400, { ok: false, reason: "item" }];
        const [item] = await located(docId, [{ ...made, anchor: anchorOf(made.anchor) }], page, { all: true });
        items = [...items, item];
      }
      commandRemoved.delete(docId);
    } else if (typeof body.remove === "string") {
      if (!items.some((item) => item.id === body.remove)) return [404, { ok: false, reason: "ids", ids: [body.remove] }];
      items = items.filter((item) => item.id !== body.remove);
    } else if (body.clear === true) {
      removed = items;
      items = [];
    } else if ([body.done, body.undone, body.resolve, body.reopen, body.removeIds].some(Array.isArray) || body.removeDone === true) {
      const ids = [body.done, body.undone, body.resolve, body.reopen, body.removeIds].find(Array.isArray) ?? [];
      if (!ids.every((id) => typeof id === "string")) return [400, { ok: false, reason: "body" }];
      if (body.again !== undefined && typeof body.again !== "string") return [400, { ok: false, reason: "body" }];
      const unknown = unknownIds(items, ids);
      if (unknown.length > 0) return [404, { ok: false, reason: "ids", ids: unknown }];
      const move = ["done", "undone", "resolve", "reopen"].find((name) => Array.isArray(body[name]));
      if (move) {
        // Where each stands moved (W6: ../shared/note-status.mjs moveStatus): done kept with the file's version now, what 对比 compares.
        const marked = new Set(ids);
        const at = new Date(now()).toISOString();
        items = items.map((item) => (marked.has(item.id) ? moveStatus(item, move, { now: at, version: page.version, again: cleanAgain(body.again) }) : item));
        // The file as the Agent says it acted on it, kept among its versions (no page open: nothing kept it yet), for 对比.
        if (move === "done" && history && page.text !== null) await history.keep(docId, page.text).catch(() => {});
      } else {
        const taking = new Set(body.removeDone === true ? items.filter((item) => statusOf(item) === "resolved").map((item) => item.id) : ids);
        removed = items.filter((item) => taking.has(item.id));
        items = items.filter((item) => !taking.has(item.id));
      }
    } else if (Array.isArray(body.restore)) {
      const known = new Map(items.map((item) => [item.id, item]));
      // Where its words are in the file is the server's: read again (`checked` none), whatever the item brought back says.
      const back = body.restore.slice(0, WEB_NOTE_LIMITS.notes).map((item) => cleanWebItem(item, item?.updated)).filter((item) => item && !(known.get(item.id)?.updated > item.updated))
        .map((item) => ({ ...item, anchor: { ...item.anchor, checked: "" } }));
      const ids = new Set(back.map((item) => item.id));
      items = [...items.filter((item) => !ids.has(item.id)), ...back].slice(0, WEB_NOTE_LIMITS.notes);
      commandRemoved.delete(docId);
    } else return [400, { ok: false, reason: "body" }];
    if (body.by === "command" && removed?.length > 0) commandRemoved.set(docId, { at: now(), items: removed });
    const placed = await located(docId, items, page);
    const version = await store(docId, placed, loaded.text);
    return [200, { ...answer(docId, { items: placed, version }), ...(removed ? { removed } : {}) }];
  });

  return { list, copy: (docId, id = null) => describe(docId, { id }), notes: (docId) => describe(docId, { all: true }), review, change };
}
