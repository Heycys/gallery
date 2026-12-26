// In the place of src/server/search-base.mjs, whose database is Node's SQLite: a folder's words kept in memory. What is found is
// findIn's all the same (src/shared/search.mjs); only the index that picks the rows is left out, the folders here being small.
import { findIn, tidyQuery } from "../../shared/search.mjs";

export const BASE_VERSION = 4;
export const PLAIN_VERSION = 1004;
export const hasIndex = () => false;
export const isFull = () => false;
export const isBroken = () => false;
export function removeBase() {}
export function openSearchBase(file) {
  const docs = new Map(); // row -> { row, path, id, format, size, mtime, title, chips, chars, why, lines, low }
  let last = 0;
  const base = {
    file, writing: false,
    get last() { return last; },
    docs: () => [...docs.values()].map(({ lines, low, ...doc }) => doc)[Symbol.iterator](),
    put(doc, lines, known = null) {
      const text = lines.join("\n");
      const before = known?.row ?? [...docs.values()].find(({ path }) => path === doc.path)?.row;
      if (before) docs.delete(before);
      const row = ++last;
      docs.set(row, { row, path: doc.path, id: doc.id ?? null, format: doc.format, size: doc.size, mtime: doc.mtime, title: doc.title, chips: doc.chips ? 1 : 0, chars: text.length, why: doc.why ?? null, lines, low: text.toLowerCase() });
      return { row, chars: text.length };
    },
    name(row, id) { const doc = docs.get(row); if (doc) doc.id = id ?? null; },
    drop(known) { docs.delete(known.row); },
    commit() {}, rollback() {},
    holding(words, { after = 0, most = Number.MAX_SAFE_INTEGER } = {}) {
      const asked = tidyQuery(words).toLowerCase();
      return asked ? [...docs.values()].filter(({ row, low }) => row > after && low.includes(asked)).map(({ row }) => row).slice(0, most) : [];
    },
    lines: (row) => docs.get(row)?.lines ?? [],
    find: (row, words, most = 3) => findIn(base.lines(row), words, { most }),
    busy() {}, giveBack() {}, close() {},
  };
  return base;
}
