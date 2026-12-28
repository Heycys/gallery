import { sheetNameKey, sheetNameProblem } from "../../../shared/sheet-names.mjs";
import { FormulaError, readTokens } from "../formula/tokens.mjs";
import { sheetText } from "../formula/typed.mjs";
import { NEVER_READ } from "../package.mjs";
import { unescapeText } from "../strings.mjs";
import { decodeEntities } from "../xml.mjs";
import { FORMULA_MOST, escapeAttribute, escapeText } from "./cell.mjs";
import { createSplices, splicesFrom, splicesOf } from "./splices.mjs";
import { CLOSE, OPEN, PatchError, SELF, bytesOf, scanBlocks, textOfBytes } from "./tags.mjs";

// A sheet given another name (docs/folders.md "Editing a workbook", "A sheet's name"): the workbook's own word for it, and every place in
// the file that names it, as Excel does (tests/fixtures/xlsx/edit/renames.xlsx has one of each, and what Excel made of it):
//   - the formulas of every sheet and table, the defined names, the conditions and rules of cells, the small lines, the charts' ranges, a
//     shape's or a control's linked cell (in the newer part and in the older one, VML): formulas all, read by their tokens, so that a
//     name within quotes ("数据!A1", INDIRECT's) is a word and stays. Of a formula nothing but the sheet's name is written anew;
//   - what holds the name alone: a pivot table's source, its chart's `[Book.xlsx]Sheet!Pivot`, the file's own list of its sheets
//     (docProps/app.xml), a link within the workbook (which Excel itself leaves pointing at nothing).
// Another workbook's sheet of the same name, a macro's text and a connection's part (../package.mjs NEVER_READ) stay as they are. A place
// that names the sheet and does not read as a formula is no place to guess at: PatchError "named" ({ sheet } where it is in one's part),
// and nothing is changed. Nor is it where the new name makes a formula longer than Excel opens a file with: "renamed-long" (the same).

/** The characters of a defined name's formula, at most: one fewer than another's, or Excel does not open the file (tried on Excel 16). */
const NAME_MOST = FORMULA_MOST - 1;
/** The elements whose text is a formula, by their local names. */
const FORMULAS = ["f", "definedName", "formula", "formula1", "formula2", "calculatedColumnFormula", "totalsRowFormula", "sqref"];
/** The attributes that are one, of the elements that have them. */
const SAID = [
  ["cfvo", ["val"]], ["controlPr", ["linkedCell", "listFillRange", "macro"]], ["formControlPr", ["fmlaLink", "fmlaRange", "fmlaGroup", "fmlaTxbx", "fmlaPict", "fmlaMacro"]],
  ["sp", ["textlink", "macro"]], ["pic", ["macro"]], ["graphicFrame", ["macro"]], ["cxnSp", ["macro"]], ["cameraTool", ["cellRange"]],
];
/** The elements whose `sheet` is a sheet's name (another workbook's where they have a relationship). */
const SOURCES = ["worksheetSource", "rangeSet", "dataRef"];
/** The parts that name no sheet, some of them long. */
const NAMELESS = /(^|\/)(sharedStrings|styles|theme|calcChain|comments|threadedComments?|persons?|metadata|pivotCacheRecords)[^/]*\.xml$|(^|\/)(richData|customXml|media)\/|^docProps\/(core|custom)\.xml$|^\[Content_Types\]\.xml$/i;

const BANG = 33;
const LESS = 60;
const isOne = (tag, names) => names.some((name) => tag.is(name));

/** A name as it stands within quotes. */
const doubled = (name) => name.replace(/'/g, "''");

/** What renames a sheet `from` to `to` in the texts that may name it: each gives the text there is then, or null where it names it not. */
function createNaming(from, to) {
  const key = sheetNameKey(from);
  const isIt = (name) => typeof name === "string" && name !== "" && sheetNameKey(name) === key;
  // A formula's text: its pieces that are another ([{ at, end, put }]).
  const inFormula = (text) => {
    if (!text.includes("!")) return [];
    let tokens;
    try {
      tokens = readTokens(text);
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      if (sheetNameKey(text.replace(/''/g, "'")).includes(key)) throw new PatchError("named");
      return [];
    }
    return tokens.filter((token) => token.t === "sheet" && !token.book && (isIt(token.sheet) || isIt(token.to))).map(({ at, end, sheet, to: last }) => {
      const names = (last === null ? [sheet] : [sheet, last]).map((name) => (isIt(name) ? to : name));
      const own = /^'?(\[0\])/.exec(text.slice(at, end))?.[1] ?? ""; // (this workbook, said so)
      return { at, end, put: names.every((name) => sheetText(name) === name) ? `${own}${names.join(":")}!` : `'${own}${names.map(doubled).join(":")}'!` };
    });
  };
  // `Sheet!A1`, 'My sheet'!A1, My sheet!A1 (as some programs write one), a # before it.
  const inLink = (text) => {
    const found = /^(#?)('?)([\s\S]+)\2!([^!]*)$/.exec(text);
    if (!found) return null;
    const [, sign, quote, name, rest] = found;
    const read = quote ? name.replace(/''/g, "'") : name;
    let other = read;
    try {
      other = decodeURIComponent(read);
    } catch {
      // (a % that is no escape)
    }
    if (!isIt(read) && !isIt(other)) return null;
    return `${sign}${quote ? `'${doubled(to)}'` : sheetText(to)}!${rest}`;
  };
  // `[Book.xlsx]Sheet!Pivot`: no quotes round it.
  const inPivot = (text) => {
    const [start, end] = [text.lastIndexOf("]", text.lastIndexOf("!")) + 1, text.lastIndexOf("!")];
    return end > start && isIt(text.slice(start, end)) ? `${text.slice(0, start)}${to}${text.slice(end)}` : null;
  };
  return { isIt, inFormula, inLink, inPivot, alone: (text) => (isIt(text) ? to : null) };
}

// A formula written `raw` in the file, as it is then, all but the sheet's name as it is written; null: nothing of it is another. `most` the
// characters it may have.
const readOf = (raw) => unescapeText(decodeEntities(raw.replace(/\r\n?/g, "\n")));
function formulaRenamed(raw, naming, escape, most = FORMULA_MOST) {
  const text = readOf(raw);
  const changes = naming.inFormula(text);
  if (!changes.length) return null;
  const longer = changes.reduce((sum, { at, end, put }) => sum + put.length - (end - at), 0);
  if (longer > 0 && text.length + longer > most) throw new PatchError("renamed-long");
  const places = []; // where in `raw` each letter of what it reads as is written
  for (const { 0: piece, index } of raw.matchAll(/&[^;]*;|_x[0-9A-Fa-f]{4}_|\r\n?|[\s\S]/g)) for (let at = readOf(piece).length; at > 0; at -= 1) places.push(index);
  if (places.length !== text.length) throw new PatchError("named");
  places.push(raw.length);
  let out = "";
  let from = 0;
  for (const { at, end, put } of changes) {
    out += raw.slice(from, places[at]) + escape(put);
    from = places[end];
  }
  return out + raw.slice(from);
}

// One part's splices (`blocks` the part's; `is` which it is: "book", "rels", "app", null).
async function partRenamed(blocks, is, naming, { index, to }) {
  const splices = createSplices();
  const put = (at, raw, text) => {
    if (text !== null && text !== raw) splices.add(at, bytesOf(raw), bytesOf(text));
  };
  const attribute = (tag, scanner, name, of) => {
    if (!tag.find(name)) return;
    const [at, end] = [tag.valueAt, tag.valueEnd];
    const raw = textOfBytes(scanner.slice(at, end));
    const quote = scanner.slice(at - 1, at)[0];
    put(at, raw, of(raw, (text) => (quote === 39 ? escapeAttribute(text).replace(/'/g, "&apos;") : escapeAttribute(text))));
  };
  const formula = (raw, escape) => (raw.includes("!") ? formulaRenamed(raw, naming, escape) : null);
  const ofName = (raw, escape) => (raw.includes("!") ? formulaRenamed(raw, naming, escape, NAME_MOST) : null);
  const whole = (read) => (raw, escape) => {
    const said = read(decodeEntities(raw));
    return said === null ? null : escape(said);
  };
  let text = null; // the element whose text is looked at: { depth, from, of }
  let pivot = -1; // the depth of an open <pivotSource>
  let sheets = -1; // the workbook's sheets so far
  let titles = false; // the file's own list of its sheets and names has begun, the sheet in it not come yet
  await scanBlocks(blocks, (tag, scanner) => {
    if (tag.is("c") || tag.is("v") || tag.is("row")) return; // (most of a sheet)
    if (text) {
      const { depth, from, of, any } = text;
      text = null;
      scanner.hold(Infinity);
      if (tag.kind === CLOSE && tag.depth === depth) {
        const bytes = scanner.slice(from, tag.at);
        if (!any && !bytes.includes(BANG)) return;
        const raw = textOfBytes(bytes);
        if (!bytes.includes(LESS)) put(from, raw, of(raw, escapeText));
        else if (naming.inFormula(readOf(raw.replace(/<!--[\s\S]*?-->|<!\[CDATA\[|\]\]>/g, ""))).length) throw new PatchError("named"); // (a comment or a CDATA among its words)
        return;
      }
      // (an element of that name that holds others is no formula: a fraction in a shape's words)
    }
    if (tag.kind === CLOSE) {
      if (tag.depth === pivot) pivot = -1;
      return;
    }
    const read = (of, any = false) => {
      if (tag.kind !== OPEN) return;
      text = { depth: tag.depth, from: tag.end, of, any };
      scanner.hold(tag.end);
    };
    if (is === "rels") {
      if (tag.is("Relationship") && tag.get("Target")?.startsWith("#")) attribute(tag, scanner, "Target", whole(naming.inLink));
      return;
    }
    if (is === "app") {
      titles ||= tag.is("TitlesOfParts");
      if (tag.is("lpstr")) read((raw, escape) => {
        const alone = titles ? whole(naming.alone)(raw, escape) : null;
        titles &&= alone === null;
        return alone ?? formula(raw, escape);
      }, true);
      return;
    }
    if (isOne(tag, FORMULAS)) return read(tag.is("definedName") ? ofName : formula);
    if (is === "book" && tag.depth === 2 && tag.is("sheet")) {
      sheets += 1;
      if (sheets === index) attribute(tag, scanner, "name", (raw, escape) => escape(to));
      return;
    }
    if (tag.is("hyperlink")) {
      if (!tag.entries().some(({ name }) => /:id$/.test(name))) attribute(tag, scanner, "location", whole(naming.inLink));
      return;
    }
    if (tag.is("pivotSource") && tag.kind !== SELF) pivot = tag.depth;
    else if (pivot >= 0 && tag.depth === pivot + 1 && tag.is("name")) return read(whole(naming.inPivot));
    if (isOne(tag, SOURCES)) {
      if (!tag.entries().some(({ name }) => /:id$/.test(name))) attribute(tag, scanner, "sheet", whole(naming.alone));
      return;
    }
    const names = SAID.find(([element]) => tag.is(element))?.[1];
    if (names) for (const { name } of tag.entries()) if (names.includes(name)) attribute(tag, scanner, name, formula);
  });
  return splices.done();
}

// A drawing of the older kind (VML), which is not always XML: its controls' formulas, <x:FmlaLink> and the like.
function vmlRenamed(bytes, naming) {
  const splices = createSplices();
  if (!new TextDecoder("latin1").decode(bytes).includes("Fmla")) return splices.done();
  const text = textOfBytes(bytes);
  for (const found of text.matchAll(/(<(?:\w+:)?Fmla\w*>)([^<]*)</g)) {
    const [, tag, raw] = found;
    const said = raw.includes("!") ? formulaRenamed(raw, naming, escapeText) : null;
    if (said !== null) splices.add(bytesOf(text.slice(0, found.index + tag.length)).length, bytesOf(raw), bytesOf(said));
  }
  return splices.done();
}

/**
 * Sheet `index` of the workbook `facts` (./facts.mjs readBookFacts) in package `pkg` called `to`: Map(part name → its splices), of every
 * part that names it; `whole(name)` a part's bytes. PatchError "structure", "name", "named", "renamed-long" (above).
 */
export async function renameSheet(pkg, facts, { index, to }, whole) {
  const { book } = facts;
  if (book.structure) throw new PatchError("structure", { what: "rename" });
  const names = book.sheets.map(({ name }) => name);
  const problem = sheetNameProblem(to, names.filter((_, at) => at !== index));
  if (problem || !book.sheets[index]) throw new PatchError("name", { what: problem ?? "empty", name: to, names });
  const naming = createNaming(names[index], to);
  const app = (await pkg.relationships("")).find(({ kind }) => kind === "extended-properties")?.target ?? null;
  const out = new Map();
  for (const { name } of pkg.entries) {
    const sheet = book.sheets.find(({ part }) => part === name);
    if (!sheet && (!/\.(xml|rels|vml)$/i.test(name) || NEVER_READ.some((pattern) => pattern.test(name)) || (NAMELESS.test(name) && name !== facts.main))) continue;
    try {
      if (/\.vml$/i.test(name)) out.set(name, vmlRenamed(await whole(name), naming));
      else out.set(name, await partRenamed(pkg.blocks(name), name === facts.main ? "book" : /\.rels$/i.test(name) ? "rels" : name === app ? "app" : null, naming, { index, to }));
    } catch (error) {
      if (error instanceof PatchError && (error.reason === "named" || error.reason === "renamed-long")) throw new PatchError(error.reason, sheet ? { sheet: sheet.name } : {});
      throw error;
    }
  }
  return out;
}

/**
 * The splices `own` of a part (its cells' results) and `names` (renameSheet's) as one list. A cell written anew whole has its formula as
 * it was: the name is then another in what is put.
 */
export function joinedNames(own, names) {
  const cells = splicesOf(own);
  const apart = [];
  let at = 0;
  for (const name of splicesOf(names)) {
    while (at < cells.length && cells[at].at + cells[at].cut.length <= name.at) at += 1;
    if (at === cells.length || cells[at].at > name.at) {
      apart.push(name);
      continue;
    }
    const [put, was, is] = [cells[at].put, name.cut, name.put].map(textOfBytes);
    if (!put.includes(`>${was}<`)) throw new PatchError("named");
    cells[at].put = bytesOf(put.replace(`>${was}<`, () => `>${is}<`));
  }
  return splicesFrom([...cells, ...apart]);
}
