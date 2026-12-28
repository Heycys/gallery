import { t } from "../../../shared/i18n/index.mjs";
import { cellCount } from "../../../shared/grid/select.mjs";
import { SHEET_COLORS } from "../../../shared/sheet-colors.mjs";
import { keySaid } from "../own-menu.mjs";
import { CELLS_MOST } from "./edit.mjs";

// How a workbook's cells look, under the reader's hands (docs/folders.md "Editing a workbook", "A look"): bold (Ctrl+B), italic (Ctrl+I),
// the colour of the words and of what they stand on (./swatches.mjs), where the words stand across the cell, a number format, a decimal
// more or fewer, from the keys and the menu of the cells (./menu.mjs). A look is a change of ./edit.mjs's as words are (`ask`: what the server is asked, src/server/sheet-looks.mjs), written alone and in its turn: words typed before it and after
// it are written before and after it. Nothing of the reader's is lost by one that is refused: why is said at the cell.
//   - all but a number format are drawn at once (lookDrawn, lookOver), that as its answer comes: how a number shows in it is the server's to say;
//   - on unless all are: the cells that show something decide; where none does, the server says (`toggle`);
//   - a merged area's look is its first cell's; whole rows and columns are taken as far as the sheet has cells.

/** The number formats of the menu (src/formats/xlsx/looks.mjs NUMBER_KINDS), each with a number shown in it. */
function kinds() {
  const zh = document.documentElement.lang?.startsWith("zh"); // (as the server writes them: dates and money in the file's language)
  return [
    ["general", t("常规"), "1234.5"],
    ["number", t("数字"), "1234.50"],
    ["thousands", t("千分位"), "1,234.50"],
    ["money", t("货币"), zh ? "¥1,234.50" : "$1,234.50"],
    ["percent", t("百分比"), "12.50%"],
    ["date", t("日期"), zh ? "2026/3/15" : "3/15/2026"],
    ["time", t("时间"), "8:30:00"],
    ["text", t("文本"), "00123"],
  ];
}

/** Where a cell's words stand across it (src/formats/xlsx/patch/xf.mjs ALIGNS). */
const aligns = () => [["auto", t("自动")], ["left", t("左对齐")], ["center", t("居中")], ["right", t("右对齐")]];

/** The rows of the cells' menu: `now()` how the cells selected look (./acts.mjs lookNow), `look(change)` that changed; `colours` ./swatches.mjs's (it draws: this file is read where nothing is drawn too). */
export function lookRows({ now, look, colours }) {
  const { bold, italic } = now();
  // One of several, the cell's own marked (asked as it opens: the server's word of the cell may have come since the menu did).
  const chosen = (label, name, list, more = []) => ({
    label,
    icons: false,
    submenu: () => {
      const own = now()[name];
      return [...list.map(([kind, words, hint]) => ({ label: words, hint, selected: own === kind, run: () => look({ [name]: kind }) })), ...more];
    },
  });
  return [
    { label: t("加粗"), hint: keySaid("mod+b"), checked: bold, run: () => look({ bold: "toggle" }) },
    { label: t("斜体"), hint: keySaid("mod+i"), checked: italic, run: () => look({ italic: "toggle" }) },
    ...colours({ now, look }),
    chosen(t("对齐"), "align", aligns()),
    chosen(t("数字格式"), "number", kinds(), [
      { separator: true },
      { label: t("增加小数位"), run: () => look({ decimals: 1 }) },
      { label: t("减少小数位"), run: () => look({ decimals: -1 }) },
    ]),
  ];
}
/** The look a key gives (Ctrl+B, Ctrl+I), or null. */
export const lookKey = (event) =>
  ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey ? { b: { bold: "toggle" }, i: { italic: "toggle" } }[event.key.toLowerCase()] ?? null : null);

// Where a cell's words stand that says nothing of it, by what it shows (src/formats/xlsx/display.mjs show).
const asExcel = (type) => (type === "number" ? "right" : type === "bool" || type === "error" ? "center" : "left");

const colourOf = (name, of) => SHEET_COLORS.find((each) => each.name === name)?.[of] ?? null;

/** What a look (the server's `look`) draws over its cells before its answer is here: { b, i, a, k (the words' colour, null: none of their own), g (their ground, the same) }, or null. */
export function lookDrawn(look) {
  const own = {};
  for (const [name, key] of [["bold", "b"], ["italic", "i"]]) if (typeof look?.[name] === "boolean") own[key] = look[name];
  if (look?.align) own.a = look.align;
  if (look?.ink) own.k = colourOf(look.ink, "ink");
  if (look?.ground) own.g = colourOf(look.ground, "ground");
  return Object.keys(own).length ? own : null;
}
/** Cell `cell` (a window's) with the look laid over it (edits.looks: lookDrawn), but its ground (./index.mjs groundOf); null and nothing over it as they are. */
export const lookOver = (cell, look) => {
  if (!cell || !look) return cell;
  const { b, i, k, ...rest } = cell;
  const ink = look.k === undefined ? k : look.k;
  return { ...rest, ...(ink ? { k: ink } : {}), ...(look.a ? { a: look.a === "auto" ? asExcel(cell.y) : look.a } : {}), ...((look.b ?? b) ? { b: 1 } : {}), ...((look.i ?? i) ? { i: 1 } : {}) };
};
/** What of the look of `cell` (a window's, null: nothing in it) on `ground` is not a plain cell's: what a copy of it is drawn with (./edit.mjs PLAIN). */
export const lookCopied = (cell, ground) => ({
  ...(cell?.b ? { b: true } : {}), ...(cell?.i ? { i: true } : {}), ...(cell?.k ? { k: cell.k } : {}), ...(cell?.a && cell.a !== asExcel(cell.y) ? { a: cell.a } : {}), ...(ground ? { g: ground } : {}),
});
/** The look of an empty cell (the server's: ./acts.mjs `known`) as a cell typed into it begins with: `y` a text, its side its own. */
export const lookOfEmpty = (look) => (look ? { b: look.bold, i: look.italic, ...(look.align && look.align !== "auto" ? { y: "text", a: look.align } : {}), ...(look.ink && look.ink !== "auto" ? { k: look.ink } : {}) } : null);
/** A cell's look (the server's `look`, null: not known) with what was given to it and is not in the file yet (`given`: edits.looks) over it, said as the server says it; null: neither. */
export const lookWith = (look, given) => (look || given ? {
  ...look, bold: given?.b ?? look?.bold ?? false, italic: given?.i ?? look?.italic ?? false, align: given?.a ?? look?.align ?? null,
  ink: given?.k === undefined ? look?.ink ?? null : given.k ?? "auto", ground: given?.g === undefined ? look?.ground ?? null : given.g ?? "none",
} : null);

/**
 * The looks of what is selected. `edits`, `say`, `model`: ./acts.mjs's; `lent` its ways: room(count), baseOf(sheet, area, seen),
 * baseFor(base, cells), coveredAt(places, d, p), ownAt(d, p).
 */
export function createSheetLooks({ edits, say, model, lent }) {
  // The cells of `area` (what is selected: map.mjs heldBy) a look is given to: whole columns and rows only as far as the sheet has cells.
  function reach(area) {
    const goes = model.geometry().reach; // (as far as a letter's press selects: control.mjs)
    const all = { rows: area.top === 0 && area.bottom >= goes.rows - 1, columns: area.left === 0 && area.right >= goes.columns - 1 };
    const to = { ...area };
    if (all.rows) to.bottom = Math.min(to.bottom, model.rowsShown() - 1);
    if (all.columns) to.right = Math.min(to.right, model.extentPlaces() - 1);
    return to.bottom < to.top || to.right < to.left ? null : to;
  }
  /** `change` (the server's `look`; "toggle" decided here where it can be) given to the cells of `area`. */
  async function look(area, change) {
    const sheet = model.sheet();
    const seen = model.reading();
    if (!sheet) return;
    const own = reach(area);
    if (!own) return void say(t("整行整列只改到有内容的地方，这里还没有内容"));
    if (!lent.room(cellCount(own))) return;
    const base = await lent.baseOf(sheet, own, seen); // (nothing is waited for after it)
    if (!base) return;
    const places = model.places();
    const cells = [];
    const shown = [];
    for (let d = own.top; d <= own.bottom; d++) {
      for (let p = own.left; p <= own.right; p++) {
        const at = lent.coveredAt(places, d, p) ? null : lent.ownAt(d, p);
        if (!at) continue;
        cells.push({ r: at.r, c: at.c });
        const cell = model.cellAt(d, p);
        if (cell) shown.push(cell);
      }
    }
    if (!cells.length) return;
    const wanted = { ...change };
    for (const [name, key] of [["bold", "b"], ["italic", "i"]]) if (wanted[name] === "toggle" && shown.length) wanted[name] = !shown.every((cell) => cell[key]);
    edits.add({ kind: "look", base: lent.baseFor(base, cells), cells, ask: { kind: "look", look: wanted } });
  }
  /**
   * How the cells of `area` look, for the menu: { bold, italic (all that show something are: what a press turns off), align, number, ink,
   * ground }; `known` the server's word of the cell the keys are at, or null: its side, number format and colours, and the look of empty cells.
   */
  function now(area, known) {
    const own = reach(area);
    const [bold, italic] = [[], []];
    if (own && cellCount(own) <= CELLS_MOST) {
      for (let d = own.top; d <= own.bottom; d++) {
        for (let p = own.left; p <= own.right; p++) {
          const cell = model.cellAt(d, p);
          if (!cell) continue;
          bold.push(Boolean(cell.b));
          italic.push(Boolean(cell.i));
        }
      }
    }
    const all = (list, empty) => (list.length ? list.every(Boolean) : Boolean(empty));
    return { bold: all(bold, known?.bold), italic: all(italic, known?.italic), align: known?.align ?? null, number: known?.number ?? null, ink: known?.ink ?? null, ground: known?.ground ?? null };
  }
  return { look, now };
}
