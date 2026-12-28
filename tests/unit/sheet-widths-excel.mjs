import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { plainPx, pxOfWidth } from "../../src/shared/column-widths.mjs";
import { STYLES, book, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { openDesk } from "../fixtures/xlsx/edit/desk.mjs";
import { EDIT_DIR } from "../fixtures/xlsx/edit/edits.mjs";
import { withPictures } from "../fixtures/xlsx/pictures.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// What Excel itself says of a workbook whose columns were drawn wider or narrower (src/server/sheet-widths.mjs; docs/folders.md
// "Editing a workbook", "A column's width"), on a machine that has it and with no window of it open; elsewhere it says so and passes:
//   - every file opens with no repair; the charts, tables, pivot tables of the sample, every value and formula are those of the file before;
//   - every column is as wide in Excel as src/shared/column-widths.mjs reads the file: exactly, in the px of Excel's own screen, whose
//     widest digit is found from the answers; as many characters as Gallery's px say, within the rounding of that screen;
//   - the columns beside a drawn one keep their width, look, outline and hidden; undone, all are as they were;
//   - a picture that keeps its size keeps it.
const here = path.dirname(fileURLToPath(import.meta.url));
const has = (command, args, words) => {
  try {
    return words.test(execFileSync(command, args, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return false;
  }
};
const why = process.platform !== "win32" ? "no Windows here" : !has("reg", ["query", "HKCR\\Excel.Application\\CLSID"], /\{/) ? "no Excel on this machine"
  : has("powershell.exe", ["-NoProfile", "-Command", "@(Get-Process excel -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count"], /[1-9]/) ? "an Excel is open: left alone" : null;
if (why) console.log(`sheet-widths-excel: not run, ${why}.`);
else await withExcel();

async function withExcel() {
  const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-widths-excel-")));
  const own = path.join(temporary, "excel"); // what Excel leaves of its own
  const asked = path.join(temporary, "asked"); // every file: its columns
  const objects = path.join(temporary, "objects"); // the sample's: everything in it
  for (const each of [own, asked, objects]) await fs.mkdir(each);
  const colOf = (letters) => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  const widen = (at, sheet, columns) => at.sheets.edit("doc", { kind: "widths", sheet, version: at.sheets.version("doc"), view: "one", columns: Object.entries(columns).map(([letters, px]) => ({ c: colOf(letters), px })) });
  const kept = []; // { name, heads (sheet → what Gallery has of its columns), drawn }
  async function keep(at, about, { drawn = null, sample = false } = {}) {
    const name = `b${String(kept.length).padStart(3, "0")}`;
    await fs.copyFile(at.file, path.join(asked, `${name}.xlsx`));
    if (sample) await fs.copyFile(at.file, path.join(objects, `${name}.xlsx`));
    const heads = [];
    const { sheets } = (await at.sheets.page("doc")).book;
    for (let index = 0; index < sheets.length; index += 1) heads.push(sheets[index].state === "visible" && sheets[index].kind === "worksheet" ? (await at.window(index)).sheet.head : null);
    kept.push({ name, about, heads, drawn, sample });
  }

  // ---------- the sample with every object ----------
  const base = await fs.readFile(path.join(EDIT_DIR, "base.xlsx"));
  const at = await openDesk(path.join(temporary, "desk"), base);
  await keep(at, "as it was", { sample: true });
  const backs = [];
  for (const [sheet, columns] of [["销售", { B: 150, C: 150 }], ["销售", { V: 30, X: 200, A: 24 }], ["销售", { XFD: 90 }], ["模型", { A: 300, B: 40, C: 99 }], ["销售", { B: 61 }]]) {
    const answer = await widen(at, sheet, columns);
    assert.ok(answer.ok && !answer.same, answer.message);
    backs.push(answer.back);
    await keep(at, `${sheet} ${JSON.stringify(columns)}`, { sample: true });
  }
  assert.ok((await at.type("销售", { C3: "77" })).ok, "words between");
  assert.ok((await at.step((await widen(at, "销售", { D: 222 })).back)).ok);
  assert.equal((await at.step(backs.at(-1))).ok, false, "not past the words");
  at.sheets.close();
  const all = await openDesk(path.join(temporary, "undone"), base);
  const steps = [];
  for (const columns of [{ B: 150, C: 150 }, { V: 30, X: 200 }, { V: 90 }]) steps.push((await widen(all, "销售", columns)).back);
  for (const step of steps.reverse()) assert.ok((await all.step(step)).ok);
  await keep(all, "all undone", { sample: true });
  all.sheets.close();

  // ---------- a run of several columns cut, workbooks of other fonts, a sheet's own default, pictures ----------
  const cells = row(1, [num("A1", 1), num("K1", 2)]); // (none in the columns whose look is asked)
  const font = (name, size) => STYLES.replace('<font><sz val="11"/><name val="Calibri"/></font>', `<font><sz val="${size}"/><name val="${name}"/></font>`);
  const cols = '<cols><col min="2" max="9" width="14.7109375" style="5" customWidth="1" outlineLevel="1"/><col min="11" max="12" width="9.140625" hidden="1" collapsed="1"/><col min="20" max="16384" width="6.7109375" style="5"/></cols>';
  const books = [
    ["Calibri", zipBuffer(book({ sheets: [{ name: "一", xml: ws(cells, { head: `<sheetFormatPr defaultRowHeight="15" outlineLevelCol="1"/>${cols}` }) }], styles: STYLES }))],
    ["Arial 10", zipBuffer(book({ sheets: [{ name: "一", xml: ws(cells, { head: '<sheetFormatPr baseColWidth="12" defaultRowHeight="15"/>' }) }], styles: font("Arial", 10) }))],
    ["宋体 12", zipBuffer(book({ sheets: [{ name: "一", xml: ws(cells, { head: '<sheetFormatPr defaultColWidth="11.625" defaultRowHeight="15"/>' }) }], styles: font("宋体", 12) }))],
    ["微软雅黑 11", zipBuffer(book({ sheets: [{ name: "一", xml: ws(cells) }], styles: font("微软雅黑", 11) }))],
    ["pictures", withPictures(book({ sheets: [{ name: "一", xml: ws(cells, { tail: '<drawing r:id="rId1"/>' }) }], styles: STYLES }))],
  ];
  for (const [about, bytes] of books) {
    const one = await openDesk(path.join(temporary, about), bytes);
    await keep(one, about);
    for (const columns of [{ C: 180, D: 180, F: 24 }, { A: 33, C: 25, J: 71, M: 64, U: 100 }, { B: 200 }]) {
      const answer = await widen(one, "一", columns);
      assert.ok(answer.ok && !answer.same, answer.message);
      await keep(one, `${about} ${JSON.stringify(columns)}`, { drawn: columns });
    }
    one.sheets.close();
  }
  stopSheetPool();

  // ---------- what Excel says ----------
  const say = (script, folder) => execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "../fixtures/xlsx/edit", script), "-Folder", folder], { encoding: "utf8", windowsHide: true, timeout: 300_000, env: { ...process.env, TEMP: own, TMP: own } });
  const said = [say("widths.ps1", asked), say("answers.ps1", objects)].join("\n");
  const answerOf = async (folder, name) => JSON.parse(await fs.readFile(path.join(folder, `${name}.json`), "utf8").catch(() => assert.fail(said)));
  const runOf = (head, c) => head.cols.find(({ min, max }) => c >= min && c <= max) ?? null;
  // px of a column of the file on a screen whose widest digit is `digit`
  const pxAt = (head, c, digit) => {
    const run = runOf(head, c);
    return run?.hidden ? 0 : run ? pxOfWidth(run.width, digit) : plainPx(head, digit);
  };
  let columns = 0;
  const before = await answerOf(objects, "b000");
  const shapesOf = new Map();
  for (const { name, about, heads, sample } of kept) {
    const answer = await answerOf(asked, `${name}.widths`);
    assert.equal(answer.opens, true, `${name} ${about}: ${answer.refusal}`);
    // The screen Excel is on: so many dots to the inch, so many px the widest digit of the workbook's font.
    const [screen] = [96, 120, 144, 168, 192, 216, 240, 288].flatMap((dpi) => Array.from({ length: 60 }, (_, at) => ({ dpi, digit: at + 4 }))).filter(({ dpi, digit }) =>
      answer.sheets.every((sheet, index) => !heads[index] || sheet.columns.every(({ c, points }) => Math.abs((points * dpi) / 72 - pxAt(heads[index], c, digit)) < 0.01)));
    assert.ok(screen, `${name} ${about}: every column as wide in Excel as the file reads here`);
    const [mine, theirs] = [heads.find(Boolean).digit, screen.digit];
    assert.ok(Math.abs((theirs * 96) / screen.dpi - mine) < 0.8, `${name}: its digit is ${mine} px here, ${theirs} at ${screen.dpi} to the inch`);
    answer.sheets.forEach((sheet, index) => {
      if (!heads[index]) return;
      for (const { c, characters, hidden } of sheet.columns) {
        columns += 1;
        assert.equal(hidden, runOf(heads[index], c)?.hidden === true, `${name} ${about}: ${sheet.name} column ${c + 1} hidden`);
        const px = pxAt(heads[index], c, mine);
        const own = (px - (2 * Math.ceil(mine / 4) + 1)) / mine; // as Excel says a width, on a screen of 96 to the inch
        // (a width the file leaves to the program is rounded to 8 px on every screen)
        if (own >= 1 && runOf(heads[index], c)) assert.ok(Math.abs(own - characters) < 0.4, `${name} ${about}: ${sheet.name} column ${c + 1}, ${characters} characters in Excel, ${own} here`);
      }
      if (sheet.shapes.length === 3) shapesOf.set(name, sheet.shapes);
    });
    if (sample) {
      const now = await answerOf(objects, name);
      assert.equal(now.opens, true, `${name} ${about}: ${now.refusal}`);
      assert.deepEqual(now.names, before.names);
      now.sheets.forEach((sheet, index) => {
        const { cells: values, used, ...had } = sheet;
        const { cells: then, used: area, ...were } = before.sheets[index];
        assert.deepEqual(had, were, `${name} ${about}: ${sheet.name} with its charts, tables, pivot tables and the rest`);
        assert.ok(used && area);
        const old = new Map(then.map((cell) => [cell.a, cell]));
        for (const cell of values) if (!/NOW|TODAY|RAND/.test(cell.f ?? "")) assert.deepEqual([cell.v, cell.f, cell.nf, cell.bold], [old.get(cell.a)?.v, old.get(cell.a)?.f, old.get(cell.a)?.nf, old.get(cell.a)?.bold], `${name} ${about}: ${sheet.name}!${cell.a}`);
        assert.equal(values.length, then.length);
      });
    }
  }
  // the run cut: each column of it with its look and its outline
  const cut = kept.filter(({ about }) => about.startsWith("Calibri"));
  for (const { name, about } of cut) {
    const [{ columns: own }] = (await answerOf(asked, `${name}.widths`)).sheets;
    assert.deepEqual(own.filter(({ outline }) => outline === 2).map(({ c }) => c), [1, 2, 3, 4, 5, 6, 7, 8], `${about}: the outline of B to I`);
    assert.deepEqual(own.filter(({ bold }) => bold).map(({ c }) => c), [1, 2, 3, 4, 5, 6, 7, 8, ...Array.from({ length: 11 }, (_, at) => 19 + at), 16383], `${about}: the look of B to I and from T on`);
  }
  // the pictures: the one that moves and sizes goes with the columns, the others are as wide as they were (the rounding of a screen apart)
  const pictures = kept.filter(({ about }) => about.startsWith("pictures")).map(({ name }) => shapesOf.get(name));
  const [first, wide] = pictures;
  assert.ok(wide[0].width > first[0].width * 1.8, `${first[0].width} to ${wide[0].width}: it goes with its columns`);
  for (const [index, shapes] of pictures.entries()) {
    for (const at of [1, 2]) assert.ok(Math.abs(shapes[at].width - first[at].width) <= first[at].width * 0.06, `${index}: ${shapes[at].name} is ${shapes[at].width}, was ${first[at].width}`);
    assert.ok(Math.abs(shapes[2].left - first[2].left) <= 4, `${index}: ${shapes[2].name} stays where it was: ${shapes[2].left}, was ${first[2].left}`);
  }
  console.log(`sheet-widths-excel: ${kept.length} workbooks with columns drawn open in Excel with no repair, ${columns} columns as wide as the file reads here, the sample's charts, tables and pivot tables as before, pictures at their size.`);
}
