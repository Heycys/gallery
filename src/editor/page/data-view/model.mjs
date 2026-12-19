import { t } from "../../../shared/i18n/index.mjs";
import { bigInteger, cellOf, kindOf, valuesOf } from "../../../shared/json-tree.mjs";

// What the data viewer reads of the rows the server sends (src/server/folder-data.mjs decode): a CSV's { n, cells,
// loose?, cut? }, a JSONL's { n, tree } | { n, bad, raw } | { n, blank } | { n, cut, raw, size }. Its columns: a CSV's
// header cells (列 N past them, or for a file with no header), a JSONL's keys in the order they came. Pure but for t().

/** A CSV's columns ({ key: its place, name }) from its header cells (null: no header) and its widest row's cells. */
export function csvColumns(header, width) {
  const count = Math.max(width ?? 0, header?.length ?? 0);
  return Array.from({ length: count }, (_, at) => ({ key: at, name: header && String(header[at] ?? "").trim() ? String(header[at]).trim() : t("列 {0}", at + 1) }));
}
/** A JSONL's columns: each key a column. */
export const jsonlColumns = (keys) => (keys ?? []).map((key) => ({ key, name: key === "" ? t("（空的键）") : key }));

/** Whether row `row` is a row of cells (not a bad line, an empty one or one too long to read). */
export const isCells = (row, format) => (format === "csv" ? Array.isArray(row?.cells) : Boolean(row?.tree));

/**
 * Whether the rows a JSONL's page is served with (`first`: { done, total, rows }, the server's first window) are a blank table:
 * the whole file, a record or more, each an object of keys that all hold "" (a new JSONL's, src/shared/new-kinds.mjs plainStarter:
 * three records of 列 1 to 列 4). Such a file opens on 表格 where the tab has chosen no view (a JSONL's else opens on 记录).
 */
export function blankTable(first, format) {
  const rows = first?.rows;
  if (format !== "jsonl" || !first?.done || !Array.isArray(rows) || !rows.length || rows.length !== first.total) return false;
  return rows.every((row) => row?.tree?.[0] === "o" && row.tree[1].length > 0 && row.tree[1].every(([, value]) => value?.[0] === "s" && value[1] === ""));
}

// The rows near an edited row of its bytes (folder-data.mjs judge's `twins`) the page tells: those within TWINS_NEAR of it
// by number, TWINS_MOST at most; a CSV row's cells told as seen (`orig`) while they come to ORIG_MOST characters at most.
const TWINS_NEAR = 130;
const TWINS_MOST = 300;
const ORIG_MOST = 8192;
/**
 * What an edit tells of the rows alike near its row (the review of MF-14's fixes, its #3): `of(row)` gives { twins, orig? }
 * for row `row` over the rows `held` the page holds (an iterable: the pages kept, the rows a paste read): `twins` the
 * numbers of those of its bytes (`h`) near it read at its version (`same(a, b)`: two versions one), so that the server tells
 * the record changed in place from a record alike moved into its place; a CSV's (`format`) `orig` its cells as the page
 * saw them (the server writes in place only while the row holds them but the one written and one more at most).
 */
export function alikeOf(held, same, format) {
  const byHash = new Map();
  for (const each of held) {
    if (!each?.h || !Number.isInteger(each.n)) continue;
    const list = byHash.get(each.h);
    if (list) list.push(each);
    else byHash.set(each.h, [each]);
  }
  return (row) => {
    const out = { twins: [] };
    if (!row?.h) return out;
    const seen = new Set([row.n]);
    for (const each of byHash.get(row.h) ?? []) {
      if (out.twins.length >= TWINS_MOST) break;
      if (seen.has(each.n) || Math.abs(each.n - row.n) > TWINS_NEAR || !same(each.v, row.v)) continue;
      seen.add(each.n);
      out.twins.push(each.n);
    }
    if (format === "csv" && Array.isArray(row.cells)) {
      let size = 0;
      for (const cell of row.cells) size += String(cell ?? "").length;
      if (size <= ORIG_MOST) out.orig = row.cells.map((cell) => String(cell ?? ""));
    }
    return out;
  };
}

// A formula column's cell (formula-column.mjs cell: its result as it shows, `own`), once the table's parts are loaded.
let ownCell = () => ({ text: "", missing: true, own: true });
/** What a formula column's cell is (formula-column.mjs's, set as the table's parts load). */
export const useOwnCells = (cell) => {
  ownCell = cell;
};

/**
 * Row `row`'s cell in column `column` (a CSV's place, a JSONL's key; a formula column of Gallery's own: its result, `own`):
 * { text, missing (no such cell: a short row, no such key), dup (how many times a JSONL's key is written, past one), node (a
 * JSONL's value), big (an integer past 2^53) }.
 */
export function cellAt(row, column, format) {
  if (column?.own !== undefined) return ownCell(row, column);
  if (format === "csv") {
    const text = row?.cells?.[column.key];
    return { text: text ?? "", missing: text === undefined };
  }
  const values = valuesOf(row?.tree, column.key);
  if (!values.length) return { text: "", missing: true };
  const node = values[0];
  return { text: cellOf(node), node, dup: values.length - 1, big: node[0] === "n" && bigInteger(node[1]), kind: kindOf(node) };
}

const NUMERIC = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:[eE][+-]?\d+)?%?$/;
const numeric = (text) => /\d/.test(text) && NUMERIC.test(text.trim());

/** What column `column` holds in `rows` (a sample): "number" (nine in ten of its filled cells), "value" (a JSONL's objects and arrays), else "text". */
export function kindOfColumn(rows, column, format) {
  let filled = 0;
  let numbers = 0;
  let values = 0;
  for (const row of rows) {
    if (!isCells(row, format)) continue;
    const cell = cellAt(row, column, format);
    if (cell.missing || cell.text.trim() === "") continue;
    filled++;
    if (format === "jsonl" ? cell.kind === "number" : numeric(cell.text)) numbers++;
    if (cell.kind === "object" || cell.kind === "array") values++;
    if (filled >= 200) break;
  }
  if (!filled) return "text";
  if (numbers >= filled * 0.9) return "number";
  if (values >= filled * 0.5) return "value";
  return "text";
}

/** Bytes said as a person reads them: 812 B, 4.10 KB, 12.5 MB, 1.02 GB (one copy for the pages' facts and the workbench's: shared/media.mjs). */
export { sizeSaid } from "../../../shared/media.mjs";

/** A count with its thousands marked, as the reader's language writes it. */
export const countSaid = (count) => Number(count).toLocaleString();

/** Why a JSONL line does not read, in the reader's words (shared/json-tree.mjs JSON_PROBLEMS; "bytes": not UTF-8). */
export function problemSaid(bad) {
  const where = t("第 {0} 个字符", (bad?.at ?? 0) + 1);
  switch (bad?.reason) {
    case "end": return t("这一行没写完：值在行尾之前没有结束");
    case "unexpected": return t("{0}：这里不该是「{1}」", where, bad.char);
    case "trailing": return t("{0}：值写完了，后面还有别的字", where);
    case "deep": return t("嵌套太深，读不下去了");
    case "control": return t("{0}：字符串里有没转义的控制字符", where);
    case "escape": return t("{0}：反斜杠后面不是 JSON 认得的转义", where);
    case "number": return t("{0}：数字的写法 JSON 不认", where);
    case "bytes": return t("这一行不是 UTF-8 编码");
    default: return t("这一行读不出来");
  }
}

/**
 * Why an edit was not written (src/server/folder-data.mjs EDIT_REFUSALS), in the reader's words; `encoding`: a CSV's
 * (what a character it cannot write is said of).
 */
export function refusedSaid(reason, { encoding = "utf-8", range = null } = {}) {
  switch (reason) {
    case "encoding": return t("这个文件的编码是 {0}，写不了刚输入的某个字，没有保存", encodingSaid(encoding));
    case "quote": return t("这个文件不用引号，格子里不能有分隔符或换行，没有保存");
    case "bytes": return t("这一行里有读不出来的字节，Gallery 不改它");
    case "bad": return t("这一行不是完整的 JSON，只能按一行文字修改");
    case "value": return t("对象和数组要点开逐个值修改");
    case "object": return t("这一行不是对象，不能加键");
    case "header": return t("这个文件没有表头");
    case "line": return t("一行里不能有换行");
    case "large": return t("这一行超过 1 MB（或改了以后会超过），Gallery 不改它");
    case "last-quoted": return t("最后一行的引号没有配对或不合 CSV 的规矩，在它后面新增的行会被读进这一行，没有保存");
    case "tail": return t("新增的行写进去以后读出来的行数不对（文件里有没配对的引号），已经撤回，文件没有改变");
    case "tail-left": return t("新增的行写进去以后读出来的行数不对，撤回时文件又被别的程序改了，没能撤回；请打开文件看一下末尾");
    case "empty-end": return t("这个文件只有一列、末尾没有换行，又不用引号，最后一行清空后就不算一行了，没有保存");
    case "moved-on": return t("这一处在那之后又改过了，没法撤销");
    case "changed": return t("这一行在外部改过了，没有保存");
    case "quoted": return t("这一行的引号不合 CSV 的规矩，Gallery 按读到的样子显示，不改它");
    case "locked": return t("这个文件被别的程序占着（例如 Excel 开着它），没有保存");
    case "held": return t("这个文件正被别的程序打开着或刚被写入，会改变文件长度的修改没有保存");
    case "readonly": return t("这个文件是只读的，没有保存");
    case "torn": return t("写的时候这个文件被别的程序同时改写了，这一处可能没写完整，请打开文件看一下");
    case "write": return t("文件没能写进去，没有保存");
    // A write in place that failed half way and could not be put back (src/server/document-writes.mjs brokenWrite: High 3 of
    // Astra's review of 2026-12-12), the bytes that may be damaged said.
    case "broken": return Array.isArray(range) ? t("写到一半出错，没能恢复原样：文件从第 {0} 个字节到第 {1} 个字节之间可能坏了，请打开文件看一下", range[0], range[1]) : t("写到一半出错，没能恢复原样：文件可能坏了，请打开文件看一下");
    // A structure change's (a column put in, moved or taken out, a key renamed or taken out, an option renamed: T4 U7).
    case "file-large": return t("这个文件超过 256 MB，Gallery 不整个改写它（插列、删列、改键名、选项改名都要改写整个文件），没有保存");
    case "undo-large": return t("这次修改要拿掉的内容超过 32 MB，撤销时放不回去，没有保存");
    case "duplicate-key": return t("有的记录里这个键出现了不止一次，分不清哪一个是这一列，没有保存");
    case "key-exists": return t("有的记录里已经有这个键了，改名会和它重复，没有保存");
    case "merge": return t("这一列已经有这个选项了，改名就是把两个选项合并");
    case "last-column": return t("这是文件里唯一的一列，不能删除");
    case "empty-last": return t("文件末尾没有换行，这样改以后最后一行是空行，就不算一行了，没有保存");
    case "missing": return t("这一行已经不在文件里了");
    case "busy": return t("文件一再被修改，稍后再试");
    case "offline": return t("连不上 Gallery，修改没有保存");
    default: return t("没有保存");
  }
}

/** The names of a CSV's delimiters, quotes and encodings as the 文件格式 card says them. */
export const delimiterSaid = (delimiter) => ({ ",": t("逗号"), "\t": t("制表符"), ";": t("分号"), "|": t("竖线") })[delimiter] ?? delimiter;
export const quoteSaid = (quote) => ({ '"': t("双引号"), "'": t("单引号"), "": t("不用引号") })[quote] ?? quote;
export const encodingSaid = (encoding) => ({
  "utf-8": "UTF-8", gb18030: t("GB18030（简体中文）"), big5: t("Big5（繁体中文）"), shift_jis: t("Shift_JIS（日文）"),
  "utf-16le": "UTF-16 LE", "utf-16be": "UTF-16 BE", "windows-1252": t("Windows-1252（西欧）"),
})[encoding] ?? encoding;
