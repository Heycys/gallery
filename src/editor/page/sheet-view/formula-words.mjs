import { sheetNameKey } from "../../../shared/sheet-names.mjs";
import { MAX_COLS, addressOf, lettersOf, quoteSheet } from "./map.mjs";

// A formula while it is typed (docs/folders.md "Editing a workbook", "A formula typed"), cut into what its field colours, frames and
// offers (./formula.mjs): lenient, for it is unfinished most of the time, and nothing is decided by it. Whether it is a formula, and
// what goes into the file, is the server's to say (src/server/sheet-formulas.mjs). An input method's signs, （），：“”！, count as the
// plain ones they are written as. Places in the words count from their "=".

const ROWS = 1_048_576;
const SPACE = /[\s\u3000]/;
const CELL = String.raw`\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}`;
const ADDRESS = new RegExp(String.raw`(${CELL})(?:[:\uff1a](${CELL}))?|(\$?[A-Za-z]{1,3})[:\uff1a](\$?[A-Za-z]{1,3})|(\$?[1-9]\d{0,6})[:\uff1a](\$?[1-9]\d{0,6})`, "y");
const SHEET = /(?:'((?:[^']|'')*)'|([\p{L}\p{M}\p{N}_.]+))[!\uff01]/uy;
const WORD = /[\p{L}_\\][\p{L}\p{M}\p{N}_.\\?]*/uy;
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iy;
/** What makes an address, before or after it, part of a longer word (or a function, a sheet's name). */
const GOES_ON = /[\p{L}\p{M}\p{N}_.\\$(\uff08![\uff01]/u;
const CLOSES = new Set([")", "\uff09", "%", "\uff05", "#", "}", "]"]);

export const isFormula = (words) => /^[=\uff1d][^]/.test(words) || words === "=" || words === "\uff1d";

const at = (regex, words, from) => {
  regex.lastIndex = from;
  return regex.exec(words);
};
function cellOf(text) {
  const [, letters, digits] = /^\$?([A-Za-z]*)\$?(\d*)$/.exec(text);
  const c = letters ? [...letters.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1 : null;
  const r = digits ? Number(digits) - 1 : null;
  return (c === null || c < MAX_COLS) && (r === null || r < ROWS) ? { r, c } : null;
}
// The area an address says ({ r0, c0, r1, c1 }), or null: there is no such cell.
function areaOf([, first, last, left, right, top, bottom]) {
  const [a, b] = [cellOf(first ?? left ?? top), cellOf(last ?? right ?? bottom ?? first)];
  if (!a || !b) return null;
  const [rows, cols] = [[a.r ?? 0, b.r ?? ROWS - 1], [a.c ?? 0, b.c ?? MAX_COLS - 1]];
  return { r0: Math.min(...rows), r1: Math.max(...rows), c0: Math.min(...cols), c1: Math.max(...cols) };
}
// Where a run of words opened at `from` by a quote ends (after the closing one; the end of the words where there is none).
function quoteEnd(words, from) {
  const curly = words[from] !== '"';
  for (let index = from + 1; index < words.length; index += 1) {
    if (curly ? words[index] === "\u201d" : words[index] === '"') {
      if (words[index + 1] !== words[index]) return index + 1;
      index += 1;
    }
  }
  return words.length + 1;
}
// Where a bracket opened at `from` is closed, those in it closed first; past the end where it is not.
function bracketEnd(words, from) {
  let deep = 0;
  for (let index = from; index < words.length; index += 1) {
    if (words[index] === "'") index += 1;
    else if (words[index] === "[") deep += 1;
    else if (words[index] === "]" && (deep -= 1) === 0) return index + 1;
  }
  return words.length + 1;
}

/**
 * Formula `words` as its pieces, blanks left out: { at, end, kind }: "ref" (`sheet` its name or null, `from` where the address itself
 * begins, `area`), "name", "fn" (a name with a bracket after it), "table" (`table` its name, `open`: not closed yet), "string", "number", "sign".
 */
export function piecesOf(words) {
  const out = [];
  for (let from = 1; from < words.length; ) {
    const letter = words[from];
    if (SPACE.test(letter)) {
      from += 1;
      continue;
    }
    const put = (end, kind, more = {}) => {
      out.push({ at: from, end: Math.min(end, words.length), kind, ...more, ...(end > words.length ? { open: true } : {}) });
      from = Math.min(end, words.length);
    };
    if (letter === '"' || letter === "\u201c" || letter === "\u201d") {
      put(quoteEnd(words, from), "string");
      continue;
    }
    if (letter === "[") {
      put(bracketEnd(words, from), "table", { table: "" });
      continue;
    }
    if (letter === "{") {
      const end = words.indexOf("}", from);
      put(end < 0 ? words.length + 1 : end + 1, "array");
      continue;
    }
    const sheet = at(SHEET, words, from);
    const start = from + (sheet?.[0].length ?? 0);
    const address = at(ADDRESS, words, start);
    if (address && !GOES_ON.test(words[start + address[0].length] ?? " ")) {
      const area = areaOf(address);
      if (area) {
        put(start + address[0].length, "ref", { sheet: sheet ? sheet[1]?.replace(/''/g, "'") ?? sheet[2] : null, from: start, area });
        continue;
      }
    }
    const word = at(WORD, words, start);
    if (word) {
      const end = start + word[0].length;
      const next = words[end];
      if (next === "[") put(bracketEnd(words, end), "table", { table: word[0] });
      else put(end, next === "(" || next === "\uff08" ? "fn" : "name", { from: start });
      continue;
    }
    if (sheet) {
      put(start, "name", { from: start });
      continue;
    }
    const number = at(NUMBER, words, from);
    put(from + (number?.[0].length ?? 1), number ? "number" : "sign");
  }
  return out;
}

/** Formula `words` with the sheet `from` it names called `to` (in quotes, which every name may stand in). */
export function sheetRenamedIn(words, from, to) {
  let out = words;
  for (const { at: begins, from: start, sheet } of piecesOf(words).reverse()) {
    if (sheet && sheetNameKey(sheet) === sheetNameKey(from)) out = `${out.slice(0, begins)}'${to.replace(/'/g, "''")}'!${out.slice(start)}`;
  }
  return out;
}

/** The addresses of `pieces` coloured: [{ at, end, sheet, area, tone }], the same cells the same one, `tones` of them in turn. */
export function tonesOf(pieces, tones) {
  const seen = new Map();
  return pieces.filter(({ kind }) => kind === "ref").map(({ at: begins, end, sheet, area }) => {
    const key = `${sheet?.toLowerCase() ?? ""}!${Object.values(area)}`;
    if (!seen.has(key)) seen.set(key, seen.size % tones);
    return { at: begins, end, sheet, area, tone: seen.get(key) };
  });
}

/**
 * Where a cell pressed puts its address into `words`, the selection from `start` to `end`: { at, end } (what it takes the place of), or
 * null: no cell belongs there (a formula that is complete: the press leaves it).
 */
export function roomAt(words, start, end = start) {
  if (!isFormula(words) || start < 1) return null;
  const pieces = piecesOf(words);
  if (pieces.some((piece) => (piece.at < start && piece.end > start) || (piece.at < end && piece.end > end) || (piece.open && piece.end <= start))) return null;
  const before = pieces.filter((piece) => piece.end <= start).at(-1);
  if (before && (before.kind !== "sign" || CLOSES.has(words[before.at]))) return null;
  const next = pieces.find((piece) => piece.at >= end);
  if (start === end && next?.at === end && next.kind !== "sign") return next.kind === "ref" ? { at: next.at, end: next.end } : null;
  return { at: start, end };
}

/** The word being typed at `caret`, for what may be meant by it: { at, end, word, table (its columns are meant), names (not a sheet's) }, or null. */
export function wordAt(words, caret) {
  if (!isFormula(words)) return null;
  const piece = piecesOf(words).find((each) => each.at < caret && each.end >= caret);
  if (!piece) return null;
  if (piece.kind === "table") {
    const own = words.slice(piece.at, caret);
    const [, lead, word] = /^([^]*[[@])([^[\]@]*)$/.exec(own) ?? [];
    if (lead === undefined || (!piece.open && piece.end === caret)) return null;
    const rest = /^[^[\]]*/.exec(words.slice(caret, piece.end))[0];
    return { at: piece.at + lead.length, end: caret + (piece.open ? 0 : rest.length), word, table: piece.table };
  }
  if (piece.kind !== "name" && piece.kind !== "fn" && !(piece.kind === "ref" && piece.sheet === null && /^[A-Za-z]+\d+$/.test(words.slice(piece.at, piece.end)))) return null;
  const from = piece.from ?? piece.at;
  if (caret <= from || from !== piece.at) return null; // (after a sheet's name: its cells, which are pressed)
  return { at: from, end: piece.end, word: words.slice(from, caret), fn: piece.kind === "fn", ref: piece.kind === "ref" };
}

/** Area `area` ({ r0, c0, r1, c1 }) as a formula of its own sheet says it. */
export function addressText({ r0, c0, r1, c1 }) {
  if (r0 === 0 && r1 >= ROWS - 1) return `${lettersOf(c0)}:${lettersOf(c1)}`;
  if (c0 === 0 && c1 >= MAX_COLS - 1) return `${r0 + 1}:${r1 + 1}`;
  return r0 === r1 && c0 === c1 ? addressOf(r0, c0) : `${addressOf(r0, c0)}:${addressOf(r1, c1)}`;
}

/** The address at `caret` with its $ signs gone on by one (A1, $A$1, A$1, $A1, as Excel's F4): { at, end, text }, or null: there is none. */
export function nextFixed(words, caret) {
  const piece = piecesOf(words).find((each) => each.kind === "ref" && each.at <= caret && each.end >= caret);
  if (!piece) return null;
  const turns = [["", ""], ["$", "$"], ["", "$"], ["$", ""]];
  const own = words.slice(piece.from, piece.end);
  const [, col, letters, row, digits] = /^(\$?)([A-Za-z]*)(\$?)(\d*)/.exec(own);
  const step = letters && digits ? turns[(turns.findIndex(([a, b]) => a === col && b === row) + 1) % 4] : col || row ? ["", ""] : ["$", "$"];
  const text = own.replace(/(\$?)([A-Za-z]*)(\$?)(\d*)/g, (all, _c, l, _r, d) => (l || d ? `${l ? step[0] + l : ""}${d ? step[1] + d : ""}` : all));
  return { at: piece.from, end: piece.end, text };
}

const folded = (word) => word.toLowerCase();
/**
 * What `found` (wordAt's) may mean, the likelier first: [{ kind: "fn" | "name" | "table" | "sheet" | "column", name, said (a function's, in
 * words), ours (Gallery calculates it), text (what goes in) }], `most` of them at most. `known`: { functions: [[name, ours]], names, tables, sheets },
 * `about` (Map: a function's name → what it does).
 */
export function offersOf(found, known, about, { most = 40 } = {}) {
  const word = folded(found.word);
  if (word === "true" || word === "false") return [];
  if (found.table !== undefined) {
    const columns = (found.table === "" ? known.tables.flatMap((table) => table.columns) : known.tables.find(({ name }) => folded(name) === folded(found.table))?.columns) ?? [];
    return [...new Set(columns)].filter((name) => folded(name).includes(word)).slice(0, most).map((name) => ({ kind: "column", name, text: name.replace(/['#[\]@]/g, "'$&") }));
  }
  const ranked = [];
  const put = (offer, rank) => ranked.push({ ...offer, rank });
  const rankOf = (name) => {
    const own = folded(name);
    return own === word ? 0 : own.startsWith(word) ? 1 : word.length > 1 && own.includes(word) ? 4 : null;
  };
  if (!found.ref) {
    for (const [kind, list] of [["name", known.names], ["table", known.tables.map(({ name }) => name)], ["sheet", known.sheets]]) {
      for (const name of list) {
        const rank = rankOf(name);
        if (rank !== null && !(kind === "sheet" && rank === 0 && found.fn)) put({ kind, name, text: kind === "sheet" ? `${quoteSheet(name)}!` : name }, rank === 0 ? -1 : rank + 0.5); // (one of that very name before a function's)
      }
    }
  }
  for (const [name, ours] of known.functions) {
    const said = about.get(name) ?? "";
    const own = folded(name);
    // (by what it does too, for who does not know its name: 求和 is SUM)
    const rank = own === word ? 0 : own.startsWith(word) ? (said ? 1 : 2) : said && /[^\x20-\x7e]/.test(word) && said.includes(word) ? 3 : null;
    if (rank !== null && (!found.ref || rank > 0 || own === word)) put({ kind: "fn", name, said, ours, text: found.fn ? name : `${name}(` }, rank);
  }
  return ranked.sort((a, b) => a.rank - b.rank || (a.kind === "fn" && b.kind === "fn" ? a.name.length - b.name.length || (a.name < b.name ? -1 : 1) : 0)).slice(0, most);
}
