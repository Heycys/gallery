import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NUMBER_KINDS } from "../../src/formats/xlsx/looks.mjs";
import { formatWritten } from "../../src/formats/xlsx/patch/index.mjs";
import { stopSheetPool } from "../../src/server/sheet-pool.mjs";
import { STYLES, book, esc, inl, num, row, ws } from "../fixtures/xlsx/book.mjs";
import { CODES_NOT_OPENED, CODES_TAKEN } from "../fixtures/xlsx/edit/codes.mjs";
import { givenOf, openDesk, placeOf } from "../fixtures/xlsx/edit/desk.mjs";
import { EDIT_DIR } from "../fixtures/xlsx/edit/edits.mjs";
import { claims } from "../fixtures/xlsx/edit/together.mjs";
import { zipBuffer } from "../fixtures/xlsx/zipwrite.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// What Excel itself says of a workbook whose cells were given another look (src/server/sheet-looks.mjs), or that was given a sheet more or
// a sheet's other name (src/server/sheet-add.mjs; docs/folders.md "Editing a workbook", "A look", "A sheet more", "A sheet's name"), on a machine that has
// it and with no window of it open; elsewhere it says so and passes:
//   - every file of a run of either opens with no repair, with the objects it had, every value and formula as in the file before;
//   - the sheets put in are the last ones, by their names, with what was typed in them; undone and done again;
//   - bold, italic and the number format are what was asked, what the cell shows in Excel is what Gallery shows;
//   - what one gallery cells asks (a sheet more, looks by areas with colours and a number format of its own, words, widths) in one workbook;
//   - formulas, rules, looks and a sheet more in one workbook, one on another: what Gallery knew the result of says the same in Excel, what it did
//     not know Excel works out as it opens the file;
//   - a sheet called another name: the same workbook to Excel, names, values, formulas and charts, as the one it renamed itself;
//   - a decimal more and fewer of every built-in number format: a code Excel reads, the same words in both;
//   - a number format's code of the reader's own: each kind taken, and each letter and sign taken outside quotes, opens and shows the same;
//     a file with one of those refused (tests/fixtures/xlsx/edit/codes.mjs) does not open in it.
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
if (why) console.log(`sheet-looks-excel: not run, ${why}.`);
else await withExcel();

async function withExcel() {
  const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-sheet-looks-excel-")));
  const own = path.join(temporary, "excel"); // what Excel leaves of its own
  const asked = path.join(temporary, "asked");
  await fs.mkdir(own);
  await fs.mkdir(asked);
  const base = await fs.readFile(path.join(EDIT_DIR, "base.xlsx"));
  const look = (at, sheet, addresses, change) => at.sheets.edit("doc", { kind: "look", sheet, version: at.sheets.version("doc"), view: "one", cells: addresses.map(placeOf), look: change });
  // Each file kept: its name, the sheet and cells changed, what Gallery shows of them.
  const kept = [];
  async function keep(at, sheet, addresses, change, added = [], from = "a000") {
    const index = (await at.sheets.page("doc")).book.sheets.findIndex((each) => each.name === sheet);
    const name = `b${String(kept.length).padStart(3, "0")}`;
    await fs.copyFile(at.file, path.join(asked, `${name}.xlsx`));
    const rows = (await givenOf(at.sheets, index + 1))[index].rows;
    const cells = addresses.map((address) => {
      const { r, c } = placeOf(address);
      return [address, rows.find((each) => each.r === r)?.cells.find((each) => each.c === c) ?? null];
    });
    kept.push({ name, sheet, cells, change, added, from });
  }

  // ---------- the sample with every object: each number format, bold, italic and colours, one on another ----------
  await fs.writeFile(path.join(asked, "a000.xlsx"), base);
  const at = await openDesk(path.join(temporary, "desk"), base);
  const places = ["C2", "D3", "E2", "E4", "J2", "J3", "K2", "O2", "A5"]; // numbers, a percent, a shared formula's first cell and one after it, an array's, one that spills, a text
  for (const change of [{ bold: true }, { italic: true }, ...NUMBER_KINDS.map((number) => ({ number })), { number: "money", bold: false }, { decimals: 1 }, { decimals: -1 }, { ink: "red", ground: "yellow" }, { ground: "none", italic: false }, { ink: "auto" }]) {
    const answer = await look(at, "销售", places, change);
    assert.ok(answer.ok, `${JSON.stringify(change)}: ${answer.message}`);
    await keep(at, "销售", places, change);
  }
  assert.ok((await look(at, "模型", ["A1", "B6", "B1"], { bold: true })).ok);
  await keep(at, "模型", ["B6", "B1"], { bold: true });

  // ---------- a sheet put into it, typed in, another; all undone, all done again ----------
  const names = ["二季度 A&B <年'度>", "工作表二"];
  const put = [await at.sheets.edit("doc", { kind: "add-sheet", name: names[0], view: "one" })];
  await keep(at, "销售", ["C2"], "a sheet put in", [names[0]]);
  const places2 = ["A1", "B2", "C3", "D4"];
  put.push(await at.type(names[0], { A1: "合计 <甲&乙>", B2: "1,234.5", C3: "12.5%", D4: "2026-03-01" }));
  put.push(await look(at, names[0], places2, { bold: true }));
  await keep(at, names[0], places2, "typed in", [names[0]]);
  put.push(await at.sheets.edit("doc", { kind: "add-sheet", name: names[1], view: "one" }));
  await keep(at, names[0], places2, "a second", names);
  const backs = [];
  for (const { ok, back, message } of put.reverse()) {
    assert.ok(ok, message);
    backs.unshift(await at.step(back));
    assert.ok(backs[0].ok, backs[0].message);
  }
  await keep(at, "销售", ["C2"], "all undone");
  for (const { back } of backs) assert.ok((await at.step(back)).ok);
  await keep(at, names[0], places2, "all done again", names);
  at.sheets.close();

  // ---------- what one gallery cells asks: a sheet more, looks by areas (colours and a code of its own), words, widths ----------
  {
    const at = await openDesk(path.join(temporary, "command"), base);
    const [blue, own] = [{ bold: true, align: "center", ground: "blue", ink: "1f3864" }, { code: '#,##0.0"元"', ground: "fff2cc" }];
    const answer = await at.sheets.edit("doc", { kind: "several", current: true, ops: [
      { kind: "add-sheet", name: "小结" },
      { kind: "look", sheet: "销售", looks: [{ area: [0, 0, 0, 5], look: blue }, { area: [0, 2, null, 2], look: own }, { area: [1, 3, 4, 3], look: { number: "money" } }] },
      { kind: "look", sheet: "小结", reach: { rows: 3, cols: 2 }, looks: [{ area: [0, 0, 0, null], look: blue }, { area: [0, 0, null, 0], look: { number: "text" } }, { area: [1, 1, null, 1], look: own }] },
      { kind: "cells", cells: [["项目", "数量"], ["007", "=SUM(销售!C2:C4)"], ["合计", "=B2*2"]].flatMap((texts, r) => texts.map((text, c) => ({ sheet: "小结", r, c, text }))) },
      { kind: "widths", sheet: "销售", columns: [{ c: 0, characters: 24 }, { c: 2, fit: true }] },
      { kind: "widths", sheet: "小结", columns: [{ c: 0, fit: true }, { c: 1, characters: 16.5 }] },
    ] });
    assert.ok(answer.ok, answer.message);
    await keep(at, "销售", ["A1", "C1", "C2", "C3", "D2", "D3"], "a command's", ["小结"]);
    await keep(at, "小结", ["A1", "B1", "A2", "B2", "A3", "B3"], "a command's", ["小结"]);
    at.sheets.close();
  }

  // ---------- all of them on each other ----------
  {
    const at = await openDesk(path.join(temporary, "together"), claims());
    const steps = [];
    const did = async (answer) => {
      const { ok, back, message } = await answer;
      assert.ok(ok, message);
      steps.push(back);
    };
    await did(at.type("报销", { D3: "=D2*2", C3: '="交"&"通"', C4: '=INDIRECT("C2")', D7: "=D6*2", K2: "=B2+1" }));
    await did(look(at, "报销", ["K2", "D7", "C4"], { bold: true }));
    await did(look(at, "报销", ["H2", "J2"], { number: "money", italic: true }));
    await did(at.sheets.edit("doc", { kind: "cells", sheet: "报销", version: at.sheets.version("doc"), view: "one", cells: [8, 9, 10].map((r) => ({ r: r - 1, c: 3, text: "", file: `D${r - 1}*2`, format: 4 })) }));
    await did(at.sheets.edit("doc", { kind: "add-sheet", name: "新表", view: "one" }));
    await did(at.type("新表", { A1: "6", A2: "=报销!D3+1" }));
    await did(at.type("报销", { D11: "=SUM(新表!A1:A9)", L2: "=SHEETS()*10" }));
    await did(at.type("报销", { D2: "150", A12: "'=字" }));
    await did(look(at, "报销", ["D11", "I2"], { number: "thousands" }));
    await keep(at, "报销", ["C3", "C4", "D2", "D3", "D7", "D8", "D10", "D11", "H2", "I2", "J2", "K2", "L2", "A12"], "all of them", [], null);
    await keep(at, "新表", ["A1", "A2"], "all of them", [], null);
    for (const step of steps.reverse()) assert.ok((await at.step(step)).ok);
    await keep(at, "报销", ["C3", "D2", "H2", "I2", "J2"], "all undone", [], null);
    at.sheets.close();
  }

  // ---------- a sheet called another name, by Gallery and by Excel ----------
  {
    const at = await openDesk(path.join(temporary, "renames"), await fs.readFile(path.join(EDIT_DIR, "renames.xlsx")));
    const answer = await at.sheets.edit("doc", { kind: "rename-sheet", sheet: "数据", name: "2026 销售 & 'A'1", view: "one" });
    assert.ok(answer.ok, answer.message);
    await fs.copyFile(at.file, path.join(asked, "r001.xlsx"));
    await fs.copyFile(path.join(EDIT_DIR, "renames-excel.xlsx"), path.join(asked, "r000.xlsx"));
    at.sheets.close();
  }

  // ---------- every built-in number format, a decimal more, then fewer ----------
  const ids = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 23, 24, 25, 26, 37, 38, 39, 40, 41, 42, 43, 44];
  const styles = STYLES.replace('<cellXfs count="11">', `<cellXfs count="${11 + ids.length}">`).replace("</cellXfs>", `${ids.map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join("")}</cellXfs>`);
  const rows = ids.map((id, at) => row(at + 1, [num(`A${at + 1}`, 1234.5625, 11 + at), num(`B${at + 1}`, -3.25, 11 + at), num(`C${at + 1}`, 0, 11 + at)])).join("");
  const codes = await openDesk(path.join(temporary, "codes"), zipBuffer(book({ sheets: [{ name: "一", xml: ws(rows) }], styles })));
  const all = ids.flatMap((_, at) => ["A", "B", "C"].map((letter) => `${letter}${at + 1}`));
  for (const change of [{ decimals: 1 }, { decimals: 1 }, { decimals: -1 }, { bold: true }]) {
    assert.ok((await look(codes, "一", all, change)).ok);
    await keep(codes, "一", all, change, [], null);
  }
  codes.sheets.close();

  // ---------- number formats of the reader's own: the kinds taken, then each letter and sign outside quotes (of Chinese and Korean one in sixteen) ----------
  {
    const signs = [];
    for (let at = 0x80; at <= 0x1ffff; at += 1) {
      const sign = at >= 0xd800 && at < 0xe000 ? "" : String.fromCodePoint(at);
      if (sign && (at % 16 === 0 || !/[\p{Script=Han}\p{Script=Hangul}]/u.test(sign)) && formatWritten(`0${sign}`)) signs.push(sign);
    }
    assert.ok(signs.length > 3000, String(signs.length));
    const own = [...CODES_TAKEN, ...Array.from({ length: Math.ceil(signs.length / 40) }, (_, i) => `0${signs.slice(i * 40, i * 40 + 40).join("")}`)];
    const sheet = ws(own.map((_, at) => row(at + 1, [num(`A${at + 1}`, 1234.5625, 0), inl(`B${at + 1}`, "字", 0)])).join(""), { head: '<cols><col min="1" max="2" width="250" customWidth="1"/></cols>' });
    for (let from = 0; from < own.length; from += 60) { // (as many as a page is given at once)
      const some = own.slice(from, from + 60);
      const at = await openDesk(path.join(temporary, `own${from}`), zipBuffer(book({ sheets: [{ name: "一", xml: sheet }] })));
      const answer = await at.sheets.edit("doc", { kind: "several", current: true, ops: [{ kind: "look", sheet: "一", looks: some.map((code, r) => ({ area: [r, 0, r, 1], look: { code } })) }] });
      assert.ok(answer.ok, answer.message);
      await keep(at, "一", some.flatMap((_, r) => [`A${r + 1}`, `B${r + 1}`]), `codes from ${from}: ${some[0]}`, [], null);
      at.sheets.close();
    }
    for (const [i, code] of CODES_NOT_OPENED.entries()) {
      const bad = STYLES.replace(/<numFmts count="2">/, '<numFmts count="3">').replace("</numFmts>", `<numFmt numFmtId="200" formatCode="${esc(code).replace(/"/g, "&quot;")}"/></numFmts>`).replace('<cellXfs count="11">', '<cellXfs count="12">').replace("</cellXfs>", '<xf numFmtId="200" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>');
      await fs.writeFile(path.join(asked, `x${String(i).padStart(3, "0")}.xlsx`), zipBuffer(book({ sheets: [{ name: "一", xml: ws(row(1, [num("A1", 5, 11)])) }], styles: bad })));
    }
  }
  stopSheetPool();

  // ---------- what Excel says ----------
  const said = execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "../fixtures/xlsx/edit/answers.ps1"), "-Folder", asked], { encoding: "utf8", windowsHide: true, timeout: 300_000, env: { ...process.env, TEMP: own, TMP: own } });
  const answerOf = async (name) => JSON.parse(await fs.readFile(path.join(asked, `${name}.json`), "utf8").catch(() => assert.fail(said)));
  const before = await answerOf("a000");
  const cellsOf = (sheet) => new Map(sheet.cells.map((cell) => [cell.a, cell]));
  const differ = [];
  let shown = 0;
  let worked = 0;
  for (const { name, sheet, cells, change, added, from: first } of kept) {
    const answer = await answerOf(name);
    const about = `${name} ${sheet} ${JSON.stringify(change)}`;
    assert.equal(answer.opens, true, `${about}: ${answer.refusal}`);
    const from = first ? before : null;
    if (from) {
      assert.deepEqual(answer.names, from.names, about);
      assert.deepEqual(answer.sheets.map((each) => each.name), [...from.sheets.map((each) => each.name), ...added], about);
      answer.sheets.slice(0, from.sheets.length).forEach((each, i) => {
        const { cells: now, ...objects } = each;
        const { cells: then, ...had } = from.sheets[i];
        assert.deepEqual(objects, had, `${about}: ${each.name} with what it had`);
        // (every value but those of what changes as Excel opens it: the clock, chance)
        const old = new Map(then.map((cell) => [cell.a, cell]));
        for (const cell of now) if (!/NOW|TODAY|RAND/.test(cell.f ?? "")) assert.deepEqual([cell.v, cell.f, cell.array, cell.spill], [old.get(cell.a)?.v, old.get(cell.a)?.f, old.get(cell.a)?.array, old.get(cell.a)?.spill], `${about}: ${each.name}!${cell.a}`);
        assert.equal(now.length, then.length, about);
      });
    }
    const theirs = cellsOf(answer.sheets.find((each) => each.name === sheet));
    for (const [address, cell] of cells) {
      const excel = theirs.get(address);
      assert.ok(excel && cell, `${about}: ${address}`);
      assert.deepEqual([excel.bold ?? false, excel.italic ?? false], [cell.b === 1, cell.i === 1], `${about}: ${address} bold and italic`);
      shown += 1;
      if (cell.s === "uncalculated") {
        assert.ok(excel.text && !excel.text.startsWith("#"), `${about}: ${address}, worked out by Excel: ${excel.text}`);
        worked += 1;
        continue;
      }
      // (Excel fills a code's `*` to the column's width: the page does so too, the words go without)
      const words = (text) => text.replace(/[\s\u00a0]+/g, "");
      if (words(excel.text) !== words(cell.t)) differ.push(`${about}: ${address} Excel ${JSON.stringify(excel.text)} (${excel.nf ?? "General"}), Gallery ${JSON.stringify(cell.t)}`);
    }
  }
  assert.deepEqual(differ, [], "Excel shows what Gallery shows");
  for (const [i, code] of CODES_NOT_OPENED.entries()) assert.notEqual((await answerOf(`x${String(i).padStart(3, "0")}`)).opens, true, `Excel opens a file with ${code}: no need to refuse it`);
  const [theirName, ourName] = await Promise.all(["r000", "r001"].map(answerOf));
  assert.deepEqual({ ...ourName, file: null }, { ...theirName, file: null }, "a sheet called another name");
  assert.ok(ourName.opens && ourName.sheets.some(({ chartValues }) => chartValues?.length === 6) && ourName.names.length === 4, JSON.stringify(ourName.names));
  assert.ok(worked >= 3, `${worked} without a result`);
  console.log(`sheet-looks-excel: ${kept.length} workbooks given other looks and sheets open in Excel with no repair and with all they had, ${shown} cells bold, italic and shown as Gallery shows them.`);
}
