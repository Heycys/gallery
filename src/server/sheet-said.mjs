import { lettersOf } from "../formats/xlsx/index.mjs";
import { DECIMALS_MOST } from "../formats/xlsx/looks.mjs";
import { said, saying } from "../shared/i18n/index.mjs";
import { formulaSaid } from "./formula-said.mjs";
import { sheetNameSaid } from "../shared/sheet-names.mjs";

// Why a workbook, or a cell of it, was not changed, in the reader's words (docs/folders.md "Editing a workbook"): one sentence a reason.
// The reasons are ./sheet-writes.mjs's own, those of a patch (src/formats/xlsx/patch/index.mjs) and of what may not be changed (its
// facts.mjs); `detail` what each is about. (What a rule of the workbook's lets a cell hold, "rule", is said by ./sheet-rules.mjs.) An answer's `reason` is what the page goes by, the sentence what it shows.

const addressOf = ({ row, col }) => `${lettersOf(col)}${row + 1}`;
const areaOf = ([top, left, bottom, right]) => `${addressOf({ row: top, col: left })}${top === bottom && left === right ? "" : `:${addressOf({ row: bottom, col: right })}`}`;
const MB = 1024 * 1024;
const counted = (count) => Number(count).toLocaleString("en-US"); // 10,000

// Why a workbook was not made into CSV files (转换为 › CSV: ./sheet-worker.mjs's csv job); `sheet` the one it is about.
const NO_BOOK = () => said("这个文件不是 .xlsx 工作簿，没有转换");
const NOT_CONVERTED = {
  encrypted: () => said("这个工作簿设了打开密码，Gallery 不能打开它，没有转换"),
  xls: NO_BOOK, xlsb: NO_BOOK, "not-a-workbook": NO_BOOK, text: NO_BOOK, html: NO_BOOK,
  empty: () => said("这个文件是空的，没有转换"),
  large: () => said("超过 200 MB 的工作簿 Gallery 不打开，没有转换"),
  busy: () => said("Excel 或别的程序正占着这个文件，没有转换。关掉它再试"),
  complex: () => said("这个工作簿太大，Gallery 没能读完，没有转换"),
  missing: () => said("找不到这个文件"),
  changed: () => said("文件刚被改过（例如 Excel 正在保存），没有转换：请再试一次"),
  "no-sheet": () => said("这个工作簿里没有能转换的工作表"),
  partial: ({ sheet }) => said("工作表「{0}」太大，Gallery 只读得了一部分，没有转换", sheet),
  unread: ({ sheet }) => said("工作表「{0}」里有些文字读不出来，没有转换", sheet),
  "csv-large": ({ sheet }) => said("工作表「{0}」写成 CSV 会超过 200 MB，没有转换", sheet),
};
/** The sentence of `problem` (above): said()'s. */
export const notConvertedSaid = (problem, detail = {}) => (NOT_CONVERTED[problem] ?? (() => said("这个工作簿已损坏，Gallery 读不出来，没有转换")))(detail);

const ODD = () => said("这个工作簿的写法 Gallery 没有把握改好，只能看");
const WORDS = {
  // ---------- the cell ----------
  array: ({ area }) => (area ? said("这一格属于 {0} 的数组公式，单独改不了", areaOf(area)) : said("这一格属于一个数组公式，单独改不了")),
  "data-table": ({ area }) => (area ? said("这一格属于 {0} 的模拟运算表，单独改不了", areaOf(area)) : said("这一格属于一个模拟运算表，单独改不了")),
  "table-header": () => said("这是表格的表头，改它要用 Excel"),
  "table-totals": () => said("这是表格的汇总行，改它要用 Excel"),
  pivot: () => said("这是透视表算出来的，改不了"),
  locked: () => said("这个工作表受保护，这一格锁着"),
  rich: () => said("这一格里不是普通的数或字，改它要用 Excel"),
  merged: ({ area }) => said("{0} 是合并的一格，放不下几个值", areaOf(area)),
  covered: ({ area }) => said("这一格在合并区 {0} 里，要改请写左上角那一格", areaOf(area)),
  shared: () => said("下面几格的公式是跟着这一格写的，换掉它要用 Excel"),
  cells: ({ count }) => said("这一块里有 {0} 格改不了，所以都没有写", count),
  was: ({ count }) => said("有 {0} 格现在的内容和说的不一样，所以都没有写", count),
  // ---------- the words ----------
  formula: (detail) => formulaSaid(detail),
  long: () => said("一格最多放 32,767 个字符"),
  value: () => said("这个值放不进一格"),
  styles: () => said("这个工作簿加不了新的格式，这样写要用 Excel"),
  "many-formats": () => said("这个工作簿的格式太多了，加不了新的，这样写要用 Excel"),
  "too-many": ({ most }) => said("一次最多改 {0} 格", counted(most)),
  many: () => said("这一格牵动的公式太多，改它要用 Excel"),
  // ---------- how a cell looks ----------
  "look-locked": () => said("这个工作表受保护，也不让改格式"),
  "as-shown": () => said("这个工作簿照显示出来的数计算，换数字格式会改掉原来的数，要用 Excel 改"),
  decimals: ({ what }) => (what === "least" ? said("已经没有小数位了") : what === "most" ? said("小数位最多 {0} 位", DECIMALS_MOST) : said("选中的格子里没有能增减小数位的数")),
  "format-code": ({ code }) => said("数字格式 {0} 写得不对，或者 Gallery 没有把握写对", code),
  "look-empty": ({ name }) => said("整行整列只改到有内容的地方，「{0}」的这几行几列还没有内容", name),
  "decimals-code": () => said("这种数字格式 Gallery 改不好小数位，要用 Excel 改"),
  // ---------- a column's width ----------
  "columns-locked": () => said("这个工作表受保护，不让改列宽"),
  "columns-changed": () => said("这个文件刚被别的程序改过，列宽没有保存，再拖一次就行"),
  columns: () => said("这个工作表里列宽的写法 Gallery 没有把握改好，要用 Excel 改"),
  // ---------- the sheet and the file ----------
  sheet: ({ name }) => said("工作表「{0}」不在文件里了，可能被删掉或者改了名", name),
  "sheet-unsure": ({ name }) => said("别的程序刚动过这些工作表，分不清现在叫「{0}」的是不是原来那一张", name),
  structure: ({ what }) => (what === "rename" ? said("这个工作簿的结构受保护，不能重命名工作表") : said("这个工作簿的结构受保护，不能新增工作表")),
  named: ({ sheet }) => (sheet ? said("「{0}」里有一处写着这个工作表的名字，Gallery 没有把握改对，重命名要用 Excel", sheet) : said("这个工作簿里有一处写着这个工作表的名字，Gallery 没有把握改对，重命名要用 Excel")),
  "renamed-long": ({ sheet }) => (sheet ? said("「{0}」里有一条公式，写上这个名字就太长了，Excel 会打不开这个文件。换个短一点的名字", sheet) : said("这个工作簿里有一条公式，写上这个名字就太长了，Excel 会打不开这个文件。换个短一点的名字")),
  name: ({ what, name, names }) => sheetNameSaid(what, name, names),
  partial: () => said("这个工作表只读了一部分，不能改"),
  "sheets-large": ({ most }) => said("要改到的工作表解压后超过 {0} MB，Gallery 只能看、不改它", most / MB),
  "file-large": ({ most }) => said("这个文件超过 {0} MB，Gallery 只能看、不改它", most / MB),
  formulas: ({ most }) => said("这个工作簿里不同的公式超过 {0} 条，Gallery 只能看、不改它", counted(most)),
  signed: () => said("这个工作簿有数字签名，一改签名就失效，所以只能看"),
  password: () => said("这个工作簿设了修改密码，只能看"),
  "shared-book": () => said("这是旧式的共享工作簿，改它要用 Excel"),
  encoding: ODD, markup: ODD, order: ODD, kind: ODD, part: ODD, zip: ODD, "no-formula": ODD,
  link: () => said("这个文件还有别的名字（硬链接），Gallery 只能看、不改它"),
  readonly: () => said("这个文件是只读的，没有保存"),
  format: () => said("这个工作簿只能看，不能改"),
  // ---------- the write ----------
  changed: ({ column }) => (column ? said("这一格所在的列刚被别的程序删掉或者挪了位置，没有保存") : said("这一格所在的行刚被别的程序改过，没有保存")),
  open: () => said("Excel 正开着这个文件，关掉以后会自动存进去"),
  busy: () => said("这个文件被别的程序占着，或者这里不让写入，没有保存"),
  space: () => said("磁盘空间不够，没有保存"),
  keep: () => said("原来的文件没能留下一份，所以没有保存"),
  check: () => said("改好以后核对没有通过，没有保存，文件没有动"),
  large: () => said("改完的文件太大了，没有保存"),
  time: () => said("这个工作簿太大，这一次没来得及改好，没有保存"),
  again: () => said("这个文件一直在被别的程序改写，没有保存"),
  between: () => said("写到一半时别的程序也存了这个文件，后面的没有接着写"),
  unread: () => said("这个文件现在读不出来，没有保存"),
  missing: () => said("找不到这个文件"),
  "moved-on": () => said("文件已经变了，这一步撤销不了"),
  original: () => said("还没有改过这个工作簿，没有可以另存的"),
  taken: () => said("没能另存：这个名字一直被占用"),
};

/** The refusal `reason` as an answer: { ok: false, reason, message … }, with `fields` (what the page is told besides). */
export const refused = (reason, detail = {}, fields = {}) => ({ ok: false, reason, ...saying(WORDS[reason]?.(detail) ?? null), ...fields });
/** The sentence of `reason` alone (saying()'s fields). */
export const sentenceOf = (reason, detail = {}) => saying(WORDS[reason]?.(detail) ?? null);
export const isReason = (reason) => Object.hasOwn(WORDS, reason);
