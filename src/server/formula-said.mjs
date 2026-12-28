import { excelFunction } from "../formats/xlsx/formula/index.mjs";
import { said } from "../shared/i18n/index.mjs";

// Why a formula was not written, in the reader's words (docs/folders.md "Editing a workbook"): one sentence a reason of
// ../formats/xlsx/formula/check.mjs and typed.mjs, about `what` stands there. For ./sheet-said.mjs.

const DOUBT = () => said("Gallery 没有把握 Excel 打得开这个公式，要用 Excel 写");
// How many arguments a function takes: a number, "2 到 3", or in pairs.
function argumentsOf(name) {
  const known = excelFunction(name);
  if (!known) return said("{0} 的参数个数不对", name);
  const { min, max, step = 1 } = known;
  if (step > 1) return said("{0} 的参数个数不对，后面的要成对写", name);
  if (max === 0) return said("{0} 不带参数，括号里要空着", name);
  if (min === max) return said("{0} 要 {1} 个参数", name, min);
  if (max > 100) return said("{0} 至少要 {1} 个参数", name, min);
  return said("{0} 要 {1} 到 {2} 个参数", name, min, max);
}
const WORDS = {
  end: () => said("公式没有写完"),
  bracket: (what) => (what === ")" ? said("括号没有配上") : said("方括号没有配上")),
  string: () => said("引号没有配上"),
  character: (what) => said("公式里用不了「{0}」", what),
  operand: (what) => (what && what !== "sheet" ? said("「{0}」这里少写了东西", what) : said("这里少写了东西")),
  after: (what) => (what ? said("「{0}」前面少一个运算符或逗号", what) : said("这里少一个运算符或逗号")),
  address: (what) => said("工作表里没有 {0} 这一格", what),
  arguments: argumentsOf,
  cells: (what) => (what ? said("这里要写单元格，不能写 {0}", what) : said("这里要写单元格")),
  number: (what) => said("{0} 太大或者太小，Excel 放不下", what),
  literal: () => said("公式里的一段文字最多 255 个字符"),
  error: (what) => said("{0} 不能写进公式", what),
  rows: () => said("大括号里的每一行要一样长"),
  name: (what) => said("这个工作簿里没有「{0}」这个名称；要写文字的话，加上引号", what),
  sheet: (what) => said("没有叫「{0}」的工作表", what),
  table: (what) => (what.startsWith("[") ? said("{0} 只能写在表格里的格子中", what) : said("没有叫「{0}」的表格", what)),
  column: (what) => said("表格里没有「{0}」这一列", what),
  function: (what) => said("没有 {0} 这个函数", what),
  apart: (what) => said("{0} 和后面的括号之间不能有空格", what),
  spill: () => said("这个公式的结果会占好几格，要用 Excel 写"),
  spilled: () => said("这个公式的结果会占好几格，要用 Excel 写"),
  whole: (what) => said("这里的 {0} 要一格一格地算，要用 Excel 写；求和、计数可以改用 SUMPRODUCT", what),
  outside: (what) => said("{0} 要到工作簿外面取东西，只能用 Excel 写", what),
  only: (what) => said("{0} 只能用 Excel 写", what),
  book: () => said("公式里不能引用别的文件，要用 Excel 写"),
  program: () => said("公式里不能调用别的程序"),
  let: (what) => said("LET 里不能用「{0}」作名字", what),
  long: () => said("公式太长了"),
  deep: () => said("公式一层套一层，太深了"),
};
/** The sentence of a formula refused for `why`, about `what`. */
export const formulaSaid = ({ why, what = "" } = {}) => (Object.hasOwn(WORDS, why ?? "") ? WORDS[why](String(what).slice(0, 60)) : DOUBT());
