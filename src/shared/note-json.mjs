import { statusOf } from "./note-status.mjs";

// A 批注 as `gallery notes <file> --json` lists it (src/cli/notes.mjs) and an extension's GET /__gallery/documents/notes answers it
// (src/server/document-api.mjs): one table of fields, so that the two say the same. `item` is one of the folder runtime's answer of
// GET …/__gallery/edit/annotations?as=notes (src/editor/annotations.mjs notes, src/server/web-notes.mjs notes), `kind` the answer's
// (`"web"` a plain page's, `"markdown"` a Markdown file's, anything else a Gallery document's). Pure.
//   every kind      id, text, quote, created, updated; where it stands (note-status.mjs): status ("open" | "resolved") with again,
//                   reviewAt, resolvedAt where it has them (an item of a server of before, which kept none: done)
//   a Gallery document's  blocks, whole, where, place ("found", "lost", "ambiguous"), count (ambiguous: in how many places)
//   a Markdown file's     whole, where, place, count, lines (the lines of the .md it is on), stale (they may have moved)
//   a plain page's        prefix, suffix, line, column, offset, source (where its words are in the file), version, and an
//                         element's or an area's target, element, path, area, scripted, readdressed

// Where a note stands: its status (and what goes with it), or a server of before's done.
const standing = (item) => (typeof item.status === "string"
  ? { status: statusOf(item), ...(item.again ? { again: item.again } : {}), ...(item.reviewAt ? { reviewAt: item.reviewAt } : {}), ...(item.resolvedAt ? { resolvedAt: item.resolvedAt } : {}) }
  : { done: item.done === true });

/** Note `item` of an answer of kind `kind` as `gallery notes --json` lists it (above). */
export function noteJson(kind, item) {
  if (kind === "web") {
    return {
      id: item.id, text: item.text, quote: item.quote, prefix: item.prefix, suffix: item.suffix,
      ...(item.target ? { target: item.target, element: item.element, path: item.path ?? null, ...(item.area ? { area: item.area } : {}), ...(item.scripted ? { scripted: item.scripted } : {}), ...(item.readdressed ? { readdressed: true } : {}) } : {}),
      line: item.line, column: item.column, offset: item.offset, source: item.state, version: item.version, status: statusOf(item),
      ...(item.again ? { again: item.again } : {}), ...(item.reviewAt ? { reviewAt: item.reviewAt } : {}), ...(item.resolvedAt ? { resolvedAt: item.resolvedAt } : {}),
      created: item.created, updated: item.updated,
    };
  }
  const place = { place: item.state ?? "found", ...(item.state === "ambiguous" ? { count: item.count } : {}) };
  if (kind === "markdown") return { id: item.id, text: item.text, quote: item.quote, whole: item.whole, where: item.where, ...place, ...standing(item), lines: item.lines ?? null, stale: item.stale === true, created: item.created, updated: item.updated };
  return { id: item.id, text: item.text, quote: item.quote, blocks: item.blocks, whole: item.whole, where: item.where, ...place, ...standing(item), created: item.created, updated: item.updated };
}
