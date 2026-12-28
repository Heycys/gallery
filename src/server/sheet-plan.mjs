// The one plan that writes an Excel workbook (docs/folders.md "Excel workbooks", "Editing a workbook"): the pieces an edit of its cells
// (or an undo of one) was worked out to, played into the file by ./document-writes.mjs rewriteFile. The DocumentService lets a file of
// bytes be written by nothing else, and knows such a plan by its having been made here (isSheetPlan): what a request, a restore or
// another module says of its own plan ({ format: "xlsx" }) opens nothing.
const PLANS = new WeakSet();

/**
 * A rewrite (src/core/formats.mjs EDIT_PLANS) of the workbook whose bytes have the sha256 `digest`: `pieces` and `bytes` the edit
 * job's (./sheet-worker.mjs: runs of the old file copied or left out, new bytes between them), `expect` { size, mtimeMs } the file they
 * were worked out from; `written(made)` told once it is renamed (rewriteFile's answer).
 */
export function sheetPlan({ pieces, bytes, digest, expect, written }) {
  const plan = Object.freeze({
    kind: "rewrite",
    format: "xlsx",
    expect: Object.freeze({ size: expect.size, mtimeMs: expect.mtimeMs, digest }),
    async edit({ copy, skip, put }) {
      for (const piece of pieces) {
        if (piece.at !== undefined) await put(bytes.subarray(piece.at, piece.at + piece.length));
        else await (piece.copy ? copy : skip)(piece.from, piece.to);
      }
    },
    written,
  });
  PLANS.add(plan);
  return plan;
}

/** What puts the old file back, byte for byte, over the one made of `pieces` (above): { pieces, bytes }. `read(from, to)`: the old file's. */
export async function turnedPieces(pieces, read) {
  const out = [];
  const back = [];
  let at = 0; // in the file made of them
  let length = 0;
  for (const piece of pieces) {
    if (piece.at === undefined && !piece.copy) {
      const bytes = await read(piece.from, piece.to);
      out.push({ at: length, length: bytes.length });
      back.push(bytes);
      length += bytes.length;
      continue;
    }
    const to = at + (piece.length ?? piece.to - piece.from);
    out.push({ from: at, to, copy: piece.copy === true });
    at = to;
  }
  return { pieces: out, bytes: Buffer.concat(back) };
}

/** The bytes a file made of `pieces` (above) has. */
export const madeSize = (pieces) => pieces.reduce((sum, { at, length, copy, from, to }) => sum + (at !== undefined ? length : copy ? to - from : 0), 0);

/** Whether `plan` was made here (for a file of format `format`, when it is given). */
export const isSheetPlan = (plan, format = "xlsx") => PLANS.has(plan) && plan.format === format;
