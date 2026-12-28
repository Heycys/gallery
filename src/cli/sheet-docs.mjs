import { parseAt, quoteSheet as sheetAddress } from "../editor/page/sheet-view/map.mjs";
import { digitOf } from "../formats/xlsx/digits.mjs";
import { createDisplay } from "../formats/xlsx/display.mjs";
import { typedFormula } from "../formats/xlsx/formula/index.mjs";
import { KIND, createSheetStore, lettersOf, limitsOf, rangeOf } from "../formats/xlsx/index.mjs";
import { runSheet, stopSheetPool } from "../server/sheet-pool.mjs";
import { charactersOfPx, plainPx } from "../shared/column-widths.mjs";
import { fileLanguage } from "../shared/file-language.mjs";
import { versionOfFile, versionSaid } from "./locate.mjs";
import { fileArgument, folderLine } from "./markdown-docs.mjs";
import { areaSaid, formatWords, looksIn, widthsIn } from "./sheet-looks.mjs";

// gallery read and gallery check of an Excel workbook (.xlsx, .xlsm: X5 of the Excel work; docs/folders.md "Excel workbooks", "The
// commands"), as the page shows it: the sheets as the file lists them, each cell as it shows (the number format applied: a date, a
// percent, a leading zero), a formula's result as the file kept it (a formula the file keeps none of is 「未计算」, never 0), the
// hidden sheets, rows and columns of the file left out. Read only: it writes nothing and keeps no version of the file (the plan's no
// history). Read as the server reads it, in the same worker and within the same limits (../server/sheet-pool.mjs, the reader of
// ../formats/xlsx/; GALLERY_SHEET_* make them smaller), in this process: never the server's, no server needed.
//   gallery read <file> [--sheet <name>] [--rows <N | N-M>] [--looks] [--format full|text|markdown|json]
//       the directory (each sheet: its name, whether it shows, the rows and columns its <dimension> says) and the rows of the file's
//       active sheet (the one asked with --sheet): rows 1 to 50, or --rows (the sheet's own row numbers, those hidden left out);
//       at most ROWS_MOST rows or BYTES_MOST bytes of them, said where it stops. --looks: how those rows' cells look (bold, colours,
//       number formats …) and how wide the sheet's columns are, in the words gallery cells takes (./sheet-looks.mjs).
//   gallery check <file>...   whether it reads, and what its sheets will show: the formulas that have no result, the workbook that
//       asks for its formulas to be calculated on opening, the cells that are errors; one that does not open (an open password, an
//       old .xls under the name, a damaged file) fails, as any file Gallery shows would.

/** The most rows one read lists (those with a cell in them), and the most bytes of text it prints of them. */
export const ROWS_MOST = 2000;
export const BYTES_MOST = 200_000;
/** The rows a read lists when none are asked for. */
export const ROWS_FIRST = 50;
/** A sheet of no more rows than this is offered whole. */
const ROWS_WHOLE = 500;
/** The most characters of a cell's text read (a longer one is cut, as the page's windows cut it). */
const CELL_MOST = 1000;
/** The sheets whose <dimension> the directory asks for (the rest are named alone). */
const HEADS_MOST = 64;
/** The cells of the rows read whose looks are asked, the empty ones among them, at most (past it those with something in them alone), and the lines of them printed. */
const LOOK_CELLS_MOST = 200_000;
const LOOKS_SAID = 200;
/** As far as empty cells are looked at past a sheet's own at least, where those rows are asked: a row or a column may be given its look before its words. */
const LOOK_ROWS = 200;
const LOOK_COLS = 26;
/** How many times a file another program holds is tried (a pause between). */
const BUSY_TRIES = 3;

const MiB = 1024 * 1024;

// What the page says of a workbook that does not open (src/editor/page/sheet-view/index.mjs TROUBLE), for a command.
const PROBLEMS = {
  encrypted: "这个工作簿设了打开密码，Gallery 不能打开它（密码不经 Gallery 的手）。可以用 Excel 或 WPS 打开。",
  xls: "这其实是旧版 Excel 文件（.xls），只是名字是 .xlsx。用 Excel 或 WPS 另存为 .xlsx 就能在 Gallery 里看。",
  xlsb: "这是二进制工作簿（.xlsb），Gallery 只能显示 .xlsx 和 .xlsm。用 Excel 或 WPS 另存为 .xlsx。",
  corrupt: "这个工作簿已损坏，Gallery 读不出来。",
  "not-a-workbook": "这个文件不是 Excel 工作簿。",
  empty: "这个文件是空的。",
  text: "这个文件不是 Excel 工作簿（是文本）。",
  html: "这个文件不是 Excel 工作簿（是网页）。",
  large: "超过 200 MB 的工作簿 Gallery 不打开。",
  busy: "Excel 或别的程序正占着这个文件，读不了：关掉它再试。",
  complex: "工作簿太复杂（解压出来太大，或读的时间太长），Gallery 读不完。",
  missing: "找不到这个文件。",
};
/** What a workbook that does not open is said to be: a sentence (the page's, for a command). */
export const problemSaid = (problem) => PROBLEMS[problem] ?? PROBLEMS.corrupt;

// Why a sheet was read in part (the reader's `degraded` reasons: ../formats/xlsx/index.mjs LIMITS), in words.
const DEGRADED = {
  cells: "格子太多，超过 Gallery 一张表读的上限",
  time: "读得太久，超过 Gallery 读一张表的时间",
  texts: "格子里的文字太多",
  formulas: "公式太多",
  merges: "合并的区域太多",
  inflate: "解压出来太大",
  budget: "内存不够",
  changed: "读的时候文件被改了",
  failed: "读取中断了",
  order: "行是乱序写的，太多了没理顺",
};
const degradedSaid = (degraded) => `${DEGRADED[degraded?.reason] ?? degraded?.reason ?? "超过上限"}，只读到第 ${(degraded?.rows ?? 0).toLocaleString("en-US")} 行`;

const sheetState = (state) => (state === "visible" ? "可见" : state === "veryHidden" ? "深度隐藏" : "隐藏");
const KIND_SAID = { worksheet: "工作表", chartsheet: "图表工作表（没有格子）", dialogsheet: "对话框工作表（没有格子）", macrosheet: "宏工作表（没有格子，Gallery 从不运行宏）" };
const sizeSaid = (bytes) => (bytes < 1024 ? `${bytes} 字节` : bytes < MiB ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / MiB).toFixed(1)} MB`);
const count = (value) => Number(value).toLocaleString("en-US");
const when = (ms) => {
  const at = new Date(ms);
  const two = (number) => String(number).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
};

// ---------- reading ----------

/**
 * The workbook at `file` read (its catalog, in the pool's worker, as the server reads it): { ok: true, book, stat } or { ok: false,
 * problem, detail } (the worker's problems: encrypted, xls, xlsb, corrupt, empty, text, html, large, busy, complex, missing). A file
 * another program holds is tried a few times.
 */
export async function openBook(file, limits = limitsOf(process.env)) {
  for (let attempt = 1; ; attempt++) {
    const answer = await runSheet("book", { file }, { key: file, limits }).done;
    const result = answer.result ?? { ok: false, problem: "complex", detail: answer.timedOut ? "time" : answer.failed ?? "failed" };
    if (result.ok || result.problem !== "busy" || attempt >= BUSY_TRIES) return result;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

// A sheet's head (its <dimension>, its columns, its frozen pane), read to where its rows begin and no further: the job is stopped there.
async function headOf(file, book, stat, index, limits) {
  if (book.sheets[index].kind !== "worksheet") return null;
  let head = null;
  let job;
  job = runSheet("sheet", { file, part: book.sheets[index].part, errors: book.errors, expect: { size: stat.size, mtimeMs: stat.mtimeMs } }, {
    key: file,
    limits,
    onEvent: (event, data) => {
      if (event !== "head") return;
      head = data;
      job.cancel();
    },
  });
  const answer = await job.done;
  return head ?? answer.result?.meta?.head ?? null;
}

/**
 * Sheet `index`'s cells read into a store: { store, head, degraded (null or { reason, rows }), failure (a reason, when nothing of it
 * was read), whole (read to its end), guarded (the sheet is protected; false too where it was not read to its end, where the file says
 * so) }. `through` (from 0): the read stops once the rows up to it are in, where the rows come in order (a store of rows written out of
 * order is read whole: a row asked for may be at the end).
 */
export async function readCells(file, book, stat, index, limits, { through = null } = {}) {
  const info = book.sheets[index];
  for (const early of through === null ? [false] : [true, false]) {
    const store = createSheetStore();
    let head = null;
    let stopped = false;
    let job;
    job = runSheet("sheet", { file, part: info.part, errors: book.errors, expect: { size: stat.size, mtimeMs: stat.mtimeMs } }, {
      key: file,
      limits,
      onEvent: (event, data) => {
        if (event === "head") head = data;
        else if (event === "batch") {
          store.add(data);
          if (early && !stopped && store.ordered && store.rowsRead > through) {
            stopped = true;
            job.cancel();
          }
        }
      },
    });
    const answer = await job.done;
    let degraded = null;
    let failure = null;
    if (answer.result?.ok) {
      head ??= answer.result.meta.head ?? null;
      degraded = answer.result.meta.degraded ?? null;
      store.finish({ ...answer.result.meta, degraded });
    } else if (answer.cancelled && stopped) {
      // stopped on purpose: what was read stands (a row written out of order after it may be missing: read again whole)
      if (!store.ordered) continue;
      store.finish({ rows: store.rowsRead, degraded: null });
      return { store, head, degraded: null, failure: null, whole: false, guarded: false };
    } else {
      const reason = answer.timedOut ? "time" : answer.failed ? "failed" : answer.result?.problem ?? "failed";
      if (store.count === 0 && reason !== "time" && reason !== "changed") failure = reason;
      degraded = { reason, rows: store.rowsRead };
      store.finish({ degraded, rows: store.rowsRead });
    }
    return { store, head, degraded, failure, whole: true, guarded: answer.result?.meta?.guarded === true };
  }
  throw new Error("unreachable");
}

const hiddenColOf = (cols) => {
  const hidden = (cols ?? []).filter((each) => each.hidden);
  return (col) => hidden.some((each) => col >= each.min && col <= each.max);
};

// A cell's value as JSON has one: a number, true or false (a date, a time, a percent: the words of Excel's bar, `raw`, as every other).
const valueOf = (cell, raw) => (cell.kind === KIND.BOOL ? cell.num === 1 : cell.kind === KIND.NUMBER && raw === String(Number(cell.num.toPrecision(15))) ? Number(raw) : raw);
// A cell as the command says it: its address, what it shows (a long one cut), its value, its formula and what the file keeps of its
// result.
function cellOf(display, cell) {
  const shown = display.show(cell, { most: CELL_MOST });
  const formula = cell.formula;
  if (shown.text === "" && shown.state === null && (!formula || formula.type === "part")) return null;
  const text = shown.state === "uncalculated" ? "" : shown.text;
  return {
    ref: `${lettersOf(cell.col)}${cell.row + 1}`,
    col: cell.col,
    text,
    type: shown.type,
    state: shown.state,
    value: shown.state === "uncalculated" ? null : valueOf(cell, display.raw(cell)),
    ...(formula && formula.type !== "part" ? { formula: typeof formula.text === "string" ? `=${typedFormula(formula.text, null, { array: formula.type === "array" })}` : null } : {}),
    ...(formula?.anchor ? { [formula.type === "part" ? "arrayFrom" : "sharedFrom"]: `${lettersOf(formula.anchor.col)}${formula.anchor.row + 1}` } : {}),
    ...(shown.stored !== null && shown.stored !== undefined ? { stored: shown.stored } : {}),
  };
}

/**
 * The rows `from` to `to` (from 0, the sheet's own) of a read sheet, as listed: the rows with a cell in them, those hidden and the
 * hidden columns left out, at most ROWS_MOST rows and BYTES_MOST bytes of their text. → { rows: [{ row, cells }], hiddenRows (those
 * of the range), stopped (null, or the sheet's row after the last listed: where to go on), uncalculated }.
 */
function windowOf(display, read, from, to) {
  const { store, head } = read;
  const hiddenRows = new Set(store.hiddenRows());
  const hiddenCol = hiddenColOf(head?.cols);
  const rows = [];
  let current = null;
  let bytes = 0;
  let stopped = null;
  let uncalculated = 0;
  store.each(from, to, (cell) => {
    if (stopped !== null || hiddenRows.has(cell.row) || hiddenCol(cell.col)) return;
    const found = cellOf(display, cell);
    if (!found) return;
    if (!current || current.row !== cell.row) {
      if (rows.length >= ROWS_MOST || bytes > BYTES_MOST) {
        stopped = cell.row;
        return;
      }
      current = { row: cell.row, cells: [] };
      rows.push(current);
    }
    bytes += Buffer.byteLength(found.text) + 8;
    if (found.state === "uncalculated") uncalculated += 1;
    current.cells.push(found);
  }, { most: CELL_MOST });
  return { rows, hiddenRows: [...hiddenRows].filter((row) => row >= from && row <= to).sort((a, b) => a - b), stopped, uncalculated };
}

// How the cells of rows `from` to `to` (from 0) of a read sheet look and how wide its columns are, as gallery cells takes both: { looks:
// [{ area, look }], widths: [{ columns, width }], defaultWidth }. An empty cell's look is the file's to say (the styles job).
async function looksOf(file, book, stat, index, limits, { store, head }, display, lang, from, to) {
  const { name, part } = book.sheets[index];
  const bottom = Math.min(to, Math.max(store.extent.rows, from + LOOK_ROWS) - 1);
  const cols = Math.max(store.extent.cols, LOOK_COLS);
  const formats = new Map(); // a place → its format
  const empty = [];
  for (let row = from; row <= bottom; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const own = store.styleAt(row, col);
      if (own === undefined) empty.push({ row, col });
      else formats.set(row * cols + col, own);
    }
  }
  if (empty.length && formats.size + empty.length <= LOOK_CELLS_MOST) {
    const answer = await runSheet("styles", { file, part, cells: empty, expect: { size: stat.size, mtimeMs: stat.mtimeMs } }, { key: file, limits }).done;
    if (answer.result?.ok) empty.forEach(({ row, col }, at) => formats.set(row * cols + col, answer.result.styles[at]));
  }
  const words = new Map([...new Set(formats.values())].map((xf) => [xf, formatWords(book.styles, display, lang, xf)]));
  const digit = digitOf(book.styles?.font);
  return {
    looks: looksIn(from, bottom, cols, (row, col) => formats.get(row * cols + col), words).map(({ area, look }) => ({ area: areaSaid(area, name), look })),
    widths: widthsIn(head?.cols, digit).map(({ area, width }) => ({ columns: areaSaid(area, name), width })),
    defaultWidth: charactersOfPx(plainPx(head, digit), digit),
  };
}

// ---------- gallery read ----------

// A sheet's rows × columns as its <dimension> says them (a file's own claim: never trusted for a read, said as the file's).
const dimensionOf = (head, read) => {
  if (read?.whole && !read.degraded && read.store.count > 0) return { rows: read.store.extent.rows, cols: read.store.extent.cols, said: "读完了" };
  const range = rangeOf(head?.dimension);
  return range ? { rows: range[2] + 1, cols: range[3] + 1, said: `文件里记的范围 ${head.dimension}` } : null;
};

const cellText = (text) => text.replace(/\t/g, " ").replace(/\r\n|\r|\n/g, "↵");

// The rows as the default view and --format text print them: the columns that hold a cell in these rows (letters), a row's number
// and its cells between tabs.
function gridLines(listed, { numbers }) {
  const cols = [...new Set(listed.flatMap((row) => row.cells.map((cell) => cell.col)))].sort((a, b) => a - b);
  const textOf = (cell) => (cell.state === "uncalculated" ? "（未计算）" : cell.state === "missing" || cell.state === "unread" ? "⋯" : cellText(cell.text));
  const width = String((listed.at(-1)?.row ?? 0) + 1).length;
  const lines = [];
  if (numbers) lines.push(`${" ".repeat(width)} │ ${cols.map(lettersOf).join("\t")}`.trimEnd());
  for (const row of listed) {
    const byCol = new Map(row.cells.map((cell) => [cell.col, cell]));
    const cells = cols.map((col) => (byCol.has(col) ? textOf(byCol.get(col)) : ""));
    lines.push(numbers ? `${String(row.row + 1).padStart(width)} │ ${cells.join("\t")}`.trimEnd() : cells.join("\t").replace(/\t+$/, ""));
  }
  return lines;
}

function markdownLines(listed) {
  const cols = [...new Set(listed.flatMap((row) => row.cells.map((cell) => cell.col)))].sort((a, b) => a - b);
  const cell = (found) => (!found ? "" : found.state === "uncalculated" ? "（未计算）" : found.state === "missing" || found.state === "unread" ? "⋯" : found.text.replace(/\|/g, "\\|").replace(/\r\n|\r|\n/g, "<br>"));
  const lines = [`| 行 | ${cols.map(lettersOf).join(" | ")} |`, `| --- | ${cols.map(() => "---").join(" | ")} |`];
  for (const row of listed) {
    const byCol = new Map(row.cells.map((each) => [each.col, each]));
    lines.push(`| ${row.row + 1} | ${cols.map((col) => cell(byCol.get(col))).join(" | ")} |`);
  }
  return lines;
}

// The sheet asked for by name (exactly, else any case): its index, or { refused } (it is not there, it does not show).
function chosenSheet(book, asked, called) {
  const sheets = book.sheets;
  const list = sheets.filter((sheet) => sheet.state === "visible").map((sheet) => `「${sheet.name}」`).join("、");
  if (asked === null) {
    const active = sheets[book.activeTab]?.state === "visible" ? book.activeTab : sheets.findIndex((sheet) => sheet.state === "visible");
    return active >= 0 ? { index: active } : { refused: "这个工作簿没有 Gallery 显示的工作表（都隐藏了）。" };
  }
  let index = sheets.findIndex((sheet) => sheet.name === asked);
  if (index < 0) index = sheets.findIndex((sheet) => sheet.name.toLowerCase() === asked.toLowerCase());
  if (index < 0) return { refused: `这个工作簿里没有叫「${asked}」的工作表${list ? `：有${list}` : ""}（gallery read ${called} 列出它们）。` };
  if (sheets[index].state !== "visible") return { refused: `工作表「${sheets[index].name}」在文件里是${sheetState(sheets[index].state)}的：Gallery 不显示它，命令也不读它（要读用你自己的工具）。` };
  return { index };
}

/**
 * gallery read of workbook `doc` (./markdown-docs.mjs fileNamed's: the file, its folder), `asked` as ./read.mjs readArguments reads
 * the command line. Nothing written; the file's version not kept. A workbook that does not open is said in one line (exit 1).
 */
export async function readWorkbook(doc, asked) {
  const called = fileArgument(doc);
  const refused = (line) => {
    console.error(`问题：${line}`);
    process.exitCode = 1;
  };
  try {
    const limits = limitsOf(process.env);
    const opened = await openBook(doc.file, limits);
    if (!opened.ok) return refused(`${doc.name}：${problemSaid(opened.problem)}`);
    const { book, stat } = opened;
    const picked = chosenSheet(book, asked.sheetAsked, called);
    if (picked.refused) return refused(picked.refused);
    const info = book.sheets[picked.index];
    const range = asked.rowsAsked ?? { line: 1, endLine: ROWS_FIRST };
    const lang = fileLanguage();
    const display = createDisplay(book, { lang });
    // The directory: each sheet's <dimension> (read to where its rows begin); the sheet asked for read to the rows asked for.
    const heads = new Map();
    for (let at = 0; at < Math.min(book.sheets.length, HEADS_MOST); at++) if (at !== picked.index) heads.set(at, await headOf(doc.file, book, stat, at, limits));
    const read = info.kind === "worksheet" ? await readCells(doc.file, book, stat, picked.index, limits, { through: range.endLine - 1 }) : null;
    if (read?.failure) return refused(`${doc.name}：工作表「${info.name}」读不出来（${read.failure}）。`);
    heads.set(picked.index, read?.head ?? null);
    const dims = new Map([...heads].map(([at, head]) => [at, dimensionOf(head, at === picked.index ? read : null)]));
    const listed = read ? windowOf(display, read, range.line - 1, range.endLine - 1) : { rows: [], hiddenRows: [], stopped: null, uncalculated: 0 };
    const shapes = asked.looksAsked && read ? await looksOf(doc.file, book, stat, picked.index, limits, read, display, lang, range.line - 1, (listed.stopped ?? range.endLine) - 1) : null;
    const version = await versionOfFile(doc.file);
    const sheetFacts = book.sheets.map((sheet, at) => ({ name: sheet.name, state: sheet.state, kind: sheet.kind, active: at === picked.index, ...(dims.get(at) ? { dimension: heads.get(at)?.dimension ?? null, rows: dims.get(at).rows, cols: dims.get(at).cols } : {}) }));
    const rangeAt = { from: range.line, to: range.endLine };
    const more = listed.stopped !== null ? { reason: "cap", next: `${listed.stopped + 1}-${Math.max(listed.stopped + 1, range.endLine)}` } : null;
    const seen = sheetAddress(info.name);
    const moreSaid = more ? `只列了第 ${listed.rows[0]?.row + 1 ?? range.line}–${listed.rows.at(-1)?.row + 1} 行（一次最多 ${count(ROWS_MOST)} 行或 ${count(BYTES_MOST / 1000)} KB）：接着读 gallery read ${called} --sheet ${/\s/.test(info.name) ? `"${info.name}"` : info.name} --rows ${more.next}` : null;

    if (asked.format === "json") {
      console.log(JSON.stringify({
        document: { file: doc.file, folder: doc.root ?? null, path: doc.relative ?? null, format: "xlsx", size: stat.size, edited: new Date(stat.mtimeMs).toISOString(), version, macro: book.macro === true, fullCalcOnLoad: book.fullCalc === true, date1904: book.date1904 === true, sheets: sheetFacts },
        format: "json",
        mode: "read",
        sheet: { name: info.name, index: picked.index, kind: info.kind, range: rangeAt, ...(read ? { rows: dims.get(picked.index)?.rows ?? null, cols: dims.get(picked.index)?.cols ?? null, read: read.whole ? (read.degraded ? "degraded" : "whole") : "to-the-rows-asked", ...(read.guarded ? { protected: true } : {}), ...(read.degraded ? { degraded: read.degraded } : {}) } : {}) },
        rows: listed.rows.map((row) => ({ row: row.row + 1, cells: row.cells.map(({ col, ...cell }) => ({ ...cell, col: lettersOf(col) })) })),
        ...(shapes ?? {}),
        hiddenRows: listed.hiddenRows.map((row) => row + 1),
        uncalculated: listed.uncalculated,
        more,
      }, null, 2));
      return;
    }
    if (asked.format === "text") {
      console.log(gridLines(listed.rows, { numbers: false }).join("\n"));
      if (moreSaid) console.error(`提示：${moreSaid}`);
      return;
    }
    if (asked.format === "markdown") {
      console.log(markdownLines(listed.rows).join("\n"));
      console.log("");
      console.log(`<!-- gallery read --format markdown：${doc.name} 的「${info.name}」第 ${range.line}–${range.endLine} 行，只有显示的字，没有公式和格式${moreSaid ? `；${moreSaid}` : ""} -->`);
      return;
    }
    // The default view: a head, the sheets, the rows.
    const shown = book.sheets.filter((sheet) => sheet.state === "visible").length;
    const hidden = book.sheets.length - shown;
    const head = [`${doc.name}（Excel 工作簿${book.macro ? "，启用宏：Gallery 从不运行宏" : ""}，${count(shown)} 个显示的工作表${hidden ? `，${count(hidden)} 个隐藏的` : ""}）`];
    head.push(`文件：${doc.file} · ${sizeSaid(stat.size)} · 上次编辑 ${when(stat.mtimeMs)}${version ? ` · 版本 ${versionSaid(version)}` : ""}`);
    head.push(folderLine(doc));
    head.push("工作表（按文件里的顺序，* 是现在读的这张）：");
    book.sheets.forEach((sheet, at) => {
      const dim = dims.get(at);
      const size = dim ? `${count(dim.rows)} 行 × ${count(dim.cols)} 列（${dim.said}）` : sheet.kind === "worksheet" ? "" : KIND_SAID[sheet.kind] ?? sheet.kind;
      head.push(`  ${at + 1}. ${sheet.name}${at === picked.index ? " *" : ""}  ${sheetState(sheet.state)}${size ? `  ${size}` : ""}`);
    });
    if (hidden) head.push(`隐藏的工作表 Gallery 不显示，命令也不读它们的格子（要读用你自己的工具）。`);
    if (book.fullCalc) head.push("提示：工作簿要求打开时重新计算公式（fullCalcOnLoad：openpyxl、XlsxWriter 常这样写）：这样的工作簿 Gallery 一个公式也不算（用 gallery cells 写进去的也不算），这张表里公式格的结果都当作没有，显示「（未计算）」；用 Excel 打开存一次就有。");
    head.push(`改几格用 gallery cells ${called} --set "表名!B12=值"，改样子加 --look "表名!A1:D1=bold fill:blue"（图表、透视表和其余的表原样${book.fullCalc ? "" : "，公式跟着算"}；openpyxl 这类程序写回会丢掉图表、公式没有结果）${shapes ? "" : "；现在的样子和列宽加 --looks 看"}；用户也能在页面上改格子里的内容；不留历史版本。下面是各格显示出来的字（日期、百分比、前导零照 Excel 的样子），公式格是文件里存的结果；左栏是文件里的行号，隐藏的行和列没有列出。`);
    if (read?.guarded) head.push(`提示：「${info.name}」是受保护的工作表：没锁的格子照样用 gallery cells 改内容；给到锁着的格子时，它说是哪一格，什么也不写。要改锁着的，让用户在 Excel 里撤销保护。`);
    if (info.kind !== "worksheet") {
      console.log([...head, "", `「${info.name}」是${KIND_SAID[info.kind] ?? info.kind}。`].join("\n"));
      return;
    }
    const where = `${seen} 的第 ${range.line}–${range.endLine} 行${asked.rowsAsked ? "" : "（没有指定 --rows：前 50 行）"}`;
    const body = listed.rows.length ? gridLines(listed.rows, { numbers: true }) : ["（这几行没有内容）"];
    const foot = [];
    if (shapes) {
      const { looks, widths, defaultWidth } = shapes;
      foot.push(looks.length ? "这些格子的样子（就是 gallery cells --look 的写法；没列出的是普通样子）：" : "这些格子都是普通样子（没有加粗、颜色、对齐和数字格式）。");
      for (const { area, look } of looks.slice(0, LOOKS_SAID)) foot.push(`  ${area}=${look}`);
      if (looks.length > LOOKS_SAID) foot.push(`  …还有 ${count(looks.length - LOOKS_SAID)} 处（用 --rows 读少几行，或者 --format json）`);
      foot.push(`列宽（--width 的写法）：${widths.map((each) => `${each.columns}=${each.width}`).join("、")}${widths.length ? "；其余的列" : "都"}是默认的 ${defaultWidth}`, "");
    }
    if (read?.degraded) foot.push(`提示：这张表只读到一部分：${degradedSaid(read.degraded)}。`);
    if (listed.hiddenRows.length) foot.push(`这几行里隐藏的行没有列出：${listed.hiddenRows.slice(0, 20).map((row) => row + 1).join("、")}${listed.hiddenRows.length > 20 ? "…" : ""}。`);
    if (listed.uncalculated) foot.push(`其中 ${count(listed.uncalculated)} 个公式格显示「（未计算）」（文件里没有保存它们的结果，或工作簿要求打开时重新计算）：Gallery 打开文件时不算公式（gallery check ${called} 说明在哪几张表）。`);
    if (moreSaid) foot.push(moreSaid);
    else {
      const total = dims.get(picked.index)?.rows;
      foot.push(total && range.endLine < total ? `这是第 ${range.line}–${range.endLine} 行，这张表约 ${count(total)} 行：读别的行用 gallery read ${called} --sheet ${/\s/.test(info.name) ? `"${info.name}"` : info.name} --rows ${range.endLine + 1}-${Math.min(range.endLine + ROWS_FIRST, total)}${total <= ROWS_WHOLE ? `，一次读完整张用 --rows 1-${total}` : ""}；别的表加 --sheet <名字>；--format json 带公式和值。` : `这张表第 ${range.line}–${range.endLine} 行都在上面，没有省略。`);
    }
    console.log([...head, "", `${where}：`, ...body, "", ...foot].join("\n"));
  } finally {
    stopSheetPool();
  }
}

// ---------- gallery open --cell ----------

/**
 * gallery open <workbook> --cell `asked` (销售!B12, 'Q1 report'!C3, B12): the place to open the workbook at, checked before a server is
 * started: { at (what the page's ?at= takes: the sheet quoted as it needs, the cell as Excel writes it), sheet (its name, or null for
 * the one shown), cell, said: [the line the command prints] }, or { refused } (what to say after 问题：). The page says the rest (a row
 * or column the file hides); `called` is how the command names the file.
 */
export async function cellPlace(file, asked, called) {
  const place = parseAt(asked);
  if (!place) return { refused: `--cell ${asked} 不是格子的地址：写成 销售!B12、'成本 & 费用'!C3（工作表名带空格或符号时加单引号），或只写 B12（现在显示的那张表）。` };
  const cell = `${lettersOf(place.col)}${place.row + 1}`;
  if (place.sheet === null) return { at: cell, sheet: null, cell, said: [`定位：${cell}（页面现在显示的那张工作表）`] };
  try {
    const opened = await openBook(file);
    if (!opened.ok) return { refused: `${file}：${problemSaid(opened.problem)}` };
    const picked = chosenSheet(opened.book, place.sheet, called);
    if (picked.refused) return { refused: picked.refused };
    const sheet = opened.book.sheets[picked.index];
    if (sheet.kind !== "worksheet") return { refused: `「${sheet.name}」是${KIND_SAID[sheet.kind] ?? sheet.kind}：没有格子可以定位。` };
    return { at: `${sheetAddress(sheet.name)}!${cell}`, sheet: sheet.name, cell, said: [`定位：工作表「${sheet.name}」的 ${cell}（页面显示那张表并选中它；它所在的行或列在文件里隐藏时，页面会说）`] };
  } finally {
    stopSheetPool();
  }
}

// ---------- gallery check ----------

const ADDRESSES_SAID = 6;

/**
 * gallery check of workbooks `docs` (fileNamed's), as ./plain-docs.mjs checkDataFiles checks data files: OK, FAIL (stderr, exit 1
 * unless `allow`: one that does not open, one with a sheet that cannot be read), note lines (the formulas of each sheet the file keeps
 * no result of, the workbook that asks for them to be calculated on opening, the cells that are errors, a sheet read in part), the
 * count, 下一步. Nothing written.
 */
export async function checkWorkbooks(docs, { allow = false } = {}) {
  const failed = [];
  let notes = 0;
  try {
    for (const doc of docs) {
      const name = doc.root ? doc.relative : fileArgument(doc);
      const limits = limitsOf(process.env);
      const findings = []; // { level: "fail" | "note", where, message }
      let said = "";
      const opened = await openBook(doc.file, limits);
      if (!opened.ok) findings.push({ level: "fail", where: "", message: problemSaid(opened.problem) });
      else {
        const { book, stat } = opened;
        let formulas = 0;
        let unsaved = 0;
        const hiddenSheets = book.sheets.filter((sheet) => sheet.state !== "visible").length;
        said = `${count(book.sheets.length - hiddenSheets)} 个显示的工作表${hiddenSheets ? `，${count(hiddenSheets)} 个隐藏的没有查` : ""}`;
        const guarded = [];
        if (book.macro) findings.push({ level: "note", where: "", message: "启用宏的工作簿（.xlsm）：Gallery 只显示格子里的值，从不运行宏" });
        for (let index = 0; index < book.sheets.length; index++) {
          const info = book.sheets[index];
          if (info.kind !== "worksheet" || info.state !== "visible") continue;
          const where = sheetAddress(info.name);
          const read = await readCells(doc.file, book, stat, index, limits);
          if (read.failure) {
            findings.push({ level: "fail", where, message: `这张表读不出来（${read.failure}）` });
            continue;
          }
          if (read.guarded) guarded.push(`「${info.name}」`);
          if (read.degraded) findings.push({ level: "note", where, message: `这张表只读到一部分：${degradedSaid(read.degraded)}；下面的数是读到的部分的` });
          const none = [];
          const errors = [];
          let sheetFormulas = 0;
          let sheetNone = 0;
          let sheetErrors = 0;
          read.store.each(0, Math.max(0, read.store.extent.rows - 1), (cell) => {
            const address = `${lettersOf(cell.col)}${cell.row + 1}`;
            if (cell.formula && (cell.formula.type !== "part" || cell.kind === KIND.NONE)) {
              if (cell.formula.type !== "part") sheetFormulas += 1; // an array is one formula
              if (cell.kind === KIND.NONE) {
                sheetNone += 1;
                if (none.length < ADDRESSES_SAID) none.push(address);
              }
            }
            if (cell.kind === KIND.ERROR && !(cell.formula && book.fullCalc)) {
              sheetErrors += 1;
              if (errors.length < ADDRESSES_SAID) errors.push(`${address} ${cell.text ?? ""}`.trim());
            }
          }, { most: 32 });
          formulas += sheetFormulas;
          unsaved += sheetNone;
          if (sheetNone) findings.push({ level: "note", where, message: `${count(sheetNone)} 个公式文件里没有保存结果（${none.join("、")}${sheetNone > none.length ? " …" : ""}）：Gallery 打开文件时不算公式，页面上这些格显示「未计算」。写成算好的值，或在交接里说明要在 Excel 里打开重新计算（openpyxl 写的公式没有结果）` });
          if (sheetErrors) findings.push({ level: "note", where, message: `${count(sheetErrors)} 个格是错误值（${errors.join("、")}${sheetErrors > errors.length ? " …" : ""}）：页面上照文件显示成红字` });
        }
        if (book.fullCalc && formulas) findings.push({ level: "note", where: "", message: `工作簿要求打开时重新计算公式（fullCalcOnLoad，openpyxl、XlsxWriter 常这样写）：这样的工作簿 Gallery 一个公式也不算（用 gallery cells 写进去的也不算），把 ${count(formulas)} 个公式的结果都当作没有，页面上显示「未计算」（${unsaved ? `其中 ${count(unsaved)} 个文件里本来就没有保存结果，` : ""}文件里存着的结果在格子栏里写着）。要让读者直接看到结果，用能算出结果的程序（Excel、WPS）打开存一次，或写成算好的值` });
        if (guarded.length) said += `，受保护的 ${count(guarded.length)} 个：${guarded.slice(0, ADDRESSES_SAID).join("、")}${guarded.length > ADDRESSES_SAID ? " …" : ""}`;
        if (formulas) said += `，${count(formulas)} 个公式${unsaved ? `，${count(unsaved)} 个文件里没有保存结果` : ""}${book.fullCalc ? "，工作簿要求打开时重新计算" : ""}`;
      }
      if (doc.root && doc.passed) findings.push({ level: "note", where: "", message: "侧栏不列出这个文件" });
      const fails = findings.filter((finding) => finding.level === "fail");
      const label = (finding) => `${name}${finding.where ? ` ${finding.where}` : ""}`;
      if (fails.length) {
        failed.push(name);
        console.error(`\nFAIL ${name}: ${fails.length} problem${fails.length === 1 ? "" : "s"}`);
        for (const finding of fails) console.error(`  - ${label(finding)}: ${finding.message}`);
      } else console.log(`OK   ${name}${said ? `（${said}）` : ""}`);
      for (const finding of findings.filter((each) => each.level === "note")) {
        notes += 1;
        console.log(`note ${label(finding)}: ${finding.message}`);
      }
    }
  } finally {
    stopSheetPool();
  }
  console.log(`Checked ${docs.length} Excel workbook${docs.length === 1 ? "" : "s"}: ${docs.length - failed.length} passed, ${failed.length} failed.`);
  if (failed.length) {
    console.error(`\n${failed.length} file${failed.length === 1 ? "" : "s"} failed: ${failed.join(", ")}`);
    if (!allow) process.exitCode = 1;
    return;
  }
  const advice = notes ? ` (the note line${notes === 1 ? "" : "s"} above: advice, change what applies)` : "";
  console.log(`下一步：nothing failed${advice}: hand over, briefly (a small edit: a sentence or two)`);
}

