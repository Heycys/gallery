import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { quoteSheet, parseAt } from "../editor/page/sheet-view/map.mjs";
import { lettersOf } from "../formats/xlsx/index.mjs";
import { createSheetOriginals } from "../server/sheet-originals.mjs";
import { stopSheetPool } from "../server/sheet-pool.mjs";
import { refused } from "../server/sheet-said.mjs";
import { formatById } from "../shared/format-rows.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { sheetNameProblem } from "../shared/sheet-names.mjs";
import { commandArguments, RetiredError, slugRefusal, UsageError } from "./arguments.mjs";
import { fileArgument, fileNamed } from "./markdown-docs.mjs";
import { askFolderEdits } from "./markdown-edits.mjs";
import { openBook, problemSaid } from "./sheet-docs.mjs";
import { areaGiven, areaOf, areaSaid, isColumns, lookOf, lookSaid, widthOf } from "./sheet-looks.mjs";

// gallery cells <file.xlsx|.xlsm> [--add-sheet <name>] [--set <sheet!cell=value>] [--look <area=look>] [--width <columns=width>] [--from
// <file.json>] [--accept-warnings] [--json] (./usage.mjs; docs/folders.md "Excel workbooks", "The commands"): cells of a workbook changed in its file by Gallery's own patch, the one the page's edits use
// (src/server/sheet-writes.mjs: the route POST …/__gallery/folder/sheet-edit { slug, op, agent: true }, through the running server so
// that an open page follows, else by the light mount's runtime of that one file under the same locks). An Agent that changed a
// workbook with its own tools lost charts, and formulas without results. All that one run asks is written or none of it; the command reads
// the sheet names first, and takes no other look of its own: what may be changed, and what the words are, the server says. Several kinds in
// one run go as one op ("several"), in the order a person would take: the sheets put in, how cells look, then what is typed into them (so
// 007 stays words in a column just made text, 12 is 12% in one made percent), then the columns' widths, which "auto" takes from all of it.
// The words of areas and looks are ./sheet-looks.mjs's.
// gallery cells <file> --rename <old name=new name>: a sheet called another name by the same route, everywhere the workbook names it.

/** The most cells of one run (src/server/sheet-writes.mjs CELLS_MOST). */
const CELLS_MOST = 10_000;
/** The most bytes of a --from file. */
const FROM_MOST = 8 * 1024 * 1024;
/** The most lines of a kind a run prints (the rest counted). */
const LINES_MOST = 40;
const ROWS = 1_048_576;
const COLS = 16_384;
/** How long the command waits for the server's answer (ms): a large workbook takes seconds, and it may still be writing after. */
const WAIT = 150_000;

const ONE = "Name one workbook, then what to change: gallery cells <file.xlsx> [--set <sheet!cell=value>] [--look <area=look>] [--width <columns=width>] [--add-sheet <name>] [--from <file.json>], each as often as needed; or a sheet's new name: gallery cells <file.xlsx> --rename <name=new name>.";
const SHAPE = 'a cell is written <sheet>!<cell>=<value>, such as "销售!B12=120", \'Q1 report\'!C3=苹果, or B12=120 where the workbook has one sheet';

const cellName = (r, c) => `${lettersOf(c)}${r + 1}`;
const refOf = (name, r, c) => `${quoteSheet(name)}!${cellName(r, c)}`;
const cut = (text) => {
  const one = String(text).replace(/\r\n|\r|\n/g, "↵");
  return one.length > 60 ? `${one.slice(0, 57)}…` : one;
};

// The place a word names: { sheet (null: none named), r, c }, or null. `$` signs are let by.
function placeOf(word) {
  const found = parseAt(word);
  return found && found.row >= 0 && found.row < ROWS && found.col >= 0 && found.col < COLS ? { sheet: found.sheet, r: found.row, c: found.col } : null;
}

// --set's value: the sheet in quotes, no sheet, or a sheet's name as it is (the last: a name may hold a "!" or an "=").
const QUOTED = /^\s*('(?:[^']|'')+'!\$?[A-Za-z]{1,3}\$?\d{1,7})\s*=([\s\S]*)$/;
const BARE = /^\s*(\$?[A-Za-z]{1,3}\$?\d{1,7})\s*=([\s\S]*)$/;
const NAMED = /^\s*([\s\S]+?!\$?[A-Za-z]{1,3}\$?\d{1,7})\s*=([\s\S]*)$/;

/** A --set's word as { sheet, r, c, text }. */
export function setOf(word) {
  const found = QUOTED.exec(word) ?? BARE.exec(word) ?? NAMED.exec(word);
  const place = found && placeOf(found[1]);
  if (!place) {
    const range = /^[^=]*[A-Za-z]{1,3}\$?\d+:\$?[A-Za-z]{1,3}\$?\d+\s*=/.test(word);
    throw new UsageError(range ? `--set ${cut(word)}: one cell at a time (no ranges): give a --set for each, or a --from file.` : `--set ${cut(word)}: ${SHAPE}.`);
  }
  return { ...place, text: found[2] };
}

/** A --look's word as { sheet, area, look }. */
export function lookGiven(word) {
  const found = areaGiven(word);
  if (!found) throw new UsageError(`--look ${cut(word)}: an area, "=" and how it looks, such as "销售!A1:D1=bold fill:blue", B:B=money, 3:3=no-bold.`);
  return { sheet: found.sheet, area: found.area, look: lookOf(found.words, `--look ${cut(word)}`) };
}
/** A --width's word as { sheet, area, width }. */
export function widthGiven(word) {
  const found = areaGiven(word);
  if (!found || !isColumns(found.area)) throw new UsageError(`--width ${cut(word)}: whole columns, "=" and the width, such as A=20, 销售!B:D=12, A:D=auto.`);
  return { sheet: found.sheet, area: found.area, width: widthOf(found.words, `--width ${cut(word)}`) };
}

const plain = (value) => value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value));
const wordsOfKey = { sheet: "a string", cell: "such as \"B12\" or \"销售!B12\"", area: "such as \"B2:D9\" or \"销售!B:B\"", look: "a string, as --look's: \"bold fill:blue\"", width: "a number of characters, or \"auto\"", value: "a string, a number, true, false or null", was: "a string, a number, true, false or null" };

/**
 * What a --from file gives ([{ sheet, cell, value, was }] or { sheet?, cells: […] }, which may be an item of the list too), one after another:
 * { sheet, r, c, text | value, was? }, and of an item with a look or a width (its place an "area", or a cell) { sheet, area, look } and
 * { sheet, area, width }.
 */
export function fromData(data, name) {
  const bad = (words) => new UsageError(`--from ${name}: ${words}`);
  const list = Array.isArray(data) ? data : Array.isArray(data?.cells) ? data.cells : null;
  if (!list) throw bad('it holds [{"sheet": "销售", "cell": "B12", "value": 120, "was": 100}, …] or { "cells": [ … ] }.');
  const itemOf = (each, which, all) => {
    if (!each || typeof each !== "object" || Array.isArray(each)) throw bad(`${which} is not an object.`);
    const unknown = Object.keys(each).find((key) => !Object.hasOwn(wordsOfKey, key));
    if (unknown) throw bad(`${which} has "${unknown}": an item holds sheet, cell (or area), value, was, look and width.`);
    const key = Object.hasOwn(each, "area") ? "area" : "cell";
    const words = each[key];
    if (typeof words !== "string" || (key === "area" && Object.hasOwn(each, "cell"))) throw bad(`${which} needs "cell", ${wordsOfKey.cell}, or for a look or a width "area", ${wordsOfKey.area}.`);
    const typed = Object.hasOwn(each, "value") || Object.hasOwn(each, "was");
    if (typed ? !Object.hasOwn(each, "value") : !Object.hasOwn(each, "look") && !Object.hasOwn(each, "width")) throw bad(`${which} (${cut(words)}) needs "value" (null empties the cell), "look" or "width".`);
    if (typed && key === "area") throw bad(`${which}: a value goes into one "cell", not into "area" ${cut(words)}.`);
    if (Object.hasOwn(each, "look") && typeof each.look !== "string") throw bad(`${which}: "look" is ${wordsOfKey.look}.`);
    if (Object.hasOwn(each, "width") && !["string", "number"].includes(typeof each.width)) throw bad(`${which}: "width" is ${wordsOfKey.width}.`);
    for (const key of ["value", "was"]) {
      if (Object.hasOwn(each, key) && !plain(each[key])) throw bad(`${which}: "${key}" is ${wordsOfKey[key]}.`);
      // (JSON's numbers past 15 digits are not the ones written: an order number, an identity card)
      if (Number.isInteger(each[key]) && Math.abs(each[key]) >= 1e15) throw bad(`${which}: a number of more than 15 digits is written as a string ("value": "'…" keeps it as words).`);
    }
    const place = key === "cell" ? placeOf(words) : null;
    const area = key === "area" ? areaOf(words) : place && { sheet: place.sheet, area: [place.r, place.c, place.r, place.c] };
    if (!area) throw bad(`${which}: ${cut(words)} is not ${key === "cell" ? "a cell (B12, or 销售!B12; one cell each)" : "an area (B2:D9, whole columns B:D, whole rows 3:5, 销售! before them)"}.`);
    if (Object.hasOwn(each, "width") && !isColumns(area.area)) throw bad(`${which}: a width is of whole columns ("area": "B:D"), not of ${cut(words)}.`);
    const sheet = each.sheet ?? area.sheet ?? all ?? null;
    if (sheet !== null && typeof sheet !== "string") throw bad(`${which}: "sheet" is ${wordsOfKey.sheet}.`);
    if (each.sheet !== undefined && area.sheet !== null && each.sheet !== area.sheet) throw bad(`${which} names two sheets: "${each.sheet}" and ${cut(words)}.`);
    return [
      ...(typed ? [{ sheet, r: place.r, c: place.c, ...(typeof each.value === "string" ? { text: each.value } : { value: each.value }), ...(Object.hasOwn(each, "was") ? { was: each.was } : {}) }] : []),
      ...(Object.hasOwn(each, "look") ? [{ sheet, area: area.area, look: lookOf(each.look, `--from ${name}: ${which}`) }] : []),
      ...(Object.hasOwn(each, "width") ? [{ sheet, area: area.area, width: widthOf(each.width, `--from ${name}: ${which}`) }] : []),
    ];
  };
  const groupOf = ({ sheet = null, cells }, which) => cells.flatMap((each, at) => itemOf(each, `${which}item ${at + 1}`, sheet));
  if (!Array.isArray(data)) return groupOf(data, "");
  return list.flatMap((each, at) => {
    const group = each && typeof each === "object" && Array.isArray(each.cells);
    if (group && Object.keys(each).some((key) => key !== "sheet" && key !== "cells")) throw bad(`item ${at + 1} has "cells": beside them it holds "sheet" alone.`);
    return group ? groupOf(each, `item ${at + 1}, `) : itemOf(each, `item ${at + 1}`, null);
  });
}

// The file's words: UTF-8 (with a mark or not), or the UTF-16 Windows PowerShell writes.
const decoded = (bytes) => (bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.toString("utf16le", 2) : bytes.toString("utf8").replace(/^\uFEFF/, ""));

async function fromFile(name) {
  const file = path.resolve(name);
  let bytes;
  try {
    const stat = await fs.stat(file);
    if (stat.size > FROM_MOST) throw new UsageError(`--from ${name}: larger than ${FROM_MOST / 1024 / 1024} MB.`);
    bytes = await fs.readFile(file);
  } catch (error) {
    if (error instanceof UsageError) throw error;
    throw new UsageError(`--from ${name}: the file cannot be read (${error.code ?? error.message}).`);
  }
  let data;
  try {
    data = JSON.parse(decoded(bytes));
  } catch (error) {
    throw new UsageError(`--from ${name}: not JSON (${error.message}).`);
  }
  return fromData(data, name);
}

// ---------- the sheets ----------

const KIND_SAID = { chartsheet: "图表工作表", dialogsheet: "对话框工作表", macrosheet: "宏工作表" };

// Each cell's sheet as the workbook names it (exactly, else any case), a cell naming none the one sheet there is; or { refused }.
function sheetNamed(book, asked) {
  const shown = book.sheets.filter((sheet) => sheet.state === "visible");
  const list = shown.filter((sheet) => sheet.kind === "worksheet").map((sheet) => `「${sheet.name}」`).join("、");
  if (asked === null) {
    const worksheets = shown.filter((sheet) => sheet.kind === "worksheet");
    return worksheets.length === 1 ? { name: worksheets[0].name } : { refused: `要说是哪张表：这个工作簿${list ? `有${list}` : "没有可以改的工作表"}，写成 "表名!B12=值"` };
  }
  const found = book.sheets.find((sheet) => sheet.name === asked) ?? book.sheets.find((sheet) => sheet.name.toLowerCase() === asked.toLowerCase());
  if (!found) return { refused: `这个工作簿里没有叫「${asked}」的工作表${list ? `：有${list}` : ""}` };
  if (found.state !== "visible") return { refused: `工作表「${found.name}」在文件里是隐藏的：Gallery 不改它（要改，让用户在 Excel 里取消隐藏）` };
  if (found.kind !== "worksheet") return { refused: `「${found.name}」是${KIND_SAID[found.kind] ?? found.kind}：没有格子` };
  return { name: found.name };
}

/** --rename's word as { from, to }: the name before its first "=" that a sheet of `names` has (a name may hold one), quoted or not. */
export function renameOf(word, names) {
  const plainName = (name) => (/^'[\s\S]*'$/.test(name) && name.length > 1 ? name.slice(1, -1).replaceAll("''", "'") : name);
  for (let at = word.indexOf("="); at >= 0; at = word.indexOf("=", at + 1)) {
    const asked = plainName(word.slice(0, at).trim());
    const from = names.find((name) => name === asked) ?? names.find((name) => name.toLowerCase() === asked.toLowerCase());
    if (from !== undefined) return { from, to: word.slice(at + 1).trim() };
  }
  return null;
}

// ---------- what a refusal says ----------

const EXCEL = "这个工作簿 Gallery 只读：让用户在 Excel 或 WPS 里改";
// The words of a refusal that are not the server's (those are the page's: src/server/sheet-said.mjs), and what to do next.
const SAID = {
  open: { message: "Excel 或别的程序正开着这个文件", next: "让用户关掉它（Excel 里关掉这个工作簿），再运行一次" },
  formula: { next: "照原因改好公式再运行（Gallery 写不了的，请用户在 Excel 里写）；要写以 = 开头的文字，在前面加一个 '" },
  locked: { next: "受保护工作表里锁着的格子，要用户在 Excel 里撤销保护后才能改；问用户，或只改没锁的格子" },
  "table-header": { next: "表头是表格的列名，公式按名字引用它：让用户在 Excel 里改；下面的数据格可以改" },
  "table-totals": { next: "汇总行由表格自己算：改上面的数据格，汇总会跟着变" },
  pivot: { next: "透视表由它的数据源算出来：改数据源那张表，再让用户在 Excel 里刷新透视表" },
  array: { next: "数组公式要整个一起改（在 Excel 里）；改它引用的输入格，结果会跟着变" },
  "data-table": { next: "模拟运算表要在 Excel 里改；改它引用的输入格" },
  rich: { next: "这一格里是图片或别的类型的内容：让用户在 Excel 里改" },
  shared: { next: "下面的公式是跟着这一格写的：让用户在 Excel 里改；或只改别的格子" },
  merged: { next: "合并的一格只放一个值：只写左上角那一格" },
  covered: { next: "合并的区域只有左上角那一格能放内容：写它（上面每行写明左上角是哪一格）" },
  was: { next: "照上面现在的内容重新定要写什么，再运行（带新的 was，或者不带）" },
  rule: { next: "换成规则允许的值再运行；这是用户在工作簿里定的规则（Excel 的「数据验证」），要改规则让用户在 Excel 里改" },
  cells: { next: "去掉改不了的那几格再运行，或者让用户在 Excel 里改它们" },
  name: { next: "换一个名字再运行" }, structure: { next: EXCEL }, named: { next: EXCEL },
  long: { next: "把字数减到一格放得下，或分到几格里" },
  "look-locked": { next: "让用户在 Excel 里撤销保护，或者允许「设置单元格格式」，再改样子；没锁的格子里的内容照样能写" },
  "columns-locked": { next: "让用户在 Excel 里撤销保护，或者允许「设置列格式」，再改列宽" },
  "as-shown": { next: "去掉数字格式再运行（加粗、颜色、对齐可以改），或者让用户在 Excel 里改" },
  "format-code": { next: "用现成的名字（number、thousands、money、percent、date、time、text），或者照 Excel 的写法，例如 format:0.0%、format:#,##0\"元\"、format:yyyy-mm-dd；单位这类字放在英文双引号里，第四段只管文字（@）" },
  "look-empty": { next: "写明是哪几格，例如 A1:D9；或者把内容放在同一条命令里一起写" },
  "too-many": { next: "分几次写" }, columns: { next: EXCEL },
  styles: { next: EXCEL }, "many-formats": { next: EXCEL }, many: { next: EXCEL }, "sheets-large": { next: EXCEL }, "file-large": { next: EXCEL }, formulas: { next: EXCEL }, partial: { next: EXCEL }, large: { next: EXCEL }, time: { next: EXCEL },
  signed: { next: "一改签名就失效：让用户在 Excel 里改并决定要不要重新签名" }, password: { next: EXCEL }, "shared-book": { next: EXCEL }, encoding: { next: EXCEL }, markup: { next: EXCEL }, order: { next: EXCEL }, kind: { next: EXCEL }, part: { next: EXCEL }, zip: { next: EXCEL }, "no-formula": { next: EXCEL },
  readonly: { next: "去掉文件的只读属性（或问用户）以后再运行" },
  link: { next: "这个文件还有别的名字（硬链接）：让用户先另存成独立的文件" },
  busy: { next: "等别的程序放开它再运行一次" },
  again: { next: "有别的程序在不停地写它：等它写完再运行" },
  between: { next: "等那个程序存完，再运行一次这条命令" },
  keep: { next: "Gallery 的数据文件夹写不进去：看 gallery doctor" },
  space: { next: "清出磁盘空间再运行" },
  format: { message: "这个文件在这里是只读的（版本库里的文件等），不能改" },
  sheet: { next: "先 gallery read 看现在有哪些工作表" },
  unread: { next: "文件现在读不出来（可能正在保存）：过一会儿再运行" },
  missing: { next: "文件被挪走或删掉了：找到它再运行" },
  value: { next: "换一个能放进一格的值" },
  body: { next: "这条命令给的内容不对（这是 Gallery 的问题）" },
};
// A rule of the workbook's that only warns or informs: written once the command says so.
const WARNED = "这条规则只是提醒，不拦着：确认就是要这样写，加上 --accept-warnings 再运行一次；拿不准就问用户";
const OLDER = { message: "跑着的 Gallery 是旧版本，做不了这件事", next: "gallery stop，再运行一次这条命令" };

// The words of `answer` (a refusal of the route) for the command: { reason, message, next, cells: [{ cell, reason?, message?, was?, now? }] }.
function refusalSaid(answer, book) {
  const nameOf = (at) => book.sheets[at]?.name ?? `#${at + 1}`;
  const older = ["older", "unknown", "method"].includes(answer.reason);
  const said = older ? OLDER : SAID[answer.reason] ?? {};
  const cells = (answer.cells ?? []).map((each) => {
    const out = { cell: refOf(nameOf(each.sheet ?? answer.sheet ?? 0), each.r, each.c) };
    if (each.into) out.message = `在合并区里，左上角是 ${refOf(nameOf(each.sheet ?? answer.sheet ?? 0), each.into.r, each.into.c)}`;
    if (each.message) out.message = each.message;
    if (each.result !== undefined) out.result = each.result; // (a formula's, that a rule does not let stand)
    if (each.own) out.workbookSays = [each.own.title, each.own.text].filter(Boolean).join("：");
    if (each.reason) out.reason = each.reason;
    if (each.now !== undefined) {
      out.was = each.was;
      out.now = { shown: each.now.cell?.t ?? "", value: each.now.raw ?? null, ...(each.now.cell?.s ? { state: each.now.cell.s } : {}), ...(each.now.formulaText ? { formula: each.now.formulaText } : each.now.formula ? { formula: true } : {}) };
    }
    return out;
  });
  const reason = answer.reason ?? "answer";
  // ("这一块里" is the page's: a pasted block. Where every cell held back is held for one reason, its next step is the one to take)
  const message = (said.message ?? answer.message ?? (reason === "timeout" ? "Gallery 的服务没有按时回答，它可能还在写" : `没有改（${reason}）`)).replace(/^这一块里有/, "有");
  const why = reason === "cells" && new Set(cells.map((each) => each.reason)).size === 1 ? SAID[cells[0].reason]?.next : null;
  const next = answer.ask === true ? WARNED : why ?? said.next ?? (reason === "timeout" ? "先用 gallery read 看清那几格现在是什么，再决定要不要重跑" : null);
  return { reason, message, next, cells, ...(answer.ask === true ? { warning: true } : {}) };
}

// What a cell holds now, in words: its formula with what it shows, else what it shows.
const heldSaid = ({ formula, shown }) => (formula ? `${typeof formula === "string" ? `公式 ${formula}` : "一个公式"}${shown === "" ? "" : `（显示 ${cut(shown)}）`}` : shown === "" ? "（空）" : ` ${cut(shown)}`);

// ---------- what a write says ----------

const TYPES = { number: "数字", text: "文字", bool: "布尔", error: "错误值" };
// A cell's look (the server's cellOf) as { shown, type, uncalculated? }; an empty cell { shown: "", type: "empty" }.
function valueSaid(look) {
  if (!look) return { shown: "", type: "empty" };
  if (look.s === "uncalculated") return { shown: "", type: "empty", uncalculated: true };
  if (look.s) return { shown: "⋯", type: look.y };
  return { shown: look.t, type: look.y };
}
const lineOf = (said) => (said.uncalculated ? "未计算" : said.type === "empty" ? "（空）" : `${cut(said.shown)}（${TYPES[said.type] ?? said.type}）`);

// The parts of a written answer: { cells, calculated, replaced }, `asked` the cells the command gave (sheet names resolved), `also` the
// formulas the sheets put in with them made others (answers, too).
function written(answer, asked, book, also) {
  const nameOf = (at) => book.sheets[at]?.name ?? `#${at + 1}`;
  const keyOf = (name, r, c) => `${name}\u0000${r},${c}`;
  const found = new Map((answer.cells ?? []).map((each) => [keyOf(nameOf(each.sheet ?? answer.sheet), each.r, each.c), each.cell]));
  const cells = asked.map((each) => {
    const key = keyOf(each.sheet, each.r, each.c);
    const base = { cell: refOf(each.sheet, each.r, each.c) };
    return found.has(key) ? { ...base, ...valueSaid(found.get(key)), typed: each.text, value: each.value } : { ...base, unchanged: true };
  });
  const calculated = new Map([...also, answer].flatMap(({ changed = [] }) => changed.map((each) => [keyOf(nameOf(each.sheet), each.r, each.c), { cell: refOf(nameOf(each.sheet), each.r, each.c), ...valueSaid(each.cell) }])));
  return {
    cells,
    calculated: [...calculated].filter(([key]) => !found.has(key)).map(([, each]) => each),
    replaced: (answer.replaced ?? []).map((each) => ({ cell: refOf(nameOf(each.sheet), each.r, each.c), formula: each.formula })),
  };
}

// The note a written cell needs, or null: what was typed became something the person may not have meant.
function noteOf(each) {
  if (each.uncalculated && /^\s*[=＝]/.test(each.typed ?? "")) return "公式写进去了，Gallery 算不了它的结果：Excel 打开就会算";
  if (typeof each.typed === "string" && each.type === "number" && /^\s*0\d/.test(each.typed) && !each.shown.startsWith("0")) return `写的是 ${cut(each.typed)}，格子里是数 ${cut(each.shown)}：要保留成文字，前面加一个 '`;
  if (typeof each.value === "number" && each.type === "number" && each.shown.endsWith("%") && Math.abs(each.value) >= 1) return `这是百分比格式的格子，--from 里的数照原样写（${each.value} 显示成 ${each.shown}）；要 ${each.value}% 就写 ${each.value / 100}`;
  return null;
}

async function originalOf(docId) {
  const data = dataDirectory();
  const last = await createSheetOriginals({ data }).offered(docId).catch(() => null);
  return last ? path.join(data, "workbooks", `${last.id}.xlsx`) : null;
}

// The lines of `list`, LINES_MOST of them: where they are more, those `first` says before the others, each in its place.
const some = (list, line, first = () => false) => {
  const said = list.length > LINES_MOST ? new Set([...list.filter(first), ...list.filter((each) => !first(each))].slice(0, LINES_MOST)) : null;
  return [...(said ? list.filter((each) => said.has(each)) : list).map(line), ...(said ? [`  …还有 ${(list.length - LINES_MOST).toLocaleString("en-US")} 个`] : [])];
};

// A sheet called another name: the op, and what it says (`fail` run's).
async function renamed(file, name, book, word, { json, fail }) {
  const named = renameOf(word, book.sheets.map((sheet) => sheet.name));
  const shown = book.sheets.filter((sheet) => sheet.state === "visible").map((sheet) => `「${sheet.name}」`).join("、");
  if (!named) return fail("sheet", `${name}：这个工作簿里没有叫「${cut(word.slice(0, word.indexOf("=")).trim())}」的工作表${shown ? `：有${shown}` : ""}`, { next: `gallery read ${name} 列出每张工作表` });
  if (book.sheets.find((sheet) => sheet.name === named.from).state !== "visible") return fail("sheet", `${name}：工作表「${named.from}」在文件里是隐藏的：Gallery 不改它（要改，让用户在 Excel 里取消隐藏）`);
  const op = { kind: "rename-sheet", request: `cli-${randomBytes(12).toString("hex")}`, sheet: named.from, name: named.to };
  const answer = await askFolderEdits(file, "/__gallery/folder/sheet-edit", { op, agent: true }, { wait: WAIT });
  if (!answer?.ok) {
    const said = refusalSaid(answer ?? {}, book);
    return fail(said.reason, `${name}：${said.message}`, said);
  }
  const original = answer.same ? null : await originalOf(file.docId);
  if (json) return console.log(JSON.stringify({ ok: true, file: file.file, version: answer.version, ...(answer.same ? { same: true } : {}), renamed: named, ...(original ? { original } : {}) }, null, 2));
  if (answer.same) return console.log(`${name}：这张工作表本来就叫「${named.to}」，什么也没写。`);
  console.log(`${name}：工作表「${named.from}」改名为「${named.to}」，公式、图表、名称和链接里写着它的地方一起改了。`);
  if (original) console.log(`今天第一次改之前的原样留在 ${original}`);
}

// ---------- the edits of a run ----------

// The ops of what is asked, in their order (above): `asked` the cells, `looks`, `widths` and `adds` (the sheets put in), sheets resolved.
function opsOf({ adds, looks, asked, widths }, warned) {
  const bySheet = (list) => [...Map.groupBy(list, (each) => each.sheet)];
  // (a whole column looks so as far as the cells go that this run writes)
  const reachOf = (sheet) => {
    const own = asked.filter((each) => each.sheet === sheet && (each.text ?? each.value ?? "") !== "");
    return { rows: own.reduce((most, { r }) => Math.max(most, r + 1), 0), cols: own.reduce((most, { c }) => Math.max(most, c + 1), 0) };
  };
  return [
    ...adds.map((name) => ({ kind: "add-sheet", name })),
    ...bySheet(looks).map(([sheet, own]) => ({ kind: "look", sheet, reach: reachOf(sheet), looks: own.map(({ area, look }) => ({ area, look })) })),
    ...(asked.length ? [{ kind: "cells", current: true, ...(warned ? { warned: true } : {}), cells: asked.map(({ sheet, r, c, text, value, was }) => ({ sheet, r, c, ...(text !== undefined ? { text } : { value }), ...(was !== undefined ? { was } : {}) })) }] : []),
    ...bySheet(widths).map(([sheet, own]) => {
      const columns = new Map(); // (the later word of a column stands)
      for (const { area: [, left, , right], width } of own) for (let c = left; c <= right; c += 1) columns.set(c, width === "auto" ? { c, fit: true } : { c, characters: width });
      return { kind: "widths", sheet, columns: [...columns.values()] };
    }),
  ];
}
// What an op is, where it stands in the file and what came after it does not.
const opSaid = ({ kind, name, sheet }) => ({ "add-sheet": `新工作表「${name}」`, look: `「${sheet}」的样子`, cells: "格子里的内容", widths: `「${sheet}」的列宽` })[kind];

// The looks and widths of a run as its answer says them: { looks: [{ area, look, to (what a whole column or row came to, its last `row` or
// `column` by itself too), unchanged }], widths: [{ columns, width, unchanged }], unwritten: [{ columns, hidden }] }.
function shapesOf(ops, answers, looks) {
  const out = { looks: [], widths: [], unwritten: [] };
  ops.forEach((op, at) => {
    const answer = answers[at];
    if (op.kind === "look") {
      looks.filter((each) => each.sheet === op.sheet).forEach(({ area, look }, i) => {
        const to = answer.areas[i];
        out.looks.push({ area: areaSaid(area, op.sheet), look: lookSaid(look), ...(area.includes(null) ? { to: areaSaid(to, op.sheet) } : {}), ...(area[2] === null ? { row: to[2] + 1 } : area[3] === null ? { column: lettersOf(to[3]) } : {}), ...(answer.same ? { unchanged: true } : {}) });
      });
    } else if (op.kind === "widths") {
      let run = null; // the columns side by side of one answer
      for (const { c, characters, hidden = false } of [...answer.columns].sort((a, b) => a.c - b.c)) {
        if (run && run.last === c - 1 && run.characters === characters && run.hidden === hidden) run.last = c;
        else out[characters === null ? "unwritten" : "widths"].push((run = { sheet: op.sheet, first: c, last: c, characters, hidden, same: answer.same === true }));
      }
    }
  });
  const columns = ({ sheet, first, last }) => areaSaid([0, first, null, last], sheet);
  return {
    looks: out.looks,
    widths: out.widths.map((run) => ({ columns: columns(run), width: run.characters, ...(run.same ? { unchanged: true } : {}) })),
    unwritten: out.unwritten.map((run) => ({ columns: columns(run), hidden: run.hidden })),
  };
}

/**
 * What a refused run left in the file, in words, and what to do then: `stands` its parts that are there (as opSaid says them), `between`
 * those another program may have written over, neither: none is; `next` what the refusal itself says to do.
 */
export function leftSaid({ stands = null, between = null, next = null }) {
  if (between) return { left: `前面这些写进去以后别的程序又存过这个文件，它们可能还在，也可能被盖掉了：${between.join("、")}；后面的没有写`, next: "先 gallery read 看清文件现在是什么，再把缺的写一次；已经在的不用再给（已经有的工作表再加一次会被拒）" };
  if (stands) return { left: `前面这些已经写进文件、没能撤回：${stands.join("、")}；后面的没有写`, next: `${next ? `${next}；` : ""}再运行时去掉已经写进文件的这几样` };
  return { left: "什么也没写", next };
}

// ---------- the command ----------

export async function run(argv) {
  const { positional, options, values } = commandArguments({ options: ["--json", "--accept-warnings"], values: ["--from", "--rename"], repeated: ["--set", "--look", "--width", "--add-sheet"], argv });
  if (positional.length !== 1) throw new UsageError(ONE);
  const json = options.has("--json");
  // (the command line's own looks over the file's)
  const given = [...(values.get("--set") ?? []).map(setOf), ...(values.has("--from") ? await fromFile(values.get("--from")) : []), ...(values.get("--look") ?? []).map(lookGiven), ...(values.get("--width") ?? []).map(widthGiven)];
  const [asked, looks, widths] = [given.filter(({ area }) => !area), given.filter(({ look }) => look), given.filter(({ width }) => width)];
  const adds = (values.get("--add-sheet") ?? []).map((name) => name.trim());
  const rename = values.get("--rename") ?? null;
  if (rename !== null && !rename.includes("=")) throw new UsageError(`--rename ${cut(rename)}: the sheet's name, "=" and its new name, such as --rename "Sheet1=销售".`);
  if (rename !== null && (given.length || adds.length)) throw new UsageError("--rename goes by itself: give the rest to another run.");
  if (!given.length && !adds.length && rename === null) throw new UsageError("Say what to change: --set <sheet!cell=value>, --look <area=look>, --width <columns=width>, --add-sheet <name>, --from <file.json>; or a sheet's new name: --rename <name=new name>.");
  if (asked.length > CELLS_MOST) throw new UsageError(`${asked.length.toLocaleString("en-US")} cells: at most ${CELLS_MOST.toLocaleString("en-US")} at once.`);

  const fail = (reason, message, { next: then = null, cells = [], warning = false, stands = null, between = null } = {}) => {
    const { left, next } = leftSaid({ stands, between, next: then });
    if (json) console.log(JSON.stringify({ ok: false, reason, message, ...(warning ? { warning } : {}), ...(stands ? { written: stands } : {}), ...(between ? { maybeWritten: between } : {}), ...(next ? { next } : {}), cells }, null, 2));
    else {
      console.error(`问题：${message}。${left}`);
      for (const each of cells.slice(0, LINES_MOST)) {
        const now = each.now ? `现在是${heldSaid(each.now)}，不是 ${JSON.stringify(each.was)}` : `${each.message ?? ""}${each.result === undefined ? "" : `，这个公式算出来是 ${cut(each.result) || "空的"}`}${each.workbookSays ? `（工作簿里写的提示：${cut(each.workbookSays)}）` : ""}`;
        console.error(`  ${each.cell}${now ? `：${now}` : ""}`);
      }
      if (cells.length > LINES_MOST) console.error(`  …还有 ${cells.length - LINES_MOST} 格`);
      if (next) console.error(`下一步：${next}`);
    }
    process.exitCode = 1;
  };

  const file = await fileNamed(positional[0], { loose: true, bytes: true });
  if (!file) throw new RetiredError(slugRefusal(positional[0]));
  if (file.refused) return fail("refused", file.refused.replace(/。$/, ""));
  const name = fileArgument(file);
  if (formatById(file.format)?.binary !== true) return fail("format", `${name} 不是 Excel 工作簿（.xlsx、.xlsm）：gallery cells 只改工作簿`, { next: "别的文件（CSV、Markdown、网页……）直接用你的工具改那几行；旧版 .xls 让用户另存为 .xlsx" });
  if (!file.docId) {
    const { UNWRITABLE_SAID, unwritableData } = await import("../server/file-mount.mjs");
    const sandboxed = file.passed ? null : await unwritableData();
    return fail(file.passed ? "passed" : "unwritable", file.passed ? `侧栏不列出 ${name}（被 .gitignore 或文件夹设置排除了），Gallery 不改它` : sandboxed ? `${name}：${UNWRITABLE_SAID(sandboxed)}` : `${name} 没能在 Gallery 里打开`);
  }

  try {
    const opened = await openBook(file.file);
    if (!opened.ok) return fail(opened.problem, `${name}：${problemSaid(opened.problem).replace(/。$/, "")}`);
    const { book } = opened;
    if (rename !== null) return await renamed(file, name, book, rename, { json, fail });
    for (const [at, sheet] of adds.entries()) {
      const names = [...book.sheets.map((each) => each.name), ...adds.slice(0, at)];
      const what = sheetNameProblem(sheet, names);
      if (what) return fail("name", `${name}：${refused("name", { what, name: sheet, names }).message}`, { next: what === "taken" ? "已经有这张表：去掉 --add-sheet，直接写它；或者换一个名字" : SAID.name.next });
    }
    // (the workbook as it is once they are in it; where no sheet is named, the one there is now is meant)
    const next = { ...book, sheets: [...book.sheets, ...adds.map((sheet) => ({ name: sheet, state: "visible", kind: "worksheet" }))] };
    for (const each of given) {
      const named = sheetNamed(each.sheet === null ? book : next, each.sheet);
      if (named.refused) return fail("sheet", `${name}：${named.refused}`, { next: `gallery read ${name} 列出每张工作表${adds.length ? "" : "；要新加一张，加上 --add-sheet <名字>"}` });
      each.sheet = named.name;
    }
    const twice = asked.find((each, at) => asked.findIndex((other) => other.sheet === each.sheet && other.r === each.r && other.c === each.c) !== at);
    if (twice) return fail("twice", `${refOf(twice.sheet, twice.r, twice.c)} 写了两次`, { next: "每个格子只给一次" });

    const ops = opsOf({ adds, looks, asked, widths }, options.has("--accept-warnings"));
    const alone = ops.length === 1 && asked.length > 0;
    const op = { ...(alone ? ops[0] : { kind: "several", ops }), request: `cli-${randomBytes(12).toString("hex")}` };
    const whole = await askFolderEdits(file, "/__gallery/folder/sheet-edit", { op, agent: true }, { wait: WAIT });
    if (!whole?.ok) {
      const said = refusalSaid(whole ?? {}, next);
      const where = said.reason !== "between" && ["look", "widths"].includes(ops[whole?.at]?.kind) ? `「${ops[whole.at].sheet}」` : "";
      const parts = (count) => (count ? ops.slice(0, count).map(opSaid) : null);
      return fail(said.reason, `${name}${where}：${said.message}`, { ...said, stands: parts(whole?.stands), between: parts(whole?.between) });
    }
    const answers = alone ? [whole] : whole.answers;
    // (no cell was typed: an answer with nothing in it)
    const answer = asked.length ? answers[ops.findIndex(({ kind }) => kind === "cells")] : { same: true };
    const out = written(answer, asked, next, answers.filter((_, at) => ops[at].kind === "add-sheet"));
    const shapes = shapesOf(ops, answers, looks);
    const original = whole.same ? null : await originalOf(file.docId);
    // (the server's short answer, where what it wrote could not be read back: docs/folders.md "Once the file is renamed")
    const blind = !answer.same && !(answer.cells ?? []).length;
    // the cells written whose rule (Excel's data validation) Gallery cannot judge
    const unchecked = answer.unchecked ? { count: answer.unchecked.count, cells: answer.unchecked.cells.map((each) => refOf(next.sheets[each.sheet]?.name ?? `#${each.sheet + 1}`, each.r, each.c)) } : null;
    const uncalculated = answer.uncalculated ? { count: answer.uncalculated.count, first: answer.uncalculated.first ? refOf(answer.uncalculated.first.name, answer.uncalculated.first.r, answer.uncalculated.first.c) : null } : answer.uncalculated ?? null;
    if (json) {
      console.log(JSON.stringify({
        ok: true, file: file.file, version: whole.version, ...(whole.same ? { same: true } : {}),
        ...(adds.length ? { addedSheets: adds } : {}), ...(looks.length ? { looks: shapes.looks.map(({ row, column, ...each }) => each) } : {}), ...(widths.length ? { widths: shapes.widths, ...(shapes.unwritten.length ? { widthsNotWritten: shapes.unwritten } : {}) } : {}),
        cells: blind ? out.cells.map(({ cell }) => ({ cell })) : out.cells.map(({ typed, value, ...each }) => ({ ...each, ...(noteOf({ ...each, typed, value }) ? { note: noteOf({ ...each, typed, value }) } : {}) })),
        calculated: out.calculated, ...(answer.more ? { more: true } : {}), replacedFormulas: out.replaced, ...(unchecked ? { uncheckedRules: unchecked } : {}),
        uncalculated: answer.same ? null : uncalculated, manualCalculation: answer.manual === true, ...(original ? { original } : {}),
      }, null, 2));
      return;
    }
    const same = (each) => (each.unchanged && !whole.same ? "（本来就是这样）" : "");
    if (whole.same) console.log(`${name}：${alone ? "这几格" : ""}本来就是这样，什么也没写。`);
    else if (!asked.length) console.log(`写好了 ${name}：`);
    else if (blind) console.log(`写好了 ${name}，但没能读回写进去的格子：用 gallery read ${name} 看一眼。`);
    else {
      console.log(`写好了 ${name}（${out.cells.filter((each) => !each.unchanged).length} 格）：`);
      // (of a long table what a formula came to, and what became something else than was typed, is news: the rest is as it was given)
      const news = (each) => /^\s*[=＝]/.test(each.typed ?? "") || noteOf(each) !== null;
      for (const line of some(out.cells, (each) => (each.unchanged ? `  ${each.cell} 本来就是这样` : `  ${each.cell} = ${lineOf(each)}${noteOf(each) ? `  提示：${noteOf(each)}` : ""}`), news)) console.log(line);
    }
    if (!whole.same) {
      if (adds.length) console.log(`新工作表：${adds.map((sheet) => `「${sheet}」`).join("、")}`);
      if (shapes.looks.length) for (const line of ["样子：", ...some(shapes.looks, (each) => `  ${each.area} = ${each.look}${each.row ? `（到第 ${each.row} 行）` : each.column ? `（到 ${each.column} 列）` : ""}${same(each)}`)]) console.log(line);
      if (shapes.widths.length) console.log(`列宽：${shapes.widths.map((each) => `${each.columns} = ${each.width}${same(each)}`).join("、")}`);
    }
    for (const { columns, hidden } of shapes.unwritten) console.log(`提示：${columns} ${hidden ? "在文件里是隐藏的" : "里没有内容，量不出多宽"}，列宽没有改`);
    for (const each of out.replaced.slice(0, LINES_MOST)) console.log(`提示：${each.cell} 原来是公式${each.formula ? ` ${each.formula}` : "（照着上面格子写的）"}，现在是写死的内容`);
    if (unchecked) console.log(`提示：有 ${unchecked.count.toLocaleString("en-US")} 格带着 Gallery 判断不了的规则（自定义公式、算出来的清单，或者公式还没有结果等），写进去了，但没有核对：${unchecked.cells.slice(0, 5).join("、")}${unchecked.count > 5 ? " 等" : ""}`);
    if (out.calculated.length) {
      console.log(`跟着变的公式 ${out.calculated.length.toLocaleString("en-US")} 个${answer.more ? "（只列了一部分）" : ""}：`);
      for (const line of some(out.calculated, (each) => `  ${each.cell} = ${lineOf(each)}`)) console.log(line);
    } else if (answer.unlisted) console.log(`跟着变的公式很多（超过 5 万个），这里不一一列出：用 gallery read ${name} 看结果`);
    if (!answer.same && uncalculated?.count) console.log(`提示：这个工作簿现在有 ${uncalculated.count.toLocaleString("en-US")} 个公式没有结果（第一个在 ${uncalculated.first}）：${book.fullCalc ? "它要求打开时重新计算（fullCalcOnLoad），这样的工作簿 Gallery 一个公式也不算，" : "Gallery "}显示「未计算」，不是 0；用 Excel 打开存一次就有结果`);
    if (!answer.same && answer.uncalculated === null) console.log(`提示：公式的结果没能读回：用 gallery read ${name} 看一眼`);
    if (!answer.same && answer.manual) console.log("提示：这个工作簿设为手动计算，Excel 打开后要按 F9 才会重算");
    if (original) console.log(`今天第一次改之前的原样留在 ${original}`);
  } finally {
    stopSheetPool();
  }
}
