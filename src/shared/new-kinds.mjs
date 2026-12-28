import { COLUMN_KEY, NEW_TABLE_SHAPE, fileLanguage, fileWords } from "./file-language.mjs";
import { FORMATS } from "./format-rows.mjs";

// The kinds of file 新建 makes in a folder (docs/folders.md
// "New documents"): the one list the route (`POST /__gallery/folder/new { dir, format }`), the lifecycle's `create` and the
// workbench's ＋ menu all read, made of the format registry's rows that have a `newKind` (./format-rows.mjs), the Gallery
// document first (新建's own), then in the rows' order; a kind is added by a row's `newKind` and its refusal's words below, and
// one row of the menu (the workbench's features/sidebar/newMenu.tsx, which tests/unit/new-kinds.mjs holds to this list). Each
// kind: `id` its format's id; `extension` the one a new file gets (未命名.<extension>: the first of its newKind's); `name` which
// names a file asked for by name (gallery new <file>) may have (its newKind's extensions: the first, or its other spelling);
// `refusal` what it says of the others; `titled` whether the file has a title its first words name it by (Gallery documents
// and Markdown notes: the page asks the folder to rename it once, POST /__gallery/folder/titled); the others have none (the
// sidebar's row goes into its rename).
// `.log`, `.tsv` and `.ndjson` are no kind here: a .txt is a text file and nothing else is made of it. A JSON (MF-7: it edits in
// its tree and its text) is made `.json`, holding `{}` (its tree opens on an empty object, 加一个键 under it); a YAML (MF-8: it
// edits on the text surface) `.yaml`, a command's name `.yml` too. A LaTeX source `.tex` alone (a .bib, a .sty and the rest are no kind
// here: an Agent writes them with its own file tools), holding the least document that compiles (LATEX_STARTER). An Excel workbook
// `.xlsx` alone, blank, with one sheet: bytes, which src/server/new-files.mjs makes (an .xlsm is there for its macros, of which Gallery has none to give).
// What 新建 says of a name that is not its kind's (the server's words, said to the reader: their English is in i18n/en.mjs).
const REFUSALS = Object.freeze({
  "gallery-html": "Gallery 文档的文件名要以 .html 结尾",
  markdown: "Markdown 的文件名要以 .md 结尾",
  csv: "表格的文件名要以 .csv 结尾",
  jsonl: "JSONL 的文件名要以 .jsonl 结尾",
  xlsx: "Excel 工作簿的文件名要以 .xlsx 结尾（带宏的 .xlsm 不能新建）",
  text: "文本的文件名要以 .txt 结尾",
  json: "JSON 的文件名要以 .json 结尾",
  yaml: "YAML 的文件名要以 .yaml 或 .yml 结尾",
  latex: "LaTeX 的文件名要以 .tex 结尾",
});
// A file name that ends in one of `extensions` (each lower case, with its dot), in any case.
const endingIn = (extensions) => new RegExp(`(?:${extensions.map((extension) => extension.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})$`, "i");
export const NEW_KINDS = Object.freeze(FORMATS.filter((row) => row.newKind)
  .sort((a, b) => Number(b.id === "gallery-html") - Number(a.id === "gallery-html"))
  .map((row) => Object.freeze({ id: row.id, extension: row.newKind.extensions[0], name: endingIn(row.newKind.extensions), refusal: REFUSALS[row.id], titled: row.newKind.titled === true })));

/** The ids of the kinds 新建 makes. */
export const NEW_FORMATS = Object.freeze(NEW_KINDS.map((kind) => kind.id));

/** The kind with id `format` (a string), or undefined. */
export const newKindOf = (format) => NEW_KINDS.find((kind) => kind.id === format);

/** What a new .tex holds: the least LaTeX document there is, a class and an empty body (no language's package: the reader's own choice). */
export const LATEX_STARTER = "\\documentclass{article}\n\n\\begin{document}\n\n\\end{document}\n";

/**
 * What a new file of kind `format` holds at first, where that is text alone (every kind's, a Gallery document's, a Markdown note's and
 * a workbook's among them: src/server/new-files.mjs starterOf): nothing for a text file and a YAML (an empty file); for a CSV and a JSONL a table of four columns over three
 * empty rows (the user's of 2026-12-17: "新建空白csv页面什么的，这种应该像表格一样，默认有一个例如三行四列的"; NEW_TABLE_SHAPE, as a
 * database made from the "/" menu has three empty records), its columns named in the language of the files Gallery writes (列 1 to
 * 列 4, Column 1 to Column 4: COLUMN_KEY, what a column with no name is called), each line ending in a line feed as every starter's
 * does: a CSV's header and three lines of four empty cells, comma separated (`列 1,列 2,列 3,列 4\n,,,\n,,,\n,,,\n`), a JSONL's three
 * records of the four keys holding "" (`{"列 1":"","列 2":"","列 3":"","列 4":""}\n` three times: its page opens such a blank table
 * on 表格, src/editor/page/data-view/model.mjs blankTable), so that either opens on four columns over three rows to type in,
 * 新建一行 under them; for a JSON an empty object and a line break (MF-7: its tree opens on it; an empty file is no JSON and would
 * open in its text), for a LaTeX source LATEX_STARTER.
 */
export function plainStarter(format, language = fileLanguage()) {
  if (format === "json") return "{}\n";
  if (format === "latex") return LATEX_STARTER;
  if (format !== "csv" && format !== "jsonl") return "";
  const { columns, rows } = NEW_TABLE_SHAPE;
  const names = Array.from({ length: columns }, (_, at) => fileWords(COLUMN_KEY, language).replace("{0}", String(at + 1)));
  const line = format === "csv" ? ",".repeat(columns - 1) : JSON.stringify(Object.fromEntries(names.map((name) => [name, ""])));
  return `${format === "csv" ? `${names.join(",")}\n` : ""}${`${line}\n`.repeat(rows)}`;
}
