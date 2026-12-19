// The format contract: how a file is read, shown and edited, apart from where it is (docs/internals.md "Core contracts"). A FormatAdapter says what a file of its format is, what it can do
// (capabilities, chosen per format: no format implements what it cannot), how it is read (a view), and what an edit
// changes of it (an edit plan). It never writes: the core does (the DocumentService, ./documents/service.mjs), checking
// the plan's own fence first. A new format is one adapter and a row of the registry: nothing of the folders, the
// identities, the state store or the commit's frame changes for it (G4).
//
// The FormatAdapter (MJS with JSDoc, as the code is written; no framework):
//   id                         the format's id ("gallery-html", "markdown", "csv", "jsonl", "web-html"; "gallery-legacy",
//                              an old document, shown until the migration moves it)
//   detect?(source)            -> Detection: whether a file is of it. By its name first (the registry's extensions);
//                              a lazy look at its first 8 KB is a hint (`sure` false), opening it says for sure. A
//                              watcher's event only makes a detection stale: a sync folder's file may not be here yet
//   capabilities(ctx)          -> Capabilities (CAPABILITIES' names, true or a reason it cannot): what the pages and the
//                              commands offer of it. `ctx`: { place, size, settings } (a large file edits less)
//   read(source, options)      -> Promise<View>: what its pages show and edit ({ text, ... } a page's; a table's rows by
//                              window). A SourceHandle in, never a path: a large file is read by range or as a stream
//   planEdit?(ctx, operations) -> Promise<EditPlan | { refused: [{ block, unit, reason }] }>: what the operations change of
//                              the file, as one of EDIT_PLANS (below). `ctx`: { place, source (a SourceHandle), view (the
//                              view the operations were made on), version }
//   diff?(before, after)       -> what changed between two versions as the format tells it (the review, 历史版本); none:
//                              the core's text diff
//   export?(source, options)   -> what an export writes of it (Gallery HTML's offline file; Markdown's own file)
//   info?(place)               -> DocumentInfo: what the document says of itself, { title, description, type, icon,
//                              created, source, look, instructions }, each where it says it (null: none that reads)
//   ownLook?(place)            -> { own, instructions, reads }: its author's look (6.5), the look service's to put over
//                              the folder's default
//
// The SourceHandle: the controlled reading of a file's bytes, so that a format never needs a large file as one string.
//   size                       its bytes
//   text()                     -> Promise<string>: all of it as UTF-8, strictly (STRICT_UTF8: a byte-order mark kept as
//                              U+FEFF at its start, a byte that is no UTF-8 an error with code "ENCODING", never a
//                              replacement character): reading never changes a byte of what is written back
//   bytes(start, end)          -> Promise<Uint8Array>: a range
//   stream(start?)             -> AsyncIterable<Uint8Array>: from `start` to its end
// memorySource (below) is one of bytes in memory; src/server/document-source.mjs diskSource one of a file (1c), read by
// range through one handle, the same rule for text().
//
// The baseline a save is made against (textBaseline, 1c): the bytes as read, their strict text (the mark kept), whether
// they began with a byte-order mark, their line endings as written ("lf", "crlf", "cr", "mixed" or "none") and whether the
// last line ends, and the map between a place in the text (UTF-16 code units, an editor's) and a byte of the file
// (byteOf, indexOf): a surface's units are put back into that text, never into a text made again of a parse, so that what
// the edit did not touch stays byte for byte (a pair of a character beyond the BMP never cut). An edit surface keeps two
// batches apart (createEditBatches): the one sent and not answered yet, and what was typed since; a receipt confirms the
// batch it answers alone, the rest goes on against the new baseline. They live in src/shared/text-units.mjs since MF-3 (the
// text surface's page, src/editor/page/text-view/, uses its strict reading and its units; the browser never loads this
// folder) and are exported here again; each is held by tests/unit/document-bytes.mjs.
//
// The edit plans (EDIT_PLANS), each with its own fence, what the core holds the file to before it writes:
//   splice   byte ranges replaced: { kind, splices: [{ start, end, bytes }], expect: { size, mtimeMs, around: [{ at,
//            bytes }], live? } } — a data file's row (CSV, JSONL: src/server/folder-data.mjs cutOf, written by the
//            DocumentService: src/server/document-writes.mjs spliceFile); the file's size and time, and the bytes around
//            each cut, as read; `live`, a file another program was seen appending to a moment ago (a log): the same
//            number of bytes alone written then (a length that changes refused, "HELD"). One splice is written by the
//            branches the folder store wrote it by before 1c, unchanged: as many bytes as it replaces where they stand,
//            whatever the size (read back: "TORN" when another program cut the file meanwhile); bytes after the last of a
//            file of 64 MiB or more appended where they go; anything else copied 4 MiB at a time into a temp file
//            renamed over it. Several splices (a data file's paste, MF-14) go by the same branches: each as many bytes as
//            it replaces, all where they stand through one handle (a live file too); else copied in one pass.
//   units    text ranges replaced, unit by unit: { kind, base, edits: [{ start, end, text, unit? }] } — Markdown's put and
//            Gallery HTML's in-place write (2a); offsets of the text whose hash (the first 16 hex of its SHA-256) is `base`:
//            the text of the version the operations were made on (a CommitRequest's `version`, whose source part is
//            "h:<base>"), which the file must still be when it is written. The service holds a units plan to both: one whose
//            base is not the asked version's (an adapter that planned the offsets of the asked version on the file as it is
//            now) is a conflict, nothing written; a file changed since is not written. An adapter that merges an old version's
//            operations into the file as it is plans a whole text (its `expect` the file read), or answers `refused`
//   whole    the file's whole new text: { kind, text, expect } — today's Gallery HTML put (htmlFormat), a restore, a
//            revert; `expect` the text it replaces (writeAtomic's expect)
//   rewrite  a data file's every row read and written again (a CSV's column put in, moved or taken out, a JSONL's key
//            renamed or taken out, an option renamed: src/server/folder-data.mjs's structure ops): { kind, edit, expect:
//            { size, mtimeMs, digest? } } — `edit({ handle, size, copy, skip, put })` says the new file from the old one
//            (src/server/document-writes.mjs rewriteFile), copied into a temp file renamed over it; the file's size, time
//            and whole digest held to what the copy read right before the rename; `digest`: the sha256 the file must have
//            (a journal's step that undoes one); never on a file being appended to ("HELD"); `written({ size, digest })`
//            told once it is in
//
// The one registry (1c: src/formats/registry.mjs `formats`, built by createFormatRegistry of the rows of FORMATS, the
// same on the server and in the workbench): gallery-html, markdown, csv, jsonl and web-html (and gallery-legacy, an old
// document, read only). A row says its capabilities; who plans its edits:
//   gallery-html (src/editor/formats.mjs htmlFormat, its engine "html")   view -> read; put -> a "units" plan (2a: in
//                                          place), written by the DocumentService; what it says of itself (its title, icon,
//                                          look) its header and head, the folder runtime's reading
//   markdown (src/editor/formats.mjs markdownFormat + src/formats/markdown/, its engine "markdown")   view -> read (its
//                                          units given the shadow ids the state store keeps, `ids`); put -> planEdit
//                                          with a "units" plan (put.mjs's splices, written whole by the core: a text
//                                          of 2 MB at most); properties -> an operation of it; review "source" -> diff
//   csv, jsonl (src/formats/csv/, jsonl/, src/server/folder-data.mjs, its planner "data")   the dialect -> the version's
//                                          interpretation; the row index and windows -> read by range; edit()'s cutOf ->
//                                          a "splice" plan, written by the DocumentService instead of the folder store
//   web-html (src/formats/web-html/)       read only (capabilities edit, source: why not), history (a restore writes it
//                                          whole, through the DocumentService)

/** What a format may offer (each adapter's capabilities() says which, true or the reason it does not). */
export const CAPABILITIES = Object.freeze({
  edit: "its pages edit it (a commit writes it)",
  blocks: "the block editor (blocks, the slash menu, the handle)",
  components: "Gallery's blocks and custom blocks in its menus",
  review: "outside changes reviewed on the page (Agent 修改审阅)",
  revert: "撤回 of outside changes, the reader's commits since kept",
  history: "历史版本: recent versions kept and restored",
  export: "an offline file to hand a reader (导出)",
  annotate: "批注 on its blocks, kept in its state (a Markdown file's on its view's blocks: never a byte of the .md)",
  source: "源码模式: its text edited as text",
  info: "what it says of itself (title, icon, description) read by the format",
  look: "an author's look (gallery:look) under the reader's override",
  append: "written at its end without being read whole (a log)",
});

/** The kinds of an edit plan. */
export const EDIT_PLANS = Object.freeze(["splice", "units", "whole", "rewrite"]);

/**
 * @typedef {{ format: string | null, sure: boolean, hint?: string }} Detection
 * @typedef {{ [name in keyof typeof CAPABILITIES]?: true | string }} Capabilities
 * @typedef {{ size: number, text: () => Promise<string>, bytes: (start: number, end: number) => Promise<Uint8Array>, stream: (start?: number) => AsyncIterable<Uint8Array> }} SourceHandle
 * @typedef {{ kind: "splice", splices: { start: number, end: number, bytes: Uint8Array }[], expect: { size: number, mtimeMs: number, around: { at: number, bytes: Uint8Array }[], live?: boolean } }} SplicePlan
 * A units plan may carry `interpretation`: the format's reading of the text it was made of as its adapter says it (a FormatAdapter's
 * optional `interpretationOf(text)`, a Gallery document's "gallery-html:<version>", null for a text not of the format), which the
 * write port holds the file to (the page's version's, F2 L2; a whole plan made with none is held to its record's format).
 * @typedef {{ kind: "units", base: string, edits: { start: number, end: number, text: string, unit?: unknown }[], interpretation?: string | null }} UnitsPlan
 * @typedef {{ kind: "whole", text: string, expect: string }} WholePlan
 * @typedef {{ kind: "rewrite", edit: (io: object) => Promise<void>, expect: { size: number, mtimeMs: number, digest?: string, live?: boolean } }} RewritePlan
 * @typedef {SplicePlan | UnitsPlan | WholePlan | RewritePlan} EditPlan
 * @typedef {object} FormatAdapter
 * @property {string} id
 * @property {(source: SourceHandle) => Promise<Detection>} [detect]
 * @property {(ctx: object) => Capabilities} capabilities
 * @property {(source: SourceHandle, options?: object) => Promise<object>} read
 * @property {(ctx: object, operations: unknown) => Promise<EditPlan | { refused: object[] }>} [planEdit]
 * @property {(before: SourceHandle, after: SourceHandle) => Promise<unknown>} [diff]
 * @property {(source: SourceHandle, options?: object) => Promise<unknown>} [export]
 * @property {(place: object) => object | null} [info]
 * @property {(place: object) => { own: object | null, instructions: boolean, reads: boolean }} [ownLook]
 */

// Whether ranges [start, end) of `list` are in order and apart, each within 0..`length`.
const ordered = (list, length) => list.every(({ start, end }, index) => Number.isInteger(start) && Number.isInteger(end)
  && start >= 0 && start <= end && end <= length && (index === 0 || list[index - 1].end <= start));

/**
 * What is wrong with edit plan `plan` against a file of `length` (bytes for "splice", characters for "units"; none:
 * not checked against one): [] for a plan the core may write. Its ranges in order and apart, its fence there.
 */
export function planProblems(plan, length = Infinity) {
  if (!plan || !EDIT_PLANS.includes(plan.kind)) return ["no plan of a kind the core writes (src/core/formats.mjs EDIT_PLANS)"];
  const problems = [];
  if (plan.kind === "splice") {
    if (!Array.isArray(plan.splices) || !ordered(plan.splices, length) || !plan.splices.every(({ bytes }) => bytes instanceof Uint8Array)) problems.push("its splices are not byte ranges in order, apart, each with its bytes");
    if (!plan.expect || !Number.isFinite(plan.expect.size) || !Number.isFinite(plan.expect.mtimeMs) || !Array.isArray(plan.expect.around)) problems.push("its fence is not the file's size, time and the bytes around each cut");
  } else if (plan.kind === "rewrite") {
    if (typeof plan.edit !== "function") problems.push("it says no new file (edit)");
    if (!plan.expect || !Number.isFinite(plan.expect.size) || !Number.isFinite(plan.expect.mtimeMs)) problems.push("its fence is not the file's size and time");
  } else if (plan.kind === "units") {
    if (typeof plan.base !== "string" || !plan.base) problems.push("it names no text its ranges are of (base)");
    if (!Array.isArray(plan.edits) || !ordered(plan.edits, length) || !plan.edits.every(({ text }) => typeof text === "string")) problems.push("its edits are not text ranges in order, apart, each with its text");
  } else if (typeof plan.text !== "string" || typeof plan.expect !== "string") problems.push("it holds no whole text and the text it replaces (expect)");
  return problems;
}

/** Text `text` with a "units" or "whole" plan put in (a plan planProblems takes); a "splice" plan is bytes, the core's. */
export function applyTextPlan(text, plan) {
  if (plan.kind === "whole") return plan.text;
  if (plan.kind !== "units") throw new Error(`a ${plan.kind} plan is not put into a text (src/core/formats.mjs)`);
  let out = "";
  let at = 0;
  for (const { start, end, text: put } of plan.edits) {
    out += text.slice(at, start) + put;
    at = end;
  }
  return out + text.slice(at);
}

// The strict reading, the baseline, a units plan's bytes, what changed between two texts and an edit surface's batches live in
// src/shared/text-units.mjs (MF-3: the text surface's page needs them, and the browser never loads src/core/); exported here again.
import { STRICT_UTF8, bytesWithUnits, createEditBatches, strictText, textBaseline, unitsBetween } from "../shared/text-units.mjs";
export { STRICT_UTF8, bytesWithUnits, createEditBatches, strictText, textBaseline, unitsBetween };

/** A SourceHandle of bytes in memory (`bytes`: a Uint8Array or a string, read as UTF-8): a small file's, a test's. */
export function memorySource(bytes) {
  const held = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  return Object.freeze({
    size: held.length,
    text: async () => strictText(held),
    bytes: async (start, end) => held.slice(start, end),
    async *stream(start = 0) {
      for (let at = start; at < held.length; at += 64 * 1024) yield held.slice(at, Math.min(held.length, at + 64 * 1024));
    },
  });
}

/**
 * A FormatRegistry of `adapters` (FormatAdapter[]) and the file names each is for (`names`: { [id]: test(name) }): what a
 * place's format is found by (6.3). Pure. `byId(id)`; `forName(name)`, the adapters a file of that name may be, in
 * order (several for ".html" until it is looked at); `formatOf(name)`, the one a name alone settles, or null.
 */
export function createFormatRegistry(adapters, names) {
  const listed = Object.freeze([...adapters]);
  const forName = (name) => listed.filter((adapter) => names[adapter.id]?.(String(name ?? "")));
  return Object.freeze({
    adapters: listed,
    byId: (id) => listed.find((adapter) => adapter.id === id) ?? null,
    forName,
    formatOf: (name) => {
      const found = forName(name);
      return found.length === 1 ? found[0] : null;
    },
  });
}
