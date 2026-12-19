import { createHash } from "node:crypto";
import { TEXT_CONVERT_LIMIT, TEXT_LINE_LIMIT } from "../shared/text-tiers.mjs";
import { unitsProblem, withUnits } from "../shared/text-units.mjs";

// A data file's raw lines edited in its 原文 view (B4 of the workbench plan; docs/folders.md "Editing the raw lines"): the text page's
// batch (src/editor/page/text-view/saving.mjs: `base`, the hash of the bytes its units are of; `units`, its changes of that text) put
// into the file's bytes as they are now, the new bytes the file is rewritten with whole (./folder-data.mjs rawEdit: the
// DocumentService's `rewrite` plan, its digest the bytes read here). What the reader typed is the file: its delimiters, quotes, line
// endings and byte order mark as they are in the text, never formatted, never checked as CSV or JSON (a line that does not read is
// written all the same: the table says so, ./folder-data-raw.mjs `bad`). Pure (no file, no clock), but for rawSourceEditor, the writer
// the source-edit route asks (./folder-source.mjs `editors`), which reads and writes through what it is given.

/** The size a data file's raw lines edit up to, before and after the edit (the plan's Q12: TEXT_CONVERT_LIMIT, 2 MB). */
export const RAW_EDIT_MOST = TEXT_CONVERT_LIMIT;
const REQUEST = /^[\w-]{8,64}$/;
const BASE = /^[0-9a-f]{16}$/;
const UNITS_MOST = 200_000;

/** The hash the text page names a file's bytes by (its `sse`, a batch's `base`): their sha256's first 16 hex. */
export const rawHash = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/**
 * A raw edit's body checked: { request, base, units }, or null (refused: `body`). `request` may be left out (the source-edit route's
 * writer, rawSourceEditor: the route keeps the receipt of the page's request itself); given, it is an id of 8 to 64 characters.
 */
export function rawEditBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { request = null, base, units } = body;
  if (request !== null && (typeof request !== "string" || !REQUEST.test(request))) return null;
  if (typeof base !== "string" || !BASE.test(base)) return null;
  if (!Array.isArray(units) || units.length === 0 || units.length > UNITS_MOST) return null;
  return { request, base, units };
}

// The longest line of `text` in UTF-8 bytes, its ending not counted (as ./folder-text.mjs longestLine counts it: a line past
// TEXT_LINE_LIMIT edits on no text page, its whyOf's "long-line").
function longest(text) {
  let most = 0;
  let bytes = 0;
  for (let at = 0; at <= text.length; at++) {
    const code = at < text.length ? text.charCodeAt(at) : 10;
    if (code === 10 || code === 13) {
      if (bytes > most) most = bytes;
      bytes = 0;
    } else bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code >= 0xd800 && code <= 0xdfff ? 2 : 3;
  }
  return most;
}

/**
 * Bytes `bytes` (a data file's, whole) with batch `batch` ({ base, units }: rawEditBody's) put in: { ok: true, bytes (the new file),
 * text (its text: a byte order mark U+FEFF at 0), hash (theirs), same (nothing changed), long (a line past TEXT_LINE_LIMIT: the page then shows it read only) }, or { ok: false,
 * reason }: `changed` (the bytes are not the ones the units are of: the page's conflict, or its append put under them), `format`
 * (not UTF-8, or holding U+0000: the 原文 view shows such a file read only), `units` (the units are no edit of the text:
 * shared/text-units.mjs unitsProblem, or they put U+0000 in), `raw-large` (the new file past `most`).
 */
export function rawEdited(bytes, { base, units }, { most = RAW_EDIT_MOST } = {}) {
  if (rawHash(bytes) !== base) return { ok: false, reason: "changed" };
  let text;
  try {
    // (Its byte order mark kept as U+FEFF at 0, as the page's text holds it: a unit never touches it.)
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { ok: false, reason: "format" };
  }
  if (text.includes("\u0000")) return { ok: false, reason: "format" };
  const problem = unitsProblem(text, units);
  if (problem) return { ok: false, reason: "units", message: problem };
  const after = withUnits(text, units);
  if (after.includes("\u0000")) return { ok: false, reason: "units", message: "the units put U+0000 in" };
  const out = Buffer.from(after, "utf8");
  if (out.length > most) return { ok: false, reason: "raw-large", most };
  return { ok: true, bytes: out, text: after, hash: rawHash(out), same: out.equals(bytes), long: longest(after) > TEXT_LINE_LIMIT };
}

/**
 * The writer of a CSV's or a JSONL's 原文 view (B4; the source-edit route's `editors.csv`, `editors.jsonl`, ./folder-source.mjs: the
 * route holds the file's queue, checks the request, the base against the bytes it read, and keeps the page's receipt; B3 made it, a
 * Markdown's source its first writer, ./markdown-source-edit.mjs). `heldOf(docId)` why the file is shown and never written by where
 * it is (A3: "vcs", "unknown"), `dialectOf(docId)` why its raw lines do not edit though its text is UTF-8 (./folder-data.mjs
 * rawEditable: "encoding" for a CSV its dialect reads as another, "missing"), `edit(docId, batch)` the runtime's write of a batch
 * (editData of "rawEdit": its versions before and after kept, its table pages told; ./folder-data.mjs rawEdit, in the data file's own
 * queue, a table's edits in it too: the route's queue taken first, then this one, every time, so neither waits for the other).
 * Returns { limit, why(docId, read), write(docId, { base, units }) }:
 *   - why: null where the raw lines edit, else why not, of the runtime's read (`read`: { text, problem, bytes, stat }): "raw-large"
 *     (past RAW_EDIT_MOST), "encoding" (not UTF-8), "vcs" or "unknown" (heldOf), "read" (not read whole, its dialect not read),
 *     "binary" (U+0000), "link" (a file of more than one name: never written), "long-line" (a line past TEXT_LINE_LIMIT, as the text
 *     page cuts it), "raw-encoding" (dialectOf's "encoding");
 *   - write: { ok: true, wrote, text (the file's text now when written), notes? } or { ok: false, reason } (rawEdit's: "changed",
 *     "format", "units", "raw-large", "held" (an append a moment ago: the page waits it out), "busy", "locked", "readonly", "missing").
 *     The page's request id is never handed on: the route's receipt and the data file's would be one (the mount's, by the file and
 *     the id) of two digests, a request sent again between the two refused as "request".
 */
export function rawSourceEditor({ heldOf = () => null, dialectOf = async () => null, edit, limit = RAW_EDIT_MOST }) {
  return {
    limit,
    async why(docId, read) {
      if (!read) return "missing";
      if (read.problem === "large" || read.stat.size > limit) return "raw-large";
      if (read.problem) return read.problem;
      const held = heldOf(docId);
      if (held) return held;
      if (!read.bytes || typeof read.text !== "string") return "read";
      if (read.text.includes("\u0000")) return "binary";
      if ((read.stat.nlink ?? 1) > 1) return "link";
      if (longest(read.text) > TEXT_LINE_LIMIT) return "long-line";
      const cannot = await Promise.resolve(dialectOf(docId)).catch(() => "missing");
      return cannot === "encoding" ? "raw-encoding" : cannot ? "read" : null;
    },
    async write(docId, { base, units }) {
      const [, answer] = await edit(docId, { base, units });
      if (!answer?.ok) return { ok: false, reason: answer?.reason ?? "write" };
      if (answer.same || !answer.wrote) return { ok: true, wrote: false };
      return { ok: true, wrote: true, text: answer.text, ...(answer.notes?.length ? { notes: answer.notes } : {}) };
    },
  };
}
