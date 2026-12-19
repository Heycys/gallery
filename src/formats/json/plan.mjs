import { jsonOpUnits, takeWorked } from "../../shared/json-edits.mjs";
import { JSON_TREE_LIMIT, TEXT_EDIT_LIMIT } from "../../shared/text-tiers.mjs";
import { sizeWithUnits, textDigest, unitsProblem } from "../../shared/text-units.mjs";
import { planTextEdit } from "../text/plan.mjs";

// A .json's edits (docs/folders.md "Plain text"): the planEdit of the
// registry's json row (src/formats/registry.mjs), what the DocumentService's commit() asks before it writes an edit of the JSON
// page (src/server/folder-text.mjs, POST /__gallery/folder/text-edit). Two kinds:
//   - { base, units }: the text view's batch (MF-3's, the text surface's units of the file's own text), planned as a .txt's are
//     (../text/plan.mjs planTextEdit): a text that does not read as JSON is edited too, so that a broken file is mended here;
//   - { base, tree }: one edit of the tree view (src/shared/json-edits.mjs: a value, a key, an entry put in or taken out), planned
//     on the file as it is now under its lock: `base` the hash of the text the page made it on, which must be the file's (else
//     "changed": someone else wrote it since, nothing written); the text read again as JSON, the keys on the way and the value
//     replaced held to what the page saw (else "changed"), a key put in or renamed not one the object has ("duplicate-key") and
//     not empty ("empty-key"); the units of it worked out here, on the text itself (jsonOpUnits: the separators and indentation
//     the file writes, nothing else touched), and checked: the text they make read again is the tree with the edit done (else
//     "check"), they are units of the text (unitsProblem: "units") and it is no larger than a file Gallery edits ("large"). A
//     tree edits a file up to JSON_TREE_LIMIT (10 MB: "large" past it, src/shared/text-tiers.mjs; its text view edits it up to
//     20 MB). The units the text edit route worked out on the same bytes (json-edits.mjs keepWorked, by their hash, checked
//     here first) are taken as they are, never worked out twice (the size tiers of 2026-12-12).
// A refusal is a conflict of its reason, nothing written (commit() answers it: { ok, wrote: false, conflicts: [{ reason }] }).

const refused = (reason) => ({ refused: [{ reason }] });

/**
 * The plan of operations `operations` ({ base, units } or { base, tree }: above) on the text of a .json `view` (the adapter's
 * read: { text }, or { size } alone past its read limit), of format `format` (the row's id, which the plan carries): a units plan,
 * or { refused: [{ reason }] }.
 */
export async function planJsonEdit(ctx, operations, { format = "json" } = {}) {
  if (!operations || typeof operations !== "object" || operations.tree === undefined) return planTextEdit(ctx, operations, { format });
  const text = ctx?.view?.text;
  if (typeof text !== "string") return refused("large");
  const { base, tree: op } = operations;
  if (typeof base !== "string" || !/^[a-f0-9]{16}$/.test(base) || !op || typeof op !== "object") return refused("body");
  const size = Number.isInteger(ctx?.source?.size) ? ctx.source.size : null;
  if ((size ?? 0) > JSON_TREE_LIMIT) return refused("large");
  if (base !== (await textDigest(text))) return refused("changed");
  const kept = takeWorked(base, op);
  const made = kept ? { edits: kept } : jsonOpUnits(text, op);
  if (made.refused) return refused(made.refused);
  if (made.same || !made.edits.length) return { kind: "units", base, edits: [], format };
  if (unitsProblem(text, made.edits)) return refused("units");
  if (sizeWithUnits(text, made.edits, size) > TEXT_EDIT_LIMIT) return refused("large");
  return { kind: "units", base, edits: made.edits, format };
}
