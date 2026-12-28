import { createTextPool, textOf } from "../strings.mjs";
import { undoSplices } from "./splices.mjs";

// A change and a patch as they cross to a worker, and as an undo is kept (docs/folders.md "Editing a workbook"): plain runs of bytes
// and numbers, and no object a cell of the hundreds of thousands of formulas a change may touch. Pure.
//   packPatch(patch)      { changed (Map: name → splices: ./splices.mjs), added, removed } of ./index.mjs, its bytes nobody else's;
//                         packedBytes what one holds, packedBuffers what of it may be handed over
//   turnedPatch(patch, bytesOf)   the patch that undoes `patch` ("undo" made "redo" and back): bytesOf(name) a part it takes away
//   createResults()       formulas' results in columns: add(row, col, result), done() → { rows, cols, kinds, numbers, texts, broken };
//                         resultAt(results, at) the way back

export const packPatch = ({ changed, added, removed }) => ({ changed, added: added.map(({ name, bytes }) => ({ name, bytes: new Uint8Array(bytes) })), removed: [...removed] });
/** The bytes a packed patch holds. */
export function packedBytes({ changed, added }) {
  let sum = 0;
  for (const { places, bytes } of changed.values()) sum += places.byteLength + bytes.byteLength;
  for (const { bytes } of added) sum += bytes.byteLength;
  return sum;
}
export const packedBuffers = ({ changed, added }) => [...[...changed.values()].flatMap(({ places, bytes }) => [places.buffer, bytes.buffer]), ...added.map(({ bytes }) => bytes.buffer)];

/** The patch that undoes `patch`, of the file `patch` makes; `bytesOf(name)` (or a promise of it): a part it takes away, whole. */
export async function turnedPatch({ changed, added, removed }, bytesOf) {
  const back = [];
  for (const name of removed) back.push({ name, bytes: await bytesOf(name) });
  return { changed: new Map([...changed].map(([name, splices]) => [name, undoSplices(splices)])), added: back, removed: added.map(({ name }) => name) };
}

const RESULTS = ["none", "number", "bool", "text", "error"];
const grown = (list, length) => {
  const out = new list.constructor(length);
  out.set(list);
  return out;
};

/** Results of formulas in columns (above). */
export function createResults() {
  let [rows, cols, kinds, numbers] = [new Uint32Array(64), new Uint16Array(64), new Uint8Array(64), new Float64Array(64)];
  const pool = createTextPool(16);
  const broken = []; // the texts with half a character in them, which UTF-8 has no writing for
  let length = 0;
  return {
    add(row, col, result) {
      if (length === rows.length) [rows, cols, kinds, numbers] = [rows, cols, kinds, numbers].map((list) => grown(list, length * 2));
      rows[length] = row;
      cols[length] = col;
      kinds[length] = RESULTS.indexOf(result?.kind ?? "none");
      if (result) numbers[length] = typeof result.value !== "string" ? Number(result.value) : result.value.isWellFormed() ? pool.add(result.value) : -broken.push(result.value);
      length += 1;
    },
    done: () => ({ rows: rows.slice(0, length), cols: cols.slice(0, length), kinds: kinds.slice(0, length), numbers: numbers.slice(0, length), texts: pool.done(), broken }),
  };
}

/** Whether `results` (createResults) has one at `at`. */
export const hasResult = ({ kinds }, at) => kinds[at] !== 0;
/** The result at `at` of `results` (createResults): { kind, value }, or null for none. */
export function resultAt({ kinds, numbers, texts, broken }, at) {
  const kind = RESULTS[kinds[at]];
  const number = numbers[at];
  switch (kind) {
    case "none":
      return null;
    case "number":
      return { kind, value: number };
    case "bool":
      return { kind, value: number === 1 };
    default:
      return { kind, value: number < 0 ? broken[-1 - number] : textOf(texts, number) };
  }
}
