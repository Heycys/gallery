import { TEXT_EDIT_LIMIT } from "../../shared/text-tiers.mjs";
import { sizeWithUnits, textDigest, unitsProblem } from "../../shared/text-units.mjs";

// A plain text file's edits (docs/folders.md "Plain text"): the planEdit
// of the registry's text row (src/formats/registry.mjs), what the DocumentService's commit() asks before it writes the text
// surface's batch (src/server/folder-text.mjs, POST /__gallery/folder/text-edit). The page sends units of the file's own text
// (src/shared/text-units.mjs unitsOfChanges: places of its strict text, a byte-order mark at 0, each line's ending as the file
// has it) and the hash of the text they are of (`base`, the first 16 hex of its SHA-256: its version's source "h:<base>"). They
// are planned as they are, a units plan the core writes byte for byte, once they hold:
//   - the text they are of is the file's now (else "changed": someone else wrote it since the page read it, a conflict, nothing
//     written; the core holds the write to the same base again under the lock);
//   - they are units of it (unitsProblem: in order and inside it, never inside a character beyond the BMP, never the byte-order
//     mark, never a CR and an LF set side by side across an edge: "units", nothing written);
//   - the text they make is no larger than a file Gallery edits (TEXT_EDIT_LIMIT: "large", nothing written);
//   - the text they are of holds no U+0000 (a UTF-16 file with no byte-order mark reads as strict UTF-8 with a NUL after each
//     ASCII character: a byte put in would shift every code unit after it; "format", nothing written: the review of MF-3, its
//     sixth; its page shows it read only, why "binary", src/server/folder-text.mjs).
// Pure but for the hash (WebCrypto's, as the page's).

/** The refusal of a plan: what commit() answers as a conflict of that reason, nothing written. */
const refused = (reason) => ({ refused: [{ reason }] });

/**
 * The plan of operations `operations` ({ base, units }) on the text of a plain text file `view` (the adapter's read: { text },
 * or { size } alone for one past its read limit), of format `format` (its row's id, which the plan carries: the write port lets a
 * plain text file's plan through for that format alone): a units plan, or { refused: [{ reason }] } (above).
 */
export async function planTextEdit({ view, source = null }, operations, { format = "text" } = {}) {
  const text = view?.text;
  if (typeof text !== "string") return refused("large");
  const { base, units } = operations ?? {};
  if (typeof base !== "string" || !/^[a-f0-9]{16}$/.test(base) || !Array.isArray(units)) return refused("units");
  if (base !== (await textDigest(text))) return refused("changed");
  if (text.includes("\u0000")) return refused("format");
  const edits = units.map((unit) => ({ start: unit?.start, end: unit?.end, text: unit?.text }));
  if (unitsProblem(text, edits)) return refused("units");
  // Its size worked out from the file's and what the units take out and put in (never the whole text built and encoded again).
  if (sizeWithUnits(text, edits, Number.isInteger(source?.size) ? source.size : null) > TEXT_EDIT_LIMIT) return refused("large");
  return { kind: "units", base, edits, format };
}
