import { said } from "./i18n/index.mjs";

// What a workbook's sheet may be called, as Excel has it (docs/folders.md "Editing a workbook", "A sheet more"): asked by the page as a
// name is typed and by the server before one is written. Tried on Excel 16 (zh-CN): the letters' case, their width (Ａ, A) and how they
// are composed (é, é) make no other name; an accent (e, é) and hiragana for katakana do.

/** A sheet's name at most (Excel's own limit, in UTF-16 units). */
export const SHEET_NAME_MOST = 31;

/** `name` as Excel compares sheets' names: two of one key are the same name to it. */
export const sheetNameKey = (name) => name.normalize("NFKC").toLowerCase().toUpperCase().normalize("NFKC");

// Excel's own, for an old shared workbook's changes: in the language it is set up in (these two are known).
const RESERVED = new Set(["History", "历史记录"].map(sheetNameKey));

/** What is wrong with `name` for a new sheet beside the sheets `names`: "empty", "long", "characters", "quote", "reserved", "taken", or null. */
export function sheetNameProblem(name, names = []) {
  if (typeof name !== "string" || name.trim() === "") return "empty";
  if (name.length > SHEET_NAME_MOST) return "long";
  // eslint-disable-next-line no-control-regex
  if (/[\\/?*[\]:\u0000-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(name)) return "characters";
  if (name.startsWith("'") || name.endsWith("'")) return "quote";
  const key = sheetNameKey(name);
  if (RESERVED.has(key)) return "reserved";
  return names.some((each) => sheetNameKey(each) === key) ? "taken" : null;
}

/** The sentence of sheetNameProblem's `problem` of `name` (../i18n said()'s), `names` the sheets there are; null for none. */
export function sheetNameSaid(problem, name, names = []) {
  switch (problem) {
    case "empty": return said("工作表要有个名字");
    case "long": return said("工作表的名字最多 {0} 个字符", SHEET_NAME_MOST);
    case "characters": return said("工作表的名字里不能有 \\ / ? * [ ] :");
    case "quote": return said("工作表的名字不能以单引号开头或结尾");
    case "reserved": return said("「{0}」是 Excel 留给自己用的名字，换一个", name);
    case "taken": return said("已经有一个叫「{0}」的工作表了", names.find((each) => sheetNameKey(each) === sheetNameKey(name)) ?? name);
    default: return null;
  }
}

// What Excel, WPS and LibreOffice call a new sheet, in the languages they come in: a number follows.
const STEMS = ["Sheet", "工作表", "表", "シート", "Tabelle", "Feuil", "Feuille", "Hoja", "Foglio", "Planilha", "Folha", "Лист", "Blad", "Ark", "Arkusz", "Sayfa"];

/**
 * A free name for a sheet more, in the manner of the sheets `names`: the last of them that has a program's own name ("Sheet3",
 * "工作表3") says which, with the number after the highest there is; where none has, "Sheet" (工作表 where a name has a Chinese
 * character in it) and how many sheets there are then.
 */
export function freeSheetName(names) {
  const own = names.map((name) => /^(\D*?)( ?)(\d{1,9})$/.exec(name)).filter((match) => match && STEMS.some((stem) => stem.toLowerCase() === match[1].toLowerCase()));
  const last = own.at(-1);
  const stem = last ? `${last[1]}${last[2]}` : names.some((name) => /\p{Script=Han}/u.test(name)) ? "工作表" : "Sheet";
  const least = last ? own.filter((match) => match[1].toLowerCase() === last[1].toLowerCase()).reduce((most, match) => Math.max(most, Number(match[3])), 0) + 1 : names.length + 1;
  for (let number = least; ; number += 1) if (sheetNameProblem(`${stem}${number}`, names) !== "taken") return `${stem}${number}`;
}
