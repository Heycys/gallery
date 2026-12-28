import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { SHEET_COLORS } from "../../src/shared/sheet-colors.mjs";
import { STYLES, book, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { budget } from "../fixtures/xlsx/colors.mjs";
import { openDesk, placeOf } from "../fixtures/xlsx/edit/desk.mjs";
import { noExcel, shownByExcel } from "../fixtures/xlsx/edit/excel.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// What Excel itself shows of a workbook whose cells were given another look (src/server/sheet-looks.mjs; docs/folders.md "Editing a
// workbook", "A look"), on a machine that has it and with no window of it open; elsewhere it says so and passes. Every file opens with no
// repair, and of the cells changed, beside them and with nothing in them:
//   - where the words stand across: Range.HorizontalAlignment is what was asked, up and down, the wrapping, an indent and whether it is
//     locked as they were; back to automatic, of a cell its maker centered too;
//   - the colours: Font.Color and Interior.Color are the menu's, over cells with a theme's, a gradient and none; automatic and none again.
// And what a workbook has of its own is as the page shows it: the grounds of a budget's cells (its rows', its columns', blank ones') and
// the colours of its fonts are Interior.Color and Font.Color, with the workbook's theme and without one.
const why = noExcel();
if (why) console.log(`sheet-shown-excel: not run, ${why}.`);
else await withExcel();

async function withExcel() {
  const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-shown-excel-")));
  const look = (at, sheet, addresses, change) => at.sheets.edit("doc", { kind: "look", sheet, version: at.sheets.version("doc"), view: "one", cells: addresses.map(placeOf), look: change });
  const files = [];
  const wanted = new Map(); // a file's name → [address, { what Excel is to show }]
  const keep = async (name, at, sheet, cells) => {
    files.push({ name, bytes: await at.bytes(), ask: [{ sheet, cells: Object.keys(cells) }] });
    wanted.set(name, Object.entries(cells).map(([address, shown]) => [`${sheet}!${address}`, shown]));
  };

  // ---------- across ----------
  // The formats 11 to 14: centered both ways and wrapped, not locked; indented at the left; an indent alone; filled over the cell.
  const more = '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1" applyProtection="1"><alignment horizontal="center" vertical="center" wrapText="1"/><protection locked="0"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" vertical="top" indent="2"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment indent="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="fill"/></xf>';
  const styles = STYLES.replace('<cellXfs count="11">', '<cellXfs count="15">').replace("</cellXfs>", `${more}</cellXfs>`);
  const SIDE = { auto: 1, left: -4131, center: -4108, right: -4152 };
  const [TOP, MIDDLE, BOTTOM] = [-4160, -4108, -4107];
  for (const [name, align] of [["left", "left"], ["center", "center"], ["right", "right"], ["auto", "auto"]]) {
    const at = await openDesk(path.join(temporary, name), zipBuffer(book({ sheets: [{ name: "一", xml: ws(row(1, [inl("A1", "字"), num("B1", 5, 9), inl("C1", "两边都居中", 11), inl("D1", "缩进", 12), inl("E1", "只缩进", 13), inl("F1", "填", 14), num("G1", 7, 9)])) }], styles })));
    const answer = await look(at, "一", ["A1", "B1", "C1", "D1", "E1", "F1", "B9"], { align });
    assert.ok(answer.ok, answer.message);
    const h = SIDE[align];
    await keep(name, at, "一", { A1: { h, v: BOTTOM }, B1: { h }, C1: { h, v: MIDDLE, wrap: true, locked: false }, D1: { h, v: TOP, locked: true }, E1: { h }, F1: { h }, B9: { h }, G1: { h: SIDE.center } });
    if (align === "left") wanted.get(name).find(([address]) => address === "一!D1")[1].indent = 2;
    at.sheets.close();
  }

  // ---------- colours given ----------
  {
    const at = await openDesk(path.join(temporary, "colours"), zipBuffer(budget()));
    const cells = {};
    const given = async (addresses, change, shown) => {
      const answer = await look(at, "预算", addresses, change);
      assert.ok(answer.ok, answer.message);
      for (const address of addresses) cells[address] = { ...cells[address], ...shown };
    };
    for (const [i, { name, ink, ground }] of SHEET_COLORS.entries()) await given([`A${i + 22}`, `${"ABCDEFGH"[i]}4`], { ink: name, ground: name }, { ink, ground, pattern: 1 });
    await given(["A1", "C3", "F9", "G7", "B9"], { ground: "yellow" }, { ground: "f8eab6", pattern: 1 });
    Object.assign(cells, { A1: { ...cells.A1, ink: "ffffff", bold: true }, F5: { ink: "ff0000", ground: null }, D3: { ground: "fff2cc" } });
    await given(["B2", "D5", "H5", "F9"], { ground: "none" }, { ground: null, pattern: -4142 });
    await given(["F3", "B2"], { ink: "auto" }, { ink: null });
    await given(["B2"], { bold: false, italic: true }, { bold: false, italic: true });
    await keep("colours", at, "预算", cells);
    at.sheets.close();
    // A file with one fill: Excel's own second is put in before the colour, for whatever stands second Excel shows as dots.
    const one = STYLES.replace(/<fills.*<\/fills>/s, '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>').replace(/fillId="[1-9]\d*"/g, 'fillId="0"');
    const bare = await openDesk(path.join(temporary, "one-fill"), zipBuffer(book({ sheets: [{ name: "一", xml: ws(row(1, [inl("A1", "字")])) }], styles: one })));
    assert.ok((await look(bare, "一", ["A1", "B2"], { ground: "red" })).ok);
    await keep("one-fill", bare, "一", { A1: { ground: "fed7d1", ink: null }, B2: { ground: "fed7d1" }, C3: { ground: null } });
    bare.sheets.close();
  }

  // ---------- a budget's colours, as its page is given them ----------
  for (const theme of [true, false]) {
    const at = await openDesk(path.join(temporary, `budget-${theme}`), zipBuffer(budget({ theme })));
    const { rows } = await at.window();
    const cells = {};
    for (const { r, g = [], cells: said } of rows) {
      for (let c = 0; c < 9; c += 1) {
        let ground = null;
        for (let i = 0; i < g.length; i += 3) if (c >= g[i] && c <= g[i + 1]) ground = g[i + 2];
        const cell = said.find((each) => each.c === c);
        // (A loss red by its number format is no colour of its font; a gradient, F9, is Excel's own and none here.)
        if (r === 8 && c === 5) continue;
        cells[`${"ABCDEFGHI"[c]}${r + 1}`] = { ground, ...(cell && !(c === 4 && r >= 2 && r <= 4) ? { ink: cell.k ?? null } : {}) };
      }
    }
    await keep(`budget-${theme}`, at, "预算", cells);
    at.sheets.close();
  }
  stopSheetPool();

  // ---------- what Excel says ----------
  const said = await shownByExcel(path.join(temporary, "excel"), files);
  let count = 0;
  for (const [name, cells] of wanted) {
    const { opens, cells: shown } = said.get(name);
    assert.equal(opens, true, name);
    for (const [address, wants] of cells) {
      const excel = shown.get(address);
      assert.deepEqual(Object.fromEntries(Object.keys(wants).map((key) => [key, excel[key]])), wants, `${name}: ${address}`);
      count += 1;
    }
  }
  console.log(`sheet-shown-excel: ${files.length} workbooks open in Excel with no repair, ${count} cells shown there as they were asked for.`);
}
