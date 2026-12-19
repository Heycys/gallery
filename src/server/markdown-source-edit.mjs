import { FOLDER_READ_LIMIT } from "../shared/folders.mjs";
import { linesAlike, sizeWithUnits, unitsProblem, withUnits } from "../shared/text-units.mjs";

// A Markdown's source edited (B3 of the workbench plan; docs/folders.md "A Markdown's source edited", docs/editor.md "A write of the Markdown's source"):
// the writer of the source view's edits of a Markdown document (./folder-source.mjs `editors.markdown`: its route, its checks and
// its receipts are that module's), through the edit engine that writes the document's view (src/editor/service.mjs rewriteFile,
// kind "source"), so that whatever the engine keeps of the file goes on to the text the reader wrote:
//   - the units the page sent (src/shared/text-units.mjs unitsOfChanges: places of the file's own text, its byte-order mark at 0,
//     each line's ending as the file has it) put into the file's text, which must be the text they were made of (`base`, the first
//     16 hex of the SHA-256 of its bytes: else "changed", the page's conflict card, nothing written), checked by the engine as it
//     reads the file for its write (the file held half written: waited for 3 s, then "busy", the page sending it again);
//   - its blocks' shadow ids kept where their units stand after the change (the engine's resplice, by the splices: a unit that
//     starts where one of the same type stood keeps its id; any other one, a new id), what its pages show of the file going on;
//   - its versions before and after kept, the one after the reader's of kind "source" (历史版本: 在源码视图里改的);
//   - the Agent's changes under review (待确认的修改) told of it as the reader's: the same units put onto the review's baseline
//     where every line each touches is a line the baseline holds alike, in the same order (unitsOnto); where one is not, the
//     baseline takes nothing and 撤回 is refused (src/editor/changes.mjs `untaken`), never the reader's words counted the Agent's
//     where 撤回 would take them out;
//   - refused, nothing written: units that are no edit of the text ("units": out of order, inside a pair of a character beyond the
//     BMP, the byte-order mark touched, a CR and an LF set apart), a text that would be larger than FOLDER_READ_LIMIT (2 MB:
//     "source-large", a Markdown past it is shown as its raw text, never edited).

/** A text's lines, each with its own line ending (the last none), and where each starts. */
function linesOf(text) {
  const lines = [];
  const starts = [];
  const breaks = /\r\n|\r|\n/g;
  let at = 0;
  for (let found = breaks.exec(text); found; found = breaks.exec(text)) {
    starts.push(at);
    lines.push(text.slice(at, found.index + found[0].length));
    at = found.index + found[0].length;
  }
  starts.push(at);
  lines.push(text.slice(at));
  return { lines, starts };
}
// The line (from 0) that place `offset` is on, of a text whose lines start at `starts`.
function lineAt(starts, offset) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Units `units` ([{ start, end, text }]) of text `from` put onto text `to`: each at the same place of the same lines, where every
 * line it touches is a line `to` holds alike (linesAlike: the lines the two have in common, in order) and those lines follow one
 * another there as well; null where one is not, or where what they make is no edit of `to` (unitsProblem). A unit that starts
 * where a line starts touches the line before it too, and one that ends where a line starts that line (what it puts in or takes
 * out stands between the two: never put between two others there). Pure.
 */
export function unitsOnto(from, to, units) {
  if (from === to) return units;
  const a = linesOf(from);
  const b = linesOf(to);
  const pairs = new Map(linesAlike(a.lines, b.lines).map(([line, other]) => [line, other]));
  const out = [];
  for (const unit of units) {
    let first = lineAt(a.starts, unit.start);
    if (unit.start === a.starts[first] && first > 0) first--;
    const last = lineAt(a.starts, unit.end);
    if (!pairs.has(first)) return null;
    for (let line = first + 1; line <= last; line++) if (pairs.get(line) !== pairs.get(line - 1) + 1) return null;
    if (!pairs.has(last)) return null;
    out.push({ start: b.starts[pairs.get(first)] + (unit.start - a.starts[first]), end: b.starts[pairs.get(last)] + (unit.end - a.starts[last]), text: unit.text });
  }
  return unitsProblem(to, out) ? null : out;
}

/** Units as the splices the engine keeps a file's blocks by ([{ start, end, after }]: src/editor/formats.mjs resplice). */
const splicesOf = (units) => units.map(({ start, end, text }) => ({ start, end, after: text }));

/**
 * The writer of a Markdown's source view (./folder-source.mjs `editors`): `engineOf(docId)` its edit engine, `rawOf(docId)` why the
 * file is shown as its raw text, never as a document (the runtime's markdownRaw, its full check: past 2 MB, not UTF-8, too costly to
 * read or too large to edit), `heldOf(docId)` why it is shown and never written by where it is (A3: "vcs", "unknown"), or null.
 * Returns { limit, why(docId, read), write(docId, { base, units }) }:
 *   - why: whether the source edits now (null) or why not, of the runtime's read of the file (`read`: { text, problem, bytes, stat }):
 *     "large" (past 2 MB), "encoding" (not UTF-8), "binary" (it holds U+0000), "link" (a file of more than one name: never written),
 *     "vcs" or "unknown" (heldOf), "costly" (too costly to read, too large to edit: rawOf's slow, heavy);
 *   - write: the units written over the text of hash `base`, in the file's queue (the caller holds it): { ok: true, wrote, text (the
 *     file's text now when written), notes? } or { ok: false, reason } ("changed", "busy", "missing", "units", "source-large").
 */
export function markdownSourceEditor({ engineOf, rawOf, heldOf = () => null, limit = FOLDER_READ_LIMIT }) {
  return {
    limit,
    async why(docId, read) {
      if (!read) return "missing";
      if (read.problem) return read.problem;
      if (read.stat.size > limit) return "large";
      const held = heldOf(docId);
      if (held) return held;
      if (read.text.includes("\u0000")) return "binary";
      if ((read.stat.nlink ?? 1) > 1) return "link";
      const raw = await Promise.resolve(rawOf(docId)).catch(() => null);
      if (!raw) return null;
      return raw.reason === "slow" || raw.reason === "heavy" ? "costly" : raw.reason;
    },
    async write(docId, { base, units }) {
      let refused = null;
      let made = null; // the text the units were put into, as the engine read it
      const done = await engineOf(docId).rewriteFile(docId, (current) => {
        refused = null;
        made = null;
        if (unitsProblem(current, units)) {
          refused = "units";
          return null;
        }
        if (sizeWithUnits(current, units) > limit) {
          refused = "source-large";
          return null;
        }
        made = current;
        return { file: withUnits(current, units), splices: splicesOf(units) };
      }, {
        kind: "source",
        by: "reader",
        base,
        // The review's baseline (the file as it was before the Agent's changes under review): the same units where they fit.
        review: (baseline) => {
          const onto = made === null ? null : unitsOnto(made, baseline, units);
          return onto ? { file: withUnits(baseline, onto), splices: splicesOf(onto) } : null;
        },
      });
      if (refused) return { ok: false, reason: refused };
      if (!done.ok) return { ok: false, reason: done.reason ?? "busy" };
      return { ok: true, wrote: Boolean(done.wrote), text: done.wrote ? done.after : null, ...(done.notes?.length ? { notes: done.notes } : {}) };
    },
  };
}
