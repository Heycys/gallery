import { EMBED_COUNT_MOST, EMBED_EXCERPT_MOST, EMBED_HASH, EMBED_PROTOCOL, EMBED_TOP_MOST, HEADING_MOST, PANEL_ID } from "./embed.mjs";
import { FORMATS, PREVIEWS } from "./format-rows.mjs";
import { EMBED_LIMITS, HOST_ACTIONS, HOST_REASONS } from "./host-capabilities.mjs";
import { QUOTE_PROVIDERS, QUOTE_VIEWS } from "./host-quote.mjs";
import { LANGUAGES } from "./i18n/index.mjs";
import { OUTCOMES, receiptOf } from "./save-receipt.mjs";
import { codePoints } from "./text-lines.mjs";

// The embed's second protocol (docs/folders.md "The embed's second protocol"): `gallery/embed` at `v: 2`, between a host's page and
// a panel's page of the embed source, by the window's messages or by a port the host hands the page. The first protocol (./embed.mjs,
// `v: 1`) stands as it is: a host that opens with v1's `init` is spoken to in v1, word for word. Pure: no DOM, no Node, no disk; the
// embed's page, a host's bundle and the server load it.
//
// One table (WIRE_MESSAGES) says every message: its side, its feature, whether it asks or answers, each field's type and bounds. The
// checker (wireMessage, wireCheck) and the JSON Schema (toJsonSchema, 2020-12) are both made of it, so the two never drift apart: a
// rule between fields that a schema cannot say (a range's end not before its start, one place to reveal, edits in order) is the
// checker's, and the schema says it in words (`description`).
//
// The envelope: { protocol: "gallery/embed", v: 2, type, panel, gen, id?, re? }.
//   panel  the panel's id (Gallery's, as the host made the panel: ./embed.mjs PANEL_ID).
//   gen    the page's generation, from 1: the server adds one each time it sends the panel a new page (another view, a reload,
//          another document), in the page's data. Both sides drop a message of another generation than theirs, so a message of the
//          page before never lands on the page after. A host's `hello` and `port` name none (0, or none at all): it learns the
//          page's from the page's `hello`.
//   id     a request's (1 to 64 of [A-Za-z0-9_-]); `re` an answer's, the id of the request it answers.
// A type the table does not know is left aside (room for more); a field it does not know is taken off; a field it knows of the wrong
// type or past its bounds drops the whole message. An absent field is one not there or undefined: null is a value, taken only where
// the table says so.
//
// Opening (hello): the host says the versions and features it speaks and what holds the page (`container`: transport, storage,
// keys, clipboard); the page answers its hello, the features both have (helloAnswer) and, in its envelope, its generation. A v1
// host sends v1's `init` instead and is answered in v1 (wireVersion tells the two apart). A feature the host lacks takes nothing
// that is there from it: without `save` the panel edits nothing (host-capabilities.mjs's runtime layer, a reason `runtime`).
//
// Requests (createRequests, the page's and the host's alike): each has its time (REQUEST_TIMEOUT, an open and a save SAVE_TIMEOUT) and may be
// cancelled. A read's (a quote asked for, a reveal) is dropped when its time is out, and its late answer too. A write's (a save, a
// prepare-close) is not taken as failed: unconfirmed; its late answer is taken by its `re` as any; a retry goes with the same id
// (the host keeps a buffer's saves by id, the DocumentService a file's). An answer of a generation before (the page loaded again
// since) goes to no page: the host is told it ("orphan", which the host's code logs as an orphanReceipt).
//
// What a host is told of the reader's words (HOST_SAVE_STATES, hostStateOf): the page's receipt (./save-receipt.mjs) said as a host
// reads it. Only nothing, applied, written and versioned make a panel clean; one unstored is never said saved.
//
// Problems (WIRE_PROBLEMS) and the ways on (EMBED_ACTIONS) are apart: a stable code, and what the reader may do next, each the
// page's own to do or the host's (the page then says `action`). The first protocol's reasons map onto the codes (V1_PROBLEMS).

/** The version this module speaks, and the ones a page of Gallery's speaks. */
export const WIRE_VERSION = 2;
export const WIRE_VERSIONS = Object.freeze([1, 2]);
/**
 * What a host may speak beyond the core (hello's features): quote (selectionChanged, quoteRequest, quote), save (a page's edits:
 * dirty, save, receipt, saved, read, content, conflict), actions (the page asks the host to do one of EMBED_ACTIONS), links (a link
 * the reader opens is the host's to confirm and open; without it the page opens one of the web in a window of its own, as v1).
 */
export const WIRE_FEATURES = Object.freeze(["quote", "save", "actions", "links"]);
/** What holds a page: a frame's window or a port the host handed it; how long the container keeps the embed origin's storage. */
export const TRANSPORTS = Object.freeze(["frame", "port"]);
export const STORAGES = Object.freeze(["persistent", "session", "none"]);
/** The keys a page handles itself while it has the focus (`ready.keys`), or a host keeps for itself (`container.keys`). */
export const KEY_NAMES = Object.freeze(["save", "find", "undo", "redo"]);
/** A panel's mode: it edits, or it shows (another panel writes, the grant gives no edit, the host said so). */
export const MODES = Object.freeze(["edit", "read"]);
/** Why a host asks a page to make ready to close. */
export const CLOSE_REASONS = Object.freeze(["close", "hide", "switch", "quit", "suspend"]);
/** A look's theme. */
export const THEMES = Object.freeze(["light", "dark", "system"]);
/** What a selection is of: words, whole blocks, a picture. */
export const SELECTION_KINDS = Object.freeze(["text", "block", "image"]);
/** What a reveal of a quote found (host-quote.mjs relocateQuote; `exact`: the quote's version is the panel's). */
export const FOUND_STATES = Object.freeze(["exact", "relocated", "ambiguous", "lost"]);
/** A host's receipt of a page's save: applied to its buffer, refused for a conflict (its words then), or refused for another reason. */
export const RECEIPT_STATES = Object.freeze(["applied", "conflict", "refused"]);
/** Where a save the page confirms went: the host's buffer, a file of Gallery's, a new version applied to the workspace. */
export const SAVED_WHERE = Object.freeze(["buffer", "file", "workspace"]);
/** A conflict's card, its choices. */
export const CONFLICT_CHOICES = Object.freeze(["keep-mine", "take-theirs", "copy-mine"]);

/**
 * What a host is told of the reader's words:
 *   nothing      none waited
 *   applied      in the host's buffer (its receipt applied)
 *   written      in the file (Gallery's)
 *   versioned    a new version (applied to the workspace)
 *   draft        in the recovery draft alone, the server's (stored, the draft written)
 *   conflict     a card stands (held)
 *   unconfirmed  sent, its answer not come (a time out, unsure)
 *   unsaved      neither written nor kept (unstored)
 */
export const HOST_SAVE_STATES = Object.freeze(["nothing", "applied", "written", "versioned", "draft", "conflict", "unconfirmed", "unsaved"]);
/** The states that make a panel clean (the words of that batch are where they go). */
export const SAVED_STATES = Object.freeze(["nothing", "applied", "written", "versioned"]);
/** The states a panel may close on: those, and a draft (put back as it opens again). */
export const CLOSABLE_STATES = Object.freeze([...SAVED_STATES, "draft"]);

/** A problem's code: what went wrong, stable (a page's words say it; a host's code goes by it). */
export const WIRE_PROBLEMS = Object.freeze([
  "version-mismatch", "missing", "evicted", "resource-missing", "revoked", "expired", "forbidden", "unsupported", "too-large",
  "timeout", "disconnected", "busy", "conflict", "not-writer", "internal",
]);
/**
 * The ways on a page offers the reader (a problem's buttons, a refused action's: host-capabilities.mjs NO_ACTIONS are all of them),
 * each by who does it: "page" itself, or "host", which the page asks by `action { name }`.
 */
export const EMBED_ACTIONS = Object.freeze({
  "reload": "page", //          the panel's page again
  "reprovide": "host", //       the document handed in again (a snapshot evicted or missing, a buffer gone)
  "reconnect": "host", //       the server spoken with again (it went away, or started again: grants asked again)
  "view-source": "page", //     the source view
  "copy-reference": "page", //  a reference of the place copied as text
  "open-externally": "host", // the file opened by the program the system has for it
  "open-in-gallery": "host", // the file opened in Gallery itself
  "request-grant": "host", //   a grant asked again, or one that gives the action
  "open-version": "host", //    the version the quote or the place is of
  "relocate": "page", //        one of the places the words were found again at, chosen
  "keep-mine": "page", //       a conflict's card: the reader's words over the other
  "take-theirs": "page", //     a conflict's card: the other's, the reader's let go
  "copy-mine": "page", //       the reader's words copied
  "save-as": "page", //         the reader's words as a file of their own (the page's download of them)
  "copy": "host", //            a copy edited (a buffer of the snapshot's words)
  "apply": "host", //           applied to the workspace (a grant of the file, then the page's card to confirm)
});
/** Their names. */
export const RECOVERY_ACTIONS = Object.freeze(Object.keys(EMBED_ACTIONS));
/** The ways on a page offers for each problem unless it says others. */
export const PROBLEM_ACTIONS = Object.freeze({
  "version-mismatch": Object.freeze(["open-version", "relocate"]),
  "missing": Object.freeze(["reprovide"]),
  "evicted": Object.freeze(["reprovide"]),
  "resource-missing": Object.freeze(["view-source", "reprovide"]),
  "revoked": Object.freeze(["copy-mine", "save-as", "request-grant"]),
  "expired": Object.freeze(["request-grant"]),
  "forbidden": Object.freeze(["request-grant"]),
  "unsupported": Object.freeze(["open-in-gallery", "open-externally"]),
  "too-large": Object.freeze(["copy-reference", "open-externally"]),
  "timeout": Object.freeze(["reload"]),
  "disconnected": Object.freeze(["reconnect"]),
  "busy": Object.freeze(["reload"]),
  "conflict": Object.freeze([...CONFLICT_CHOICES]),
  "not-writer": Object.freeze(["reload"]),
  "internal": Object.freeze(["reload"]),
});
/** The first protocol's reasons (./embed.mjs EMBED_REASONS) as the second's codes. */
export const V1_PROBLEMS = Object.freeze({ "digest": "version-mismatch", "revoked": "revoked", "missing": "missing", "too-large": "too-large", "unsupported": "unsupported" });

/** A request's time (ms): a save's, and every other's. */
export const SAVE_TIMEOUT = 30_000;
export const REQUEST_TIMEOUT = 10_000;
/** The one keyword of Gallery's in the JSON Schema (toJsonSchema): what a message is beyond its fields, an annotation alone. */
export const SCHEMA_KEYWORD = "x-gallery";
/** How often at most a page says its place (ms); how long a page takes at most to make ready to close (ms). */
export const PLACE_EVERY = 200;
export const CLOSE_MOST = 1_400;

// ---------- the types a field may be ----------
// Each a plain object the checker and the schema both read. A string's bounds are in characters (code points), as JSON Schema
// counts them.
const TEXT_MOST = EMBED_LIMITS.window; // the most characters of a document's text a message carries (a buffer's, a conflict's)
const EDITS_MOST = 10_000;
/** The most edits a save carries (a page with more sends them as fewer: src/editor/page/embed-text.mjs saveEdits). */
export const SAVE_EDITS_MOST = EDITS_MOST;
const NAME = /^[a-z][a-z0-9-]{0,63}$/; // a feature's, a code's
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SESSION = /^[A-Za-z0-9_-]{8,128}$/;
const PLAIN_WORDS = /^[^\u0000-\u001f\u007f]*$/; // no control character
// A link the reader opens: one of the web (http, https) or of mail, or a reference of no scheme (a file beside the document, a
// place of it) that is no network path; no white space of any kind before it, no control character (a browser takes the ones it
// knows out and reads what is left, a host's trim the others: " javascript:…").
const LINK = /^(?:(?:[Hh][Tt][Tt][Pp][Ss]?|[Mm][Aa][Ii][Ll][Tt][Oo]):|(?![A-Za-z][A-Za-z0-9+.-]*:)(?![\\/]{2}))(?!\s)[^\u0000-\u001f\u007f]*$/;

const text = (most, { least = 0, pattern = null } = {}) => ({ kind: "string", least, most, pattern });
const whole = (least, most = EMBED_COUNT_MOST) => ({ kind: "integer", least, most });
const number = (least, most) => ({ kind: "number", least, most });
const flag = { kind: "boolean" };
const nil = { kind: "null" };
const only = (value) => ({ kind: "const", value });
const oneOf = (values) => ({ kind: "enum", values: [...values] });
/** A list: `keep` its items not among them taken off (a host's list may name ones of a later version), none twice. */
const list = (of, { most, least = 0, unique = false, keep = null } = {}) => ({ kind: "array", of, most, least, unique, keep });
const fields = (shape, { required = [], rule = null, says = null } = {}) => ({ kind: "object", fields: shape, required, rule, says });
const either = (...of) => ({ kind: "any", of });
const named = (name, spec) => ({ ...spec, name });

const hash = named("hash", text(64, { least: 64, pattern: EMBED_HASH }));
const version = named("version", text(256, { least: 1, pattern: PLAIN_WORDS }));
const code = text(64, { least: 1, pattern: NAME });
// A document's path, a picture's: to 4,096 code points (a deep folder's; a page says a problem for one past it, never a message dropped).
const PATH_MOST = 4_096;
const path = text(PATH_MOST, { least: 1, pattern: PLAIN_WORDS });
const range = named("range", fields({ start: whole(1), end: whole(1) }, { required: ["start", "end"], rule: (value) => value.end < value.start && "end", says: "its end not before its start" }));
const cut = fields({ total: either(whole(0), nil) }, { required: ["total"] });
const place = named("place", fields({ view: oneOf(QUOTE_VIEWS), line: whole(1), top: number(-EMBED_TOP_MOST, EMBED_TOP_MOST) }, { required: ["view", "line"] }));
const lookFields = { theme: oneOf(THEMES), lang: oneOf(Object.keys(LANGUAGES)), zoom: number(0.25, 5) };
const look = named("look", fields(lookFields));
const ways = list(oneOf(RECOVERY_ACTIONS), { most: 16, unique: true });
const refusal = named("refusal", fields({ no: oneOf(HOST_REASONS), words: text(500, { least: 1, pattern: PLAIN_WORDS }), actions: ways }, { required: ["no", "words", "actions"] }));
const LIMIT_VIEWS = Object.freeze([...QUOTE_VIEWS, "table"]);
const limit = named("limit", fields({ action: oneOf(HOST_ACTIONS), view: oneOf(LIMIT_VIEWS), no: oneOf(HOST_REASONS), words: text(500, { least: 1, pattern: PLAIN_WORDS }), actions: ways }, { required: ["action", "view", "no", "words", "actions"] }));
const abilities = named("abilities", fields(Object.fromEntries(HOST_ACTIONS.map((action) => [action, either(only(true), refusal)])), { required: [...HOST_ACTIONS] }));
const FORMAT_IDS = Object.freeze([...new Set([...FORMATS, ...PREVIEWS].map((row) => row.id))]);
const doc = named("doc", fields({ provider: oneOf(QUOTE_PROVIDERS), id: text(256, { least: 1, pattern: PLAIN_WORDS }), path, format: oneOf(FORMAT_IDS), version, sha256: hash }, { required: ["provider", "path", "format", "version"] }));
const docRef = named("docRef", fields({ provider: oneOf(QUOTE_PROVIDERS), id: text(256, { least: 1, pattern: PLAIN_WORDS }), path, format: oneOf(FORMAT_IDS), version, sha256: hash }));

// A quote (host-quote.mjs): of words, or of a whole picture.
const QUOTE_MOST = EMBED_EXCERPT_MOST;
const quoteDoc = fields({ provider: oneOf(QUOTE_PROVIDERS), id: either(text(256, { pattern: PLAIN_WORDS }), number(-Number.MAX_VALUE, Number.MAX_VALUE)), path: text(PATH_MOST, { pattern: PLAIN_WORDS }), version: either(text(256, { pattern: PLAIN_WORDS }), number(-Number.MAX_VALUE, Number.MAX_VALUE)), sha256: hash });
const locate = fields({ start: whole(0), end: whole(0), quote: text(4_000), prefix: text(1_000), suffix: text(1_000) }, { required: ["start", "end", "quote", "prefix", "suffix"], rule: (value) => value.end < value.start && "end", says: "its end not before its start" });
const wordsQuote = fields({
  doc: quoteDoc,
  view: oneOf(QUOTE_VIEWS.filter((view) => view !== "image")),
  text: text(QUOTE_MOST),
  cut,
  lines: range,
  source: fields({ start: whole(0), end: whole(0), text: text(QUOTE_MOST), cut }, { required: ["start", "end", "text"], rule: (value) => value.end < value.start && "end", says: "its end not before its start" }),
  context: fields({ lines: range, text: text(QUOTE_MOST), cut }, { required: ["lines", "text"] }),
  record: fields({ index: whole(1) }, { required: ["index"] }),
  whole: only(true),
  locate,
}, { required: ["doc", "view", "text", "lines", "locate"] });
const pictureQuote = fields({
  doc: quoteDoc,
  view: only("image"),
  text: only(""),
  image: fields({ path: text(PATH_MOST, { pattern: PLAIN_WORDS }), width: either(whole(1), nil), height: either(whole(1), nil) }, { required: ["path", "width", "height"] }),
  whole: only(true),
}, { required: ["doc", "view", "text", "image"] });
const quote = named("quote", either(wordsQuote, pictureQuote));

// A page's receipt as it makes ready to close (./save-receipt.mjs: receiptFor's, receiptOf's).
const receipt = named("receipt", fields({
  ok: flag,
  outcome: oneOf(OUTCOMES),
  version: either(nil, version),
  stored: flag,
  reason: text(64, { pattern: PLAIN_WORDS }),
  text: either(nil, text(TEXT_MOST)),
  name: either(nil, text(256, { pattern: PLAIN_WORDS })),
}, { required: ["outcome", "version", "stored"], rule: (value) => value.outcome === "unstored" && value.stored && "stored", says: "an unstored outcome is never stored" }));

// ---------- the messages ----------
// Each row: `type`; `from` the side that sends it ("host" or "page"); `feature` the one it needs (null: the core); `request` when it
// asks ({ answers, timeout, late: whether its late answer is taken }); `answer` whether it answers one ("always", "maybe", or none);
// `gen` "any" for a message that names no generation; its `fields`, `required`, a `rule` between them and what the rule `says`.
const row = (type, from, { feature = null, request = null, answer = null, gen = "own", shape = {}, required = [], rule = null, says = null } = {}) =>
  Object.freeze({ type, from, feature, request: request && Object.freeze({ timeout: REQUEST_TIMEOUT, late: false, ...request, answers: Object.freeze([...request.answers]) }), answer, gen, body: fields(shape, { required, rule, says }) });

// Of a ready: its view one of its views; it edits only where editing stands.
const readyRule = (value) => (!value.views.includes(value.view) ? "view" : value.mode === "edit" && value.actions.edit !== true ? "mode" : null);
// Of a reveal: one place, of four.
const revealRule = (value) => (["line", "heading", "offset", "quote"].filter((key) => value[key] !== undefined).length !== 1 ? "reveal" : null);
// Of a save: edits in order, none over another, their words together within a text's bound.
function saveRule(value) {
  let end = 0;
  let total = 0;
  for (const edit of value.plan.edits) {
    if (edit.start < end) return "plan.edits";
    end = edit.end;
    total += edit.text.length;
  }
  return total > TEXT_MOST ? "plan.edits" : null;
}
// Of a confirmation: where it went says what it is.
const SAVED_AS = Object.freeze({ buffer: "applied", file: "written", workspace: "versioned" });
const savedRule = (value) => (SAVED_AS[value.where] !== value.state ? "where" : null);
// Of a receipt for a host: a refusal may name no version.
const receiptRule = (value) => (value.state !== "refused" && value.version === undefined ? "version" : null);
// Of a page made ready to close: its state the receipt's (hostStateOf, whatever it was written to), closing only where it may.
const STATES_OF = Object.freeze({ nothing: ["nothing"], written: ["applied", "written", "versioned"], stored: ["draft", "unconfirmed", "unsaved"], held: ["conflict"], unstored: ["unconfirmed", "unsaved"] });
const closeRule = (value) => (!STATES_OF[value.receipt.outcome].includes(value.state) ? "state" : value.canClose && !CLOSABLE_STATES.includes(value.state) ? "canClose" : null);

const quoteAsked = { context: oneOf(["none", "lines"]), most: whole(1, QUOTE_MOST), unit: oneOf(["cp", "utf16"]) };
// The batch a page has out, as it says its words' state (H16): its request's id (the save's, or the edit route's of a file: what
// POST /__gallery/host/v2/receipt is asked by) and the reader's edits it holds.
const outgoing = named("outgoing", fields({ id: text(64, { least: 1, pattern: REQUEST_ID }), editGen: whole(0) }, { required: ["id", "editGen"] }));

/** The messages, both sides': the table the checker and the schema are made of. */
export const WIRE_MESSAGES = Object.freeze([
  row("hello", "host", {
    request: { answers: ["hello"] },
    gen: "any",
    shape: {
      versions: list(whole(1, 99), { least: 1, most: 16 }),
      features: list(code, { most: 64, keep: WIRE_FEATURES }),
      container: fields({ transport: oneOf(TRANSPORTS), storage: oneOf(STORAGES), keys: list(code, { most: 16, keep: KEY_NAMES }), clipboard: flag }),
    },
    required: ["versions"],
  }),
  row("hello", "page", { answer: "always", shape: { features: list(oneOf(WIRE_FEATURES), { most: WIRE_FEATURES.length, unique: true }) }, required: ["features"] }),
  row("port", "host", { gen: "any" }),
  // (Its time a save's: a page of a large document, or the first of a server just started, is ready later than a read's time,
  // and a ready dropped as late would leave a page shown that its host never knew was.)
  row("open", "host", {
    request: { answers: ["ready", "problem"], timeout: SAVE_TIMEOUT },
    shape: { want: fields({ view: oneOf(QUOTE_VIEWS), actions: list(code, { most: 16, keep: HOST_ACTIONS }) }), place, look, mode: oneOf(MODES) },
    required: ["mode"],
  }),
  row("ready", "page", {
    answer: "always",
    shape: {
      session: text(128, { least: 8, pattern: SESSION }),
      view: oneOf(QUOTE_VIEWS),
      views: list(oneOf(QUOTE_VIEWS), { least: 1, most: QUOTE_VIEWS.length, unique: true }),
      mode: oneOf(MODES),
      actions: abilities,
      limits: list(limit, { most: 32 }),
      by: fields({ locate: list(oneOf(["line", "heading", "offset", "block", "record"]), { most: 5, unique: true }), quote: list(oneOf(["selection", "whole", "record", "image"]), { most: 4, unique: true }) }),
      doc,
      lines: whole(0),
      keys: list(oneOf(KEY_NAMES), { most: KEY_NAMES.length, unique: true }),
    },
    required: ["session", "view", "views", "mode", "actions", "limits", "doc", "lines", "keys"],
    rule: readyRule,
    says: "its view one of its views; mode edit only where its edit action stands",
  }),
  row("reveal", "host", {
    request: { answers: ["place", "problem"] },
    shape: { line: whole(1), heading: text(HEADING_MOST, { least: 1, pattern: /\S/ }), offset: whole(0), quote },
    rule: revealRule,
    says: "exactly one of line, heading, offset and quote",
  }),
  row("place", "page", {
    answer: "maybe",
    shape: { place, found: fields({ state: oneOf(FOUND_STATES), lines: range, count: whole(0) }, { required: ["state"] }) },
    required: ["place"],
  }),
  row("selectionChanged", "page", {
    feature: "quote",
    shape: { selection: either(nil, fields({ view: oneOf(QUOTE_VIEWS), lines: range, chars: whole(0), kind: oneOf(SELECTION_KINDS) }, { required: ["view", "lines", "chars", "kind"] })) },
    required: ["selection"],
  }),
  row("quoteRequest", "host", { feature: "quote", request: { answers: ["quote", "problem"] }, shape: quoteAsked }),
  row("quote", "page", { feature: "quote", answer: "always", shape: { quote: either(nil, quote), problem: oneOf(WIRE_PROBLEMS) }, required: ["quote"] }),
  row("look", "host", { shape: lookFields }),
  row("visibility", "host", { shape: { hidden: flag }, required: ["hidden"] }),
  row("mode", "host", { shape: { mode: oneOf(MODES), why: code }, required: ["mode"] }),
  row("dirty", "page", { feature: "save", shape: { dirty: flag, editGen: whole(0), state: oneOf(HOST_SAVE_STATES), request: outgoing }, required: ["dirty", "editGen", "state"] }),
  row("save", "page", {
    feature: "save",
    request: { answers: ["receipt"], timeout: SAVE_TIMEOUT, late: true },
    shape: {
      editGen: whole(0),
      plan: fields({ kind: only("units"), base: hash, edits: list(named("edit", fields({ start: whole(0), end: whole(0), text: text(EMBED_LIMITS.edit) }, { required: ["start", "end", "text"], rule: (value) => value.end < value.start && "end", says: "its end not before its start" })), { least: 1, most: EDITS_MOST }) }, { required: ["kind", "base", "edits"] }),
      version,
    },
    required: ["editGen", "plan", "version"],
    rule: saveRule,
    says: "its edits in order of the base's offsets, none starting before the one before ends, their words together at most a text's bound",
  }),
  row("receipt", "host", {
    feature: "save",
    answer: "always",
    shape: { state: oneOf(RECEIPT_STATES), version, sha256: hash, text: text(TEXT_MOST), reason: code },
    required: ["state"],
    rule: receiptRule,
    says: "a version unless refused",
  }),
  row("saved", "page", {
    feature: "save",
    shape: { state: oneOf(Object.values(SAVED_AS)), version, editGen: whole(0), where: oneOf(SAVED_WHERE) },
    required: ["state", "version", "editGen", "where"],
    rule: savedRule,
    says: "applied of a buffer, written of a file, versioned of the workspace",
  }),
  row("read", "page", { feature: "save", request: { answers: ["content"] } }),
  row("content", "host", { feature: "save", answer: "always", shape: { text: text(TEXT_MOST), version, sha256: hash }, required: ["text", "version"] }),
  row("changed", "host", { shape: { version, sha256: hash, reason: code }, required: ["version"] }),
  row("changed", "page", { shape: { version, sha256: hash, reason: code }, required: ["version"] }),
  row("conflict", "page", {
    feature: "save",
    shape: { editGen: whole(0), theirs: fields({ version, sha256: hash }, { required: ["version"] }), actions: list(oneOf(CONFLICT_CHOICES), { least: 1, most: CONFLICT_CHOICES.length, unique: true }) },
    required: ["editGen", "theirs", "actions"],
  }),
  row("action", "page", { feature: "actions", shape: { name: oneOf(RECOVERY_ACTIONS), doc: docRef }, required: ["name"] }),
  row("link", "page", { feature: "links", shape: { href: text(4096, { least: 1, pattern: LINK }) }, required: ["href"] }),
  row("prepareClose", "host", { request: { answers: ["closeReady", "problem"], late: true }, shape: { reason: oneOf(CLOSE_REASONS), hold: flag }, required: ["reason"] }),
  row("closeReady", "page", {
    answer: "always",
    shape: { receipt, state: oneOf(HOST_SAVE_STATES), place: either(nil, place), canClose: flag, request: outgoing },
    required: ["receipt", "state", "place", "canClose"],
    rule: closeRule,
    says: "its state the receipt's outcome's (nothing; written: applied, written or versioned; stored: draft, unconfirmed or unsaved; held: conflict; unstored: unconfirmed or unsaved), canClose only on nothing, applied, written, versioned or draft",
  }),
  row("revoke", "host"),
  row("dispose", "host"),
  row("problem", "page", { answer: "maybe", shape: { code: oneOf(WIRE_PROBLEMS), actions: ways, detail: text(500, { pattern: PLAIN_WORDS }) }, required: ["code", "actions"] }),
]);

const ROWS = new Map(WIRE_MESSAGES.map((each) => [`${each.from} ${each.type}`, each]));
const TYPES = new Set(WIRE_MESSAGES.map((each) => each.type));
// The requests whose answer names a generation the request did not (a host's hello: it knows none yet).
const ANY_GEN = new Set(WIRE_MESSAGES.filter((each) => each.request && each.gen === "any").map((each) => each.type));
// The answers to those, which tell the generation the asker did not know: `<side> <type>` (the page's hello).
const TELLS_GEN = new Set(WIRE_MESSAGES.filter((each) => each.answer && each.gen !== "any" && WIRE_MESSAGES.some((asked) => asked.request && asked.gen === "any" && asked.from !== each.from && asked.request.answers.includes(each.type))).map((each) => `${each.from} ${each.type}`));
/** The requests by type: what answers each, its time, whether its late answer is taken. */
export const WIRE_REQUESTS = Object.freeze(Object.fromEntries(WIRE_MESSAGES.filter((each) => each.request).map((each) => [each.type, each.request])));

// ---------- the checker ----------
const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
// Whether `value` has between `least` and `most` characters (code points), counted only where the length alone cannot tell.
function withinLength(value, least, most) {
  if (value.length < least || value.length > most * 2) return false;
  if (value.length <= most && Math.ceil(value.length / 2) >= least) return true;
  const count = codePoints(value);
  return count >= least && count <= most;
}

const REFUSED = Symbol("refused");
// A field refused: where (its path) and whether by a rule between fields (a schema says it in words alone).
const refuse = (at, rule = false) => {
  throw { [REFUSED]: true, at, rule };
};

function clean(spec, value, at) {
  switch (spec.kind) {
    case "string":
      if (typeof value !== "string" || !withinLength(value, spec.least, spec.most) || (spec.pattern && !spec.pattern.test(value))) refuse(at);
      return value;
    case "integer":
      if (!Number.isInteger(value) || value < spec.least || value > spec.most) refuse(at);
      return value;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value) || value < spec.least || value > spec.most) refuse(at);
      return value;
    case "boolean":
      if (typeof value !== "boolean") refuse(at);
      return value;
    case "null":
      if (value !== null) refuse(at);
      return null;
    case "const":
      if (value !== spec.value) refuse(at);
      return value;
    case "enum":
      if ((typeof value !== "string" && typeof value !== "number") || !spec.values.includes(value)) refuse(at);
      return value;
    case "array": {
      if (!Array.isArray(value) || value.length < spec.least || value.length > spec.most) refuse(at);
      const out = [];
      for (let index = 0; index < value.length; index++) {
        const item = clean(spec.of, value[index], `${at}[${index}]`);
        if (spec.keep) {
          if (spec.keep.includes(item) && !out.includes(item)) out.push(item);
        } else {
          if (spec.unique && out.includes(item)) refuse(at);
          out.push(item);
        }
      }
      return out;
    }
    case "object": {
      if (!plain(value)) refuse(at);
      const out = {};
      for (const [key, sub] of Object.entries(spec.fields)) {
        const given = Object.hasOwn(value, key) ? value[key] : undefined;
        if (given === undefined) {
          if (spec.required.includes(key)) refuse(at ? `${at}.${key}` : key);
          continue;
        }
        out[key] = clean(sub, given, at ? `${at}.${key}` : key);
      }
      const broken = spec.rule?.(out);
      if (broken) refuse(at ? `${at}.${broken}` : broken, true);
      return out;
    }
    case "any": {
      let byRule = false;
      for (const each of spec.of) {
        try {
          return clean(each, value, at);
        } catch (error) {
          if (!error?.[REFUSED]) throw error;
          byRule ||= error.rule;
        }
      }
      return refuse(at, byRule);
    }
    default:
      throw new TypeError(`embed-wire: a type of no kind (${spec.kind})`);
  }
}

/**
 * Which protocol message `data` is of: 1 (./embed.mjs, the first: a v1 host's init, a v1 page's ready), 2 (this one), or null (not
 * the embed's, or a version of none).
 */
export function wireVersion(data) {
  try {
    if (!plain(data) || !Object.hasOwn(data, "protocol") || data.protocol !== EMBED_PROTOCOL || !Object.hasOwn(data, "v")) return null;
    return data.v === 1 || data.v === 2 ? data.v : null;
  } catch {
    return null;
  }
}

/**
 * Message `data` that side `from` ("host" or "page") sent, checked: { ok: true, message } (the envelope first, then its fields as the
 * table says them, those it does not know taken off), or { ok: false, why, at? }, `why` one of: "shape" (not a message), "protocol",
 * "version" (another than 2: wireVersion says whether it is v1's), "unknown" (a type of none: left aside), "side" (a type the other
 * side sends), "feature" (of a feature not in `features`), "panel" or "gen" (of another panel or generation than `panel`, `gen`), or
 * "field" and "rule" with `at`, the field's path. Options: `features` the ones agreed (helloAnswer's; not given: every one; given as
 * anything but a list: none), `panel`
 * and `gen` the receiver's own (not given: not compared; a host's hello and port name no generation, and the page's hello, which
 * tells a host the page's, is never compared). Never throws.
 */
export function wireCheck(data, from, { features, panel, gen } = {}) {
  try {
    if (!plain(data)) return { ok: false, why: "shape" };
    const own = (key) => (Object.hasOwn(data, key) ? data[key] : undefined); // nothing inherited is read
    if (own("protocol") !== EMBED_PROTOCOL) return { ok: false, why: "protocol" };
    if (own("v") !== WIRE_VERSION) return { ok: false, why: "version" };
    const type = own("type");
    const spec = typeof type === "string" ? ROWS.get(`${from} ${type}`) : undefined;
    if (!spec) return { ok: false, why: typeof type === "string" && TYPES.has(type) ? "side" : "unknown" };
    // (Features said as anything but a list are none agreed: a caller that lost them never opens every one.)
    if (spec.feature && features !== undefined && !(Array.isArray(features) && features.includes(spec.feature))) return { ok: false, why: "feature" };
    const message = { protocol: EMBED_PROTOCOL, v: WIRE_VERSION, type, panel: own("panel") };
    if (typeof message.panel !== "string" || !PANEL_ID.test(message.panel)) return { ok: false, why: "field", at: "panel" };
    const said = own("gen");
    if (spec.gen === "any" ? said !== undefined && !(Number.isInteger(said) && said >= 0 && said <= EMBED_COUNT_MOST) : !(Number.isInteger(said) && said >= 1 && said <= EMBED_COUNT_MOST)) return { ok: false, why: "field", at: "gen" };
    if (said !== undefined) message.gen = said;
    if (spec.request) {
      const id = own("id");
      if (typeof id !== "string" || !REQUEST_ID.test(id)) return { ok: false, why: "field", at: "id" };
      message.id = id;
    }
    if (spec.answer) {
      const re = own("re");
      if (re !== undefined || spec.answer === "always") {
        if (typeof re !== "string" || !REQUEST_ID.test(re)) return { ok: false, why: "field", at: "re" };
        message.re = re;
      }
    }
    if (panel !== undefined && message.panel !== panel) return { ok: false, why: "panel" };
    // (The page's hello is what tells a host the page's generation: a host checks it by none of its own.)
    if (gen !== undefined && spec.gen !== "any" && !TELLS_GEN.has(`${from} ${type}`) && message.gen !== gen) return { ok: false, why: "gen" };
    Object.assign(message, clean(spec.body, data, ""));
    return { ok: true, message };
  } catch (error) {
    if (error?.[REFUSED]) return { ok: false, why: error.rule ? "rule" : "field", at: error.at };
    return { ok: false, why: "shape" };
  }
}

/** wireCheck's message, or null for any it refuses. */
export function wireMessage(data, from, options = {}) {
  const checked = wireCheck(data, from, options);
  return checked.ok ? checked.message : null;
}

/** A message of `type` with `fields`, its envelope first: `panel`, `gen` (none for a host's hello or port that knows none), `id`, `re`. */
export function wireEnvelope(type, { panel, gen, id, re } = {}, more = {}) {
  return { protocol: EMBED_PROTOCOL, v: WIRE_VERSION, type, panel, ...(gen === undefined ? {} : { gen }), ...(id === undefined ? {} : { id }), ...(re === undefined ? {} : { re }), ...more };
}

// ---------- opening ----------
/**
 * The page's answer to a host's hello (`hello`, checked): { features } (those the host named that the page has too, `features`
 * the page's: every one by default), or null where the host speaks no version 2 (the page then says problem `unsupported`).
 */
export function helloAnswer(hello, { features = WIRE_FEATURES } = {}) {
  if (!Array.isArray(hello?.versions) || !hello.versions.includes(WIRE_VERSION)) return null;
  const asked = Array.isArray(hello.features) ? hello.features : [];
  return { features: WIRE_FEATURES.filter((feature) => asked.includes(feature) && features.includes(feature)) };
}

/** The second protocol's problem for the first's reason `reason` (./embed.mjs EMBED_REASONS), or null for none such. */
export const problemOfV1 = (reason) => (Object.hasOwn(V1_PROBLEMS, reason ?? "") ? V1_PROBLEMS[reason] : null);

/**
 * A problem's fields: its code and the ways on (PROBLEM_ACTIONS' unless `actions`), `detail` (no document's words) where given, said
 * as the checker takes it: a line break a space, every other control character out, at most 500 code points (never half a pair).
 */
export function problemFields(problem, { actions, detail } = {}) {
  if (!WIRE_PROBLEMS.includes(problem)) throw new TypeError(`embed-wire: a problem of none (${String(problem).slice(0, 40)})`);
  return { code: problem, actions: [...(actions ?? PROBLEM_ACTIONS[problem])], ...(detail === undefined ? {} : { detail: plainWords(detail, 500) }) };
}

// `value` as words a message takes (PLAIN_WORDS): line breaks and tabs a space, other control characters out, at most `most` code points.
const plainWords = (value, most) => [...String(value).replace(/[\r\n\t]+/g, " ").replace(/[\u0000-\u001f\u007f]/g, "")].slice(0, most).join("");

// ---------- the reader's words, as a host is told ----------
// Reasons of a receipt for words sent whose answer has not come, or not known: unconfirmed, not unsaved.
const UNSURE = new Set(["unsure", "timeout", "gone"]);

/**
 * What a host is told of the reader's words (HOST_SAVE_STATES) by a page's `receipt` (./save-receipt.mjs: a receipt, or a reply
 * read as receiptOf reads one; none at all: unconfirmed). `where` the words go when written ("file" by default; "buffer": applied,
 * "workspace": versioned); `draft` whether the recovery draft is written to the server (a stored outcome is then a draft; else
 * unconfirmed where it is unsure, unsaved where not: an embedded page's own storage is not to be counted on). unstored is only ever
 * unsaved or unconfirmed.
 */
export function hostStateOf(receipt, { where = "file", draft = false } = {}) {
  if (receipt === null || receipt === undefined) return "unconfirmed";
  const said = receiptOf(receipt);
  switch (said.outcome) {
    case "nothing":
      return "nothing";
    case "written":
      return Object.hasOwn(SAVED_AS, where ?? "") ? SAVED_AS[where] : "written"; // (a name of Object's own is no place)
    case "stored":
      return draft ? "draft" : UNSURE.has(said.reason) ? "unconfirmed" : "unsaved";
    case "held":
      return "conflict";
    default:
      return UNSURE.has(said.reason) ? "unconfirmed" : "unsaved";
  }
}

/** Whether a panel is clean once its words reached `state` (the host clears its mark of edits on these alone). */
export const clearsDirty = (state) => SAVED_STATES.includes(state);
/** Whether a panel may close on `state` (else the host asks the reader: stay, copy the words, let them go). */
export const mayClose = (state) => CLOSABLE_STATES.includes(state);
/**
 * Whether a panel still has edits once a confirmation (`editGen`, the batch it confirms, up to that edit; `state`) came and the
 * reader's edits are at `current`: a confirmation is of its batch alone, what was typed since stays an edit.
 */
export const stillDirty = (current, { editGen, state }) => !(clearsDirty(state) && Number.isInteger(editGen) && editGen >= current);

// A value as JSON with every object's keys in order (two versions alike whatever order their parts were written in).
const stableJson = (value) => JSON.stringify(value, (_, part) => (plain(part) ? Object.fromEntries(Object.keys(part).sort().map((name) => [name, part[name]])) : part));
// A version as a receipt says it: a string as it is, a number as its digits, an object (the DocumentService's four parts: a text
// page's) as its stable JSON; null for none, an empty one, one past 256 code points or with a control character.
function versionWords(version) {
  if (version === null || version === undefined) return null;
  let said;
  try {
    said = typeof version === "string" ? version : typeof version === "number" ? (Number.isFinite(version) ? String(version) : null) : plain(version) ? stableJson(version) : null;
  } catch {
    return null;
  }
  return typeof said === "string" && withinLength(said, 1, 256) && PLAIN_WORDS.test(said) ? said : null;
}

/**
 * A page's receipt (./save-receipt.mjs receiptFor's; anything else read as receiptOf reads it, none at all unstored) as a closeReady
 * carries it: its version said (above), its reason and name plain words in their bounds, its text at most a text's bound (else
 * none), unstored never stored. What the checker takes, whatever page made it.
 */
export function wireReceipt(receipt) {
  const said = receiptOf(receipt);
  const words = (value, most) => (typeof value === "string" ? plainWords(value, most) : "");
  const name = words(said.name, 256);
  return {
    ok: receipt?.ok !== false,
    outcome: said.outcome,
    version: versionWords(said.version),
    stored: said.outcome !== "unstored" && said.stored !== false,
    reason: words(said.reason, 64),
    text: typeof said.text === "string" && withinLength(said.text, 0, TEXT_MOST) ? said.text : null,
    name: name || null,
  };
}

// ---------- requests ----------
// Ids made here: a random part each maker, then a count.
function idMaker() {
  const bytes = new Uint8Array(6);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let at = 0; at < bytes.length; at++) bytes[at] = Math.floor(Math.random() * 256);
  const head = [...bytes].map((byte) => "abcdefghijklmnopqrstuvwxyz0123456789"[byte % 36]).join("");
  let count = 0;
  return () => `${head}-${(++count).toString(36)}`;
}

/**
 * The life of requests one side sends (the page's, a host's alike): pure, its timers the caller's (`schedule(run, ms)` → a timer,
 * `cancel(timer)`; the window's by default). `gen` the generation they go to (a host's 0 until the page's hello says one).
 *   send(type, { id }) → { id, type, gen, done }: `done` a promise of { state, message? }: "answered" (the answer, `message`),
 *     "timeout" (a read's time out: dropped), "unconfirmed" (a write's time out, or its generation gone: it may still be answered,
 *     late), "cancelled", "gone" (a read whose generation went, or all closed). `id` given: a retry of a write not confirmed, the
 *     same id (else a new request of that id); not given, one made.
 *   take(message) → { state, request?, message }: what an answer checked by wireMessage is: "answered" (its request's, in time),
 *     "late" (a write's after its time: taken as any, its promise said unconfirmed before), "orphan" (answering one sent to a page
 *     before, or of a generation not its request's, which then waits on: to no page; a host logs it, an orphanReceipt), "stray" (of no request
 *     waiting, a read's late answer, or not one of its request's answers).
 *   cancel(id), setGen(gen) (the page's generation moved on), stateOf(id) ("waiting", "unconfirmed" or null), pending(), close().
 * Writes not confirmed are kept for their late answers, the `lateMost` latest.
 */
export function createRequests({ gen = 0, schedule = (run, ms) => setTimeout(run, ms), cancel = (timer) => clearTimeout(timer), makeId = idMaker(), timeouts = {}, lateMost = 64 } = {}) {
  let current = gen;
  let closed = false;
  const records = new Map(); // id -> { id, type, gen, spec, state, timer, settle, orphaned }
  const info = (record) => ({ id: record.id, type: record.type, gen: record.gen });
  const settle = (record, outcome) => {
    if (!record.settle) return;
    const done = record.settle;
    record.settle = null;
    done(outcome);
  };
  const stop = (record) => {
    if (record.timer !== null) cancel(record.timer);
    record.timer = null;
  };
  // A write left unconfirmed: kept for its late answer, the oldest let go past lateMost.
  const leave = (record, outcome) => {
    stop(record);
    record.state = "unconfirmed";
    settle(record, outcome);
    const left = [...records.values()].filter((each) => each.state === "unconfirmed");
    for (const each of left.slice(0, Math.max(0, left.length - lateMost))) records.delete(each.id);
  };
  const drop = (record, outcome) => {
    stop(record);
    records.delete(record.id);
    settle(record, outcome);
  };
  const timeOf = (type, spec) => (Number.isFinite(timeouts[type]) ? timeouts[type] : spec.timeout);

  return {
    get gen() {
      return current;
    },
    send(type, { id } = {}) {
      if (closed) throw new TypeError("embed-wire: requests closed");
      const spec = WIRE_REQUESTS[type];
      if (!spec) throw new TypeError(`embed-wire: ${String(type).slice(0, 40)} asks nothing`);
      if (id !== undefined && (typeof id !== "string" || !REQUEST_ID.test(id))) throw new TypeError("embed-wire: a request's id is 1 to 64 of A-Z, a-z, 0-9, _ and -");
      const before = id === undefined ? null : records.get(id);
      if (before?.state === "waiting") throw new TypeError(`embed-wire: request ${id} waits`);
      if (before && before.type !== type) throw new TypeError(`embed-wire: request ${id} is a ${before.type}`);
      const record = { id: id ?? makeId(), type, gen: current, spec, state: "waiting", timer: null, settle: null, orphaned: false };
      const done = new Promise((resolve) => {
        record.settle = resolve;
      });
      records.set(record.id, record);
      record.timer = schedule(() => {
        record.timer = null;
        if (record.state !== "waiting") return;
        if (spec.late) leave(record, { state: "unconfirmed" });
        else drop(record, { state: "timeout" });
      }, timeOf(type, spec));
      return { ...info(record), done };
    },
    take(message) {
      const record = typeof message?.re === "string" ? records.get(message.re) : undefined;
      if (!record || !record.spec.answers.includes(message.type)) return { state: "stray", message };
      // Of the page before: its answer to no page. Of another generation than its request's, to a request that waits for the page
      // it went to: to no page either, the request waiting on.
      if (record.orphaned) {
        records.delete(record.id);
        return { state: "orphan", request: info(record), message };
      }
      if (!ANY_GEN.has(record.type) && message.gen !== record.gen) return { state: "orphan", request: info(record), message };
      if (record.state === "unconfirmed") {
        records.delete(record.id);
        return { state: "late", request: info(record), message };
      }
      drop(record, { state: "answered", message });
      return { state: "answered", request: info(record), message };
    },
    cancel(id) {
      const record = records.get(id);
      if (!record || record.state !== "waiting") return false;
      if (record.spec.late) leave(record, { state: "cancelled" });
      else drop(record, { state: "cancelled" });
      return true;
    },
    setGen(next) {
      if (!Number.isInteger(next) || next < 0) throw new TypeError("embed-wire: a generation is a whole number from 0");
      if (next === current) return;
      current = next;
      for (const record of [...records.values()]) {
        if (record.state === "waiting" && !record.spec.late) drop(record, { state: "gone" });
        else {
          record.orphaned = true;
          if (record.state === "waiting") leave(record, { state: "unconfirmed" });
        }
      }
    },
    stateOf(id) {
      return records.get(id)?.state ?? null;
    },
    pending() {
      return [...records.values()].map((record) => ({ ...info(record), state: record.state }));
    },
    close() {
      closed = true;
      for (const record of [...records.values()]) drop(record, { state: "gone" });
    },
  };
}

// ---------- the schema ----------
/**
 * The JSON Schema (2020-12) of every message, made of the table: `$defs` host and page (each side's), one def each message. It uses
 * 2020-12's keywords and one of Gallery's (SCHEMA_KEYWORD, an annotation: { from, feature?, answers?, timeout?, late?, answer? },
 * what a message is beyond its fields), which a validator in its strict mode is told of before it compiles the schema (Ajv:
 * ajv.addKeyword("x-gallery")) or is run without that mode.
 */
export function toJsonSchema() {
  const defs = {};
  const schemaOf = (spec) => {
    if (spec.name) {
      if (!defs[spec.name]) {
        defs[spec.name] = {}; // held first: a type that names itself
        defs[spec.name] = schemaBody({ ...spec, name: undefined });
      }
      return { $ref: `#/$defs/${spec.name}` };
    }
    return schemaBody(spec);
  };
  const schemaBody = (spec) => {
    switch (spec.kind) {
      case "string":
        return { type: "string", ...(spec.least ? { minLength: spec.least } : {}), maxLength: spec.most, ...(spec.pattern ? { pattern: spec.pattern.source } : {}) };
      case "integer":
        return { type: "integer", minimum: spec.least, maximum: spec.most };
      case "number":
        return { type: "number", minimum: spec.least, maximum: spec.most };
      case "boolean":
        return { type: "boolean" };
      case "null":
        return { type: "null" };
      case "const":
        return { const: spec.value };
      case "enum":
        return { enum: [...spec.values] };
      case "array":
        return { type: "array", items: schemaOf(spec.of), ...(spec.least ? { minItems: spec.least } : {}), maxItems: spec.most, ...(spec.unique ? { uniqueItems: true } : {}), ...(spec.keep ? { description: `names of ${spec.keep.join(", ")} taken; others left aside` } : {}) };
      case "object":
        return { type: "object", properties: Object.fromEntries(Object.entries(spec.fields).map(([key, sub]) => [key, schemaOf(sub)])), ...(spec.required.length ? { required: [...spec.required] } : {}), ...(spec.says ? { description: spec.says } : {}) };
      case "any":
        return { anyOf: spec.of.map(schemaOf) };
      default:
        throw new TypeError(`embed-wire: a type of no kind (${spec.kind})`);
    }
  };
  const messageOf = (spec) => {
    const body = schemaBody(spec.body);
    const envelope = {
      protocol: { const: EMBED_PROTOCOL },
      v: { const: WIRE_VERSION },
      type: { const: spec.type },
      panel: { type: "string", pattern: PANEL_ID.source },
      gen: spec.gen === "any" ? { type: "integer", minimum: 0, maximum: EMBED_COUNT_MOST } : { type: "integer", minimum: 1, maximum: EMBED_COUNT_MOST },
      ...(spec.request ? { id: { type: "string", pattern: REQUEST_ID.source } } : {}),
      ...(spec.answer ? { re: { type: "string", pattern: REQUEST_ID.source } } : {}),
    };
    const required = ["protocol", "v", "type", "panel", ...(spec.gen === "any" ? [] : ["gen"]), ...(spec.request ? ["id"] : []), ...(spec.answer === "always" ? ["re"] : []), ...(body.required ?? [])];
    return {
      type: "object",
      properties: { ...envelope, ...body.properties },
      required,
      ...(body.description ? { description: body.description } : {}),
      [SCHEMA_KEYWORD]: {
        from: spec.from,
        ...(spec.feature ? { feature: spec.feature } : {}),
        ...(spec.request ? { answers: [...spec.request.answers], timeout: spec.request.timeout, late: spec.request.late } : {}),
        ...(spec.answer ? { answer: spec.answer } : {}),
      },
    };
  };
  const sides = { host: [], page: [] };
  for (const spec of WIRE_MESSAGES) {
    const key = `${spec.from}.${spec.type}`;
    defs[key] = messageOf(spec);
    sides[spec.from].push({ $ref: `#/$defs/${key}` });
  }
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "urn:gallery:embed:v2",
    title: `${EMBED_PROTOCOL} v${WIRE_VERSION}`,
    description: "A message of the embed's second protocol. A field no message names is left aside; a few rules between fields are said in the descriptions alone.",
    anyOf: [{ $ref: "#/$defs/host" }, { $ref: "#/$defs/page" }],
    $defs: { host: { description: "A message a host sends.", anyOf: sides.host }, page: { description: "A message a page sends.", anyOf: sides.page }, ...defs },
  };
}
