// The embed's messages (docs/embed.md "The embed and its two protocols"): between a host's page, which frames a
// snapshot's page of Gallery's embed source (src/server/embed-source.mjs, an origin of its own), and that page's script
// (src/editor/page/embed-page/v1.mjs). Apart from the workbench's session (./session.mjs, gallery/session): a page of another
// origin speaks this one alone, and the session's same-origin check is never loosened for it.
//
// Every message is { protocol: EMBED_PROTOCOL, v: EMBED_VERSION, type, panel, ... }, posted to the other window for one origin
// alone: the page posts to the origin the host declared as it made the panel (never "*"), and takes a message from its parent
// window of that origin alone; a host takes one from the frame it made, of the embed source's origin. `panel` is the panel's
// id, which Gallery gave as the host made it: a message of another panel (one disposed, one made again since) is dropped, by
// the page and by the host.
//
//   host -> page   init     { snapshot, sha256?, view?, place? }: the panel's snapshot as the host knows it (its id, and the
//                           SHA-256 of the version the host means: another than the snapshot's is "digest", nothing shown),
//                           the view it wants ("rendered" or "source": another than the page's loads the panel again at that
//                           view, where the reader was, and the page there answers ready of itself), where to put the reader
//                           (a place, below). Sent once the frame has loaded; answered ready, or problem.
//                  reveal   { line } | { heading } | { offset }: one of them, the page's view brought to it (a line from 1, a
//                           heading's words or its anchor, an offset of the source without its byte order mark); answered place.
//                  dispose  {}: the panel is done: the page empties itself and says nothing more (the host's
//                           POST /__gallery/host/dispose is what makes its address answer nothing).
//   page -> host   ready    { version, snapshot, view, lines }: the page shows the snapshot: `version` the host's reference of
//                           it as the host handed it in ({ id, sha256 }), `view` the one shown ("source" when the rendered one
//                           would cost too much), `lines` how many lines its source has.
//                  place    { place }: where the reader is, as they scroll and after a reveal (at most every 200 ms): what the
//                           host keeps to make the panel again where it was.
//                  quote    { quote }: what the reader selected, as the host reads a quote of a version (its shape:
//                           quoteShapeProblems), or null once nothing is selected.
//                  problem  { reason }: why the page shows nothing (EMBED_REASONS).
//
// A place: { view, line, top? }: the line (from 1) at the top of the reader's window, in the view they read, and `top` how far
// below the window's top that line's block starts (px: a negative one is above it). A quote: { artifact, anchor, excerpt?,
// locate } (src/formats/markdown/lines.mjs, which makes it): `anchor` exactly the host's shape, { kind: "text_range",
// startLine, endLine } or { kind: "whole" }; `excerpt` 1 to 20,000 characters (code points); `locate` Gallery's own exact place,
// which a host may leave aside.

export const EMBED_PROTOCOL = "gallery/embed";
export const EMBED_VERSION = 1;
/** The page's script's file under the kit's folder (src/render/embed-build.mjs builds it; the embed source serves it). */
export const EMBED_SCRIPT = "embed.js";
/**
 * The text page's module under the kit's folder (src/render/embed-build.mjs builds it of src/editor/page/embed-text.mjs; the embed
 * source serves it): what a panel's page of the text surface imports (a source view, a data file's raw lines: their editor, and the
 * saves of one that edits), never a rendered page's.
 */
export const EMBED_TEXT_SCRIPT = "embed-text.js";
/**
 * The windowed page's module under the kit's folder (src/render/embed-build.mjs builds it of src/editor/page/embed-stream.mjs; the
 * embed source serves it): what a panel's page of a large text imports (2 to 20 MB, read only, a window of its lines at a time:
 * src/server/embed-window.mjs), never another page's.
 */
export const EMBED_STREAM_SCRIPT = "embed-stream.js";
/**
 * The code a file panel's stream (/e/<capability>/events, a WebSocket: src/server/push-socket.mjs) is closed with where Gallery has
 * no such panel (a server started again without it, its runtime gone): the page asks it no more, it says disconnected at once.
 */
export const EMBED_STREAM_GONE = 4404;
/** The text surface's folder under the kit's (src/render/surface-build.mjs SURFACE_FOLDER), and its entry there. */
export const EMBED_SURFACE = Object.freeze({ folder: "surface", entry: "surface/surface.js" });
/** The views a snapshot's page shows. */
export const EMBED_VIEWS = Object.freeze(["rendered", "source"]);
/** Why a page shows nothing: a version not the one the host meant, withdrawn, none such, too large, of a format not taken. */
export const EMBED_REASONS = Object.freeze(["digest", "revoked", "missing", "too-large", "unsupported"]);
/** The messages each side sends. */
export const EMBED_MESSAGES = Object.freeze({ host: Object.freeze(["init", "reveal", "dispose"]), page: Object.freeze(["ready", "place", "quote", "problem"]) });
/** A panel's id: Gallery's, random. */
export const PANEL_ID = /^[A-Za-z0-9_-]{16,64}$/;
/** A snapshot's id (src/core/snapshots.mjs manifestId) and a version's hash: SHA-256 in lowercase hex. */
const HASH = /^[0-9a-f]{64}$/;
/** The characters of a heading a reveal names at most. */
export const HEADING_MOST = 500;
/** The characters (code points) of a quote's excerpt at most: the host's long text. */
export const EMBED_EXCERPT_MOST = 20_000;
/** How far a place's `top` and a coordinate may be, in px. */
const TOP_MOST = 1_000_000;
/** The largest line or offset a message names. */
const COUNT_MOST = 1_000_000_000;

/** What both protocols bound alike (./embed-wire.mjs, the second, reads them here): a hash's shape, a place's `top`, a count. */
export { HASH as EMBED_HASH, TOP_MOST as EMBED_TOP_MOST, COUNT_MOST as EMBED_COUNT_MOST };

const plain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const count = (value, least = 0) => Number.isInteger(value) && value >= least && value <= COUNT_MOST;

/**
 * The origin a host declares for its panels (`value`), as the embed's policy (frame-ancestors) and the page's postMessage name it:
 * scheme://host[:port] in lowercase, nothing after it; or null for anything else (a path, a query, a user, a wildcard, a quote, a
 * space, a scheme of no page: javascript:, data:, file:, blob:, about:). An http(s) origin of the loopback names its address
 * (127.0.0.1, [::1], localhost) as written.
 */
export function hostOrigin(value) {
  if (typeof value !== "string" || value.length > 300) return null;
  const match = /^([a-z][a-z0-9+.-]{0,30}):\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::(\d{1,5}))?$/.exec(value.trim().toLowerCase());
  if (!match || ["javascript", "data", "file", "blob", "about", "filesystem"].includes(match[1])) return null;
  if (match[3] !== undefined && (Number(match[3]) < 1 || Number(match[3]) > 65535)) return null;
  return match[0];
}

/** A place (above) as a message carries it, cleaned: { view, line, top? }, or null. */
export function embedPlace(value) {
  if (!plain(value) || !EMBED_VIEWS.includes(value.view) || !count(value.line, 1)) return null;
  const place = { view: value.view, line: value.line };
  if (typeof value.top === "number" && Number.isFinite(value.top) && Math.abs(value.top) <= TOP_MOST) place.top = Math.round(value.top);
  return place;
}

const codePoints = (text) => {
  let total = 0;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code >= 0xd800 && code <= 0xdbff && (text.charCodeAt(at + 1) & 0xfc00) === 0xdc00) at++;
    total++;
  }
  return total;
};
const exactly = (value, keys) => Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

/**
 * What is wrong with `quote` as a page sends it (above): [] for nothing, else a line each. Its `anchor` the host's exact shape (no
 * key more or less), its `excerpt` 1 to 20,000 code points when there, its `artifact` an object of strings and numbers, its
 * `locate` { start, end, quote, prefix, suffix }, and no other key.
 */
export function quoteShapeProblems(quote) {
  if (!plain(quote)) return ["no quote"];
  const problems = [];
  for (const key of Object.keys(quote)) if (!["artifact", "anchor", "excerpt", "locate"].includes(key)) problems.push(`a key of no quote: ${key}`);
  const { artifact, anchor, excerpt, locate } = quote;
  if (artifact !== null && (!plain(artifact) || Object.values(artifact).some((value) => typeof value !== "string" && typeof value !== "number"))) problems.push("artifact: the host's reference, its strings");
  if (!plain(anchor)) problems.push("no anchor");
  else if (anchor.kind === "whole") {
    if (!exactly(anchor, ["kind"])) problems.push("a whole anchor holds its kind alone");
  } else if (anchor.kind === "text_range") {
    if (!exactly(anchor, ["kind", "startLine", "endLine"])) problems.push("a text range holds its kind, startLine and endLine alone");
    else if (!count(anchor.startLine, 1) || !count(anchor.endLine, 1) || anchor.endLine < anchor.startLine) problems.push("lines from 1, the end not before the start");
  } else problems.push("an anchor of a kind the host reads: whole or text_range");
  if (excerpt !== undefined && (typeof excerpt !== "string" || !excerpt || codePoints(excerpt) > EMBED_EXCERPT_MOST)) problems.push(`an excerpt of 1 to ${EMBED_EXCERPT_MOST} characters`);
  if (!plain(locate) || !count(locate.start) || !count(locate.end) || locate.end < locate.start || ["quote", "prefix", "suffix"].some((key) => typeof locate[key] !== "string")) problems.push("locate: { start, end, quote, prefix, suffix }");
  return problems;
}

/**
 * A message `data` that side `from` ("host" or "page") sent, checked: the message, its fields cleaned (no field of another
 * message's, none of the wrong type), or null for one of another protocol, version, type, panel id or shape. The caller compares
 * `panel` with its own and the event's origin with the one it expects.
 */
export function embedMessage(data, from) {
  if (!plain(data) || data.protocol !== EMBED_PROTOCOL || data.v !== EMBED_VERSION) return null;
  const { type, panel } = data;
  if (!EMBED_MESSAGES[from]?.includes(type) || typeof panel !== "string" || !PANEL_ID.test(panel)) return null;
  const base = { protocol: EMBED_PROTOCOL, v: EMBED_VERSION, type, panel };
  switch (type) {
    case "init": {
      if (typeof data.snapshot !== "string" || !HASH.test(data.snapshot)) return null;
      const message = { ...base, snapshot: data.snapshot };
      if (data.sha256 !== undefined) {
        if (typeof data.sha256 !== "string" || !HASH.test(data.sha256)) return null;
        message.sha256 = data.sha256;
      }
      if (data.view !== undefined) {
        if (!EMBED_VIEWS.includes(data.view)) return null;
        message.view = data.view;
      }
      if (data.place !== undefined && data.place !== null) {
        const place = embedPlace(data.place);
        if (!place) return null;
        message.place = place;
      }
      return message;
    }
    case "reveal": {
      const given = ["line", "heading", "offset"].filter((key) => data[key] !== undefined);
      if (given.length !== 1) return null;
      if (given[0] === "line") return count(data.line, 1) ? { ...base, line: data.line } : null;
      if (given[0] === "offset") return count(data.offset) ? { ...base, offset: data.offset } : null;
      return typeof data.heading === "string" && data.heading.trim() && data.heading.length <= HEADING_MOST ? { ...base, heading: data.heading } : null;
    }
    case "dispose":
      return base;
    case "ready": {
      const { version } = data;
      if (!plain(version) || typeof version.id !== "string" || typeof version.sha256 !== "string" || !HASH.test(version.sha256)) return null;
      if (typeof data.snapshot !== "string" || !HASH.test(data.snapshot) || !EMBED_VIEWS.includes(data.view) || !count(data.lines, 1)) return null;
      return { ...base, version: { id: version.id, sha256: version.sha256 }, snapshot: data.snapshot, view: data.view, lines: data.lines };
    }
    case "place": {
      const place = embedPlace(data.place);
      return place ? { ...base, place } : null;
    }
    case "quote":
      if (data.quote === null) return { ...base, quote: null };
      return quoteShapeProblems(data.quote).length ? null : { ...base, quote: data.quote };
    case "problem":
      return EMBED_REASONS.includes(data.reason) ? { ...base, reason: data.reason } : null;
    default:
      return null;
  }
}

/** A message of `type` for panel `panel`, with `fields`: what either side posts (the envelope first). */
export const embedEnvelope = (type, panel, fields = {}) => ({ protocol: EMBED_PROTOCOL, v: EMBED_VERSION, type, panel, ...fields });
