import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createContext } from "../../src/formats/xlsx/formula/context.mjs";
import { createFormulaIndex, openDepends } from "../../src/formats/xlsx/formula/refs.mjs";
import { KIND, lettersOf } from "../../src/formats/xlsx/index.mjs";

// Which formulas a change touches (docs/folders.md "Excel workbooks", "Its formulas"; src/formats/xlsx/formula/refs.mjs), held to
// what this file knows of the workbooks it makes: small random ones, every formula written here with the cells it reads beside it
// (worked out here, not by Gallery's parser), and the cells a change touches found the long way, over every formula until nothing
// more is added. Gallery's answer has to be exactly that: none missed, whatever is said of a range (fixed or not, its corners in
// any order, whole columns and rows, another sheet's, a name's, a table's part, what SUMIF and LOOKUP read past their last range),
// of shared formulas, arrays and arrays that spill; and none too many, but where a shared formula runs off the sheet or a SUMIF's
// range grows with its row. Then the same after cells were written anew over the same index.

const ROWS = 16;
const COLS = 9;
const random = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const SHEETS = ["Data", "二月 的表", "O'Neil"];
const PREFIX = ["Data!", "'二月 的表'!", "'O''Neil'!"];
const NAMES = [
  { name: "Rate", sheet: null, text: "Data!$B$2", reads: [[0, 1, 1, 1, 1]] },
  { name: "Rate", sheet: 1, text: "'二月 的表'!$C$3:$C$5", reads: [[1, 2, 2, 4, 2]] }, // sheet 二月's own, before the workbook's
  { name: "区域", sheet: null, text: "'O''Neil'!$A:$A", reads: [[2, 0, 0, ROWS - 1, 0]] },
  { name: "Both", sheet: null, text: "SUM(Rate,Data!$D$1:$E$2)", reads: [[0, 1, 1, 1, 1], [0, 0, 3, 1, 4]] },
  { name: "Loose", sheet: null, text: "Data!B2", reads: null }, // relative: what it is cannot be told
];
// Sales at Data!F3:H8, with headers and totals
const TABLE = { name: "Sales", sheet: 0, area: [2, 5, 7, 7], header: 1, totals: 1, columns: ["Qty", "单价", "Sum [x]"] };
const context = createContext({ sheets: SHEETS, names: NAMES, tables: [TABLE], builtin: (name) => name !== "MYMACRO" });

const pick = (next, list) => list[Math.floor(next() * list.length)];
const upTo = (next, n) => Math.floor(next() * n);

// An address: its text at (row, col) and what it reads in the cell `down` and `over` from there.
function address(next, row, col, { single = false } = {}) {
  const sheet = next() < 0.6 ? null : upTo(next, 3);
  const corner = () => ({ r: upTo(next, ROWS), c: upTo(next, COLS), ar: next() < 0.4, ac: next() < 0.4 });
  const a = corner();
  const written = ({ r, c, ar, ac }) => `${ac ? "$" : ""}${next() < 0.1 ? lettersOf(c).toLowerCase() : lettersOf(c)}${ar ? "$" : ""}${r + 1}`;
  const roll = single ? 0 : next();
  let text;
  let area;
  if (roll < 0.4) {
    text = written(a);
    area = (down, over) => [a.r + (a.ar ? 0 : down), a.c + (a.ac ? 0 : over), a.r + (a.ar ? 0 : down), a.c + (a.ac ? 0 : over)];
  } else if (roll < 0.85) {
    const b = next() < 0.5 ? corner() : { ...a, r: Math.min(ROWS - 1, a.r + upTo(next, 4)), c: Math.min(COLS - 1, a.c + upTo(next, 2)) };
    text = `${written(a)}:${written(b)}`;
    area = (down, over) => [a.r + (a.ar ? 0 : down), a.c + (a.ac ? 0 : over), b.r + (b.ar ? 0 : down), b.c + (b.ac ? 0 : over)];
  } else if (roll < 0.95) {
    const [c1, c2] = [upTo(next, COLS), upTo(next, COLS)].sort((x, y) => x - y);
    const [f1, f2] = [next() < 0.5, next() < 0.5];
    text = `${f1 ? "$" : ""}${lettersOf(c1)}:${f2 ? "$" : ""}${lettersOf(c2)}`;
    area = (down, over) => [0, c1 + (f1 ? 0 : over), 1048575, c2 + (f2 ? 0 : over)];
  } else {
    const [r1, r2] = [upTo(next, ROWS), upTo(next, ROWS)].sort((x, y) => x - y);
    text = `$${r1 + 1}:${r2 + 1}`;
    area = (down) => [r1, 0, r2 + down, 16383];
  }
  return { text: (sheet === null ? "" : PREFIX[sheet]) + text, reads: (down, over, own) => [[sheet ?? own, ...area(down, over)]] };
}

// A piece of a formula: { text, reads(down, over, sheet) (areas, or null: it reads what cannot be told) }
function piece(next, row, col, sheet) {
  const roll = next();
  const one = () => address(next, row, col);
  if (roll < 0.1) return { text: String(upTo(next, 100)), reads: () => [] };
  if (roll < 0.6) return one();
  if (roll < 0.7) {
    const [a, b, c] = [one(), one(), one()];
    return { text: `SUM(${a.text}, ${b.text},"A1:B9")+IF(${c.text}>0,1,-${a.text}%)`, reads: (...at) => [...a.reads(...at), ...b.reads(...at), ...c.reads(...at)] };
  }
  if (roll < 0.76) {
    const name = pick(next, ["Rate", "区域", "both", "Rate", "Loose"]);
    const entry = NAMES.find((each) => each.name.toLowerCase() === name.toLowerCase() && each.sheet === sheet) ?? NAMES.find((each) => each.name.toLowerCase() === name.toLowerCase() && each.sheet === null);
    return { text: name, reads: () => entry.reads };
  }
  if (roll < 0.86) {
    const [spec, area] = pick(next, [
      ["Sales[Qty]", [0, 3, 5, 6, 5]],
      ["Sales[[#Totals],[Sum '[x']]]", [0, 7, 7, 7, 7]],
      ["sales[#All]", [0, 2, 5, 7, 7]],
      ["Sales[[#Headers],[#Data],[Qty]:[单价]]", [0, 2, 5, 6, 6]],
      ["Sales", null], // #NAME? in a file
      ["Sales[]", [0, 3, 5, 6, 7]],
      ["Sales[[#This Row],[单价]]", "row"],
      ["Sales[@单价]", null], // #REF! in a file
      ["Sales[[不在]]", null],
    ]);
    return { text: `SUM(${spec})`, reads: (down) => (area === "row" ? [[0, row + down, 6, row + down, 6]] : area && [area]) };
  }
  if (roll < 0.94) {
    // reads as many cells from its last range's first as the first range has
    const [r, c, high, wide] = [upTo(next, 6), upTo(next, 4), upTo(next, 4), upTo(next, 2)];
    const [r3, c3] = [upTo(next, 6), upTo(next, 4)];
    if (next() < 0.2) {
      // a running one, its first row fixed and its last not: how much it reads is another in every row (more is allowed)
      return { text: `SUMIF(${lettersOf(c)}$${r + 1}:${lettersOf(c)}${r + high + 1},1,${lettersOf(c3)}$${r3 + 1})`, loose: true, reads: (down, over, own) => [[own, r, c + over, r + high + down, c + over], [own, r3, c3 + over, r3 + high + down, c3 + over]] };
    }
    const $ = next() < 0.5 ? "$" : "";
    const from = `${$}${lettersOf(c)}${$}${r + 1}:${$}${lettersOf(c + wide)}${$}${r + high + 1}`;
    const last = `${$}${lettersOf(c3)}${$}${r3 + 1}`;
    const by = (n) => ($ ? 0 : n);
    if (next() < 0.7) return { text: `${pick(next, ["SUMIF", "averageif"])}(${from},">0",${last})`, reads: (down, over, own) => [[own, r + by(down), c + by(over), r + high + by(down), c + wide + by(over)], [own, r3 + by(down), c3 + by(over), r3 + high + by(down), c3 + wide + by(over)]] };
    const length = Math.max(high, wide);
    return { text: `LOOKUP(2,1/(${from}>0),${last})`, reads: (down, over, own) => [[own, r + by(down), c + by(over), r + high + by(down), c + wide + by(over)], [own, r3 + by(down), c3 + by(over), r3 + length + by(down), c3 + by(over)], [own, r3 + by(down), c3 + by(over), r3 + by(down), c3 + length + by(over)]] };
  }
  if (roll < 0.97) {
    const [a, b] = [address(next, row, col, { single: true }), one()];
    return { text: `[1]Other!A1+[1]!Rate+(${a.text} ${b.text})+{1,2;"A1",TRUE}`, reads: (...at) => [...a.reads(...at), ...b.reads(...at)] };
  }
  return { text: pick(next, ["INDIRECT(\"A\"&1)", "OFFSET(A1,1,1)", "SUM(A1:INDEX(A:A,3))", "MyMacro(1)", "Nobody", "Gone!A1", "SUM(Data:'O''Neil'!A1)", "1)", "CELL(\"row\",A1)"]), reads: () => null };
}

const key = (sheet, row, col) => (sheet * 64 + row) * 32 + col;
const clipped = ([s, r1, c1, r2, c2]) => [s, Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2)];

// A random workbook: { cells (what the reader gives of each formula), truth: Map(cell -> { reads: [area] | null, out: [area] }), off (a shared formula runs off the sheet) }
function makeBook(next) {
  const cells = [];
  const truth = new Map();
  const taken = new Set();
  let off = false;
  const free = (s, r1, c1, r2, c2) => {
    if (r2 >= ROWS || c2 >= COLS) return false;
    for (let r = r1; r <= r2; r += 1) for (let c = c1; c <= c2; c += 1) if (taken.has(key(s, r, c))) return false;
    return true;
  };
  const take = (s, r1, c1, r2, c2) => {
    for (let r = r1; r <= r2; r += 1) for (let c = c1; c <= c2; c += 1) taken.add(key(s, r, c));
  };
  const write = (s, r, c, read, out = [[s, r, c, r, c]], down = 0, over = 0) => {
    let areas = read.reads(down, over, s);
    if (areas?.some((a) => Math.min(a[2], a[4]) < 0)) {
      off = true; // past the sheet's left edge: on from its right one
      areas = areas.map(([sheet, r1, c1, r2, c2]) => [sheet, r1, (c1 + 16384) % 16384, r2, (c2 + 16384) % 16384]);
    }
    truth.set(key(s, r, c), { reads: areas && areas.map(clipped), out });
  };
  const formula = (r, c, s) => {
    const parts = Array.from({ length: 1 + upTo(next, 2) }, () => piece(next, r, c, s));
    if (parts.some((part) => part.loose)) off = true;
    return { text: parts.map((part) => part.text).join(pick(next, ["+", "*", " & "])), reads: (...at) => (parts.some((part) => part.reads(...at) === null) ? null : parts.flatMap((part) => part.reads(...at))) };
  };
  const count = 8 + upTo(next, 40);
  for (let n = 0; n < count; n += 1) {
    const [s, r, c] = [upTo(next, 3), upTo(next, ROWS), upTo(next, COLS)];
    const roll = next();
    const cell = (row, col, more, kind = KIND.NUMBER, text = null) => cells.push({ sheet: s, row, col, kind, text, formula: { text: null, ref: null, anchor: null, ...more } });
    if (roll < 0.55) {
      if (!free(s, r, c, r, c)) continue;
      take(s, r, c, r, c);
      const read = formula(r, c, s);
      cell(r, c, { type: "normal", text: read.text });
      write(s, r, c, read);
    } else if (roll < 0.85) {
      const [r2, c2] = [Math.min(ROWS - 1, r + upTo(next, 8)), Math.min(COLS - 1, c + upTo(next, 2))];
      if (!free(s, r, c, r2, c2)) continue;
      const first = next() < 0.2 ? c2 : c; // the cell that has the text: now and then not the leftmost
      const read = formula(r, first, s);
      const child = (row, col) => {
        cell(row, col, { type: "child", anchor: { row: r, col: first } });
        write(s, row, col, read, undefined, row - r, col - first);
      };
      cell(r, first, { type: "shared", text: read.text, ref: "A1" });
      write(s, r, first, read);
      take(s, r, first, r, first);
      for (let row = r; row <= r2; row += 1) {
        for (let col = c; col <= c2; col += 1) {
          if ((row === r && col <= first) || next() < 0.1) continue; // a hole
          child(row, col);
          take(s, row, col, row, col);
        }
      }
    } else if (roll < 0.95) {
      const [r2, c2] = [r + upTo(next, 3), c + upTo(next, 2)];
      if (!free(s, r, c, r2, c2)) continue;
      take(s, r, c, r2, c2);
      const read = formula(r, c, s);
      const dynamic = next() < 0.5;
      cell(r, c, { type: "array", dynamic, text: read.text, ref: `${lettersOf(c)}${r + 1}:${lettersOf(c2)}${r2 + 1}` });
      write(s, r, c, read, dynamic ? [[s, r, c, r2, c2], [s, ...reach(s, r, c, r2, c2)]] : [[s, r, c, r2, c2]]);
    } else if (roll < 0.98) {
      if (!free(s, r, c, r, c)) continue;
      take(s, r, c, r, c);
      const read = { text: "SEQUENCE(3)", reads: () => [[s, r, c, ROWS - 1, COLS - 1]] };
      cell(r, c, { type: "array", dynamic: true, text: read.text, ref: `${lettersOf(c)}${r + 1}` }, KIND.ERROR, "#SPILL!");
      write(s, r, c, read, [[s, r, c, r, c], [s, ...reach(s, r, c, r, c)]]);
    } else {
      if (!free(s, r, c, r, c)) continue;
      take(s, r, c, r, c);
      cell(r, c, next() < 0.5 ? { type: "dropped" } : { type: "child", anchor: null });
      write(s, r, c, { reads: () => null });
    }
  }
  cells.sort((a, b) => a.sheet - b.sheet || a.row - b.row || a.col - b.col);
  return { cells, truth, off };
}
// How far an array may spill, in this test: one row and one column more.
const reach = (sheet, row, col, bottom, right) => [row, col, Math.min(ROWS - 1, bottom + 1), Math.min(COLS - 1, right + 1)];

const meets = (a, b) => a[0] === b[0] && a[1] <= b[3] && a[3] >= b[1] && a[2] <= b[4] && a[4] >= b[2];
// The long way: every formula that reads a changed area, and its own cells changed with it, until nothing is added.
function touchedOf(truth, seeds) {
  const changed = [...seeds];
  const touched = new Set();
  for (let more = true; more; ) {
    more = false;
    for (const [at, { reads, out }] of truth) {
      if (touched.has(at) || (reads !== null && !reads.some((area) => changed.some((seed) => meets(area, seed))))) continue;
      touched.add(at);
      changed.push(...out);
      more = true;
    }
  }
  return touched;
}

const finish = (search) => {
  for (;;) {
    const step = search.next();
    if (step.done) return step.value;
  }
};
const indexOf = (cells) => {
  const made = createFormulaIndex(context);
  for (const { sheet, ...cell } of cells) made.add(sheet, cell);
  return made.finish();
};
// The cells `found` says, each once.
function cellsOf(depends, found) {
  const out = new Set();
  let count = 0;
  for (const { part, run, top, bottom } of found.runs) {
    const { group, run: runs } = depends.parts[part].index;
    for (let row = top; row <= bottom; row += 1) {
      out.add(key(group.sheet[runs.group[run]], row, runs.col[run]));
      count += 1;
    }
  }
  assert.equal(out.size, count, "a cell is touched once");
  assert.equal(found.cells, count);
  return out;
}
const said = (cells) => [...cells].sort((a, b) => a - b).map((at) => `${Math.floor(at / 2048)}!${lettersOf(at % 32)}${(Math.floor(at / 32) % 64) + 1}`);

const tally = { books: 0, changes: 0, cells: 0, formulas: 0, off: 0, edits: 0 };
for (let seed = 1; seed <= 300; seed += 1) {
  const next = random(seed * 7919);
  let { cells, truth, off } = makeBook(next);
  let depends = openDepends(indexOf(cells), context);
  tally.books += 1;
  tally.formulas += truth.size;
  if (off) tally.off += 1;
  const compare = (what) => {
    for (let n = 0; n < 6; n += 1) {
      const [r, c] = [upTo(next, ROWS), upTo(next, COLS)];
      const seeds = Array.from({ length: 1 + upTo(next, 2) }, () => [upTo(next, 3), r, c, Math.min(ROWS - 1, r + upTo(next, 2)), Math.min(COLS - 1, c + upTo(next, 2))]);
      const found = finish(depends.touched(seeds, { reach }));
      const got = cellsOf(depends, found);
      const want = touchedOf(truth, seeds);
      const missed = [...want].filter((at) => !got.has(at));
      assert.deepEqual(said(missed), [], `seed ${seed}, ${what}, change ${JSON.stringify(seeds)}: missed`);
      if (!off) assert.deepEqual(said(got), said(want), `seed ${seed}, ${what}, change ${JSON.stringify(seeds)}: none too many`);
      // what an array answers in is said too, and where it may
      const [areas, spills] = [new Set(found.areas.map(String)), new Set(found.spills.map(String))];
      for (const at of want) {
        const [area, more] = truth.get(at).out;
        if (area[1] !== area[3] || area[2] !== area[4]) assert.ok(areas.has(String(area)), `seed ${seed}: array ${area} said`);
        if (more) assert.ok(spills.has(String(more)), `seed ${seed}: where an array may spill, ${more}, said`);
      }
      tally.changes += 1;
      tally.cells += got.size;
    }
  };
  compare("as read");
  // Cells written anew: formulas and values over what was there (an array's cell is not written alone), one after another.
  for (let round = 0; round < 2; round += 1) {
    const before = depends;
    const arrays = [...truth.values()].flatMap(({ out }) => (out.length > 1 || out[0][1] !== out[0][3] || out[0][2] !== out[0][4] ? out : []));
    const edits = [];
    for (let n = 0; n < 4; n += 1) {
      const [s, r, c] = [upTo(next, 3), upTo(next, ROWS), upTo(next, COLS)];
      if (arrays.some((area) => meets(area, [s, r, c, r, c])) || edits.some((each) => each.sheet === s && each.row === r && each.col === c)) continue;
      const read = next() < 0.6 ? piece(next, r, c, s) : null;
      edits.push({ sheet: s, row: r, col: c, formula: read ? read.text : null });
      truth = new Map(truth);
      truth.delete(key(s, r, c));
      if (read) {
        const areas = read.reads(0, 0, s);
        truth.set(key(s, r, c), { reads: areas && areas.map(clipped), out: [[s, r, c, r, c]] });
        if (read.loose) off = true;
      }
    }
    depends = before.changed(edits);
    tally.edits += edits.length;
    compare(`after ${JSON.stringify(edits)}`);
    for (const { sheet, row, col, formula } of edits) {
      const at = depends.formulaAt(sheet, row, col);
      assert.equal(at ? depends.text(at.part, at.group) : null, formula, "the formula written is the cell's");
    }
  }
}

console.log(`Checked which formulas a change touches against the long way: ${tally.books} random workbooks of three sheets (${tally.formulas} formulas: addresses fixed and not, corners in any order, whole columns and rows, other sheets, names, a table's parts, SUMIF and LOOKUP past their last range, shared formulas with holes, arrays, arrays that spill, formulas that cannot be told), ${tally.changes} changes: none of ${tally.cells} touched cells missed, none too many (${tally.off} workbooks where a shared formula runs off the sheet or a SUMIF grows with its row: more allowed); the same after ${tally.edits} cells written anew.`);
