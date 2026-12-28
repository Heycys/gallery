import { serialOfIso } from "../display.mjs";
import { COL_LAST, KIND, ROW_LAST } from "../sheet.mjs";
import { textOf } from "../strings.mjs";
import { evaluate } from "./functions.mjs";
import { parseFormula } from "./parse.mjs";
import { GROUP, UNCLEAR_WHY, createAreaSet, readsOf } from "./refs.mjs";
import { createTotalled } from "./subtotal.mjs";
import { sameResult, unknown } from "./values.mjs";

// What a change makes of a workbook's formulas (docs/folders.md "Excel workbooks", "Its formulas"): the new results Gallery is sure
// of, and the cells whose result it does not know, which are then shown as not calculated and left to Excel. A result is said only
// when every one of these holds; else the cell is unknown, and so is every formula that reads it:
//   - the formula reads only what can be told, uses only functions and cases tried in Excel (./functions.mjs), and nothing in it
//     changes by itself (NOW, RAND, or a cell that says one of them: what the file keeps of it is of another day);
//   - worked out from the values the file has now, before the change, it gives the result the file keeps, to 15 digits. A formula
//     written by this very change has none to be held to, and is worked out as it is; one the file keeps no result of is unknown;
//   - it is no array's, no data table's, stands in no circle, and is worked out before the time is over.
// A workbook that asks for its formulas to be calculated on opening, or to be calculated as they are displayed, has none said.

/** How long the results of one change are worked out (ms), and how long at a stretch before others go first. */
export const TIME_MOST = 2_000;
const SLICE = 8;
/**
 * How long one formula is worked at (ms): it is not broken off to be gone on with, so nothing else of the server moves meanwhile. A
 * SUMPRODUCT of a column of a million rows takes about 40, its cells read before (prepare).
 */
export const FORMULA_MOST = 100;
/** The steps of a formula's work (./functions.mjs spend) between two looks at the clock. */
const STEPS = 1_024;
/** The areas a formula reads that are looked at for one not worked out yet, at a stretch. */
const READS = 16;
/** What is made ready or gathered between two looks at the clock: segments, cells of an array. */
const MANY = 4_096;
const ROWS = ROW_LAST + 1;
const COLS = COL_LAST + 1;
/** The rows of a column gone over a cell at a time before the whole column is read into one array. */
const TALL = 48;
/** The cells of an area gone over, at most: a formula that reads more is not known. */
const AREA_MOST = 2_000_000;
/** The cells looked at for an empty one, at most, where an array may spill. */
const FREE_MOST = 100_000;
/** The rows of columns held so at once, both views together. */
const HELD_MOST = 6_000_000;

// A column read whole: what each row holds (`HOLDS`) and its number, or where its text is.
const HOLDS = { BLANK: 0, NUMBER: 1, FALSE: 2, TRUE: 3, OTHER: 4, UNKNOWN: 5 };

/**
 * What the change `changed` makes of workbook `book`: { values: [{ sheet, row, col, value }] (the formulas' new results: a number, a
 * text, a boolean, { error }; those that stay as the file has them are left out), unknown: [{ sheet, row, col, why }] (the cells of
 * formulas whose result is not known any more, an array's every cell), same (how many stay), depends (the workbook's formulas after
 * the change: for the next one, or left alone when the change is not written), needs (the sheets that had to be read and were not) },
 * or { refused: "many" } when the change touches more formulas than are gone over (TOUCHED_MOST): nothing is known of them.
 *   book      { date1904, fullCalc, calc, strings (the catalog's), sheets: [{ name, store (./store.mjs, or null: not read), fullCalc
 *             (its meta's), transition (its head's) }], depends (./refs.mjs openDepends) }: as it is before the change
 *   changed   [{ sheet, row, col, value (null: cleared) }] or, for a formula written, { sheet, row, col, formula (its text) }
 *   sheets    an empty sheet is put in after the last (`book` as it is before): what is not known of the formulas that count the sheets, may
 *             name it, or read what they do not say (INDIRECT)
 *   renamed   a sheet is given another name: what is not known of those that may find one by words, or named none there was
 *   pause()   a promise kept when others had their turn; now() the time; most: TIME_MOST
 */
export async function calculate({ book, changed, sheets = false, renamed = false, pause = () => new Promise((resolve) => setTimeout(resolve, 0)), now = () => performance.now(), most = TIME_MOST }) {
  let slice = now();
  const breathe = async () => {
    await pause();
    slice = now();
  };
  const run = async (search) => {
    for (;;) {
      const step = search.next();
      if (step.done) return step.value;
      if (now() - slice >= SLICE) await breathe();
    }
  };
  const meter = createMeter(now);
  const before = createView(book, { spend: meter.spend });
  const depends = book.depends.changed(changed);
  const options = { reach: (...range) => reachOf(before, ...range) };
  const seeds = changed.map(({ sheet, row, col }) => [sheet, row, col, row, col]);
  const lost = createAreaSet(); // where nothing is known any more: the answers of arrays
  const lostCells = [];
  // an array whose first cell is written over: its other cells are nobody's (such a change is refused before it comes here)
  for (const { sheet, row, col } of changed) {
    const at = book.depends.formulaAt(sheet, row, col);
    if (!at) continue;
    const { group } = book.depends.parts[at.part].index;
    if (group.kind[at.group] === GROUP.PLAIN || group.kind[at.group] === GROUP.SHARED) continue;
    const range = [sheet, row, col, group.bottom[at.group], group.right[at.group]];
    seeds.push(range);
    lost.add(...range);
    lostCells.push(range);
  }
  const found = await run(depends.touched(seeds, { ...options, sheets, renamed, written: changed.filter(({ formula }) => typeof formula === "string").map(({ sheet, row, col }) => [sheet, row, col]) }));
  if (found.many) return { refused: "many" };
  const drifting = depends.parts.some(({ index }) => index.group.flags.some((flags) => flags & 1)) ? await run(depends.drifting(options)) : null;
  for (const range of found.areas) {
    lost.add(...range);
    lostCells.push(range);
  }

  const touched = await run(createTouched(depends, found.runs, changed));
  const after = createView(book, { touched, lost, drifting: drifting?.set, spills: [...found.spills, ...(drifting?.spills ?? [])], spend: meter.spend });
  const out = { values: [], unknown: [], same: 0, depends, needs: new Set() };
  const none = book.fullCalc || book.calc?.asShown ? unknown("workbook") : null;
  const started = now();
  const work = createWork({ book, depends, before, after, touched, out, none, meter });
  let time = started;
  let over = false;
  // The clock looked at, after every formula: whether the time is over (no other one is begun then), and whether others go first now.
  const turn = () => {
    time = now();
    over ||= time - started >= most;
    return time - slice >= SLICE;
  };
  for (let at = 0; at < touched.count; at += 1) {
    work.settle(at, over);
    if ((at & 15) === 0 && turn()) await breathe();
    while (work.busy) {
      meter.begin(time, started + most);
      work.go();
      const others = turn();
      if (over) work.stop();
      if (others) await breathe();
    }
  }
  // the other cells of arrays
  await run((function* arrays() {
    const said = new Set();
    let looked = 0;
    for (const [sheet, r1, c1, r2, c2] of lostCells) {
      if (!book.sheets[sheet].store && !book.sheets[sheet].empty) before.needs.add(sheet); // (which cells it has is not known: it is read first, and this asked again)
      const last = Math.min(r2, before.rowsOf(sheet) - 1);
      for (let top = r1; top <= last; top += MANY >> 4) {
        before.each(sheet, top, c1, Math.min(last, top + (MANY >> 4) - 1), c2, (row, col) => {
          looked += 1;
          const key = (sheet * ROWS + row) * COLS + col;
          if (said.has(key) || touched.ordinal(sheet, row, col) >= 0) return; // (a touched one has said its own)
          said.add(key);
          out.unknown.push({ sheet, row, col, why: "array" });
        });
        looked += 64;
        if (looked < MANY) continue;
        looked = 0;
        yield;
      }
    }
  })());
  out.needs = [...new Set([...before.needs, ...after.needs])]; // (a formula of the change itself is worked out from what is there after it alone)
  return out;
}

// The cells a dynamic array now at `row`, `col` to `bottom`, `right` may take when it is calculated again: from its first cell right and
// down, as far as nothing else stands (in its way it would say #SPILL!). Past the sheet's cells there is nothing to say; of a sheet
// that was not read (`needs` says it) all of them.
function reachOf(view, sheet, row, col, bottom, right) {
  let used;
  try {
    used = view.used(sheet);
  } catch (thrown) {
    if (thrown?.unknown !== "unread") throw thrown;
    return [row, col, ROW_LAST, COL_LAST];
  }
  return used.rows <= row && used.cols <= col ? null : [row, col, Math.max(bottom, used.rows - 1), Math.max(right, used.cols - 1)];
}

// What one formula's work is held to: `spend` is told of it as it goes on (steps: a cell looked at, a node, a few letters of a long text),
// looks at the clock every STEPS of them, and ends the formula, not known, once it has had FORMULA_MOST or the time of all is over.
function createMeter(now) {
  let left = STEPS;
  let end = Infinity;
  return {
    begin(time, last) {
      left = STEPS;
      end = Math.min(time + FORMULA_MOST, last);
    },
    spend(steps) {
      left -= steps;
      if (left > 0) return;
      left = STEPS;
      if (now() >= end) throw unknown("time");
    },
  };
}

// ---------- the touched cells: each with a number of its own, in the order of the sheets, columns and rows ----------

const STATE = { LEFT: 0, BUSY: 1, KNOWN: 2, UNKNOWN: 3 };

// (A generator: there may be a million of them. `runs` come in that order, each part's, and what was changed is few.)
function* createTouched(depends, runs, changed) {
  const formulas = new Set();
  const written = [];
  for (const { sheet, row, col, value, formula } of changed) {
    if (typeof formula === "string") formulas.add((sheet * ROWS + row) * COLS + col);
    else written.push({ part: -1, run: 0, group: 0, sheet, col, top: row, bottom: row, base: 0, value: value ?? null });
  }
  written.sort((a, b) => a.sheet - b.sheet || a.col - b.col || a.top - b.top);
  const later = runs.findIndex(({ part }) => part > 0);
  const lists = [{ list: runs, at: 0, end: later < 0 ? runs.length : later }, { list: runs, at: later < 0 ? runs.length : later, end: runs.length }, { list: written, at: 0, end: written.length }];
  const segmentAt = ({ list, at, end }) => {
    if (at === end) return null;
    if (list === written) return written[at];
    const { part, run, top, bottom } = list[at];
    const { index } = depends.parts[part];
    const group = index.run.group[run];
    return { part, run, group, sheet: index.group.sheet[group], col: index.run.col[run], top, bottom, base: 0, value: undefined };
  };
  const heads = lists.map(segmentAt);
  const placeOf = (segment) => (segment ? (segment.sheet * COLS + segment.col) * ROWS + segment.top : Infinity);
  const places = heads.map(placeOf);
  const segments = [];
  const columns = new Map(); // sheet * COLS + col -> { from, to }: its segments
  const extents = new Map(); // sheet -> { rows, cols }: as far as they go
  let count = 0;
  for (;;) {
    const which = places[0] <= places[1] && places[0] <= places[2] ? 0 : places[1] <= places[2] ? 1 : 2;
    const segment = heads[which];
    if (!segment) break;
    lists[which].at += 1;
    heads[which] = segmentAt(lists[which]);
    places[which] = placeOf(heads[which]);
    segment.base = count;
    count += segment.bottom - segment.top + 1;
    const key = segment.sheet * COLS + segment.col;
    const column = columns.get(key);
    if (column) column.to = segments.length + 1;
    else columns.set(key, { from: segments.length, to: segments.length + 1 });
    segments.push(segment);
    const extent = extents.get(segment.sheet);
    if (!extent) extents.set(segment.sheet, { rows: segment.bottom + 1, cols: segment.col + 1 });
    else {
      extent.rows = Math.max(extent.rows, segment.bottom + 1);
      extent.cols = Math.max(extent.cols, segment.col + 1);
    }
    if (segments.length % MANY === 0) yield;
  }
  const state = new Uint8Array(count);
  const values = [];
  const next = new Uint32Array(count + 1);
  for (let at = 0; at < count; at += 1) {
    next[at] = at;
    values.push(null);
    if (at % (16 * MANY) === 0) yield;
  }
  next[count] = count;
  const from = (i) => {
    let at = i;
    while (next[at] !== at) {
      next[at] = next[next[at]];
      at = next[at];
    }
    return at;
  };
  // the first segment of a column that ends at or below `row`
  const lower = (column, row) => {
    let low = column.from;
    let high = column.to;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (segments[mid].bottom < row) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  return {
    count,
    state,
    values,
    segments,
    columns,
    extents,
    written: (sheet, row, col) => formulas.has((sheet * ROWS + row) * COLS + col),
    settled(at) {
      next[at] = at + 1;
    },
    ordinal(sheet, row, col) {
      const column = columns.get(sheet * COLS + col);
      if (!column) return -1;
      const segment = segments[lower(column, row)];
      return segment && segment.sheet === sheet && segment.col === col && segment.top <= row && segment.bottom >= row ? segment.base + row - segment.top : -1;
    },
    segmentOf(at) {
      let low = 0;
      let high = segments.length - 1;
      while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (segments[mid].base <= at) low = mid;
        else high = mid - 1;
      }
      return segments[low];
    },
    /** A touched cell of an area that is not settled yet, or -1. */
    left([sheet, r1, c1, r2, c2]) {
      const look = (column) => {
        for (let i = lower(column, r1); i < column.to && segments[i].top <= r2; i += 1) {
          const { base, top, bottom } = segments[i];
          const at = from(base + Math.max(r1, top) - top);
          if (at <= base + Math.min(r2, bottom) - top) return at;
        }
        return -1;
      };
      if (c2 - c1 < columns.size) {
        for (let col = c1; col <= c2; col += 1) {
          const column = columns.get(sheet * COLS + col);
          const at = column ? look(column) : -1;
          if (at >= 0) return at;
        }
        return -1;
      }
      for (const [key, column] of columns) {
        if (key < sheet * COLS + c1 || key > sheet * COLS + c2) continue;
        const at = look(column);
        if (at >= 0) return at;
      }
      return -1;
    },
  };
}

// ---------- the cells' values, before the change and after ----------

// The values of the workbook: as the file has them, or (with `touched`) after the change, where a cell that is not known throws.
function createView(book, { touched = null, lost = null, drifting = null, spills = [], spend }) {
  const columns = new Map();
  const looks = new Map();
  const needs = new Set();
  const texts = new Map(); // of the shared strings, those read
  let held = 0;
  const { strings } = book;
  const areas = 1 + ((spills.length + (lost?.wide ?? 0) + (drifting?.wide ?? 0)) >> 2); // the steps asking about one cell takes

  const storeOf = (sheet) => {
    const store = book.sheets[sheet]?.store;
    if (!store) {
      if (book.sheets[sheet] && !book.sheets[sheet].empty) needs.add(sheet);
      throw unknown("unread");
    }
    return store;
  };
  const shared = (at) => {
    let text = texts.get(at);
    if (text === undefined) {
      text = at < 0 || !strings || at >= strings.count ? null : textOf(strings, at);
      if (texts.size > 200_000) texts.clear();
      texts.set(at, text);
    }
    if (text === null) throw unknown("string");
    return text;
  };
  // A cell as the file has it: undefined where the file says nothing of it that can be trusted.
  const kept = (sheet, { kind, num, text, formula }, row, col) => {
    if (formula && (kind === KIND.NONE || book.sheets[sheet].fullCalc)) return undefined;
    switch (kind) {
      case KIND.NUMBER:
        return num;
      case KIND.SHARED:
        return shared(num);
      case KIND.TEXT:
        return text;
      case KIND.BOOL:
        return num === 1;
      case KIND.ERROR:
        return book.sheets[sheet].store.isRich(row, col) ? undefined : { error: text }; // a picture, a linked data type
      case KIND.ISO: {
        const serial = book.date1904 ? null : serialOfIso(text);
        return serial === null ? undefined : serial;
      }
      default:
        return undefined;
    }
  };
  const newest = (at) => {
    if (touched.state[at] !== STATE.KNOWN) throw unknown("reads");
    return touched.values[at];
  };
  const put = (column, row, value) => {
    if (value === null) column.holds[row] = HOLDS.BLANK;
    else if (value === undefined) column.holds[row] = HOLDS.UNKNOWN;
    else if (typeof value === "number") {
      column.holds[row] = HOLDS.NUMBER;
      column.numbers[row] = value;
    } else if (typeof value === "boolean") column.holds[row] = value ? HOLDS.TRUE : HOLDS.FALSE;
    else {
      column.holds[row] = HOLDS.OTHER;
      column.numbers[row] = column.others.length;
      column.others.push(value);
    }
  };
  const load = (sheet, col, own = spend) => {
    const key = sheet * COLS + col;
    const known = columns.get(key);
    if (known) return known;
    const store = storeOf(sheet);
    let { rows } = used(sheet);
    rows = Math.max(rows, 1);
    if (held + rows > HELD_MOST) {
      columns.clear();
      held = 0;
    }
    held += rows;
    const column = { rows, holds: new Uint8Array(rows), numbers: new Float64Array(rows), others: [] };
    store.column(col, (row, cell) => {
      if (cell.kind === KIND.NUMBER && !cell.formula) {
        column.holds[row] = HOLDS.NUMBER;
        column.numbers[row] = cell.num;
      } else put(column, row, kept(sheet, cell, row, col));
    });
    if (touched) {
      const own = touched.columns.get(key);
      for (let i = own?.from ?? 0; i < (own?.to ?? 0); i += 1) {
        const { base, top, bottom } = touched.segments[i];
        for (let row = top; row <= bottom; row += 1) put(column, row, touched.state[base + row - top] === STATE.KNOWN ? touched.values[base + row - top] : undefined);
      }
    }
    columns.set(key, column);
    own(rows >> 3);
    return column;
  };
  const at = (column, row) => {
    if (row >= column.rows) return null;
    switch (column.holds[row]) {
      case HOLDS.BLANK:
        return null;
      case HOLDS.NUMBER:
        return column.numbers[row];
      case HOLDS.FALSE:
        return false;
      case HOLDS.TRUE:
        return true;
      case HOLDS.OTHER:
        return column.others[column.numbers[row]];
      default:
        throw unknown("reads");
    }
  };
  const extents = new Map();
  function used(sheet) {
    let extent = extents.get(sheet);
    if (!extent) {
      extent = { ...storeOf(sheet).extent };
      const more = touched?.extents.get(sheet);
      if (more) extent = { rows: Math.max(extent.rows, more.rows), cols: Math.max(extent.cols, more.cols) };
      extents.set(sheet, extent);
    }
    return extent;
  }
  const trusted = (sheet, r1, c1, r2, c2) => {
    spend(areas);
    if (lost && !lost.empty && lost.meets(sheet, r1, c1, r2, c2)) throw unknown("array");
    if (drifting && !drifting.empty && drifting.meets(sheet, r1, c1, r2, c2)) throw unknown("volatile");
    for (const [s, top, left, bottom, right] of spills) {
      if (s === sheet && top <= r2 && bottom >= r1 && left <= c2 && right >= c1 && free(sheet, Math.max(top, r1), Math.max(left, c1), Math.min(bottom, r2), Math.min(right, c2))) throw unknown("array");
    }
  };
  // Whether an area has an empty cell: one an array may spill over, so that what it holds is not known. A cell that holds something
  // is never written over. Of a large area it is not asked.
  const free = (sheet, r1, c1, r2, c2) => {
    if ((r2 - r1 + 1) * (c2 - c1 + 1) > FREE_MOST) return true;
    const store = storeOf(sheet);
    for (let row = r1; row <= r2; row += 1) {
      for (let col = c1; col <= c2; col += 1) {
        spend(1);
        const ordinal = touched.ordinal(sheet, row, col);
        if (ordinal >= 0 ? touched.state[ordinal] === STATE.KNOWN && touched.values[ordinal] === null : !store.look(row, col)) return true;
      }
    }
    return false;
  };
  const one = (sheet, row, col) => {
    const key = sheet * COLS + col;
    const column = columns.get(key);
    if (column) return at(column, row);
    if (touched) {
      const ordinal = touched.ordinal(sheet, row, col);
      if (ordinal >= 0) return newest(ordinal);
    }
    const store = storeOf(sheet);
    const seen = (looks.get(key) ?? 0) + 1;
    looks.set(key, seen);
    if (seen * 16 > store.extent.rows + 1024) return at(load(sheet, col), row);
    const cell = store.look(row, col);
    if (!cell) return null;
    const value = kept(sheet, cell, row, col);
    if (value === undefined) throw unknown("reads");
    return value;
  };

  return {
    needs,
    used,
    read(sheet, row, col) {
      trusted(sheet, row, col, row, col);
      const value = one(sheet, row, col);
      if (typeof value === "string") spend(value.length >> 2);
      return value;
    },
    scan({ s, r1, c1, r2, c2 }, fn) {
      trusted(s, r1, c1, r2, c2);
      const extent = used(s);
      const [bottom, right] = [Math.min(r2, extent.rows - 1), Math.min(c2, extent.cols - 1)];
      if ((bottom - r1 + 1) * (right - c1 + 1) > AREA_MOST) throw unknown("large");
      const each = (value) => {
        if (typeof value === "string") spend(value.length >> 2);
        fn(value);
      };
      if (bottom - r1 < TALL) {
        for (let row = r1; row <= bottom; row += 1) {
          for (let col = c1; col <= right; col += 1) {
            spend(1);
            const value = one(s, row, col);
            if (value !== null) each(value);
          }
        }
        return;
      }
      const list = [];
      for (let col = c1; col <= right; col += 1) list.push(load(s, col));
      for (let row = r1; row <= bottom; row += 1) {
        spend(list.length);
        for (const column of list) {
          if (row >= column.rows || column.holds[row] === HOLDS.BLANK) continue;
          if (column.holds[row] === HOLDS.NUMBER) fn(column.numbers[row]);
          else each(at(column, row));
        }
      }
    },
    /**
     * A column of an area ([sheet, r1, c1, r2, c2]) that scan would read whole, read now: whether there was one. A million rows take some
     * tens of ms, so each is a step of its own, before the formula is worked out. What cannot be read is left to scan, if it comes to it.
     */
    prepare([sheet, r1, c1, r2, c2]) {
      if (!book.sheets[sheet]?.store) return false;
      const extent = used(sheet);
      const [bottom, right] = [Math.min(r2, extent.rows - 1), Math.min(c2, extent.cols - 1)];
      if (bottom - r1 < TALL || (bottom - r1 + 1) * (right - c1 + 1) > AREA_MOST) return false;
      for (let col = c1; col <= right; col += 1) {
        if (columns.has(sheet * COLS + col)) continue;
        try {
          load(sheet, col, () => {});
          return true;
        } catch (thrown) {
          if (typeof thrown?.unknown !== "string") throw thrown;
          return false;
        }
      }
      return false;
    },
    rowsOf: (sheet) => book.sheets[sheet]?.store?.extent.rows ?? 0,
    /** The cell's value the file keeps, or undefined (none, or none to be trusted). */
    stored(sheet, row, col) {
      const cell = storeOf(sheet).look(row, col);
      return cell ? kept(sheet, cell, row, col) : undefined;
    },
    /** fn(row, col) of every cell the file has in an area. */
    each(sheet, r1, c1, r2, c2, fn) {
      const store = book.sheets[sheet]?.store;
      store?.each(r1, Math.min(r2, store.extent.rows - 1), (cell) => fn(cell.row, cell.col), { most: 1, left: c1, right: c2 });
    },
    /** A touched cell settled: its value in the column read whole. */
    settle(sheet, row, col, value) {
      const column = columns.get(sheet * COLS + col);
      if (column && row < column.rows) put(column, row, value);
    },
  };
}

// ---------- the formulas, each after those it reads ----------

function createWork({ book, depends, before, after, touched, out, none, meter }) {
  const { state, values } = touched;
  const trees = new Map(); // of the formulas of several cells: part, group -> its tree
  const { spend } = meter;
  const [totalledBefore, totalledAfter] = [createTotalled(book, book.depends), createTotalled(book, depends)];
  // { at, segment, row, reads (the areas it reads), next (the first not looked at), ready (of the view it is worked out in now: the first
  // whose columns may not be read yet), tree, held (whether it has been held to the result the file keeps), old (that, found to be right) }
  const stack = [];

  const settle = (at, value, why, segment) => {
    const row = segment.top + at - segment.base;
    const { sheet, col } = segment;
    if (why) {
      state[at] = STATE.UNKNOWN;
      out.unknown.push({ sheet, row, col, why });
    } else {
      state[at] = STATE.KNOWN;
      values[at] = value;
      after.settle(sheet, row, col, value);
    }
    touched.settled(at);
  };
  const treeOf = (part, group, place) => {
    const key = `${part},${group}`;
    const known = trees.get(key);
    if (known) return known;
    const parsed = parseFormula(depends.text(part, group));
    depends.context.bind(parsed, place);
    const { index } = depends.parts[part];
    if (index.group.kind[group] === GROUP.SHARED) trees.set(key, parsed.tree);
    return parsed.tree;
  };

  const start = (at, over) => {
    const segment = touched.segmentOf(at);
    if (segment.part < 0) {
      settle(at, segment.value, null, segment);
      return;
    }
    const { index } = depends.parts[segment.part];
    const { group } = segment;
    const kind = index.group.kind[group];
    const why = none
      ? none.unknown
      : over
        ? "time"
        : kind !== GROUP.PLAIN && kind !== GROUP.SHARED
          ? "array"
          : index.group.why[group] !== 0
            ? UNCLEAR_WHY[index.group.why[group]]
            : index.group.flags[group] & 1
              ? "volatile"
              : index.group.flags[group] & 2
                ? "external"
                : book.sheets[segment.sheet].transition
                  ? "transition"
                  : null;
    if (why) {
      settle(at, null, why, segment);
      return;
    }
    const row = segment.top + at - segment.base;
    const reads = readsOf(index, segment.run, row);
    if (reads === null) {
      settle(at, null, "edge", segment);
      return;
    }
    state[at] = STATE.BUSY;
    stack.push({ at, segment, row, reads, next: 0, ready: 0, tree: null, held: touched.written(segment.sheet, row, segment.col), old: undefined });
  };

  // The formula on top of the stack a step on: what it reads first, then itself, from the values there were and from the ones there are.
  // One step is all that is done between two looks at the clock.
  const go = () => {
    const top = stack[stack.length - 1];
    while (top.next < top.reads.length) {
      const waiting = touched.left(top.reads[top.next]);
      if (waiting < 0) {
        top.next += 1;
        if (top.next % READS === 0) return;
        continue;
      }
      if (state[waiting] === STATE.BUSY) {
        stack.pop();
        settle(top.at, null, "circle", top.segment);
        return;
      }
      start(waiting, false);
      return;
    }
    const { at, segment, row, old } = top;
    const { sheet, col, part, group } = segment;
    const { index } = depends.parts[part];
    const place = { sheet, row: index.group.row[group], col: index.group.col[group] };
    try {
      const stored = top.held ? null : before.stored(sheet, row, col);
      if (stored === undefined) throw unknown("none");
      for (const view = top.held ? after : before; top.ready < top.reads.length; top.ready += 1) if (view.prepare(top.reads[top.ready])) return;
      const tree = (top.tree ??= treeOf(part, group, place));
      const cell = { sheet, row, col, down: row - place.row, over: col - place.col, within: false, date1904: book.date1904, spend };
      if (!top.held) {
        if (!sameResult(evaluate(tree, { ...cell, read: before.read, scan: before.scan, used: before.used, totalled: totalledBefore }), stored)) throw unknown("differs");
        [top.held, top.old, top.ready] = [true, stored, 0];
        return;
      }
      const value = evaluate(tree, { ...cell, read: after.read, scan: after.scan, used: after.used, totalled: totalledAfter });
      stack.pop();
      if (old !== undefined && sameResult(value, old)) {
        out.same += 1;
        settle(at, old, null, segment);
      } else {
        settle(at, value, null, segment);
        out.values.push({ sheet, row, col, value });
      }
    } catch (thrown) {
      if (typeof thrown?.unknown !== "string") throw thrown;
      stack.pop();
      settle(at, null, thrown.unknown, segment);
    }
  };

  return {
    get busy() {
      return stack.length > 0;
    },
    go,
    settle(at, over) {
      if (state[at] === STATE.LEFT) start(at, over);
    },
    /** The time is over: what was begun is not known. */
    stop() {
      while (stack.length) {
        const { at, segment } = stack.pop();
        settle(at, null, "time", segment);
      }
    },
  };
}
