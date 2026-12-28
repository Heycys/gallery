import { BookError } from "./package.mjs";
import { unescapeText } from "./strings.mjs";

// A workbook's main part (xl/workbook.xml, or wherever the package says) and its relationships: the sheets in their order, each with
// its name, state (visible, hidden, veryHidden), kind (a worksheet, a chart sheet, a dialog sheet, a macro sheet: by its
// relationship's type) and part; the active sheet (the first workbookView's activeTab); the date system (workbookPr date1904); whether
// the writer asks for every formula to be calculated again on opening (calcPr fullCalcOnLoad: openpyxl's and XlsxWriter's habit, the
// cached results then not to be trusted) and what else of the calculation the formulas' reader asks (calcPr's mode, the version that
// calculated it, iteration, precision as displayed); the defined names (their text as it is written, for the formulas that say them:
// ./formula/context.mjs; Excel's own, _xlnm. ones, and a macro's are none); the styles, the shared strings and the rich values' parts
// (./metadata.mjs: the newer errors). External references and the rest are not read.

/** How many sheets a workbook may list (Excel's own limit is its memory; a file of more is not one a person made). */
export const SHEETS_MOST = 10_000;
/** A sheet's name at most (Excel's own is 31 characters). */
const NAME_MOST = 255;
/** The defined names kept, and the characters of their texts: past either none is (`names` null: a formula of a name is not known). */
const NAMES_MOST = 100_000;
const NAMES_TEXT = 8 * 1024 * 1024;

const SHEET_KINDS = new Map([["worksheet", "worksheet"], ["chartsheet", "chartsheet"], ["dialogsheet", "dialogsheet"], ["xlMacrosheet", "macrosheet"], ["xlIntlMacrosheet", "macrosheet"]]);
const yes = (value) => value === "1" || value === "true" || value === "on";

/**
 * The workbook part `name` of package `pkg` (./package.mjs) read: { sheets, activeTab, date1904, fullCalc, calc ({ mode ("auto",
 * "autoNoTable", "manual"), id, iterate, asShown (precision as displayed) }), structure (its sheets are protected: none may be added,
 * renamed or taken out), names ([{ name, sheet (null: the workbook's), text }], or null: too many), styles, strings }.
 */
export async function readWorkbook(pkg, name) {
  const sheets = [];
  const book = { activeTab: 0, date1904: false, fullCalc: false, calc: { mode: "auto", id: null, iterate: false, asShown: false }, structure: false, names: [] };
  let defined = null; // the defined name being read
  let namesText = 0;
  let tokens = null;
  let seenView = false;
  let root = "";
  let extension = 0; // inside an <extLst>: another namespace's elements of the same local names (x15:workbookPr) are not these
  const handler = {
    set tokens(value) {
      tokens = value;
    },
    get tokens() {
      return tokens;
    },
    open(tag) {
      if (!root) {
        root = tag.name;
        if (root !== "workbook") throw new BookError("corrupt", `the workbook part is a <${tag.qname}>`);
        return;
      }
      if (tag.name === "extLst") {
        extension += 1; // a self-closed one closes as well
        return;
      }
      if (extension) return;
      switch (tag.name) {
        case "sheet":
          if (sheets.length < SHEETS_MOST) {
            const state = tag.get("state");
            sheets.push({ name: (tag.get("name") ?? `Sheet${sheets.length + 1}`).slice(0, NAME_MOST), sheetId: Number(tag.get("sheetId")) || 0, state: state === "hidden" || state === "veryHidden" ? state : "visible", rid: tag.get("id") ?? "" });
          }
          break;
        case "workbookPr":
          book.date1904 = yes(tag.get("date1904"));
          break;
        case "workbookProtection":
          book.structure = yes(tag.get("lockStructure"));
          break;
        case "workbookView":
          if (!seenView) {
            seenView = true;
            const active = Number(tag.get("activeTab"));
            book.activeTab = Number.isSafeInteger(active) && active >= 0 ? active : 0;
          }
          break;
        case "calcPr":
          book.fullCalc = yes(tag.get("fullCalcOnLoad"));
          book.calc = { mode: tag.get("calcMode") ?? "auto", id: tag.get("calcId"), iterate: yes(tag.get("iterate")), asShown: tag.get("fullPrecision") !== null && !yes(tag.get("fullPrecision")) };
          break;
        case "definedName": {
          const said = tag.get("name") ?? "";
          const sheet = tag.get("localSheetId");
          if (tag.self || !said || /^_xlnm\./i.test(said) || book.names === null) break;
          defined = { name: unescapeText(said), sheet: sheet === null ? null : Number(sheet), text: "", macro: yes(tag.get("function")) || yes(tag.get("vbProcedure")) || yes(tag.get("xlm")) };
          tokens.keepText = true;
          break;
        }
        default:
      }
    },
    close(tagName) {
      if (tagName === "extLst") extension = Math.max(0, extension - 1);
      else if (tagName === "definedName" && defined) {
        tokens.keepText = false;
        namesText += defined.text.length;
        if (book.names.length >= NAMES_MOST || namesText > NAMES_TEXT) book.names = null;
        else book.names.push({ name: defined.name, sheet: defined.sheet, text: defined.macro ? null : unescapeText(defined.text) });
        defined = null;
      }
    },
    text(text) {
      if (defined && defined.text.length < NAMES_TEXT) defined.text += text;
    },
  };
  await pkg.parse(name, handler);
  if (!root) throw new BookError("corrupt", "the workbook part is empty");
  const rels = await pkg.relationships(name);
  const byId = new Map(rels.map((each) => [each.id, each]));
  for (const sheet of sheets) {
    const rel = byId.get(sheet.rid);
    const entry = rel?.target ? pkg.find(rel.target) : null;
    sheet.kind = rel ? SHEET_KINDS.get(rel.kind) ?? "other" : "missing";
    sheet.part = entry ? entry.name : null;
    sheet.size = entry ? entry.size : 0;
    if (!entry) sheet.kind = "missing";
    delete sheet.rid;
  }
  const partOf = (kind) => {
    const rel = rels.find((each) => each.kind === kind && each.target && pkg.find(each.target));
    return rel ? pkg.find(rel.target).name : null;
  };
  if (book.activeTab >= sheets.length) book.activeTab = 0;
  return { ...book, sheets, styles: partOf("styles"), strings: partOf("sharedStrings"), metadata: partOf("sheetMetadata"), richValues: partOf("rdRichValue"), richStructures: partOf("rdRichValueStructure") };
}
