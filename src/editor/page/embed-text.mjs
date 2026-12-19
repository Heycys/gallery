import { CLOSE_MOST, SAVE_EDITS_MOST, hostStateOf, mayClose, wireReceipt } from "../../shared/embed-wire.mjs";
import { receiptFor } from "../../shared/save-receipt.mjs";
import { lineStarts } from "../../shared/text-lines.mjs";
import { shownText, textLayout, unitsOfChanges, withUnits } from "../../shared/text-units.mjs";
import { PANEL_STYLE, panelGone, panelShown } from "./panel.mjs";
import { LINES_SAID, createTextSaver, followChanges, lineEdits, lineRuns, linewise, runsTouched, withChanges } from "./text-view/saving.mjs";
import { STYLE } from "./text-view/style.mjs";

// The embed's text page (docs/folders.md "Editing in the embed"; the multi-host plan's 3.7, H13): a panel's page of a text's lines
// (a source view, a data file's raw lines) on the text surface, the kit's CodeMirror imported at the address the page's data names
// (src/server/embed-source.mjs: /e/<capability>/kit/surface/surface.js), in place of the rows the page was sent with (what shows
// when it does not load). Built as one ES module of its own (kit/embed-text.js: src/render/embed-build.mjs), which the page's
// script (./embed-page.mjs) imports on such a page alone. What it does:
//   - the text shown on the surface, colored as its language (the data's `language`), its long lines wrapped in a source; read
//     only, its caret, its find (Ctrl/⌘+F) and its selection; where the reader is, the reader put at a line, a line marked, what is
//     selected and its offsets of the source are the surface's (./embed-page/view.mjs useSurface), its quotes as a page of rows
//     made them;
//   - a page that edits (the data's `edit`, the host agreed save and asked mode edit: ./embed-page/v2.mjs) edits its text as the
//     folders' text page does (./text-view/saving.mjs createTextSaver: batches of the reader's units, a batch sent again with the
//     same request id, another's append or lines the reader did not touch put under theirs, a conflict's card), over the host
//     transport (createHostTransport below: a batch is the second protocol's `save`, answered by the host's `receipt`; the host's
//     words read by `read`, answered by `content`); a receipt confirms its own batch alone (its request's id: a late one is kept for
//     the batch it answers, a second one dropped, one of another batch never taken for it), what was typed after it stays an edit;
//   - an input method composing: nothing sent, nothing of the host's put in under it (the saver's composing); the panel made ready
//     to close: the composition ended first (the editor let go of focus), the batch given CLOSE_MOST, then what is left kept as the
//     panel's recovery draft (/e/<capability>/draft, ./src/server/embed-drafts.mjs) and its state said by that (closeReady: a draft
//     only once it was written);
//   - its keys (ready.keys): Ctrl/⌘+S a batch now, find, undo and redo the surface's, none forwarded;
//   - what the host is told: dirty (whether the reader has words the host has not, the edits so far, their state:
//     src/shared/embed-wire.mjs HOST_SAVE_STATES), saved (a batch applied to the buffer, the edits it holds), conflict (the host's
//     version the reader's words met, the ways on);
//   - its cards (the text page's panel and look, ./panel.mjs, ./text-view/cards.mjs's: its words the server's, the page holds no
//     table of words): a conflict (保留我的、再存一次; 用对方的, the reader's words kept as the draft first, else copied first; 复制我的),
//     a refusal (再试一次, 用对方的, 复制我的), the host not answering said on it;
//   - the words of a draft found as it first opens to edit (once a page: a later open of the host's never touches the draft, nor
//     does one with words of the page's own) put back when they were typed over the host's words as they are now (an edit of the
//     reader's: saved as any), taken away when they are the host's words; a draft of other words (typed over words the host has
//     changed since: a crash, the panel opened again) shown beside the words now, never put in by itself (the recovery card, H16:
//     用我的草稿 the reader's changes of the words the draft was typed over put into the words now as an edit of theirs, what was
//     changed since elsewhere kept, the reader's on the lines both changed: draftOver; 保留现在的 the draft let go, 复制草稿,
//     另存为文件; every place it changes counted, LINES_SAID of them shown), the editor read only till the reader chooses;
//   - what the host is told of the batch out (dirty's and closeReady's `request`: its request's id and the edits it holds, H16),
//     which the host asks what became of (a file's: POST /__gallery/host/v2/receipt; a buffer's: its own records);
//   - withdrawn (revoked): nothing read or written any more (no batch, no draft, no read), the reader's words left on the page, read
//     only, its card (复制我的, 另存为文件: a file of them the browser saves; a batch out as it was withdrawn said not confirmed);
//   - a save of more changes than the second protocol carries (a replace of every match) sent as one unit (saveEdits); one its
//     checker drops anyway the card (unfit), never sent again and again.

/** The SHA-256 of `text` as UTF-8, lowercase hex. */
export async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
const KNOWN_MOST = 8;
const GENS_MOST = 64;
/** How long a request of a file panel's page to its own routes (edit, read, draft) is waited on before it is offline (ms). */
export const POST_MOST = 20_000;
// What a version is to the saver: the text's hash (the folders' "h:" source, which the saver checks its batch's against) and the
// host's own word for it.
const versionOf = (sha, host) => ({ source: `h:${sha.slice(0, 16)}`, host });

/**
 * The edits a save carries of units `units` (in order, of text `text`, which they make `after`): the units as they are; more than
 * a save carries (SAVE_EDITS_MOST: a replace of every match in a long text, a change each), one from the first's start to the last's
 * end, its words what `after` holds there (the words before and after it the same: the host's words after it the same).
 */
export function saveEdits(text, after, units) {
  const edits = units.map(({ start, end, text: put }) => ({ start, end, text: put }));
  if (edits.length <= SAVE_EDITS_MOST) return edits;
  const start = edits[0].start;
  const end = edits.at(-1).end;
  return [{ start, end, text: after.slice(start, after.length - (text.length - end)) }];
}

/**
 * The host transport of a text saver (above): `ask(type, fields, { id })` (the page's request of the host, the second protocol's
 * save or read, ./embed-page/v2.mjs askOf: resolves { state: "answered", message } or { state } of its life: unconfirmed,
 * timeout, cancelled, gone; unfit, one the checker drops: the saver's card), its edits saveEdits', `digest`
 * (sha256Hex), `batchGen()` (the reader's edits the batch out holds), `onRead({ version, sha256 })` (the host's words read). A
 * batch the host applied is answered { ok, wrote, version, editable, applied: { version, editGen, sha256, exact } } (its version,
 * its edits, the hash of the words the host holds after it, `exact` false when those are not the batch's): the saver's onWritten. Returns { send, read (the saver's), know(text) (a text of the
 * host's the page holds: its hash), fullOf(digest) (the SHA-256 of a text known by its saver's hash), late(message) (a receipt that
 * came after its save's time: kept for that batch sent again), stop(), lastRead }.
 */
export function createHostTransport({ ask, digest = sha256Hex, batchGen = () => 0, onRead = () => {} }) {
  const known = new Map(); // the saver's hash (16 hex) -> { text, sha }: the host's texts the page holds, the latest last
  const lateReceipts = new Map(); // a request's id -> the receipt that came after its time
  const gens = new Map(); // a request's id -> the edits its batch holds (a batch sent again: the same)
  let stopped = false;
  let lastRead = null;
  const remember = (text, sha) => {
    const key = sha.slice(0, 16);
    known.delete(key);
    known.set(key, { text, sha });
    while (known.size > KNOWN_MOST) known.delete(known.keys().next().value);
    return key;
  };
  const genOf = (request) => {
    if (!gens.has(request)) {
      gens.set(request, batchGen());
      while (gens.size > GENS_MOST) gens.delete(gens.keys().next().value);
    }
    return gens.get(request);
  };

  async function send({ version, request, base, units }) {
    if (stopped) return { ok: false, reason: "revoked" };
    const from = known.get(base);
    const host = typeof version?.host === "string" && version.host ? version.host : null;
    // (A text the page never held, or no version of the host's to make it over: never expected. Read again: the conflict's way.)
    if (!from || !host) return { ok: false, reason: "changed" };
    const after = withUnits(from.text, units);
    const afterSha = await digest(after);
    const editGen = genOf(request);
    const kept = lateReceipts.get(request);
    lateReceipts.delete(request);
    const answer = kept ? { state: "answered", message: kept } : await ask("save", { editGen, plan: { kind: "units", base: from.sha, edits: saveEdits(from.text, after, units) }, version: host }, { id: request });
    if (stopped) return { ok: false, reason: "revoked" };
    // A save the checker drops (askOf's unfit: never sent): the card, never sent again as it is.
    if (answer?.state === "unfit") return { ok: false, reason: "unfit" };
    // Not answered in its time (unconfirmed): sent again as it is, the same id (the host keeps its saves by id: never applied
    // twice); not sent at all (the transport not up): the same.
    if (answer?.state !== "answered") return { ok: false, reason: answer?.state === "unconfirmed" ? "busy" : "offline" };
    const receipt = answer.message;
    // Applied; or a conflict whose words are the batch's exactly (applied before, its answer lost: a host that kept no record of
    // it) is that batch applied, never the reader's words a second time.
    if (receipt.state === "applied" || (receipt.state === "conflict" && receipt.sha256 === afterSha && typeof receipt.version === "string")) {
      remember(after, afterSha);
      const exact = receipt.sha256 === undefined || receipt.sha256 === afterSha;
      const sha = exact ? afterSha : receipt.sha256;
      return { ok: true, wrote: true, conflicts: [], editable: true, version: versionOf(sha, receipt.version), applied: { version: receipt.version, editGen, sha256: sha, exact } };
    }
    if (receipt.state === "conflict") return { ok: false, reason: "changed" };
    return { ok: false, reason: receipt.reason === "revoked" ? "revoked" : "refused", message: typeof receipt.reason === "string" ? receipt.reason : null };
  }

  async function read() {
    if (stopped) return { ok: false, reason: "offline" };
    const answer = await ask("read", {});
    if (answer?.state !== "answered" || typeof answer.message?.text !== "string") return { ok: false, reason: "offline" };
    const { text, version, sha256 } = answer.message;
    const sha = await digest(text);
    // (Words not of the hash the host says: read again, as a half-written file is.)
    if (sha256 !== undefined && sha256 !== sha) return { ok: false, reason: "busy" };
    const key = remember(text, sha);
    lastRead = { version, sha256: sha, text };
    onRead(lastRead);
    return { ok: true, text, version: versionOf(sha, version), sse: key, editable: true };
  }

  return {
    send,
    read,
    async know(text) {
      const sha = await digest(text);
      remember(text, sha);
      return sha;
    },
    fullOf: (key) => known.get(key)?.sha ?? null,
    late(message) {
      if (typeof message?.re === "string") lateReceipts.set(message.re, message);
      while (lateReceipts.size > GENS_MOST) lateReceipts.delete(lateReceipts.keys().next().value);
    },
    stop() {
      stopped = true;
    },
    get lastRead() {
      return lastRead;
    },
  };
}

/**
 * The Gallery transport of a text saver (above; the multi-host plan's 3.7, H14): a file Gallery opens in the panel
 * (src/server/embed-file.mjs), its batches posted to the panel's own edit route (`${base}edit`: the folder's text-edit or
 * source-edit of the granted file, the DocumentService's commit, a request sent again answered by its receipt), its words read by
 * its read route (`${base}read`), as the folders' text page posts them (an answer of the server's 5xx busy, none offline).
 * `digest` (sha256Hex), `batchGen()` (the reader's edits the batch out holds), `fetcher` (fetch). A batch written is answered as
 * the route answers, with `written: { version, editGen, sha256 }` (the version's word, its edits, the hash of the words it left):
 * the saver's onWritten. The same face as createHostTransport's: { send, read, know, fullOf, late, stop, lastRead }. A request not
 * answered in `wait` ms (POST_MOST) is offline (the saver sends it again, the same id: its receipt answers one written meanwhile),
 * never waited on for ever (a browser's connections to the page's origin all taken: the review of H16).
 */
export function createGalleryTransport({ base, digest = sha256Hex, batchGen = () => 0, fetcher = (...args) => fetch(...args), wait = POST_MOST }) {
  const known = new Map(); // the saver's hash (16 hex) -> { text, sha }: the file's texts the page holds, the latest last
  const gens = new Map(); // a request's id -> the edits its batch holds
  let stopped = false;
  let lastRead = null;
  const remember = (text, sha) => {
    const key = sha.slice(0, 16);
    known.delete(key);
    known.set(key, { text, sha });
    while (known.size > KNOWN_MOST) known.delete(known.keys().next().value);
    return key;
  };
  const genOf = (request) => {
    if (!gens.has(request)) {
      gens.set(request, batchGen());
      while (gens.size > GENS_MOST) gens.delete(gens.keys().next().value);
    }
    return gens.get(request);
  };
  async function post(route, body) {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timer = 0;
    const late = new Promise((resolve) => {
      timer = setTimeout(() => {
        controller?.abort();
        resolve(null);
      }, wait);
    });
    try {
      const response = await Promise.race([fetcher(`${base}${route}`, { method: "POST", cache: "no-store", credentials: "omit", redirect: "error", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), ...(controller ? { signal: controller.signal } : {}) }), late]);
      if (!response) return { ok: false, reason: "offline" };
      const json = await Promise.race([response.json().catch(() => null), late]);
      if (controller?.signal.aborted) return { ok: false, reason: "offline" };
      if (response.status >= 500 || !json) return { ok: false, reason: "busy" };
      return json;
    } catch {
      return { ok: false, reason: "offline" };
    } finally {
      clearTimeout(timer);
    }
  }
  async function send({ version, request, base: hash, units }) {
    if (stopped) return { ok: false, reason: "revoked" };
    const from = known.get(hash);
    const editGen = genOf(request);
    const answer = await post("edit", { version, request, base: hash, units });
    if (stopped) return { ok: false, reason: "revoked" };
    if (!answer?.ok || !answer.wrote) return answer;
    const after = from ? withUnits(from.text, units) : null;
    const sha = after === null ? null : await digest(after);
    if (after !== null) remember(after, sha);
    return { ...answer, written: { version: answer.version?.source ?? (sha ? `h:${sha.slice(0, 16)}` : ""), editGen, ...(sha ? { sha256: sha } : {}) } };
  }
  async function read() {
    if (stopped) return { ok: false, reason: "offline" };
    const answer = await post("read", {});
    if (!answer?.ok) return answer?.reason ? answer : { ok: false, reason: "offline" };
    if (typeof answer.text !== "string") return { ok: false, reason: "busy" };
    // (Its words as the file's bytes are: a byte order mark the decoder took off put back, else read again.)
    let words = answer.text;
    let sha = await digest(words);
    if (answer.sse && sha.slice(0, 16) !== answer.sse) {
      const marked = await digest(`\ufeff${words}`);
      if (marked.slice(0, 16) !== answer.sse) return { ok: false, reason: "busy" };
      words = `\ufeff${words}`;
      sha = marked;
    }
    const key = remember(words, sha);
    lastRead = { version: answer.version?.source ?? `h:${key}`, sha256: sha, text: words };
    return { ...answer, text: words, sse: key };
  }
  return {
    send,
    read,
    async know(text) {
      const sha = await digest(text);
      remember(text, sha);
      return sha;
    },
    fullOf: (key) => known.get(key)?.sha ?? null,
    late() {},
    stop() {
      stopped = true;
    },
    get lastRead() {
      return lastRead;
    },
  };
}

/**
 * A draft's words put into the words now (用我的草稿, H16; the review of 2026-12-16: the draft's whole text put in took back every
 * change made since, the card showing six of them): the reader's changes of `basis` (the words the draft was typed over) that
 * made `draft`, put into `now` (the words since) as the text page's merge puts them (./text-view/saving.mjs overOf, keepOthers):
 * what was changed since on lines the reader did not change kept, line by line (lineEdits), the reader's on the lines both changed
 * (runsTouched: those are taken back, `both` of them). All three shown texts (no byte order mark, "\n" breaks); `ChangeSet`
 * CodeMirror's. { text, both }. Throws where it cannot be made (never expected): the caller's whole draft then.
 */
export function draftOver({ basis, draft, now, ChangeSet }) {
  if (basis === now) return { text: draft, both: 0 };
  const mine = ChangeSet.of(linewise(basis, draft) ?? [], basis.length);
  const edits = lineEdits(basis, now);
  const touched = runsTouched(basis, edits, mine);
  const kept = edits.filter((each) => !touched.includes(each));
  // (As the saver's stepsOf: lines put in after a last line with no break, the reader's words first; any other, theirs first.)
  const main = ChangeSet.of(kept.filter((each) => !each.after).map(({ from, to, insert }) => ({ from, to, insert })), basis.length);
  const steps = main.empty ? [] : [{ theirs: main, first: false }];
  const after = kept.filter((each) => each.after).map(({ insert }) => ({ from: main.newLength, insert }));
  if (after.length) steps.push({ theirs: ChangeSet.of(after, main.newLength), first: true });
  let text = draft;
  let reader = mine;
  for (const { theirs, first } of steps) {
    const over = theirs.map(reader, !first);
    reader = reader.map(theirs, first);
    text = withChanges(over, text);
  }
  return { text, both: touched.length };
}

/**
 * The reader's edits counted (a save's and dirty's editGen): `typed()` one more (a transaction of theirs); `saw(state)` the saver's
 * state as it changed (a batch going out is made of every edit so far: its flush; one sent again, or put over another's append,
 * holds the same); `edits` so far, `batch` those the batch out holds.
 */
export function editCounter() {
  let edits = 0;
  let batch = 0;
  let saving = false;
  return {
    typed() {
      edits += 1;
    },
    saw(state) {
      if (state.saving && !saving) batch = edits;
      saving = state.saving;
    },
    get edits() {
      return edits;
    },
    get batch() {
      return batch;
    },
  };
}

// The changes of a CodeMirror ChangeSet as units' input ([{ from, to, text }], of the text before them).
const listOf = (changes) => {
  const list = [];
  changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => list.push({ from: fromA, to: toA, text: inserted.toString() }));
  return list;
};
const EMBED_TEXT_STYLE = `
  :root { --tv-bg: var(--ge-bg); }
  .embed-text { display: block; }
  .embed-text .cm-editor { min-height: 100vh; }
  .embed-text-cards .ge-note { margin: 6px 0 0; color: var(--ge-tx2); font-weight: 400; }
  .embed-text-cards .et-side { margin: 10px 0 3px; color: var(--ge-tx2); font-size: 12px; font-weight: 400; }
  .embed-text-cards .et-words { margin: 0; padding: 6px 8px; max-height: 96px; overflow: auto; border-radius: 4px; background: var(--ge-hover, rgba(55, 53, 47, 0.06)); font: 12px/1.5 var(--tv-font); font-weight: 400; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ge-tx); }
`;
const SIDE_MOST = 2000;
const DRAFT_WAIT = 400;
const DIRTY_EVERY = 250;
const COMPOSE_END_MOST = 300;

/**
 * The text page of a panel's page (above): `config` (the page's data), `view` (./embed-page/view.mjs). Resolves its controller,
 * or null where the surface does not load (the rows stay, read only): { canEdit(), editing, setMode(mode), keys(mode),
 * start({ post, ask, note }), changed(message), late(message), prepareClose(message), showFresh(), revoked(), hasWords(),
 * copyMine(), dispose() }.
 */
export async function mountText({ config, view }) {
  const module = await import(config.surface);
  const words = config.textWords ?? { phrases: {}, cards: {} };
  const cardWords = words.cards ?? {};
  const style = document.createElement("style");
  style.textContent = `${STYLE}${PANEL_STYLE}${EMBED_TEXT_STYLE}`;
  document.head.append(style);
  const was = document.querySelector("body > main");
  const host = document.createElement("main");
  host.className = "embed-text tv-editor";
  if (was) was.replaceWith(host);
  else document.body.prepend(host);
  document.body.classList.add("tv-body");

  let layout = textLayout(`${config.bom ? "﻿" : ""}${typeof config.md === "string" ? config.md : ""}`);
  let editing = false;
  let revoked = false;
  let disposed = false;
  let saver = null;
  let transport = null;
  let post = () => false;
  let note = () => {};
  const count = editCounter(); // the reader's edits (editGen), and those of the batch out
  let applied = false; // a batch of this page's applied by the host
  const face = config.view === "raw" ? "raw" : "source";
  const composedWaiters = []; // what waits for a composition to end (prepareClose)
  // A file Gallery opens (config.gallery, src/server/embed-file.mjs): saved by the Gallery transport, its versions the
  // DocumentService's (their word its source's), its batches written to the file; else a host's buffer, as ever.
  const ofFile = Boolean(config.gallery);
  const wordOf = (version) => (ofFile ? version?.source : version?.host);
  let notWriter = ofFile && config.gallery.writer === false; // another panel of the host's writes the file (the server's writer)
  let wantedMode = "read";
  let sentAtRevoke = null; // the batch out as the grant was withdrawn ({ id, editGen }): its fate the host's to ask (H16)
  let recovery = null; // a draft of other words found as it opened (H16): { text, basis, base, version, at }, until the reader chooses

  const surface = module.createTextSurface({
    parent: host,
    doc: layout.shown,
    editable: false,
    wrap: config.wrap !== false,
    phrases: words.phrases ?? {},
    keys: [{ key: "Mod-s", preventDefault: true, run: () => (editing && saver ? void saver.flush() : undefined, true) }],
    bomless: () => !layout.bom,
    onUpdate(update) {
      if (!update.docChanged) return;
      for (const transaction of update.transactions) {
        if (!transaction.docChanged || transaction.annotation(module.fromFile)) continue;
        count.typed();
        saver?.local(transaction.changes);
      }
    },
    onComposed: () => {
      composedWaiters.splice(0).forEach((resolve) => resolve());
      saver?.composed();
    },
  });
  surface.view.dom.setAttribute("data-embed-surface", "");
  if (config.language) {
    surface.setLanguage(module.languageBase(config.language));
    void module.loadLanguage(config.language).then((extension) => { if (!disposed) surface.setLanguage(extension); }, () => {});
  }
  const docText = () => surface.view.state.doc.toString();

  // ---------- where things are (the view's, from now on) ----------

  // The source as the editor holds it, without its mark, in its line endings (the reader's changes over the host's words held:
  // their units' text), worked out again as the editor's text changes.
  let cached = { doc: null, layout: null, original: layout.original };
  const original = () => {
    const doc = surface.view.state.doc;
    if (cached.doc === doc && cached.layout === layout) return cached.original;
    let made = layout.original;
    const own = saver?.own();
    if (own && own.length === layout.shown.length) {
      try {
        made = unitsOfChanges(layout, listOf(own)).text;
      } catch {}
    }
    cached = { doc, layout, original: made };
    return made;
  };
  const mdNow = () => {
    const made = original();
    return made.charCodeAt(0) === 0xfeff ? made.slice(1) : made;
  };
  const lineElement = (from) => {
    try {
      const { node } = surface.view.domAtPos(from);
      const element = node.nodeType === 1 ? node : node.parentElement;
      return element?.closest(".cm-line") ?? null;
    } catch {
      return null;
    }
  };
  const adapter = {
    md: mdNow,
    starts: () => lineStarts(mdNow()),
    placeNow() {
      const editorView = surface.view;
      const block = editorView.lineBlockAtHeight(Math.max(0, -editorView.documentTop));
      return { view: face, line: editorView.state.doc.lineAt(block.from).number, top: Math.round(block.top + editorView.documentTop) };
    },
    goTo(line, top = 0) {
      const editorView = surface.view;
      const doc = editorView.state.doc;
      const at = doc.line(Math.min(Math.max(1, Math.floor(line) || 1), doc.lines)).from;
      // The line drawn now (the editor draws the lines in view alone: its scroll target among them), the window put at it now as
      // the heights it knows say, the editor's own scroll after it as it measures them.
      editorView.dispatch({ effects: module.EditorView.scrollIntoView(at, { y: "start", yMargin: top }) });
      const block = editorView.lineBlockAt(at);
      window.scrollTo({ top: Math.max(0, block.top + editorView.documentTop + window.scrollY - top), behavior: "instant" });
      return lineElement(at);
    },
    selection() {
      const editorView = surface.view;
      const selected = document.getSelection();
      const content = editorView.contentDOM;
      if (selected && selected.rangeCount && !selected.isCollapsed && content.contains(selected.anchorNode) && content.contains(selected.focusNode)) {
        try {
          const range = selected.getRangeAt(0);
          const from = editorView.posAtDOM(range.startContainer, range.startOffset);
          const to = editorView.posAtDOM(range.endContainer, range.endOffset);
          if (to > from) return { from, to };
        } catch {}
      }
      const main = editorView.state.selection.main;
      return main.empty ? null : { from: main.from, to: main.to };
    },
    sourceParts({ from, to }) {
      const now = original();
      const of = now === layout.original ? layout : textLayout(now);
      const mark = of.bom ? 1 : 0;
      try {
        return { start: of.originOf(from) - mark, end: of.originOf(to) - mark };
      } catch {
        return null;
      }
    },
    destroy: () => surface.destroy(),
  };
  view.useSurface(adapter);

  // ---------- what the host is told ----------

  let draftText = null; // the words the draft last written holds (the editor's text then), or null for none written
  let draftKept = false; // the draft holds words 用对方的 let go: kept for the host's recovery, never written over or taken away here
  const draftHeld = () => draftText !== null && draftText === docText();
  const stateNow = () => {
    const now = saver?.state;
    if (!now) return "nothing";
    if (now.paused) return now.paused.reason === "changed" ? "conflict" : draftHeld() ? "draft" : "unsaved";
    if (now.saving) return draftHeld() && now.retrying ? "draft" : "unconfirmed";
    if (now.pending) return draftHeld() ? "draft" : "unsaved";
    return applied ? (ofFile ? "written" : "applied") : "nothing";
  };
  const dirtyNow = () => Boolean(saver && (saver.state.pending || saver.state.paused));
  // The batch out as the host is told it (dirty's and closeReady's `request`): its request's id, the edits it holds; null for none.
  const outgoingNow = () => (saver?.state.saving && typeof saver.state.request === "string" ? { id: saver.state.request, editGen: count.batch } : null);
  let told = { dirty: false, state: "nothing", editGen: 0 };
  let dirtyTimer = 0;
  const sayDirty = () => {
    window.clearTimeout(dirtyTimer);
    dirtyTimer = 0;
    if (!editing && !told.dirty) return;
    const out = revoked ? sentAtRevoke : outgoingNow();
    const now = { dirty: dirtyNow(), editGen: count.edits, state: revoked && dirtyNow() ? (sentAtRevoke ? "unconfirmed" : "unsaved") : stateNow(), ...(out ? { request: out } : {}) };
    if (now.dirty === told.dirty && now.state === told.state && now.editGen === told.editGen && now.request?.id === told.request?.id) return;
    told = now;
    post("dirty", now);
  };
  // (A change of whether it is dirty or of its state said at once; of the edits alone, at most every DIRTY_EVERY ms.)
  const dirtySoon = () => {
    if (dirtyNow() !== told.dirty || stateNow() !== told.state) return sayDirty();
    if (!dirtyTimer && count.edits !== told.editGen) dirtyTimer = window.setTimeout(sayDirty, DIRTY_EVERY);
  };

  // ---------- the draft ----------

  const draftAddress = `${config.base}draft`;
  const draftAsk = async (method, body) => {
    // (Withdrawn: nothing read or written any more.)
    if (revoked) return { status: 0, json: null };
    // (Not answered in POST_MOST ms: none, as a request that never reached it.)
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), POST_MOST);
    try {
      const response = await fetch(draftAddress, { method, cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
      return { status: response.status, json: await response.json().catch(() => null) };
    } catch {
      return { status: 0, json: null };
    } finally {
      window.clearTimeout(timer);
    }
  };
  // The reader's words written as the panel's draft now: whether they were (draftText then theirs).
  let drafting = null;
  async function writeDraft() {
    if (!saver || !transport || draftKept || revoked) return false;
    const text = docText();
    if (draftHeld()) return true;
    const base = transport.fullOf(saver.state.hash);
    const version = wordOf(saver.state.version);
    if (!base || typeof version !== "string") return false;
    const run = (async () => {
      // (Its words in the host's line endings, as the batch would have made them; the editor's own to compare.)
      // (`basis`: the words it was typed over, so that a draft found later is put into words changed since: draftOver.)
      const put = await draftAsk("PUT", { base, version, text: original(), editGen: count.edits, basis: saver.state.layout.original });
      if (put.status === 200 && put.json?.ok) draftText = text;
      return put.status === 200 && put.json?.ok === true;
    })();
    drafting = run;
    try {
      return await run;
    } finally {
      if (drafting === run) drafting = null;
    }
  }
  // The draft taken away (its words the host's): draftText none, so that the page never says a draft it no longer has.
  const dropDraft = () => {
    draftText = null;
    void draftAsk("DELETE");
  };
  let draftTimer = 0;
  const stuck = () => Boolean(saver?.state.paused || saver?.state.retrying);
  // Stuck words written as the draft soon (a crash keeps them); none waiting any more, the draft taken away (in the host's buffer now).
  function draftSoon() {
    window.clearTimeout(draftTimer);
    draftTimer = 0;
    if (!saver || revoked) return;
    if (stuck() && !draftHeld()) draftTimer = window.setTimeout(() => void writeDraft().then(dirtySoon), DRAFT_WAIT);
    else if (!saver.state.pending && !saver.state.paused && draftText !== null && !draftKept) dropDraft();
  }

  // ---------- the cards ----------

  let panel = null;
  let shownPause = null;
  let copied = null; // the words the reader copied (用对方的 lets them go then)
  const say = (template, ...values) => String(template ?? "").replace(/\{(\d+)\}/g, (_, at) => String(values[Number(at)] ?? ""));
  const element = (tag, className, text) => {
    const made = document.createElement(tag);
    if (className) made.className = className;
    if (text !== undefined) made.textContent = text;
    return made;
  };
  const button = (words, run, { primary = false, act = "" } = {}) => {
    const made = element("button", "ge-btn", words);
    made.type = "button";
    if (primary) made.setAttribute("data-primary", "");
    made.setAttribute("data-et-act", act);
    made.addEventListener("click", async () => {
      const all = [...(made.parentElement?.querySelectorAll("[data-et-act]") ?? [])];
      for (const other of all) other.disabled = true;
      try {
        await run(made);
      } finally {
        for (const other of all) other.disabled = false;
      }
    });
    return made;
  };
  const copyText = async (text) => {
    // (A host's frame that does not allow the clipboard (no allow="clipboard-write"): the selection's copy alone, never the
    // browser's refusal said in the console.)
    const allowed = typeof document.featurePolicy?.allowsFeature === "function" ? document.featurePolicy.allowsFeature("clipboard-write") : true;
    try {
      if (allowed) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    document.body.append(area);
    area.select();
    let done = false;
    try {
      done = document.execCommand("copy");
    } catch {}
    area.remove();
    return done;
  };
  async function copyMine(made = null) {
    const text = docText();
    if (!(await copyText(text))) return false;
    copied = text;
    if (made) {
      const was = made.textContent;
      made.textContent = cardWords.copied ?? was;
      window.setTimeout(() => { made.textContent = was; }, 1500);
    }
    // (A card that changes by what was copied drawn again; the withdrawn one says the same whatever was: its button says 已复制.)
    if ((shownPause || shownWait) && !revoked) drawCards();
    return true;
  }
  // The reader's words as a file the browser saves (另存为文件): `text`, named after the document's file and the time. Whether asked.
  function saveAs(text = original()) {
    try {
      const name = String(config.doc?.path ?? "").split("/").at(-1) || "text.txt";
      const dot = name.lastIndexOf(".");
      const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ".txt"];
      const now = new Date();
      const two = (number) => String(number).padStart(2, "0");
      const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      link.download = say(cardWords.fileName ?? "{0} {1}{2}", stem, stamp, extension);
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      return true;
    } catch {
      return false;
    }
  }
  let unkept = false;
  // 用对方的: the reader's words kept first (the draft written, or copied), else not taken (the card says to copy them first).
  async function takeTheirs() {
    const kept = (await writeDraft()) || copied === docText();
    if (!kept) {
      unkept = true;
      return drawCards();
    }
    unkept = false;
    if (draftText === docText()) draftKept = true;
    await saver.choose(() => saver.takeTheirs());
  }
  // The runs of lines both changed (the saver's merge: ./text-view/saving.mjs runsTouched, of the host's words read as they met the
  // reader's): each its { mine, theirs } words, LINES_SAID at most.
  function conflictSides() {
    const theirs = transport?.lastRead?.text;
    const own = saver?.own();
    const base = saver?.state.layout?.shown;
    if (typeof theirs !== "string" || !own || typeof base !== "string" || own.length !== base.length) return [];
    let touched = [];
    try {
      const runs = lineRuns(base, shownText(theirs));
      touched = runs ? runsTouched(base, runs, own) : [];
    } catch {
      return [];
    }
    const doc = docText();
    return touched.slice(0, LINES_SAID).map((run) => ({ mine: doc.slice(own.mapPos(run.from, -1), own.mapPos(run.to, 1)), theirs: run.insert }));
  }
  const wordsBox = (text) => {
    const shown = String(text ?? "").replace(/\n$/, "");
    return element("pre", "et-words", shown.length > SIDE_MOST ? `${shown.slice(0, SIDE_MOST)}…` : shown || "—");
  };
  let shownWait = null;
  function drawCards() {
    const paused = saver?.state.paused ?? null;
    const waiting = !paused && saver?.state.retrying ? saver.state.waiting ?? "busy" : null;
    shownPause = paused;
    shownWait = waiting;
    // Withdrawn with words of the reader's the host has not: their card alone (nothing more is sent, nor any card's choice made).
    if (revoked && saver?.unsaved()) return drawRevoked();
    if (waiting) return drawWaiting();
    if (!paused && recovery && !revoked) return drawRecovery();
    if (!paused) {
      unkept = false;
      if (panel) {
        panelGone(panel);
        panel.remove();
        panel = null;
      }
      return;
    }
    const card = element("div", "ge-conflict");
    card.setAttribute("data-et-card", paused.reason);
    const actions = element("div", "ge-actions");
    if (paused.reason === "changed") {
      card.append(element("p", "", cardWords.conflict));
      if (paused.lines?.length) {
        const spans = paused.lines.map(([first, last]) => (first === last ? String(first) : `${first}–${last}`)).join(cardWords.and ?? "、");
        card.append(element("p", "ge-note", paused.more ? say(cardWords.linesMore, spans, paused.more) : say(cardWords.lines, spans)));
      }
      // Both sides' words where both changed: the reader's lines as the editor holds them, the host's as it holds them now.
      for (const { mine, theirs } of conflictSides()) {
        card.append(element("p", "et-side", cardWords.mine), wordsBox(mine), element("p", "et-side", cardWords.theirs), wordsBox(theirs));
      }
      card.append(element("p", "ge-note", cardWords.conflictNote));
      actions.append(button(cardWords.keepMine, () => saver.choose(() => saver.keepMine()), { primary: true, act: "keep-mine" }));
    } else {
      const why = paused.reason === "revoked" ? cardWords.revoked : paused.reason === "not-writer" ? cardWords.notWriter : paused.reason === "unfit" || paused.reason === "units" ? cardWords.unfit : paused.message ? say(cardWords.refusedWhy, paused.message) : cardWords.refused;
      card.append(element("p", "", why ?? cardWords.refused));
      if (paused.reason !== "revoked") actions.append(button(cardWords.retry, () => saver.choose(() => saver.retry()), { primary: true, act: "retry" }));
    }
    if (paused.reason !== "revoked") actions.append(button(cardWords.takeTheirs, takeTheirs, { act: "take-theirs" }));
    actions.append(button(cardWords.copyMine, (made) => copyMine(made), { act: "copy-mine" }));
    // (A choice that waits for the host's words to read: said so, made again after a wait.)
    if (paused.waiting) {
      card.setAttribute("data-et-waiting", paused.waiting);
      card.append(element("p", "ge-note", cardWords.waiting));
    }
    if (unkept) {
      card.setAttribute("data-et-unkept", "");
      card.append(element("p", "ge-note", cardWords.unkept));
    }
    card.append(actions);
    showPanel(paused.reason === "changed" ? cardWords.conflicts : cardWords.unsaved, card);
  }
  function showPanel(title, card) {
    if (!panel) {
      panel = element("div", "ge-conflicts embed-text-cards");
      panel.setAttribute("role", "alert");
      panel.setAttribute("aria-label", cardWords.label ?? "");
      document.body.append(panel);
      panelShown(panel);
    }
    const head = element("div", "ge-conflicts-head");
    head.append(element("span", "", title));
    panel.replaceChildren(head, card);
  }
  // Withdrawn (H16): the reader's words stay on the page, read only, never sent; 复制我的 and 另存为文件; a batch out as it was
  // withdrawn said not confirmed (it may be in the host's words or the file: the host asks by its request's id).
  function drawRevoked() {
    const card = element("div", "ge-conflict");
    card.setAttribute("data-et-card", "revoked");
    card.append(element("p", "", cardWords.revoked ?? cardWords.refused));
    if (sentAtRevoke) card.append(element("p", "ge-note", cardWords.revokedSent ?? ""));
    const actions = element("div", "ge-actions");
    actions.append(button(cardWords.copyMine, (made) => copyMine(made), { primary: true, act: "copy-mine" }));
    actions.append(button(cardWords.saveAs, () => void saveAs(), { act: "save-as" }));
    card.append(actions);
    showPanel(cardWords.unsaved, card);
  }
  // A draft of other words found as the page opened (recovery: typed over words of the host's that changed since): what 用我的草稿
  // makes of the words now (`text`: the reader's changes put in, draftOver; a draft of no basis, its whole text), the runs of lines
  // it changes (null where they cannot be told: no 用我的草稿 then), `whole` (the whole draft), `both` (places both changed).
  function recoveryPlan() {
    const now = docText();
    const theirs = shownText(recovery?.text ?? "");
    let merged = null;
    if (typeof recovery?.basis === "string") {
      try {
        merged = draftOver({ basis: shownText(recovery.basis), draft: theirs, now, ChangeSet: module.ChangeSet });
      } catch {
        merged = null;
      }
    }
    const text = merged ? merged.text : theirs;
    let runs;
    try {
      runs = lineRuns(now, text);
    } catch {
      runs = null;
    }
    return { now, text, runs, whole: !merged, both: merged?.both ?? 0 };
  }
  // Its card: the runs of lines 用我的草稿 changes beside the words now (LINES_SAID of them, how many more said), the reader's to
  // choose; never put in by itself.
  function drawRecovery() {
    const plan = recoveryPlan();
    const card = element("div", "ge-conflict");
    card.setAttribute("data-et-card", "draft");
    card.setAttribute("data-et-places", String(plan.runs?.length ?? 0));
    card.append(element("p", "", cardWords.recovered ?? ""));
    for (const run of (plan.runs ?? []).slice(0, LINES_SAID)) {
      card.append(element("p", "et-side", cardWords.draftMine), wordsBox(run.insert), element("p", "et-side", cardWords.draftNow), wordsBox(plan.now.slice(run.from, run.to)));
    }
    const more = (plan.runs?.length ?? 0) - LINES_SAID;
    if (more > 0) card.append(element("p", "ge-note", say(cardWords.recoverMore, more)));
    if (plan.both > 0) card.append(element("p", "ge-note", say(cardWords.recoverBoth, plan.both)));
    const offered = editing && Boolean(plan.runs?.length);
    card.append(element("p", "ge-note", offered ? (plan.whole ? cardWords.recoverNoteWhole : cardWords.recoverNote) ?? "" : cardWords.recoverNoteKeep ?? ""));
    const actions = element("div", "ge-actions");
    if (offered) actions.append(button(cardWords.useDraft, () => useDraft(), { primary: true, act: "use-draft" }));
    actions.append(button(cardWords.keepNow, () => keepNow(), { act: "keep-now" }));
    actions.append(button(cardWords.copyDraft, async (made) => {
      if (!(await copyText(recovery?.text ?? ""))) return;
      const was = made.textContent;
      made.textContent = cardWords.copied ?? was;
      window.setTimeout(() => { made.textContent = was; }, 1500);
    }, { act: "copy-draft" }));
    actions.append(button(cardWords.saveAs, () => void saveAs(recovery?.text ?? ""), { act: "save-as" }));
    card.append(actions);
    showPanel(cardWords.recoverTitle ?? cardWords.unsaved, card);
  }
  // 用我的草稿: what the plan makes of the words now (the reader's changes put in, what was changed since elsewhere kept) put in, as
  // an edit of the reader's (undone as any), saved as any; the draft taken away once they are where they go (draftSoon).
  function useDraft() {
    if (!recovery || !editing || revoked) return;
    const plan = recoveryPlan();
    if (!plan.runs?.length) return;
    let changes;
    try {
      changes = linewise(plan.now, plan.text, layout);
    } catch {
      changes = null;
    }
    recovery = null;
    draftKept = false;
    surface.setEditable(editing);
    if (changes?.length) {
      surface.view.dispatch({ changes, userEvent: "input.restore" });
      draftText = docText();
    } else dropDraft();
    drawCards();
  }
  // 保留现在的: the draft let go (the reader chose the words now).
  function keepNow() {
    if (!recovery) return;
    recovery = null;
    draftKept = false;
    surface.setEditable(editing && !revoked);
    dropDraft();
    drawCards();
  }
  // The host not answering a batch (sent again and again): said, its words the reader's to copy meanwhile (never said saved).
  function drawWaiting() {
    const card = element("div", "ge-conflict");
    card.setAttribute("data-et-card", "waiting");
    card.setAttribute("data-et-waiting", shownWait);
    card.append(element("p", "", cardWords.waiting));
    const actions = element("div", "ge-actions");
    actions.append(button(cardWords.copyMine, (made) => copyMine(made), { act: "copy-mine" }));
    card.append(actions);
    showPanel(cardWords.unsaved, card);
  }

  // ---------- the saver ----------

  // The host's version of the words the page holds now (the page's data: the version and hash it is of), told the host's own way.
  const known = (sha, version) => {
    if (config.doc) Object.assign(config.doc, { version, sha256: sha });
  };
  async function makeSaver() {
    transport = ofFile ? createGalleryTransport({ base: config.base, batchGen: () => count.batch }) : createHostTransport({
      ask: (type, fields, options) => ask(type, fields, options),
      batchGen: () => count.batch,
    });
    const sha = await transport.know(layout.original);
    if (config.doc?.sha256 && config.doc.sha256 !== sha) known(sha, config.doc.version);
    saver = createTextSaver({
      original: layout.original,
      hash: sha.slice(0, 16),
      version: ofFile ? config.gallery.version : versionOf(sha, String(config.doc?.version ?? "")),
      ChangeSet: module.ChangeSet,
      send: (body) => transport.send(body),
      read: () => transport.read(),
      docText,
      composing: () => surface.composing(),
      // A batch the host applied (confirmed: its text the page's now): said saved, its edits the batch's (the panel dirty still
      // where the reader typed after it: dirty, said just before, holds the edits so far).
      onWritten(answer) {
        // A file's batch written (the Gallery transport's): said written, of the file.
        if (ofFile) {
          const wrote = answer?.written;
          if (!wrote?.version) return;
          applied = true;
          known(wrote.sha256 ?? config.doc?.sha256, wrote.version);
          sayDirty();
          post("saved", { state: "written", version: wrote.version, editGen: wrote.editGen, where: "file" });
          return;
        }
        const done = answer?.applied;
        if (!done) return;
        applied = true;
        known(done.sha256, done.version);
        sayDirty();
        post("saved", { state: "applied", version: done.version, editGen: done.editGen, where: "buffer" });
        // The host holds other words than the batch made (someone wrote between): read them, as a report of another write.
        if (!done.exact) saver?.external(done.sha256.slice(0, 16));
      },
      onAdopt(shown, fresh, { chosen = false } = {}) {
        const changes = followChanges(docText(), shown);
        if (changes.length) surface.replace(null, changes, { chosen });
        else if (chosen) surface.forget();
        // (A draft's card: what 用我的草稿 changes, of the words now.)
        if (changes.length && recovery && !revoked) drawCards();
        const full = transport.fullOf(fresh.sse);
        if (full) known(full, wordOf(fresh.version));
      },
      onAppend(changes, fresh) {
        surface.replace(null, changes);
        const full = transport.fullOf(fresh.sse);
        if (full) known(full, wordOf(fresh.version));
      },
      onPause(paused) {
        drawCards();
        if (paused?.reason === "changed") {
          const theirs = transport.lastRead;
          sayDirty();
          if (theirs?.version) post("conflict", { editGen: count.edits, theirs: { version: theirs.version, sha256: theirs.sha256 }, actions: ["keep-mine", "take-theirs", "copy-mine"] });
        }
      },
      onChange() {
        const now = saver?.state;
        if (!now) return;
        layout = now.layout;
        count.saw(now);
        draftSoon();
        dirtySoon();
        const waiting = !now.paused && now.retrying ? now.waiting ?? "busy" : null;
        if ((shownPause && now.paused && shownPause !== now.paused) || waiting !== shownWait) drawCards();
      },
    });
  }

  // ---------- the protocol's part ----------

  let ask = async () => ({ state: "gone" });
  let putting = false; // a draft found looked for once: the page's first open that edits (a later open never touches it)
  // Words of this page's own the host has not (typed, a card, a batch out) or a draft this page wrote: a draft found is never put
  // over them, nor taken away (it may be theirs: the reviews' second open, which took the stuck words' draft away).
  const ownWords = () => draftText !== null || Boolean(saver?.state.pending || saver?.state.paused);
  async function putBack() {
    if (putting || !saver) return;
    putting = true;
    if (ownWords()) return;
    const found = await draftAsk("GET");
    const draft = found.status === 200 ? found.json?.draft : null;
    // (The reader typed meanwhile, the page withdrawn or gone: theirs as they are.)
    if (!draft || typeof draft.text !== "string" || ownWords() || revoked || disposed) return;
    const base = transport.fullOf(saver.state.hash);
    const theirs = shownText(draft.text);
    // Its words the host's now (the batch applied after all): nothing to put back. (Of the host's words the page holds, never of
    // the editor's: those may be the reader's own.)
    if (theirs === saver.state.layout.shown) {
      dropDraft();
      return;
    }
    // Typed over other words of the host's (they changed since: a crash, the panel opened again later): shown beside the words now,
    // the reader's to choose (H16), never put in over these by itself, never written over here meanwhile.
    if (draft.base !== base) {
      recovery = { text: draft.text, basis: typeof draft.basis === "string" ? draft.basis : null, base: draft.base, version: draft.version ?? null, at: draft.at ?? null };
      // (Its changes all in the words now already, what was changed since elsewhere aside: nothing to put back.)
      const plan = recoveryPlan();
      if (!plan.whole && plan.runs?.length === 0) {
        recovery = null;
        dropDraft();
        return;
      }
      draftKept = true;
      // (Read only till the reader chooses: what the card shows is what 用我的草稿 puts in, words typed meanwhile none of it.)
      surface.setEditable(false);
      drawCards();
      return;
    }
    let changes;
    try {
      changes = linewise(docText(), theirs, layout);
    } catch {
      changes = null;
    }
    if (!changes?.length) return;
    surface.view.dispatch({ changes, userEvent: "input.restore" });
    // (The draft holds these words: taken away once they are in the host's buffer, draftSoon.)
    draftText = docText();
    note(cardWords.putBack ?? "");
  }

  const controller = {
    /** Whether the page can edit (its data's edit, the surface up, not withdrawn). */
    canEdit: () => config.edit === true && !revoked && !disposed,
    get editing() {
      return editing;
    },
    /** Its mode: "edit" (the reader types, its saves the host's) or "read". */
    setMode(mode, { asked = true } = {}) {
      if (asked) wantedMode = mode;
      const next = mode === "edit" && controller.canEdit() && !notWriter;
      if (next === editing) return;
      editing = next;
      surface.setEditable(editing && !recovery);
      if (!editing) void saver?.flush();
      else dirtySoon();
    },
    /** Whether it writes its document (a file's panel: the server's writer of it; a buffer's always). */
    writes: () => !notWriter,
    /**
     * A file's panel told whether it writes the file now (its stream's `writer`): read only, said so, while another panel of the
     * host's writes it; the mode the host asked again once it does.
     */
    writer(writes, show = () => {}) {
      if (!ofFile || notWriter === !writes) return;
      notWriter = !writes;
      if (notWriter) {
        controller.setMode("read", { asked: false });
        show(config.gallery.notes?.notWriter ?? "");
        return;
      }
      controller.setMode(wantedMode, { asked: false });
      // (Writing now, for the first time maybe: a draft found looked for, as an open that edits does: H16, a host's crash.)
      void controller.putBack();
    },
    /** A file's panel told of a version of the file (its stream's `changed <hash>`): told to the saver. */
    heard(hash) {
      if (!saver || typeof hash !== "string") return false;
      saver.external(hash);
      return true;
    },
    /** The keys it handles in `mode` (ready.keys). */
    keys: (mode) => (mode === "edit" ? ["save", "find", "undo", "redo"] : ["find"]),
    /**
     * The protocol's: `post(type, fields)`, `ask(type, fields, { id })`, `note(words)`; the saver made (before the editor edits:
     * nothing typed goes past it).
     */
    async start(given) {
      post = given.post;
      ask = given.ask;
      note = given.note ?? note;
      if (!controller.canEdit() || saver) return;
      await makeSaver();
    },
    /** A draft of the panel's found put back (above): the first time it edits alone; a later call (the host's open again) nothing. */
    putBack: () => (editing && saver ? putBack() : Promise.resolve()),
    /** Whether it saves (its saver made: the host agreed save, its grant edits). */
    get saves() {
      return Boolean(saver);
    },
    /** The host's words changed (its `changed`): told to the saver (read when nothing of the reader's waits, merged when it does). */
    changed(message) {
      if (!saver) return false;
      saver.external(typeof message.sha256 === "string" ? message.sha256.slice(0, 16) : `v:${message.version}`);
      return true;
    },
    /** A receipt that came after its save's time (./embed-page/v2.mjs createRequests: late). */
    late(message) {
      transport?.late(message);
    },
    /**
     * The panel made ready to close (prepareClose): closeReady's { receipt, state, canClose } (its place the page's). The
     * composition ended first, the batch given its time (CLOSE_MOST in all), what is left written as the draft.
     */
    async prepareClose() {
      const started = Date.now();
      if (!saver) {
        const receipt = receiptFor({}, config.doc?.version ?? null);
        return { receipt: wireReceipt(receipt), state: "nothing", canClose: true };
      }
      const waited = Boolean(saver.state.pending || saver.state.paused);
      if (surface.composing()) {
        const ended = new Promise((resolve) => composedWaiters.push(resolve));
        surface.view.contentDOM.blur();
        await Promise.race([ended, new Promise((resolve) => window.setTimeout(resolve, COMPOSE_END_MOST))]);
      }
      void saver.flush();
      await saver.settled(Math.max(100, CLOSE_MOST - (Date.now() - started) - DRAFT_WAIT));
      const now = saver.state;
      const left = Boolean(now.pending || now.paused);
      const stored = left ? await Promise.race([writeDraft(), new Promise((resolve) => window.setTimeout(() => resolve(false), DRAFT_WAIT))]) : false;
      const version = wordOf(now.version) || config.doc?.version || null;
      const fields = left && !stored ? { ok: false, reason: now.saving ? "unsure" : "unsaved", text: original() } : {};
      const receipt = receiptFor({ waited, left, cards: Boolean(now.paused), stored: !left || stored }, version, fields);
      const state = hostStateOf(receipt, { where: ofFile ? "file" : "buffer", draft: stored });
      sayDirty();
      // (The batch out still: its request's id, which the host asks what became of.)
      const out = state === "unconfirmed" ? outgoingNow() : null;
      return { receipt: wireReceipt(receipt), state, canClose: mayClose(state), ...(out ? { request: out } : {}) };
    },
    /** A newer version of the host's words shown (a read-only page that follows them: ./embed-page/v2.mjs, its data taken in). */
    showFresh() {
      const next = textLayout(`${config.bom ? "﻿" : ""}${typeof config.md === "string" ? config.md : ""}`);
      const changes = followChanges(docText(), next.shown);
      layout = next;
      if (changes.length) surface.replace(null, changes);
    },
    /**
     * The grant withdrawn: nothing read or written any more (no batch sent, no draft, no read: the transport stopped, the editor read
     * only without a batch flushed), the reader's words left on the page with their card (复制我的, 另存为文件); a batch out then
     * said to the host (dirty's request) as not confirmed.
     */
    revoked() {
      if (revoked) return;
      sentAtRevoke = outgoingNow();
      revoked = true;
      recovery = null;
      transport?.stop();
      window.clearTimeout(draftTimer);
      draftTimer = 0;
      editing = false;
      surface.setEditable(false);
      if (saver?.unsaved()) {
        drawCards();
        // (Said once more whatever was said before: the batch out may have been said unconfirmed already, as it went; now it is
        // the last word of these words, the host's to look up by its id.)
        told = { ...told, dirty: true, state: "" };
        sayDirty();
      } else if (panel) {
        panelGone(panel);
        panel.remove();
        panel = null;
      }
    },
    /** The reader's words as a file the browser saves (另存为文件). */
    saveAs: () => saveAs(),
    /** Whether the reader has words the host has not. */
    hasWords: () => Boolean(saver?.unsaved()),
    copyMine: () => copyMine(),
    dispose() {
      disposed = true;
      window.clearTimeout(draftTimer);
      window.clearTimeout(dirtyTimer);
      transport?.stop();
      if (panel) panel.remove();
    },
    /** The surface (the tests' and the page's). */
    surface,
  };
  return controller;
}
