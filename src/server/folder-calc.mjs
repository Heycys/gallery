import { fileColumn, fileValue } from "../shared/grid/query.mjs";
import { CALC_KINDS, calcKindsOf } from "./folder-table.mjs";
import { walk } from "./row-index.mjs";

// The calculation row of a CSV's or a JSONL's table (U3b of the unified tables, 2026-12-14; docs/folders.md "The
// calculation row"): what each column whose kind the reader chose (table.json's view.calc, by the column's id) counts of
// the rows that show (the page's filters and search; its sort orders nothing here), the server's own read of the file,
// never a query's: with no filter there is no query, a filter's query stops at MATCH_MOST rows, and an edit leaves a
// query's version as it was. One read a document at a time, on the server's one thread a chunk at a time (CALC_CHUNK: the
// other requests answered between two), a new one (another filter, another column) halting the one before, which goes on
// from its row when it is asked for again. Gallery's own writes move what was counted by the rows they change (the bytes
// before and after: count, filled, empty, 填写率, sum, mean and 不同值 exactly; a min, a max, a range, the earliest and the
// latest of a value no longer there counted again once the file is quiet, CALC_QUIET_MS, or when the reader asks past
// CALC_AUTO_BYTES); rows another program appended counted from where the read ended; a file read anew (another program
// wrote it, a structure change) counted again. A file past CALC_BYTES or CALC_ROWS is read when the reader asks (`go`),
// as a sort says of one so large. What a column of each kind may count is the database's (shared/grid/query.mjs calcKinds).

/** A file this large (bytes), or of more rows than CALC_ROWS, is counted when the reader asks (go), never by itself. */
export const CALC_BYTES = 512 * 1024 * 1024;
export const CALC_ROWS = 1_000_000;
/** A min, a max, a range, the earliest, the latest of a value Gallery's write took away: counted again by itself in a file this large at most, CALC_QUIET_MS after its last write. */
export const CALC_AUTO_BYTES = 64 * 1024 * 1024;
export const CALC_QUIET_MS = 1000;
/** 不同值 keeps this many values at most (and UNIQUE_BYTES of them), then says "more than". */
export const UNIQUE_MOST = 100_000;
export const UNIQUE_BYTES = 16 * 1024 * 1024;
/** The bytes of a chunk read (a query's: the server's turn given often). */
const CALC_CHUNK = 256 * 1024;
/** The reads (filters) a document keeps. */
const CALCS_MOST = 4;
/** What a value kept for 不同值 holds besides its words (a Map's entry). */
const UNIQUE_ENTRY = 64;
const RUN_BYTES = 1024;

const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- exact sums: a number's decimal digits ----------
// A number as its decimal digits and how many of them are past the point ({ m: BigInt, s }): the shortest words of a
// Number (String's), a BigInt whole. Sums kept so are exact and the same in any order (one counted out and another in is
// what a read of them all gives).
export function decimalOf(value) {
  if (typeof value === "bigint") return { m: value, s: 0 };
  const found = /^(-?)(\d+)(?:\.(\d+))?(?:e([-+]?\d+))?$/.exec(String(value));
  if (!found) return { m: 0n, s: 0 };
  const part = found[3] ?? "";
  let s = part.length - Number(found[4] ?? 0);
  let m = BigInt(`${found[1]}${found[2]}${part}`);
  if (s < 0) {
    m *= 10n ** BigInt(-s);
    s = 0;
  }
  return { m, s };
}
function addDecimal(a, b, sign = 1) {
  if (a.s === b.s) return { m: sign > 0 ? a.m + b.m : a.m - b.m, s: a.s };
  const s = Math.max(a.s, b.s);
  const x = a.s === s ? a.m : a.m * 10n ** BigInt(s - a.s);
  const y = b.s === s ? b.m : b.m * 10n ** BigInt(s - b.s);
  return { m: sign > 0 ? x + y : x - y, s };
}
const decimalNumber = (d) => Number(`${d.m}e-${d.s}`);
/** A decimal's words: 1234.5, -0.25, 12345678901234567890. */
export function decimalText(d) {
  const negative = d.m < 0n;
  let digits = (negative ? -d.m : d.m).toString();
  if (d.s > 0) {
    digits = digits.padStart(d.s + 1, "0");
    digits = `${digits.slice(0, -d.s)}.${digits.slice(-d.s)}`.replace(/\.?0+$/, "");
  }
  return `${negative && digits !== "0" ? "-" : ""}${digits}`;
}
const dayText = (day) => new Date(day * 86400000).toISOString().slice(0, 10);
// How many digits past the point a number's cell is written with (12.50: 2; 1,234.5: 1; 12, 1e3: 0), PLACES_MOST at most: a
// sum's and a range's said with as many as the column's numbers are written with at most (a column of money written as
// 12.50 sums to 1,234.50, never 1,234.5: the page's calc-foot.mjs).
const PLACES_MOST = 12;
function placesOf(words) {
  const text = String(words).trim();
  if (/e/i.test(text)) return 0;
  const found = /\.(\d+)/.exec(text);
  return found ? Math.min(PLACES_MOST, found[1].length) : 0;
}
// The most digits past the point a tally's numbers are written with now (its count of each, `places`: one counted out goes).
function placesNow(tally) {
  const counts = tally.places;
  if (!counts) return 0;
  for (let at = counts.length - 1; at > 0; at--) if (counts[at] > 0) return at;
  return 0;
}

// ---------- one column's tally ----------
// What a column's cells add up to: filled (not empty), the numbers' count, exact sum, least and most (with their words), the
// days' count, earliest and latest, and 不同值's values (each with how many cells hold it: a value counted out goes when none
// does) when it is asked for. `stale*`: the least (most, earliest, latest) counted out, the one kept a bound alone until a
// read of them all; one counted in that passes it is the true one again.
// What a tally counts by: its column's kind, its place, and what a formula column's results depend on (`extra`: its formula
// and the columns it reads, ../shared/grid/own-columns.mjs ownSig; "" for a column of the file). Another: counted anew.
const sigOf = (type, place, extra = "") => `${fileColumn({ type }).type}|${JSON.stringify(place)}|${extra}`;
function newTally(id, place, column, unique, most = { values: UNIQUE_MOST, bytes: UNIQUE_BYTES }, extra = "") {
  const ready = fileColumn({ type: column.type });
  return {
    id, place, ready, sig: sigOf(ready.type, place, extra), most,
    filled: 0, nums: 0, sum: { m: 0n, s: 0 }, places: new Array(PLACES_MOST + 1).fill(0), min: null, max: null, minWords: "", maxWords: "", staleMin: false, staleMax: false,
    days: 0, first: null, last: null, firstWords: "", lastWords: "", staleFirst: false, staleLast: false,
    unique: unique ? new Map() : null, uniqueBytes: 0, over: false, staleUnique: false,
  };
}
// 不同值's key of a value: a number by its value (1,000 and 1000 one), a day by its day, words as they are (a status's
// letter case aside, as its option is found by its name).
const uniqueKey = (value, type) => (value.number !== undefined ? `n${value.number}` : value.day !== undefined ? `d${value.day}` : type === "select" ? `w${value.words.toLowerCase()}` : `w${value.words}`);

function tallyIn(tally, words) {
  const value = fileValue(words, tally.ready);
  if (value.empty) return;
  tally.filled++;
  if (value.number !== undefined) {
    const v = value.number;
    tally.nums++;
    tally.sum = addDecimal(tally.sum, decimalOf(v));
    if (tally.places) tally.places[placesOf(words)]++;
    if (tally.min === null || v <= tally.min) [tally.min, tally.minWords, tally.staleMin] = [v, String(words).trim(), false];
    if (tally.max === null || v >= tally.max) [tally.max, tally.maxWords, tally.staleMax] = [v, String(words).trim(), false];
  } else if (value.day !== undefined) {
    const v = value.day;
    tally.days++;
    if (tally.first === null || v <= tally.first) [tally.first, tally.firstWords, tally.staleFirst] = [v, String(words).trim(), false];
    if (tally.last === null || v >= tally.last) [tally.last, tally.lastWords, tally.staleLast] = [v, String(words).trim(), false];
  }
  if (tally.unique) {
    const key = uniqueKey(value, tally.ready.type);
    const had = tally.unique.get(key);
    if (had) tally.unique.set(key, had + 1);
    else {
      const cost = UNIQUE_ENTRY + 2 * key.length;
      if (tally.unique.size >= tally.most.values || tally.uniqueBytes + cost > tally.most.bytes) {
        tally.unique = null;
        tally.uniqueBytes = 0;
        tally.over = true;
      } else {
        tally.unique.set(key, 1);
        tally.uniqueBytes += cost;
      }
    }
  }
}
function tallyOut(tally, words) {
  const value = fileValue(words, tally.ready);
  if (value.empty) return;
  tally.filled--;
  if (value.number !== undefined) {
    const v = value.number;
    tally.nums--;
    tally.sum = addDecimal(tally.sum, decimalOf(v), -1);
    if (tally.places) tally.places[placesOf(words)] = Math.max(0, tally.places[placesOf(words)] - 1);
    if (!tally.nums) [tally.min, tally.max, tally.staleMin, tally.staleMax] = [null, null, false, false];
    else {
      if (!(v > tally.min)) tally.staleMin = true;
      if (!(v < tally.max)) tally.staleMax = true;
    }
  } else if (value.day !== undefined) {
    const v = value.day;
    tally.days--;
    if (!tally.days) [tally.first, tally.last, tally.staleFirst, tally.staleLast] = [null, null, false, false];
    else {
      if (!(v > tally.first)) tally.staleFirst = true;
      if (!(v < tally.last)) tally.staleLast = true;
    }
  }
  if (tally.unique) {
    const key = uniqueKey(value, tally.ready.type);
    const had = tally.unique.get(key) ?? 0;
    if (had > 1) tally.unique.set(key, had - 1);
    else if (had === 1) {
      tally.unique.delete(key);
      tally.uniqueBytes -= UNIQUE_ENTRY + 2 * key.length;
    }
  } else if (tally.over) tally.staleUnique = true; // fewer, maybe: as many as UNIQUE_MOST again
}
// Whether what kind `kind` says of a tally waits for a read of it all (a least, a most… counted out).
const staleFor = (tally, kind) => (kind === "min" ? tally.staleMin : kind === "max" ? tally.staleMax : kind === "range" ? tally.staleMin || tally.staleMax
  : kind === "earliest" ? tally.staleFirst : kind === "latest" ? tally.staleLast : kind === "unique" ? tally.staleUnique : false);

/**
 * What kind `kind` says of a tally of `n` rows: { kind, value (a number, a day as 2026-08-28, or null for none of them),
 * exact? (a sum's and a range's decimal words), places? (the most digits past the point its numbers are written with, a
 * sum's and a range's, none for 0), words? (the cell's own words of a least, a most, the earliest, the
 * latest), over? (不同值 past UNIQUE_MOST: value UNIQUE_MOST), stale? (it waits for a read of it all) }.
 */
export function resultOf(tally, kind, n) {
  const stale = staleFor(tally, kind) ? { stale: true } : {};
  const places = placesNow(tally);
  const written = places ? { places } : {};
  switch (kind) {
    case "count": return { kind, value: n };
    case "filled": return { kind, value: tally.filled };
    case "empty": return { kind, value: n - tally.filled };
    case "pctFilled": return { kind, value: n ? tally.filled / n : null };
    case "unique": return tally.over ? { kind, value: tally.most.values, over: true, ...stale } : { kind, value: tally.unique ? tally.unique.size : null };
    case "sum": return tally.nums ? { kind, value: decimalNumber(tally.sum), exact: decimalText(tally.sum), ...written } : { kind, value: null };
    case "avg": return tally.nums ? { kind, value: decimalNumber(tally.sum) / tally.nums } : { kind, value: null };
    case "min": return tally.nums ? { kind, value: Number(tally.min), words: tally.minWords, ...stale } : { kind, value: null };
    case "max": return tally.nums ? { kind, value: Number(tally.max), words: tally.maxWords, ...stale } : { kind, value: null };
    case "range": {
      if (!tally.nums) return { kind, value: null };
      const range = addDecimal(decimalOf(tally.max), decimalOf(tally.min), -1);
      return { kind, value: decimalNumber(range), exact: decimalText(range), ...written, ...stale };
    }
    case "earliest": return tally.days ? { kind, value: dayText(tally.first), words: tally.firstWords, ...stale } : { kind, value: null };
    case "latest": return tally.days ? { kind, value: dayText(tally.last), words: tally.lastWords, ...stale } : { kind, value: null };
    default: return { kind, value: null };
  }
}

/**
 * The calculation rows of the open data files (folder-data.mjs's entries; each entry's reads kept on it, `entry.calcs`).
 * `header(entry)`: how many rows its header is (a CSV's with one: 1); `matcher(entry, spec)`: the rows of `spec` ({ filters,
 * search }): { key (what its reading depends on: its filters' columns' kinds), pass(bytes) (the row's reader, whose key(place)
 * is a column's words, or null when the row does not show) }; `total(entry)`: the rows the index counted (its data rows).
 */
export function createCalcs({ header, matcher, total, extraOf = () => "", logger = console, limits = {} }) {
  // The tests' (smaller) own.
  const { bytes: mostBytes = CALC_BYTES, rows: mostRows = CALC_ROWS, auto: autoBytes = CALC_AUTO_BYTES, quiet: quietMs = CALC_QUIET_MS, unique: uniqueMost = UNIQUE_MOST, uniqueBytes = UNIQUE_BYTES } = limits;
  const most = { values: uniqueMost, bytes: uniqueBytes };
  const runsOf = (entry) => (entry.calcs ??= new Map());
  const stop = (run) => {
    if (run) run.stopped = true;
  };

  function count(run, bytes, sign) {
    const read = run.matcher.pass(bytes);
    if (!read) return;
    run.n += sign;
    for (const tally of run.tallies.values()) (sign > 0 ? tallyIn : tallyOut)(tally, read.key(tally.place));
  }

  // A read of the file for `run`'s columns from where it stands (its row, the byte it starts at) to the end, or until it
  // is halted (a write, another read), stopped (gone), or, never asked for (go), past CALC_ROWS rows (it says so: `needs`).
  async function scan(entry, run) {
    const skip = header(entry);
    do {
      run.again = false;
      // The last row counted had no line ending (the file's end): read again as it goes on now.
      if (run.tail) {
        count(run, run.tail, -1);
        run.tail = null;
      }
      const result = await walk(entry.file, {
        offset: run.offset, row: run.row, cut: entry.cut, chunk: CALC_CHUNK,
        stopped: () => run.stopped || run.halting || run.gen !== entry.gen,
        onChunk: (pos) => {
          run.scanned = pos;
        },
        visit: (row, start, end, bytes, facts) => {
          if (row < skip) return true;
          count(run, bytes ?? Buffer.alloc(0), 1);
          if (facts.tail) run.tail = Buffer.from(bytes ?? Buffer.alloc(0));
          if (!run.go && row - skip + 1 > mostRows && !facts.tail) {
            run.needs = "rows";
            return false;
          }
          return true;
        },
      });
      if (run.stopped || run.gen !== entry.gen) return;
      run.row = result.tail ? result.row - 1 : result.row;
      run.offset = result.next;
      if (run.halting || run.needs) {
        run.scanned = result.next;
        return; // to go on from there
      }
      run.scanned = result.eof;
    } while (run.again);
    run.done = true;
  }
  function start(entry, run) {
    run.running = scan(entry, run).catch((error) => {
      logger.warn?.(`[gallery] ${entry.file}: not counted: ${error.message}`);
      run.failed = true;
      run.stopped = true;
    }).finally(() => {
      run.running = null;
    });
  }
  async function haltRun(run) {
    if (!run.running) return;
    run.halting = true;
    try {
      await run.running;
    } finally {
      run.halting = false;
    }
  }

  /**
   * What the calculation row shows of `entry`'s rows that `spec` ({ filters, search }) leaves: `wanted` [{ id, column (the
   * page's table's column: { id, type, at | key }), kind }]; `go`, the reader's ask (a file past CALC_BYTES or CALC_ROWS read,
   * a stale one counted again now); `quiet`, how long ago Gallery last wrote the file (ms). Resolves to { gen, rows (the
   * rows counted), pending (still reading), scanned (0–1), needs? ("large" | "rows": too large to read unasked; "stale": a
   * value Gallery's write took away, a file past CALC_AUTO_BYTES), quietIn? (ms: then a request counts again what is
   * stale), results: { <id>: resultOf()'s, pending? (counted so far), unfit? (a kind the column's kind has not) } }.
   */
  async function ask(entry, { spec, wanted, go = false, quiet = Infinity }) {
    const runs = runsOf(entry);
    const results = {};
    const fit = [];
    for (const want of wanted) {
      if (!CALC_KINDS.includes(want.kind) || want.kind === "none") continue;
      if (!calcKindsOf(want.column.type).includes(want.kind)) results[want.id] = { kind: want.kind, value: null, unfit: true };
      else fit.push({ ...want, place: want.place ?? (entry.format === "csv" ? want.column.at : want.column.key) });
    }
    const base = { gen: entry.gen, rows: 0, pending: false, scanned: 1, results };
    if (!fit.length) return base;
    // Rows alone, no filter, the index read whole: its count (no read of the file).
    if (fit.every((want) => want.kind === "count") && !spec.filters.length && !spec.search && entry.index.done) {
      const n = total(entry);
      for (const want of fit) results[want.id] = { kind: "count", value: n };
      return { ...base, rows: n };
    }
    const match = matcher(entry, spec);
    const key = `${JSON.stringify([spec.filters, spec.search])}|${match.key}`;
    let run = runs.get(key) ?? null;
    if (run && (run.gen !== entry.gen || (run.stopped && !run.rescan))) {
      runs.delete(key);
      stop(run);
      run = null;
    }
    const auto = entry.size <= autoBytes && quiet >= quietMs;
    const recount = go || auto;
    const lacking = fit.filter((want) => {
      const tally = run?.tallies.get(want.id);
      if (!tally || tally.sig !== sigOf(want.column.type, want.place, extraOf(entry, want.place))) return true;
      if (want.kind === "unique" && !tally.unique && !tally.over) return true;
      return run.done && staleFor(tally, want.kind) && recount;
    });
    if (!run || run.rescan || lacking.length) {
      // A read of every column it had and every one asked for (one read of the file whatever their count), the one before
      // stopped; what it showed shown (stale) until this one is done.
      const columns = new Map();
      if (run) for (const tally of run.tallies.values()) columns.set(tally.id, { place: tally.place, column: { type: tally.ready.type }, unique: Boolean(tally.unique || tally.over) });
      for (const want of fit) columns.set(want.id, { place: want.place, column: want.column, unique: want.kind === "unique" || Boolean(columns.get(want.id)?.unique) });
      const before = run ? (run.done ? new Map([...run.tallies].map(([id, tally]) => [id, { tally, n: run.n, done: true }])) : run.before) : null;
      const going = Boolean(run?.go || go);
      stop(run);
      run = {
        key, spec, gen: entry.gen, matcher: match, tallies: new Map([...columns].map(([id, each]) => [id, newTally(id, each.place, each.column, each.unique, most, extraOf(entry, each.place))])),
        n: 0, row: 0, offset: entry.bom, scanned: entry.bom, done: false, running: null, starting: false, halting: false, stopped: false, again: false,
        go: going, needs: null, tail: null, endless: false, rescan: false, before,
      };
    }
    runs.delete(key);
    runs.set(key, run);
    for (const [other, gone] of runs) {
      if (runs.size <= CALCS_MOST) break;
      runs.delete(other);
      stop(gone);
    }
    if (go) {
      run.go = true;
      if (run.needs === "rows") run.needs = null;
    }
    // (Not while Gallery writes the file: asked again, the page's next ask starts it.)
    if (!run.done && !run.running && !run.starting && !run.stopped && !entry.inWrite) {
      const tooLarge = !run.go && (entry.size > mostBytes ? "large" : entry.index.done && total(entry) > mostRows ? "rows" : null);
      if (tooLarge) run.needs = tooLarge;
      else if (run.needs !== "rows" || run.go) {
        run.needs = null;
        // One read a document at a time: another's halted (it goes on from its row when it is asked for again).
        run.starting = true;
        try {
          for (const other of runs.values()) if (other !== run && other.running) await haltRun(other);
        } finally {
          run.starting = false;
        }
        if (!run.stopped && !run.running && run.gen === entry.gen && !entry.inWrite) start(entry, run);
      }
    }
    if (run.running) await Promise.race([run.running, later(150)]);
    const answer = { ...base, rows: run.n, pending: !run.done, scanned: entry.size > entry.bom ? Math.min(1, Math.max(0, (run.scanned - entry.bom) / (entry.size - entry.bom))) : 1, ...(run.needs ? { needs: run.needs } : {}) };
    let waiting = false;
    for (const want of fit) {
      const tally = run.tallies.get(want.id);
      const kept = run.done ? null : run.before?.get(want.id);
      if (kept?.done && kept.tally.sig === tally.sig) results[want.id] = { ...resultOf(kept.tally, want.kind, kept.n), stale: true, pending: true };
      else results[want.id] = { ...resultOf(tally, want.kind, run.n), ...(run.done ? {} : { pending: true }) };
      if (run.done && results[want.id].stale) waiting = true;
    }
    if (run.done) run.before = null;
    if (waiting) {
      if (entry.size > autoBytes) answer.needs = "stale";
      else answer.quietIn = Math.max(0, quietMs - quiet);
    }
    return answer;
  }

  return {
    ask,
    /** Every read of `entry`'s halted between two rows (a write of the file comes): each goes on from its row when asked again. */
    async halt(entry) {
      for (const run of runsOf(entry).values()) await haltRun(run);
    },
    /**
     * Gallery wrote `entry`'s file (its index and queries moved already): `change` { rows: [{ row, start, delta, from, to }] }
     * (rows written where they stand, in their order: what each held and holds), { out: [bytes], in: [bytes] } (rows taken
     * out and put in: counted out and in by a read that was done, one that was not read again), or null (not known: each
     * read again).
     */
    wrote(entry, change) {
      const runs = runsOf(entry);
      const skip = header(entry);
      for (const [key, run] of runs) {
        if (run.gen !== entry.gen) {
          runs.delete(key);
          stop(run);
          continue;
        }
        if (run.rescan) continue;
        if (!change || (change.out && !run.done)) {
          // Read again from the start when next asked, what it showed (done) shown meanwhile, stale.
          run.rescan = true;
          continue;
        }
        if (change.rows) {
          const [offset, scanned] = [run.offset, run.scanned];
          for (const each of change.rows) {
            if (each.row >= skip && (run.done || each.row < run.row)) {
              count(run, each.from, -1);
              count(run, each.to, 1);
              if (run.done && run.tail && each.row === run.row) run.tail = Buffer.from(each.to);
            }
            if (each.start < offset) run.offset += each.delta;
            if (each.start < scanned) run.scanned += each.delta;
          }
        } else {
          for (const bytes of change.out) count(run, bytes, -1);
          for (const bytes of change.in) count(run, bytes, 1);
          run.endless = true; // where its rows end is another place now: rows appended later, a read of it all
        }
      }
    },
    /** Rows another program appended to `entry`'s file: each read goes on from where it ended. */
    appended(entry) {
      const runs = runsOf(entry);
      for (const [key, run] of runs) {
        if (run.gen !== entry.gen) {
          runs.delete(key);
          stop(run);
        } else if (run.rescan) continue;
        else if (run.done && run.endless) run.rescan = true; // where its rows ended not known since Gallery moved rows: read again
        else if (run.running) run.again = true;
        else run.done = false;
      }
    },
    /** `entry`'s table changed (a column's kind, a status's options, a formula): each read whose filters read their columns otherwise now, or whose formula columns are counted otherwise, dropped. */
    retyped(entry) {
      const runs = runsOf(entry);
      for (const [key, run] of runs) {
        // (A formula column's counted by another formula, or by columns read otherwise now: counted anew too.)
        if (matcher(entry, run.spec).key === run.matcher.key && [...run.tallies.values()].every((tally) => tally.sig === sigOf(tally.ready.type, tally.place, extraOf(entry, tally.place)))) continue;
        runs.delete(key);
        stop(run);
      }
    },
    /** `entry` read anew or put out: its reads stopped. */
    drop(entry) {
      for (const run of runsOf(entry).values()) stop(run);
      entry.calcs = new Map();
    },
    /** The bytes of the heap `entry`'s reads hold (不同值's values). */
    weigh(entry) {
      let bytes = 0;
      for (const run of entry.calcs?.values() ?? []) {
        bytes += RUN_BYTES + (run.tail?.length ?? 0);
        for (const tally of run.tallies.values()) bytes += tally.uniqueBytes;
      }
      return bytes;
    },
  };
}
