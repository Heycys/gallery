// The messages between the workbench and the PDF reader it frames (docs/render.md "The PDF reader"), checked on both sides by
// one pure module: the workbench (src/workbench/app/features/preview/PdfFrameHost.ts) hears the reader by readerMessage, the
// reader (src/render/kit/pdf-frame/) hears the workbench by hostMessage, each a message made again from the fields known here, or
// null for anything else (another kind, a field of another type, a number out of its range: dropped, never half read).
//
// They go over a MessagePort alone: the workbench makes the channel and hands one end in, once, as the frame loads (PORT_MESSAGE,
// posted with "*": the reader's origin is opaque and cannot be named, and the message holds no secret); nothing is heard of a
// window after that. The reader parses a file nobody vouches for, so what it says is taken as a stranger's: a number held to the
// file's size, a word cut, an address of three schemes, a key of a short list. It never learns where the file is: it asks for a
// range of the bytes of the one version it was opened on, and that is all it can read.
//
// The workbench says: open (the size, and the bytes whole or none: none is read by ranges; the page, the place in it, the scale and
// the side panel to open on), range (the bytes asked, or `no`), goto, scale, find, find-close, theme, panel (the contents or the
// pages' pictures beside the pages, or none), password (what the reader typed for a locked file). The reader says: ready, need,
// state (where it is, and whether the file has contents and a text layer), find, link, key, locked (it asks a password; again
// when the one given was wrong), trouble.

const MiB = 1024 * 1024;
/** What the workbench hands the reader its port with: { g: PORT_MESSAGE } and the port. */
export const PORT_MESSAGE = "gallery-pdf-port";
/**
 * whole: the largest file read whole before it opens (a larger one by ranges). chunk: pdf.js's step of a range (small: to know
 * its last page it reads every page's entry of a flat page tree, each a step of its own; with a MiB a step that is the whole of a
 * scanned book). piece: the most
 * bytes one `need` asks (the reader cuts a longer run and joins it), asks: how many may wait for their bytes at once. query, address,
 * words: the most characters of each. password: the most characters of a password given. pages: the most pages said. scale: the least and the most asked. shown: the least and the
 * most a scale is said as (one past them held to them, never dropped): pdf.js holds a scale it fits to the pane (to the width, to
 * the page) to none of its own, and a timeline on one long page fits under a tenth, an icon of 24 pt at thirty times.
 */
export const PDF_LIMITS = Object.freeze({ whole: 16 * MiB, chunk: 64 * 1024, piece: 4 * MiB, asks: 6, query: 200, address: 2048, words: 80, password: 256, pages: 1_000_000, scale: Object.freeze([0.1, 25]), shown: Object.freeze([0.01, 100]) });
/** The scales by name (pdf.js's own words): the width of the pane, a whole page, a page at its size on paper. */
export const SCALE_MODES = Object.freeze(["page-width", "page-fit", "page-actual"]);
/** The key combinations the reader hands out (src/shared/session.mjs keyCombo's names): the workbench's own, and the find's. */
export const READER_KEYS = Object.freeze(["Mod+F", "Mod+K", "Mod+P", "Mod+\\", "Escape"]);
/** Why the reader shows nothing: it did not start (its worker, a file of its own), the file cannot be read. (A password it asks for: `locked`.) */
export const READER_TROUBLES = Object.freeze(["start", "broken"]);
/** What the reader may show beside its pages: the file's contents (its outline), the pages as small pictures. */
export const READER_PANELS = Object.freeze(["outline", "thumbs"]);
/** The reader's words the workbench gives it (open's `words`), in the workbench's language: a page's name ({0} its number), the two panels'. */
export const READER_WORDS = Object.freeze(["page", "outline", "thumbs"]);
const FIND_STATES = new Set(["found", "missing", "busy"]);

const whole = (value, least, most) => Number.isInteger(value) && value >= least && value <= most;
const finite = (value, [least, most]) => typeof value === "number" && Number.isFinite(value) && value >= least && value <= most;
const positive = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
const heldTo = (value, [least, most]) => Math.min(most, Math.max(least, value));
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value) && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer);
const fraction = (value) => (typeof value === "number" && Number.isFinite(value) ? heldTo(value, [0, 1]) : 0);
const panelOf = (value) => (READER_PANELS.includes(value) ? value : null);
const isBytes = (value) => Object.prototype.toString.call(value) === "[object ArrayBuffer]"; // of another realm too

/**
 * An address a link of a PDF may open, as it is opened (the URL's own writing), or null: http, https (with a host, no name and
 * password in it) and mailto alone, at most PDF_LIMITS.address long.
 */
export function outsideAddress(value) {
  if (typeof value !== "string" || value.length > PDF_LIMITS.address) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol === "mailto:") return url.href.length <= PDF_LIMITS.address ? url.href : null;
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname || url.username || url.password) return null;
  return url.href.length <= PDF_LIMITS.address ? url.href : null;
}

/** A message the workbench hears of the reader, `size` the file's length; null for one it does not take. */
export function readerMessage(data, { size = 0 } = {}) {
  if (!isRecord(data)) return null;
  switch (data.t) {
    case "ready": return { t: "ready" };
    case "need": return whole(data.begin, 0, size - 1) && whole(data.end, data.begin + 1, size) && data.end - data.begin <= PDF_LIMITS.piece ? { t: "need", begin: data.begin, end: data.end } : null;
    case "state": {
      if (!whole(data.pages, 1, PDF_LIMITS.pages) || !whole(data.page, 1, data.pages) || !positive(data.scale)) return null;
      return {
        t: "state", page: data.page, pages: data.pages, scale: heldTo(data.scale, PDF_LIMITS.shown), mode: SCALE_MODES.includes(data.mode) ? data.mode : null,
        // how far down its page the reader is (0 its top, 1 its end); whether the file has contents, a text layer (null: not known yet)
        at: fraction(data.at), outline: data.outline === true, text: typeof data.text === "boolean" ? data.text : null,
      };
    }
    case "find": {
      if (!FIND_STATES.has(data.state) || !whole(data.total, 0, Number.MAX_SAFE_INTEGER) || !whole(data.current, 0, data.total)) return null;
      return { t: "find", state: data.state, current: data.current, total: data.total };
    }
    case "link": {
      const address = outsideAddress(data.address);
      return address ? { t: "link", address } : null;
    }
    case "key": return READER_KEYS.includes(data.key) ? { t: "key", key: data.key } : null;
    case "locked": return { t: "locked", wrong: data.wrong === true };
    case "trouble": return READER_TROUBLES.includes(data.kind) ? { t: "trouble", kind: data.kind } : null;
    default: return null;
  }
}

const themeOf = (value) => (value === "dark" ? "dark" : "light");
// A scale asked: a number in its range, or a mode's name.
const scaleOf = (value) => (SCALE_MODES.includes(value) || finite(value, PDF_LIMITS.scale) ? value : null);

/** A message the reader hears of the workbench; null for one it does not take. */
export function hostMessage(data) {
  if (!isRecord(data)) return null;
  switch (data.t) {
    case "open": {
      if (!whole(data.size, 1, Number.MAX_SAFE_INTEGER)) return null;
      const bytes = isBytes(data.bytes) && data.bytes.byteLength === data.size ? data.bytes : null;
      if (!bytes && data.bytes) return null;
      const words = Object.fromEntries(READER_WORDS.map((name) => [name, typeof data.words?.[name] === "string" ? data.words[name].slice(0, PDF_LIMITS.words) : name === "page" ? "{0}" : ""]));
      return {
        t: "open", size: data.size, bytes, theme: themeOf(data.theme),
        page: whole(data.page, 1, PDF_LIMITS.pages) ? data.page : 1, at: fraction(data.at), scale: scaleOf(data.scale) ?? "page-width", panel: panelOf(data.panel),
        words,
      };
    }
    case "range": {
      if (!whole(data.begin, 0, Number.MAX_SAFE_INTEGER)) return null;
      if (data.bytes === null) return { t: "range", begin: data.begin, bytes: null };
      return isBytes(data.bytes) ? { t: "range", begin: data.begin, bytes: data.bytes } : null;
    }
    case "goto": return whole(data.page, 1, PDF_LIMITS.pages) ? { t: "goto", page: data.page } : null;
    case "scale": return scaleOf(data.scale) === null ? null : { t: "scale", scale: data.scale };
    case "find": return typeof data.query === "string" ? { t: "find", query: data.query.slice(0, PDF_LIMITS.query), again: data.again === true, back: data.back === true } : null;
    case "find-close": return { t: "find-close" };
    case "theme": return { t: "theme", theme: themeOf(data.theme) };
    case "panel": return data.panel === null || READER_PANELS.includes(data.panel) ? { t: "panel", panel: data.panel } : null;
    // A password is the reader's own words, given whole or not at all (one cut short would be another password)
    case "password": return typeof data.password === "string" && data.password.length <= PDF_LIMITS.password ? { t: "password", password: data.password } : null;
    default: return null;
  }
}
