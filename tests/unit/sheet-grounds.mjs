import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { inl, book, row, ws } from "../fixtures/xlsx/book.mjs";
import { budget, stylesOf } from "../fixtures/xlsx/colors.mjs";
import { anewOf, openDesk } from "../fixtures/xlsx/edit/desk.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// The colours of a workbook as its page is given them (src/server/sheet-grounds.mjs, folder-sheets.mjs; docs/folders.md "Excel workbooks", "Colours"): each row's
// runs of columns on one colour, a cell's, its row's and its column's in Excel's order, cells with nothing in them among them; the words'
// colours; a merged area's ground; how far a sheet shows; and what an edit's answer says of the ground of the cells it wrote.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-grounds-")));
const windowOf = async (at, query = {}) => {
  for (;;) {
    const [status, answer] = await at.sheets.rows("doc", { sheet: 0, from: 0, to: 60, ...query });
    if (answer.sheet?.done || answer.problem || status !== 200) return answer;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};
const grounds = (window) => Object.fromEntries(window.rows.filter((each) => each.g).map(({ r, g }) => [r + 1, g.join(" ")]));
const inks = (window) => Object.fromEntries(window.rows.flatMap(({ r, cells }) => cells.filter((cell) => cell.k).map((cell) => [`${"ABCDEFGH"[cell.c]}${r + 1}`, cell.k])));

const at = await openDesk(path.join(temporary, "budget"), zipBuffer(budget()));
{
  const window = await windowOf(at);
  const [title, head, input, line, column, orange] = ["203764", "d9e1f2", "fff2cc", "bfbfbf", "e2efda", "ed7d31"];
  assert.deepEqual(grounds(window), {
    1: `0 5 ${title} 7 7 ${column}`,
    2: `0 5 ${head} 7 7 ${column}`,
    3: `2 3 ${input} 7 7 ${column}`,
    4: `2 3 ${input} 7 7 ${column}`,
    5: `2 3 ${input} 7 7 ${column}`,
    6: "0 0 ffff00", // H6 has a format of its own with no ground
    7: `0 2 ${line} 4 255 ${line}`, // the row's own, over the column's; D7 none
    8: `7 7 ${column}`, // a row whose format is not said to be its own
    9: `1 3 ${orange} 7 7 ${column}`,
    10: `1 3 ${orange} 7 7 ${column}`,
    11: `7 7 ${column}`,
    ...Object.fromEntries([12, 13, 14, 16, 17, 18, 19, 20].map((r) => [r, `0 3 ${input} 7 7 ${column}`])), // 15 is hidden
  }, "each cell's own, else its row's, else its column's");
  assert.deepEqual(inks(window), { A1: "ffffff", F3: "666666", F4: "666666", E3: "ff0000", E4: "ff0000", E5: "ff0000", F5: "ff0000" }, "the font's colour, a number format's before it");
  assert.deepEqual(window.merges.map(({ area, cell, g }) => [area.join(), cell?.t ?? null, g]), [["0,0,0,5", "2027 年预算", title], ["8,1,9,3", null, orange]], "a merged area on its first cell's ground, one with nothing in it too");
  assert.deepEqual([window.sheet.extent, window.sheet.rows, window.sheet.filled], [{ rows: 20, cols: 6 }, 19, { rows: 8, cols: 6 }], "it shows as far as its grounds go (white cells further down not counted), and says how far it is filled in");
  assert.equal(window.rows.length, 19);
  assert.deepEqual([typeof window.below, window.rows.filter(({ r }) => r >= 8).every(({ h }) => h === window.below)], ["string", true], "the mark of the rows under the last one filled in: those on a ground, and all below them");
  // A part of its columns, a part of its rows: a merged area that begins above and left of it.
  const part = await windowOf(at, { from: 9, to: 9, c0: 2, c1: 2 });
  assert.deepEqual([part.rows.map(({ g }) => g), part.merges.map(({ g }) => g)], [[[2, 2, orange]], [orange]]);
}

// ---------- what an edit's answer says ----------
{
  const said = (answer) => answer.cells.map(({ r, c, cell, g }) => [`${"ABCDEFGH"[c]}${r + 1}`, cell?.t ?? null, g ?? null]);
  const typed = await at.type("预算", { C3: "150", C12: "新的一行", G7: "7", H12: "8", G1: "9" });
  assert.ok(typed.ok, typed.message);
  assert.deepEqual(said(typed), [["C3", "150", "fff2cc"], ["C12", "新的一行", "fff2cc"], ["G7", "7", "bfbfbf"], ["H12", "8", "e2efda"], ["G1", "9", null]], "a cell filled in keeps its ground, a new one has its row's or its column's");
  assert.deepEqual((await windowOf(at)).sheet.filled, { rows: 12, cols: 8 }, "filled in as far as the new words");
  assert.equal(grounds(await windowOf(at))[3], "2 3 fff2cc 7 7 e2efda");
  const emptied = await at.type("预算", { C3: "", C12: "", A7: "" });
  assert.deepEqual(said(emptied), [["C3", null, "fff2cc"], ["C12", null, "fff2cc"], ["A7", null, "bfbfbf"]], "an emptied one too");
  assert.deepEqual([grounds(await windowOf(at))[12], (await windowOf(at)).sheet.extent], ["0 3 fff2cc 7 7 e2efda", { rows: 20, cols: 8 }]);
  const back = await at.step(emptied.back);
  assert.deepEqual(said(back), [["C3", "150", "fff2cc"], ["C12", "新的一行", "fff2cc"], ["A7", "小计", "bfbfbf"]]);
  // Taken back to cells the file has none of: their row's, their column's again.
  const gone = await at.step(typed.back);
  assert.deepEqual(said(gone), [["C3", null, "fff2cc"], ["C12", null, "fff2cc"], ["G7", null, "bfbfbf"], ["H12", null, "e2efda"], ["G1", null, null]]);
  assert.deepEqual((await windowOf(at)).sheet.extent, { rows: 20, cols: 8 }, "(H12 was written to: it counts until the sheet is read anew)");
  assert.ok((await at.step(gone.back)).ok);
}
// What the page is told after edits is what the file says read anew.
{
  const now = await windowOf(at);
  const sheets = anewOf(at);
  const anew = await windowOf({ sheets });
  assert.deepEqual([grounds(now), inks(now), now.merges], [grounds(anew), inks(anew), anew.merges]);
  sheets.close();
}
at.sheets.close();

// ---------- a workbook with no ground, one white all over ----------
{
  const plain = await openDesk(path.join(temporary, "plain"), zipBuffer(book({ sheets: [{ name: "一", xml: ws(row(1, [inl("A1", "字")])) }] })));
  const window = await windowOf(plain);
  assert.deepEqual([window.rows[0].g, window.sheet.filled, "k" in window.rows[0].cells[0]], [undefined, undefined, false], "nothing more is said of it");
  plain.sheets.close();
  const white = Array.from({ length: 30 }, (_, r) => row(r + 1, [r ? `<c r="A${r + 1}" s="1"/>` : inl("A1", "字", 2), `<c r="B${r + 1}" s="1"/>`]));
  const page = await openDesk(path.join(temporary, "white"), zipBuffer(book({ sheets: [{ name: "一", xml: ws(white.join("")) }], styles: stylesOf([{ ground: 'theme="0"' }, { ground: 'theme="0"', ink: 'theme="1"' }]) })));
  const shown = await windowOf(page);
  assert.deepEqual([shown.rows.map(({ g }) => g), shown.sheet.extent, shown.sheet.filled, "k" in shown.rows[0].cells[0]], [[[0, 1, "ffffff"]], { rows: 1, cols: 1 }, undefined, false], "white cells are not scrolled to; black words are said as the page's own");
  page.sheets.close();
}
stopSheetPool();
console.log("sheet-grounds: a budget's colours as its page is given them: cells', rows' and columns' own, blank ones, merged areas, words', after an edit as the file read anew says; a workbook with none told nothing.");
