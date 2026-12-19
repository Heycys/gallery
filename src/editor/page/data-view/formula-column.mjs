// A data file's formula columns on its page (U9 of the table plan; docs/folders.md "A formula column"): columns of Gallery's
// own, kept in its table.json and never written into the file (../../../shared/grid/own-columns.mjs), each standing where
// its `after` puts it among the file's columns, its header's tip saying so. A row drawn has each worked out where it stands
// (../../../shared/grid/file-formula.mjs: the core's formula language, its columns named by their ids, read as their kinds
// read the file's words; a column it names that is not there any more, #错误 with the reason its tip); a sort, a filter and
// the calculation row by one are the server's, by the same reading (src/server/folder-data.mjs). Its cells are never
// edited (a key, Enter, Delete or a paste said why: its formula is edited from its column's menu), a copy of one is the
// result as it shows. Made from the header's last +, a + between two columns or a column's 在左侧插入 and 在右侧插入, the
// kind chosen 公式 (the core's new column's menu: grid-host.mjs insertColumn), its formula's editor opened at once; renamed in its header, its name table.json's; taken
// away from its menu (删除公式列). `ctx`: format, table() (table.json as shown), setTable(table) (drawn at once), write(body)
// (a request of table.json's: grid-host.mjs write), notice(words, tone), open(key) (its column's menu, on its formula's
// page, once it is drawn), forget(key) (a sort or a filter that named it taken off), columns() (every column, the file's and
// these, in their order).
import { formulaPlan } from "../../../shared/grid/file-formula.mjs";
import { tip } from "../../../shared/grid/host.mjs";
import { box } from "../../../shared/grid/menu.mjs";
import { ownKey } from "../../../shared/grid/own-columns.mjs";
import { displayText, formulaNumber, isError, uid, uniqueName, valueOf as valueOfWords } from "../../../shared/grid/types.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { cellOf, valuesOf } from "../../../shared/json-tree.mjs";
import { el } from "./tree.mjs";

/** The tip of a formula column's header. */
export const OWN_TIP = () => t("这一列只在 Gallery 里算，不写进文件");

export function createFormulaColumns(ctx) {
  const csv = ctx.format === "csv";
  // A file's column's words in a row as a formula reads them (a JSONL's null none, a number as written, an object as its JSON).
  const wordsAt = (row) => (place) => {
    if (csv) return row?.cells?.[place] ?? null;
    const node = valuesOf(row?.tree, place)[0];
    return node === undefined || node[0] === "z" ? null : node[0] === "n" ? node[1] : cellOf(node);
  };
  let made = null; // { table, plan, results: WeakMap(row -> Map(id -> value)) }
  function planOf() {
    const table = ctx.table();
    if (made?.table !== table) made = { table, plan: formulaPlan(table?.columns ?? [], (column) => (csv ? column.at : column.key)), results: new WeakMap() };
    return made;
  }
  /** Formula column `id`'s result in row `row` (a number, words, true or false, null, or { error }), worked out once a row. */
  function valueOf(row, id) {
    const { plan, results } = planOf();
    let found = results.get(row);
    if (!found) results.set(row, (found = new Map()));
    if (!found.has(id)) found.set(id, plan.value(id, wordsAt(row)));
    return found.get(id);
  }
  const propOf = (id) => planOf().plan.prop(id);
  // Why a result is an error, as its cell's tip says it: a column it names not there any more said so.
  const reason = (value) => (/^找不到属性|^Property not found/.test(value.error) ? t("公式引用的列已经不在文件里了") : value.error);

  /** Formula column `column`'s cell in row `row` as the page reads a cell (model.mjs cellAt): its result as it shows. */
  function cell(row, column) {
    if (!row || !(row.cells || row.tree)) return { text: "", missing: true, own: true };
    const prop = propOf(column.own);
    if (!prop) return { text: "", missing: true, own: true };
    const value = valueOf(row, column.own);
    return { text: isError(value) ? t("#错误") : displayText(value, prop), missing: false, own: true, value };
  }

  /** What formula column `column`'s cell in row `row` shows (in .dv-core: the core's look). */
  function view(row, column) {
    const prop = propOf(column.own);
    const wrap = el("span", "dv-core dv-kind");
    if (!prop || !row) return wrap;
    const value = valueOf(row, column.own);
    if (isError(value)) wrap.append(tip(el("span", "v-error", t("#错误")), reason(value)));
    else if (typeof value === "boolean") wrap.append(box(value));
    else if (typeof value === "number") wrap.append(el("span", "v-num num", formulaNumber(value, prop.numberFormat)));
    else if (value !== null && value !== undefined && value !== "") wrap.append(el("span", "v-text", displayText(value, prop)));
    return wrap;
  }

  /**
   * A new formula column named `name` (the kind's name where none: 公式, made unique), standing after column `after` (its id; ""
   * the first; none past the last); `id` the page's (the core's new column's) where it gives one. Drawn at once, written to
   * table.json, its formula's editor opened. Resolves once table.json has it.
   */
  function create({ name = "", after, id = uid("f") } = {}) {
    const table = ctx.table() ?? { rev: 0, columns: [] };
    const named = uniqueName(ctx.columns(), name.trim() || t("公式"));
    const column = { id, virtual: true, type: "formula", formula: "", name: named, ...(after === undefined ? {} : { after }) };
    ctx.setTable({ ...table, columns: [...(table.columns ?? []), column] });
    const done = ctx.write({ create: { id, name: named, formula: "", ...(after === undefined ? {} : { after }) } });
    // Its menu on its formula's page, once its header is drawn (the answer's id: the page's where it was free).
    requestAnimationFrame(() => ctx.open(ownKey(id)));
    return done;
  }
  /** Formula column `id` taken away (a sort or a filter naming it too). */
  function remove(id) {
    const table = ctx.table();
    if (!table) return;
    ctx.forget(ownKey(id));
    ctx.setTable({ ...table, columns: table.columns.filter((each) => each.id !== id) });
    return ctx.write({ remove: id });
  }
  /** Formula column `id` renamed (its header's name: table.json's, the file never). */
  function rename(id, name) {
    const table = ctx.table();
    const words = String(name ?? "").trim();
    if (!table || !words) return;
    ctx.setTable({ ...table, columns: table.columns.map((each) => (each.id === id ? { ...each, name: words } : each)) });
    return ctx.write({ column: id, set: { name: words } });
  }
  /** The first rows read as the formula's editor previews them: { id, values (each column's value as its kind reads it), n }. */
  function preview(rows, count = 3) {
    const { plan } = planOf();
    const out = [];
    for (const row of rows) {
      if (out.length >= count) break;
      if (!row || !(row.cells || row.tree)) continue;
      const values = {};
      const read = wordsAt(row);
      for (const prop of Object.values(plan.byId)) {
        if (prop.type === "formula") continue;
        values[prop.id] = valueOfWords(read(csv ? prop.at : prop.key), prop);
      }
      out.push({ id: `r${row.n}`, values, n: row.n });
    }
    return out;
  }
  return { cell, view, create, remove, rename, preview, reason };
}
