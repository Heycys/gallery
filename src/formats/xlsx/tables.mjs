import { unescapeText } from "./strings.mjs";
import { rangeOf } from "./sheet.mjs";

// The tables of a workbook's sheets (Insert > Table; docs/folders.md "Excel workbooks", "Its formulas"): their names, where they are
// and the names of their columns, for the formulas that say them (Sales[Qty]). Read for the formulas alone, never as a workbook is
// opened: a sheet's tables are parts of their own, found by the sheet's relationships.

/** The tables read, and the bytes of their columns' names, at most: past either none are said (a formula of a table is then not known). */
const TABLES_MOST = 10_000;
const NAMES_MOST = 8 * 1024 * 1024;

/**
 * The tables of `sheets` (the catalog's: a sheet's kind and part): [{ name, sheet (its place among them), area: [top, left, bottom,
 * right], header, totals (its rows of each: 0 or 1), columns: [names] }]. Null past the limits: which tables there are is not known.
 */
export async function readTables(pkg, sheets) {
  const tables = [];
  let bytes = 0;
  for (let sheet = 0; sheet < sheets.length; sheet += 1) {
    const { kind, part } = sheets[sheet];
    if (kind !== "worksheet" || !part) continue;
    for (const rel of await pkg.relationships(part)) {
      if (rel.kind !== "table" || !rel.target || !pkg.find(rel.target)) continue;
      let table = null;
      await pkg.parse(pkg.find(rel.target).name, {
        open(tag) {
          if (tag.name === "table" && !table) {
            const rows = (key, usual) => {
              const value = tag.get(key);
              return value === null ? usual : Number(value) > 0 ? 1 : 0;
            };
            table = { name: tag.get("displayName") ?? tag.get("name") ?? "", sheet, area: rangeOf(tag.get("ref")), header: rows("headerRowCount", 1), totals: rows("totalsRowCount", 0), columns: [] };
          } else if (tag.name === "tableColumn" && table) {
            const name = unescapeText(tag.get("name") ?? "");
            bytes += name.length;
            if (bytes <= NAMES_MOST) table.columns.push(name);
          }
        },
        close() {},
      });
      if (bytes > NAMES_MOST || tables.length >= TABLES_MOST) return null;
      if (table?.name && table.area && table.columns.length === table.area[3] - table.area[1] + 1) tables.push(table);
    }
  }
  return tables;
}
