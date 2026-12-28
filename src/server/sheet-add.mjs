import { sheetNameProblem } from "../shared/sheet-names.mjs";
import { refused } from "./sheet-said.mjs";

// A sheet put into a workbook, empty, after its last one (docs/folders.md "Editing a workbook", "A sheet more"): an edit of
// ./sheet-writes.mjs's that lends this its ways (`lent`), one op of its own:
//   { kind: "add-sheet", request, name, view, anyway }
// → { ok: true, version, was, back, sheet (its index), sheets (the workbook's, as its catalog says them), … }: an answer of an edit, no
// cell in it asked for. It is written over the file as it is, whatever the page had read: no cell, and no index anything holds, is another by it.
// What a formula says may be: one that counts the sheets (SHEETS, INFO), that names this one before there was any, or reads what it does not
// say (INDIRECT) has no result any more, and so what reads it, but where Gallery is sure of it (./sheet-writes.mjs commit, as after any
// change): `changed` says which. A data table's results go only with those of what it reads.
// Refused as an edit is, and where the workbook's structure is protected ("structure") or the name is none ("name", its sentence why).
// The step that undoes it takes the sheet out again: with what this workbook's pages wrote in it since undone first, for a step goes from
// the contents it left alone.
//
// And a sheet called another name (createSheetRenames; "A sheet's name"): the name in the workbook and everywhere the file names the sheet
// (src/formats/xlsx/patch/rename.mjs), as Excel does; what cannot be told surely is refused ("named"), nothing changed.
//   { kind: "rename-sheet", request, sheet (its name now), name, view, anyway }
// → { ok: true, version, was, back, sheet (its index), sheets, renamed ({ from, to }), more: true … }, or { ok: true, same: true } for the
// name it has. It is written over the file as it is too. What finds a sheet by words alone (INDIRECT("数据!A1")) finds none of that name
// now, as in Excel: it has no result any more, and so what reads it.

/** `lent` the ways of ./sheet-writes.mjs. */
export function createSheetAdds({ lent }) {
  const { editsOf, openElsewhere, heldOpen, factsOf, commit } = lent;
  return async function add(entry, op, holding) {
    const name = typeof op.name === "string" ? op.name.trim() : "";
    if (await openElsewhere(entry, op.anyway === true)) return heldOpen();
    if (entry.book.structure) return refused("structure");
    const names = entry.book.sheets.map((sheet) => sheet.name);
    const what = sheetNameProblem(name, names);
    if (what) return refused("name", { what, name: name.slice(0, 100), names });
    const edits = editsOf(entry);
    const { serial } = entry;
    const { refusal } = await factsOf(entry, null); // (its formulas: which of them this sheet may make say something else)
    if (refusal) return refusal;
    return commit(entry, op, { index: names.length, places: [], list: [], edits, serial, quiet: true, add: { name } }, holding);
  };
}

/** `lent` the same. */
export function createSheetRenames({ lent }) {
  const { desk, editsOf, sheetMeant, openElsewhere, heldOpen, factsOf, commit } = lent;
  return async function rename(entry, op, holding) {
    const name = typeof op.name === "string" ? op.name.trim() : "";
    const { index, refusal: unsure } = await sheetMeant(entry, op.sheet, op, holding);
    if (unsure) return unsure;
    if (index < 0) return refused("sheet", { name: String(op.sheet ?? "").slice(0, 100) });
    if (await openElsewhere(entry, op.anyway === true)) return heldOpen();
    if (entry.book.structure) return refused("structure", { what: "rename" });
    const names = entry.book.sheets.map((sheet) => sheet.name);
    const what = sheetNameProblem(name, names.filter((_, at) => at !== index));
    if (what) return refused("name", { what, name: name.slice(0, 100), names });
    if (names[index] === name) return { ok: true, same: true, version: desk.versionOf(entry), sheet: index };
    const edits = editsOf(entry);
    const { serial } = entry;
    const { refusal } = await factsOf(entry, null);
    if (refusal) return refusal;
    return commit(entry, op, { index, places: [], list: [], edits, serial, quiet: true, rename: { index, to: name } }, holding);
  };
}
