import { KIND, LIMITS, createSheetReader, formulaOf, openPackage, textOf } from "../../../src/formats/xlsx/index.mjs";
import { patchBook, checkPatch, splicedBlocks } from "../../../src/formats/xlsx/patch/index.mjs";
import { sharedFormula } from "../../../src/formats/xlsx/formula/index.mjs";
import { columnOf, lettersOf } from "../../../src/formats/xlsx/sheet.mjs";
import { openSplice, packageZip, spliceZip, splicedSource } from "../../../src/transfer/zip-splice.mjs";

// A workbook in memory changed the way the product changes one on disk (src/formats/xlsx/patch, src/transfer/zip-splice.mjs), and
// read again cell by cell: what the units hold a change to (tests/unit/xlsx-patch.mjs, zip-splice.mjs).

export const sourceOf = (bytes) => ({
  size: bytes.length,
  read(position, length) {
    if (position < 0 || length < 0 || position + length > bytes.length) throw new RangeError(`read past the end: ${position} + ${length} of ${bytes.length}`);
    return bytes.subarray(position, position + length);
  },
});
/** The bytes that pieces (spliceZip) make of `bytes`; every byte of the old file is copied or left out, once and in order. */
export function played(bytes, pieces) {
  let at = 0;
  const out = [];
  for (const piece of pieces) {
    if (piece.bytes) {
      out.push(piece.bytes);
      continue;
    }
    if (piece.from !== at || piece.to <= piece.from) throw new Error(`a gap in the pieces at ${at}: ${piece.from}-${piece.to}`);
    at = piece.to;
    if (piece.copy) out.push(bytes.subarray(piece.from, piece.to));
  }
  if (at !== bytes.length) throw new Error(`the pieces end at ${at} of ${bytes.length}`);
  return Buffer.concat(out);
}
export const packageOf = (zip, { chunk } = {}) => openPackage(packageZip(zip, { chunk }), { inflated: 0, most: LIMITS.INFLATE_MOST });
export const opened = async (bytes, options) => packageOf(await openSplice(sourceOf(bytes)), options);

/** `bytes` with patch `made` ({ changed, added, removed }: patchBook's, or its undo) played into it: { bytes, pieces }. */
export async function applied(bytes, made, { chunk, check = null } = {}) {
  const zip = await openSplice(sourceOf(bytes));
  const pkg = packageOf(zip, { chunk });
  const changed = new Map([...made.changed].map(([name, splices]) => [name, splicedBlocks(pkg.blocks(name), splices)]));
  const spliced = await spliceZip(zip, { changed, added: made.added, removed: made.removed });
  if (check) await checkPatch(packageOf(await openSplice(splicedSource(zip, spliced)), { chunk }), check, made);
  const out = played(bytes, spliced.pieces);
  if (out.length !== spliced.size) throw new Error(`said ${spliced.size} bytes, made ${out.length}`);
  return { bytes: out, pieces: spliced.pieces };
}

/** `change` (patchBook) made in the workbook `bytes`, checked as the product checks it: { bytes, made, pieces }. */
export async function patched(bytes, change, options = {}) {
  const made = await patchBook(await opened(bytes, options), change);
  return { made, ...(await applied(bytes, made, { ...options, check: change })) };
}

/** The entries of a zip by name: { packed (as it lies in the file), local (its header's bytes), text() }. */
export async function entriesOf(bytes) {
  const zip = await openSplice(sourceOf(bytes));
  const { stream } = packageZip(zip);
  return new Map(zip.entries.map((entry) => [entry.name, {
    entry,
    packed: bytes.subarray(entry.data, entry.data + entry.packedSize),
    local: bytes.subarray(entry.local, entry.data),
    span: bytes.subarray(entry.local, entry.next),
    async text() {
      const blocks = [];
      for await (const block of stream(entry)) blocks.push(block);
      return Buffer.concat(blocks).toString("utf8");
    },
  }]));
}

/** "C2" → { row: 1, col: 2 }, and back. */
export const placeOf = (address) => {
  const [, letters, digits] = /^([A-Z]+)(\d+)$/.exec(address);
  return { row: Number(digits) - 1, col: columnOf(letters) };
};
export const nameOf = ({ row, col }) => `${lettersOf(col)}${row + 1}`;
export const NAMES = Object.freeze({ [KIND.NONE]: "none", [KIND.NUMBER]: "number", [KIND.TEXT]: "text", [KIND.BOOL]: "bool", [KIND.ERROR]: "error", [KIND.ISO]: "date", [KIND.SHARED]: "shared" });

/**
 * Every cell the reader finds in sheet `part`: Map of "C2" → { kind, value, style, formula (its text; the one of a shared formula's
 * cell worked out from the first), form (its type) }. `strings`: the shared strings, for a text of theirs.
 */
export async function cellsOf(bytes, part) {
  const pkg = await opened(bytes);
  const out = new Map();
  const reader = createSheetReader({
    limits: LIMITS,
    onBatch(batch) {
      for (let at = 0; at < batch.count; at += 1) {
        const place = { row: batch.row[at], col: batch.col[at] };
        const kind = batch.kind[at];
        const formula = batch.f[at] === 0 ? null : formulaOf(textOf(batch.formulas, batch.f[at] - 1));
        const own = kind === KIND.TEXT || kind === KIND.ERROR || kind === KIND.ISO;
        out.set(nameOf(place), {
          kind: NAMES[kind] ?? `kind ${kind}`,
          value: own ? textOf(batch.texts, batch.num[at]) : kind === KIND.NONE ? null : batch.num[at],
          style: batch.xf[at],
          ...(formula ? { formula: formula.type === "child" ? { of: formula.anchor, si: formula.si } : formula.text, form: formula.type === "child" ? "shared" : formula.type } : {}),
        });
      }
    },
  });
  await pkg.parse(part, reader.handler);
  const meta = reader.finish();
  for (const [name, cell] of out) {
    if (typeof cell.formula !== "object" || cell.formula === null) continue;
    const from = cell.formula.of;
    const place = placeOf(name);
    cell.formula = from ? sharedFormula(out.get(nameOf(from))?.formula ?? "?", from, place) : "an orphan";
  }
  return { cells: out, meta };
}
