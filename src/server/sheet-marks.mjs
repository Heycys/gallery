import { createHash } from "node:crypto";
import { sharedFormula } from "../formats/xlsx/formula/index.mjs";
import { KIND, textOf } from "../formats/xlsx/index.mjs";

// The mark of a sheet's row (docs/folders.md "Editing a workbook"): a short hash of what stands in it, over all its columns, sent to
// the page with the row and back with an edit of it. When another program wrote the workbook meanwhile, the mark says whether the row
// at that place is still the one the page saw (./sheet-writes.mjs), so that nothing is written into another row.
//   - What a cell holds counts: its column, a value with its kind, a formula by its text (a shared formula's cell by the text it means
//     there: Excel shares formulas and stops sharing them as it saves). Not a formula's result, which another cell's edit changes,
//     nor how a cell looks.
//   - A row with nothing in it: "-", where the nearest row above that has something is, and that row's hash. A row put in or taken out
//     above moves that. (A hash may begin with "-" too, one in 64 does, but it has no ".": blankMark tells the two apart.)
//   - null: not known (a text the workbook's shared strings were not read as far as): never taken for the same.
// A row's mark says nothing of the columns to the right of what it holds: 备注 still empty in it, a column put in before 备注 leaves the row
// as it was, and what was typed under 备注 would land under the new one. The heads of a sheet tell that: of every column a short hash of
// the first cell in it that has something, whatever its row (a heading; under a merged title each column's own, for the title is the
// first column's alone; the first record's where there is no heading; far down, where a column has nothing before). Columns put in, taken
// out or moved are other heads at the same places; a heading, or a first record, given other words is one head changed in its place, and
// moves nothing (standingColumns). An edit of any other row changes none. In a list with no heading a sort, or its first record taken out, gives
// every column another head at once: there the rows that are still as the page saw them say which columns stand (columnsTold).

const SEPARATOR = "\u0001";
/** The columns whose heads are said one by one; those past them have one hash together: the same, or not known. */
export const HEADS_MOST = 1_024;
const HEAD = 4;
const NO_HEAD = ".".repeat(HEAD); // (a column with nothing in it: no hash has a ".")
const REST = "|";
const STEP = 4_096; // (what one change of a head costs: standingColumns)
const NEVER = 2 ** 28; // (more than any number of them)
/** The rows columnsTold is asked with, at most: more tell little that these do not. */
export const TOLD_ROWS = 64;

/** Whether `mark` is an empty row's. */
export const blankMark = (mark) => mark.includes(".");
// The row an empty row's mark names (the nearest above it that has something; -1: none), and that row's hash.
const underOf = (mark) => {
  const [, row, hash] = /^-(-?\d+)\.(.*)$/.exec(mark);
  return { row: Number(row), hash };
};

/** What cell `cell` of `store` holds, for a mark; null when it is not known. */
function wordsOf(store, strings, cell) {
  const { formula } = cell;
  if (formula) {
    if (formula.type === "part") return `p${formula.anchor.row},${formula.anchor.col}`;
    if (formula.type === "child") {
      const text = formula.anchor ? store.cell(formula.anchor.row, formula.anchor.col)?.formula?.text : null;
      const own = typeof text === "string" ? sharedFormula(text, formula.anchor, cell) : null;
      return own === null ? null : `=${own}`;
    }
    if (typeof formula.text !== "string") return null;
    return formula.type === "normal" || formula.type === "shared" ? `=${formula.text}` : `{${formula.ref ?? ""} ${formula.text}`; // (an array's, a data table's)
  }
  switch (cell.kind) {
    case KIND.NUMBER:
      return `n${cell.num}`;
    case KIND.BOOL:
      return `b${cell.num}`;
    case KIND.ERROR:
      return `e${cell.text}`;
    case KIND.SHARED:
      return cell.num < (strings?.count ?? 0) ? `t${textOf(strings, cell.num)}` : null;
    default:
      return `t${cell.text ?? ""}`; // (a date written as ISO text too)
  }
}

// The hash of the cells `row` of `store` has (its key: ""), or null when what one holds is not known.
function hashOf(store, strings, row) {
  const parts = [];
  let known = true;
  store.each(row, row, (cell) => {
    const words = known ? wordsOf(store, strings, cell) : null;
    if (words === null) known = false;
    else parts.push(cell.col, words);
  });
  if (!known) return null;
  return parts.length ? createHash("sha1").update(parts.join(SEPARATOR)).digest("base64url").slice(0, 16) : "";
}

/** The marks (above) of `rows` of a sheet read whole: Map(row → its mark or null). A generator that yields between two rows (./in-turns.mjs). */
export function* marksOf(store, strings, rows) {
  const marks = new Map();
  const above = new Map(); // a row with something in it → its hash
  let empty = null; // the last row with nothing in it: { row, at (the nearest above it that has something) }
  for (const row of rows) {
    let mark = hashOf(store, strings, row);
    if (mark === "") {
      const at = store.above(row, empty && empty.row <= row ? empty : null);
      empty = { row, at };
      if (at >= 0 && !above.has(at)) above.set(at, marks.get(at) ?? hashOf(store, strings, at));
      const hash = at >= 0 ? above.get(at) : "";
      mark = hash === null ? null : `-${at}.${hash}`;
    }
    marks.set(row, mark);
    yield;
  }
  return marks;
}

/**
 * Where `marks` (a Set: of rows with something in them) are in the sheet: Map(mark → its row, or -1 where more than one row has it); one no
 * row has is not in it. A generator as marksOf is.
 */
export function* rowsOfMarks(store, strings, marks) {
  const found = new Map();
  for (let row = store.above(store.extent.rows); row >= 0; row = store.above(row)) {
    const mark = hashOf(store, strings, row);
    if (mark && marks.has(mark)) found.set(mark, found.has(mark) ? -1 : row);
    yield;
  }
  return found;
}

/**
 * Where rows stand that are not, or not surely, the ones a page saw at their places, another program having written the sheet since
 * (for the conflict's card: what it says, and where 保留我的 writes). `saw` the marks the page had ({ row: mark }: of the rows it writes and of
 * those round them), `rows` the ones asked about. A row is:
 *   - where its mark is now, when one row alone has it (and the page saw one alone with it);
 *   - changed itself: between the rows round it, when those above and below it moved by the same (nothing above it: the sheet's edge;
 *     nothing below: it was the last with something in it, and is), so that a row put in beside it is never taken for it;
 *   - an empty one: as far as before under the row above it, while it is empty and that row is still the nearest; else at its own
 *     place, when that is empty: nothing of anybody's stands there.
 * { marks (the Set to look for: rowsOfMarks), place(found) → { looks (the rows whose marks tell), at(now) → Map(row → its row now, or
 * null: not known) } }: what is asked of the store in between is the caller's to do in turns.
 */
export function standingRows(saw, rows) {
  const filled = new Map(); // a row that had something in it → its hash
  const empty = new Map(); // one that had nothing → the row above it that had, or -1
  for (const [key, mark] of Object.entries(saw && typeof saw === "object" ? saw : {})) {
    if (typeof mark !== "string" || !/^\d+$/.test(key)) continue;
    if (!blankMark(mark)) filled.set(Number(key), mark);
    else if (/^-(-?\d+)\./.test(mark)) {
      const above = underOf(mark);
      empty.set(Number(key), above.row);
      if (above.hash) filled.set(above.row, above.hash);
    }
  }
  const alike = new Set();
  const marks = new Set();
  for (const mark of filled.values()) (marks.has(mark) ? alike : marks).add(mark);
  const order = [...filled.keys()].sort((a, b) => a - b);
  let edge = 0; // the rows the page saw from the sheet's first on
  while (filled.has(edge) || empty.has(edge)) edge += 1;
  return {
    marks,
    place(found) {
      const by = new Map(); // a row found by its mark → how far it moved
      for (const row of order) {
        const at = alike.has(filled.get(row)) ? undefined : found.get(filled.get(row));
        if (at !== undefined && at >= 0) by.set(row, at - row);
      }
      const known = order.filter((row) => by.has(row));
      const last = new Map([...empty].map(([row, above]) => [above, row])); // a row with an empty one under it → that one
      // Row `row`, which had something in it: { at, look } (`look`: { row, above } an empty row that must be under it for it to be so), or null.
      function filledAt(row) {
        if (by.has(row)) return { at: row + by.get(row), look: null };
        if (!filled.has(row)) return null;
        let [low, high] = [0, known.length];
        while (low < high) {
          const mid = (low + high) >> 1;
          if (known[mid] < row) low = mid + 1;
          else high = mid;
        }
        const moved = low > 0 ? by.get(known[low - 1]) : row <= edge ? 0 : null;
        if (moved === null) return null;
        if (low < known.length) return by.get(known[low]) === moved ? { at: row + moved, look: null } : null;
        const under = last.get(row);
        return under === undefined ? null : { at: row + moved, look: { row: under + moved, above: row + moved } };
      }
      const tries = new Map();
      const looks = new Set(rows);
      for (const row of rows) {
        let tried = null;
        if (empty.has(row)) {
          const above = empty.get(row);
          const to = above < 0 ? null : filledAt(above);
          if (to) tried = { at: row + to.at - above, look: { row: row + to.at - above, above: to.at } };
        } else tried = filledAt(row);
        if (tried && tried.at < 0) tried = null;
        tries.set(row, tried);
        if (tried) looks.add(tried.look?.row ?? tried.at);
      }
      return {
        looks: [...looks].sort((a, b) => a - b),
        at(now) {
          const blank = (row) => typeof now.get(row) === "string" && blankMark(now.get(row));
          return new Map(rows.map((row) => {
            const tried = tries.get(row);
            if (tried && (!tried.look || (blank(tried.look.row) && underOf(now.get(tried.look.row)).row === tried.look.above))) return [row, tried.at];
            return [row, empty.has(row) && blank(row) ? row : null];
          }));
        },
      };
    },
  };
}

/** The heads (above) of a sheet read whole, as one text; null when one of them is not known. A generator as marksOf is. */
export function* headsOf(store, strings) {
  const rows = store.tops();
  let last = rows.length;
  while (last > 0 && rows[last - 1] < 0) last -= 1;
  const said = [];
  for (let col = 0; col < last; col += 1) {
    const words = rows[col] < 0 ? "" : wordsOf(store, strings, store.cell(rows[col], col));
    if (words === null) return null;
    said.push(words === "" ? NO_HEAD : createHash("sha1").update(words).digest("base64url").slice(0, HEAD));
    if (col % 64 === 63) yield;
  }
  const past = said.splice(HEADS_MOST).join("");
  return said.join("") + (past ? `${REST}${createHash("sha1").update(past).digest("base64url").slice(0, 16)}` : "");
}

// The heads `text` says: { list (one a column, "" for none), past (whether there are more than are said one by one) }.
function headsIn(text) {
  const [own, rest = ""] = text.split(REST);
  const list = [];
  for (let at = 0; at + HEAD <= own.length; at += HEAD) list.push(own.slice(at, at + HEAD));
  return { list: list.slice(0, HEADS_MOST).map((head) => (head === NO_HEAD ? "" : head)), past: rest !== "" };
}

/**
 * What rows that are as the page saw them (`rows`: where they stand now) tell of the columns: Map(column → a number), of each column with
 * something in one of them. Such a row has every cell in the column it had it in: a column whose number no other has is where it was. Those
 * with one number hold the same in all of these rows, and could be in each other's place unseen; so could those with none. A generator as
 * marksOf is.
 */
export function* columnsTold(store, strings, rows) {
  const told = new Map();
  let last = 0;
  for (const row of rows) {
    const parts = new Map(); // the number a column had and what it holds here → its number from here on
    store.each(row, row, (cell) => {
      const key = `${told.get(cell.col) ?? 0}${SEPARATOR}${wordsOf(store, strings, cell)}`;
      if (!parts.has(key)) parts.set(key, (last += 1));
      told.set(cell.col, parts.get(key));
    });
    yield;
  }
  return told;
}

const tally = (list) => list.reduce((all, each) => all.set(each, (all.get(each) ?? 0) + 1), new Map());
const within = (some, all) => [...some].every(([each, times]) => times <= (all.get(each) ?? 0));
/**
 * Where the columns `cols` of a sheet stand whose heads were `saw` as the page read it and are `now` (headsOf): Map(column → where it is now,
 * or null: taken out, or not surely known; one still in its place: itself). Of the two lists, the fewest heads given other words, columns
 * put in and columns taken out that make one of the other tell:
 *   - a column stays only where leaving it in its place is cheaper than every other way: where a column put in explains it as well, it is
 *     not known to be the one the page saw. One whose own head is another now says nothing for itself: the next one says it;
 *   - one past the last that has a head is as far from that one as it was: words put into a column with nothing in it, nor in any after
 *     it, move nothing;
 *   - one that moved is where its head is, when no other has the same; else at the one place that costs the least.
 * And what the rows that are still as they were tell (`told`: columnsTold), for heads may be a record's words, in a list with no heading: another
 * record comes to the top, and one of its words is by chance what the column beside it had.
 *   - Where some heads are gone and others new, the rows come first: a column they tell from every other stands. Where every head of the one
 *     list is in the other, the heads do: a row of 0 and 1 may be the same by chance, the columns having moved.
 *   - A place that is not the column's own is said only where both agree: the columns the rows tell from every other have the heads they had
 *     (where some are gone and others new, there are such columns), and the rows hold the same in the two. Else it is not known.
 */
export function standingColumns(saw, now, cols, told = new Map()) {
  if (typeof saw !== "string" || typeof now !== "string") return new Map(cols.map((col) => [col, null]));
  if (saw === now) return new Map(cols.map((col) => [col, col]));
  const [{ list: was, past }, { list: is }] = [headsIn(saw), headsIn(now)];
  const [n, m] = [was.length, is.length];
  const width = Math.max(n, m) + 1;
  const [heads, headsNow] = [tally(was.filter(Boolean)), tally(is.filter(Boolean))];
  const kept = within(heads, headsNow); // (none is gone)
  const headings = kept || within(headsNow, heads);
  const numberOf = (col) => told.get(col) ?? 0;
  const numbers = tally([...told.values()]);
  const alone = (col) => numbers.get(told.get(col)) === 1;
  const sure = (col) => !headings && alone(col);
  const stood = [...told.keys()].filter((col) => col < HEADS_MOST && alone(col));
  const led = (headings || stood.length > 0) && stood.every((col) => was[col] === is[col]); // (whether a column may be said to be elsewhere)
  const kinds = Array.from({ length: width }, (_, col) => (headings ? 0 : numberOf(col)));
  // (other words in another place are no better told than in their own: a little dearer)
  const turned = (i, j) => (kinds[i] !== kinds[j] ? NEVER : was[i] === (is[j] ?? "") ? 0 : i === j ? STEP : STEP + 1);
  // What it costs to make the columns before `i` those before `j`; and those from `i` on those from `j` on (blank ones at the end: nothing).
  const before = Array.from({ length: n + 1 }, () => new Uint32Array(width + 1));
  const after = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = 0; i <= n; i += 1) {
    for (let j = 0; j <= width; j += 1) {
      before[i][j] = i === 0 || j === 0 ? (i + j) * STEP : Math.min(before[i - 1][j - 1] + turned(i - 1, j - 1), before[i - 1][j] + STEP, before[i][j - 1] + STEP);
    }
  }
  for (let i = n; i >= 0; i -= 1) {
    for (let j = m; j >= 0; j -= 1) {
      if (i === n) after[i][j] = (m - j) * STEP;
      else if (j === m) after[i][j] = after[i + 1][m] + (was[i] === "" ? 0 : STEP);
      else after[i][j] = Math.min(after[i + 1][j + 1] + turned(i, j), after[i + 1][j] + STEP, after[i][j + 1] + STEP);
    }
  }
  const rest = (i, j) => after[i][Math.min(j, m)];
  const keyOf = (head, col) => `${kinds[col]}${SEPARATOR}${head}`;
  const [had, has] = [tally(was.map(keyOf)), tally(is.map(keyOf))];
  const places = new Map(is.map((head, col) => [keyOf(head, col), col]));
  const known = new Map();
  const standing = (col) => {
    if (!known.has(col)) known.set(col, stands(col));
    return known.get(col);
  };
  function stands(col) {
    const head = was[col];
    const key = keyOf(head, col);
    const only = head !== "" && had.get(key) === 1 && has.get(key) === 1 ? places.get(key) : -1;
    if (only === col || sure(col)) return col;
    const next = col + 1;
    const own = before[col];
    const stays = own[col] + turned(col, col) + rest(next, next);
    let gone = Infinity; // (taken out)
    let least = Infinity;
    let to = null; // the one place that costs the least, null where two do
    for (let j = 0; j <= width; j += 1) {
      gone = Math.min(gone, own[j] + STEP + rest(next, j));
      if (j === col || j === width) continue;
      const moved = own[j] + turned(col, j) + rest(next, j + 1);
      if (moved <= least) [least, to] = [moved, moved < least ? j : null];
    }
    const here = head === (is[col] ?? "");
    if (stays < Math.min(least, gone)) {
      if (only >= 0 && kept) return led ? only : null; // (two in each other's place with others between them: no head was given other words)
      return here || next === n || standing(next) === next ? col : null;
    }
    if (!led) return null;
    if (only >= 0) return only;
    return to !== null && head === (is[to] ?? "") && least < gone && (least < stays || !here) ? to : null;
  }
  for (let col = n - 1; col >= 0; col -= 1) standing(col); // (the last first: each may ask the next)
  const last = n > 0 ? standing(n - 1) : -1;
  function beyond(col) {
    if (sure(col)) return col;
    if (past || last === null) return null;
    if (last === n - 1 || last === m - 1) return last + col - (n - 1);
    return kept && n === m ? col : null; // (the last one is among the others now)
  }
  return new Map(cols.map((col) => {
    const at = col < n ? standing(col) : beyond(col);
    return [col, at === null || at === col || numberOf(at) === numberOf(col) ? at : null];
  }));
}
