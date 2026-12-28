import { parseAt, quoteSheet } from "../editor/page/sheet-view/map.mjs";
import { lettersOf } from "../formats/xlsx/index.mjs";
import { NUMBER_KINDS, lookOfFormat, numberOf } from "../formats/xlsx/looks.mjs";
import { charactersOfPx, pxOfWidth } from "../shared/column-widths.mjs";
import { SHEET_COLORS } from "../shared/sheet-colors.mjs";
import { UsageError } from "./arguments.mjs";

// The areas and the looks of a workbook's cells in a command's words (docs/folders.md "Excel workbooks", "The commands"): gallery cells
// takes them, gallery read --looks says them, in the same words, so that what is read can be given back.
//   an area    A1, B2:D9, B or B:D (whole columns), 3 or 3:5 (whole rows), a sheet before it as --set has it: 销售!B2:D9
//   a look     words with spaces between: bold italic, left center right, one of the menu's number formats by its name, color:<c>,
//              fill:<c>, and last, for it goes to the end, format:<Excel's own code>; no-bold … takes one off

const ROWS = 1_048_576;
const COLS = 16_384;
const COLORS = SHEET_COLORS.map(({ name }) => name);
const CODE_MOST = 255;
/** The most characters of a column's width. */
const WIDTH_MOST = 255;

const ENDS = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,7}(?::\$?[A-Za-z]{1,3}\$?\d{1,7})?|\$?[A-Za-z]{1,3}(?::\$?[A-Za-z]{1,3})?|\$?\d{1,7}(?::\$?\d{1,7})?`;
// The sheet in quotes, no sheet, or a sheet's name as it is (the last: a name may hold a "!" or an "=").
const SPLITS = [String.raw`'(?:[^']|'')+'!(?:${ENDS})`, ENDS, String.raw`[\s\S]+?!(?:${ENDS})`].map((area) => new RegExp(String.raw`^\s*(${area})\s*=([\s\S]*)$`));

/** An area's words as { sheet (null: none named), area: [top, left, bottom, right] (from 0; null: a whole column's bottom, a whole row's right) }, or null. */
export function areaOf(words) {
  const text = String(words ?? "").trim();
  const bang = text.lastIndexOf("!");
  const sheet = bang < 0 ? null : parseAt(`${text.slice(0, bang)}!A1`)?.sheet;
  if (sheet === undefined) return null;
  const ends = text.slice(bang + 1).trim().split(":").map((end) => /^\$?([A-Za-z]{0,3})\$?(\d{0,7})$/.exec(end.trim()));
  if (ends.length > 2 || ends.includes(null)) return null;
  const [first, last = first] = ends;
  const [columns, rows] = [1, 2].map((part) => first[part] !== "");
  if ((!columns && !rows) || columns !== (last[1] !== "") || rows !== (last[2] !== "")) return null;
  const places = [first, last].map(([, letters, digits]) => parseAt(`${letters || "A"}${digits || "1"}`));
  if (places.some((place) => !place || place.col >= COLS || place.row >= ROWS)) return null;
  const [top, bottom] = places.map(({ row }) => row).sort((a, b) => a - b);
  const [left, right] = places.map(({ col }) => col).sort((a, b) => a - b);
  return { sheet, area: [top, left, rows ? bottom : null, columns ? right : null] };
}
/** The same the other way: B2:D9, B, B:D, 3:3; `name` its sheet's. */
export function areaSaid([top, left, bottom, right], name = null) {
  const end = (row, col) => `${col === null ? "" : lettersOf(col)}${row === null ? "" : row + 1}`;
  const [from, to] = [end(bottom === null ? null : top, right === null ? null : left), end(bottom, right)];
  return `${name === null ? "" : `${quoteSheet(name)}!`}${from === to && right !== null ? from : `${from}:${to}`}`;
}
/** `<area>=<words>` (--look, --width) as { sheet, area, words }, or null. */
export function areaGiven(word) {
  for (const split of SPLITS) {
    const found = split.exec(word);
    const place = found && areaOf(found[1]);
    if (place) return { ...place, words: found[2] };
  }
  return null;
}

/** What may be said of a look, for a mistake's line. */
export const LOOK_WORDS = `bold italic left center right; a number format: ${NUMBER_KINDS.join(" ")}, or last format:<Excel's code>, such as format:0.0%; color:<c> fill:<c> with ${COLORS.join(" ")} or #RRGGBB; no-bold no-italic no-align no-color no-fill take one off`;

const NONE = { "no-bold": { bold: false }, "no-italic": { italic: false }, "no-align": { align: "auto" }, "no-color": { ink: "auto" }, "no-fill": { ground: "none" } };
/** A look's words as the server takes one (src/server/sheet-looks.mjs). A mistake throws a UsageError that begins with `about`. */
export function lookOf(words, about) {
  const bad = (what) => new UsageError(`${about}: ${what} (${LOOK_WORDS}).`);
  const [, plain, code] = /^([\s\S]*?)(?:(?:^|[\s,，、])format:([\s\S]*))?$/i.exec(String(words).trim());
  const look = {};
  for (const word of plain.split(/[\s,，、]+/).filter(Boolean)) {
    const said = word.toLowerCase();
    const [, of, color] = /^(color|fill)[:：](.*)$/.exec(said) ?? [];
    if (said === "bold" || said === "italic") look[said] = true;
    else if (["left", "center", "right"].includes(said)) look.align = said;
    else if (Object.hasOwn(NONE, said)) Object.assign(look, NONE[said]);
    else if (NUMBER_KINDS.includes(said)) {
      if (look.number !== undefined && look.number !== said) throw bad(`${look.number} and ${said}: a cell has one number format`);
      look.number = said;
    } else if (of) {
      const hex = /^#?([0-9a-f]{6})$/.exec(color)?.[1];
      if (!hex && !COLORS.includes(color)) throw bad(`no color "${color}"`);
      look[of === "color" ? "ink" : "ground"] = hex ?? color;
    } else throw bad(`"${word}" is no look`);
  }
  if (code !== undefined) {
    if (look.number !== undefined) throw bad(`${look.number} and format:${code}: a cell has one number format`);
    if (!code.trim() || code.length > CODE_MOST) throw bad(`format: takes Excel's code of a number format, ${CODE_MOST} characters at most`);
    look.code = code.trim();
  }
  if (!Object.keys(look).length) throw bad("no look said");
  return look;
}
const colorSaid = (value, of) => SHEET_COLORS.find((each) => each[of] === value || each.name === value)?.name ?? `#${value}`;
/** The words of `look` (lookOf's), in one order, each by itself. */
export const wordsOf = ({ bold, italic, align, ink, ground, number, code }) =>
  [
    bold === undefined ? null : bold ? "bold" : "no-bold", italic === undefined ? null : italic ? "italic" : "no-italic",
    align === undefined ? null : align === "auto" ? "no-align" : align,
    ground === undefined ? null : ground === "none" ? "no-fill" : `fill:${colorSaid(ground, "ground")}`, ink === undefined ? null : ink === "auto" ? "no-color" : `color:${colorSaid(ink, "ink")}`,
    number ?? null, code === undefined ? null : `format:${code}`,
  ].filter(Boolean);
export const lookSaid = (look) => wordsOf(look).join(" ");

/** What cell format `xf` of a workbook (its catalog's `styles`, its `display`) looks like in the same words, each by itself; none for one like any. */
export function formatWords(styles, display, lang, xf) {
  const { bold, italic, align, ink, ground } = lookOfFormat(styles, display, xf);
  const code = display.codeOf(xf);
  // (a kind is said where the format is that kind's own; one like it, "0.0%", by its code)
  const own = (kind) => {
    const number = numberOf(kind, { lang, formats: styles?.formats });
    return typeof number === "number" ? (styles?.xfs?.[xf]?.format ?? 0) === number : number === code;
  };
  const number = NUMBER_KINDS.find(own);
  return wordsOf({
    ...(bold ? { bold } : {}), ...(italic ? { italic } : {}), ...(align && align !== "auto" ? { align } : {}), ...(ground && ground !== "none" ? { ground } : {}), ...(ink === "auto" ? {} : { ink }),
    ...(number === "general" ? {} : number ? { number } : { code }),
  });
}

/**
 * The looks of rows `top` to `bottom`, columns 0 to `cols` - 1, `formatAt(row, col)` each cell's format (undefined: not known), `words` a
 * Map of each format's (formatWords): [{ area, look }] as somebody would have given them: a heading's bold over all of it, a column's number
 * format down all of that, each area once with all that it is as a whole.
 */
export function looksIn(top, bottom, cols, formatAt, words) {
  const areas = new Map(); // "top:left:bottom:right" → { area, own: its words }
  for (const word of new Set([...words.values()].flat())) {
    const has = new Set([...words].filter(([, own]) => own.includes(word)).map(([xf]) => xf));
    const found = [];
    let open = new Map(); // "left:right" of the row above → its area
    for (let row = top; row <= bottom; row += 1) {
      const now = new Map();
      for (let col = 0; col < cols; col += 1) {
        if (!has.has(formatAt(row, col))) continue;
        const left = col;
        while (col + 1 < cols && has.has(formatAt(row, col + 1))) col += 1;
        const key = `${left}:${col}`;
        const area = open.get(key) ?? [row, left, row, col];
        if (!open.has(key)) found.push(area);
        area[2] = row;
        now.set(key, area);
      }
      open = now;
    }
    for (const area of found) {
      const key = area.join(":");
      if (!areas.has(key)) areas.set(key, { area, own: [] });
      areas.get(key).own.push(word);
    }
  }
  // (a number format's code goes to the end of its look)
  const last = (word) => Number(word.startsWith("format:"));
  return [...areas.values()].sort((a, b) => a.area[0] - b.area[0] || a.area[1] - b.area[1] || b.area[3] - a.area[3])
    .map(({ area, own }) => ({ area, look: own.sort((a, b) => last(a) - last(b)).join(" ") }));
}

/** The widths a sheet says of its columns (`runs`: its head's cols), in characters: [{ area, width }], columns side by side of one width together, hidden ones left out. */
export function widthsIn(runs, digit) {
  const out = [];
  for (const { min, max, width, hidden } of runs ?? []) {
    if (!width || hidden) continue;
    const said = charactersOfPx(pxOfWidth(width, digit), digit);
    const last = out.at(-1);
    if (last && last.width === said && last.area[3] === min - 1) last.area[3] = max;
    else out.push({ area: [0, min, null, max], width: said });
  }
  return out;
}

/** A width's words (or a number): "auto" or characters. A mistake throws a UsageError that begins with `about`. */
export function widthOf(words, about) {
  if (/^\s*auto\s*$/i.test(words)) return "auto";
  const width = typeof words === "number" ? words : /^\s*\d{1,3}(?:\.\d+)?\s*$/.test(words) ? Number(words) : NaN;
  if (!(width >= 1 && width <= WIDTH_MOST)) throw new UsageError(`${about}: a width is 1 to ${WIDTH_MOST}, in characters as Excel's own column width counts them (--width A=20), or auto: as wide as what the column shows.`);
  return width;
}
/** Whether an area is of whole columns, as a width takes one. */
export const isColumns = ([top, , bottom, right]) => top === 0 && bottom === null && right !== null;
