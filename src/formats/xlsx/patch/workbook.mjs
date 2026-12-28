import { sheetNameProblem } from "../../../shared/sheet-names.mjs";
import { relKind, relsOf, resolveTarget } from "../package.mjs";
import { escapeAttribute, opened, withAttributes } from "./cell.mjs";
import { createSplices } from "./splices.mjs";
import { CLOSE, OPEN, PatchError, SELF, bytesOf, scanBlocks, scanTags, textOfBytes } from "./tags.mjs";

// The parts that hold a workbook together, changed only where a patch needs it (docs/folders.md "Editing a workbook"): the workbook
// part (its calcId, a sheet more), a part's relationships and the content types (a part more, one fewer).
//   - calcId="1" once a formula's result was written, taken out, or a formula put in: an older calculation's number, which has Excel
//     calculate everything again as it opens the file, so that its answers replace what is written here. Every other attribute of
//     <calcPr> stays (a workbook set to calculate by hand stays so); a workbook with no <calcPr> gets one at its place in the order.
//   - A sheet more goes last, so that no index a name, a view or a chart holds means another sheet after it.
// Pure: bytes in (of the workbook part, which may be long, the blocks it streams by in), splices (./splices.mjs) out.

const EMPTY = new Uint8Array(0);

/** What may stand before <calcPr> in a workbook part, by the format's order. */
const BEFORE_CALC = new Set(["fileVersion", "fileSharing", "workbookPr", "workbookProtection", "bookViews", "sheets", "functionGroups", "externalReferences", "definedNames"]);

/** The workbook part (its `blocks`) with calcPr's calcId as `id`. */
export async function patchCalcId(blocks, id = 1) {
  const splices = createSplices();
  let place = null; // behind the last element that comes before <calcPr>, and the prefix it is written with
  let found = false;
  await scanBlocks(blocks, (tag, scanner) => {
    if (tag.depth === 0 && !tag.is("workbook")) throw new PatchError("kind", { what: tag.local });
    if (tag.depth !== 1) return;
    if (tag.kind !== CLOSE && tag.is("calcPr") && !found) {
      found = true;
      const start = scanner.slice(tag.at, tag.end);
      splices.add(tag.at, start, bytesOf(withAttributes(textOfBytes(start), [["calcId", id]])));
    }
    if (tag.kind !== OPEN && BEFORE_CALC.has(tag.local)) place = { at: tag.end, prefix: tag.prefix };
  });
  if (!found) {
    if (!place) throw new PatchError("markup", { what: "workbook" });
    splices.add(place.at, EMPTY, bytesOf(`<${place.prefix}calcPr calcId="${id}"/>`));
  }
  return splices.done();
}

// ---------- a sheet more ----------
/** The workbook part with the sheet `name` last, its relationship `rid`: { splices, sheetId, space (the part's namespace) }. */
export function patchSheets(bytes, { name, rid }) {
  const splices = createSplices();
  const names = [];
  let most = 0;
  let space = null;
  let sheets = null; // <sheets>, while it is open
  let last = null; // the last <sheet>: { end, prefix, relation (its r:id attribute's name) }
  let done = false;
  const spaces = new Map(); // the prefixes the workbook's own tag binds
  scanTags(bytes, (tag) => {
    if (tag.depth === 0 && tag.kind !== CLOSE) {
      if (!tag.is("workbook")) throw new PatchError("kind", { what: tag.local });
      for (const { name: key, value } of tag.entries()) if (key === "xmlns" || key.startsWith("xmlns:")) spaces.set(key.slice(6), value);
      space = spaces.get(tag.prefix.slice(0, -1)) ?? null;
    }
    if (tag.depth === 1 && tag.is("workbookProtection") && tag.kind !== CLOSE && /^(1|true|on)$/.test(tag.get("lockStructure") ?? "")) throw new PatchError("structure");
    if (tag.depth === 1 && tag.is("sheets")) {
      if (tag.kind === OPEN) sheets = { prefix: tag.prefix };
      else if (tag.kind === SELF) throw new PatchError("markup", { what: "sheets" });
      else if (sheets) {
        const problem = sheetNameProblem(name, names);
        if (problem) throw new PatchError("name", { what: problem, name });
        const relation = last?.relation ?? [...spaces].filter(([, uri]) => /\/officeDocument\/(2006\/)?relationships$/.test(uri)).map(([key]) => `${key}:id`)[0];
        if (!relation || !last) throw new PatchError("markup", { what: "sheets" });
        splices.add(last.end, EMPTY, bytesOf(`<${last.prefix}sheet name="${escapeAttribute(name)}" sheetId="${most + 1}" ${relation}="${escapeAttribute(rid)}"/>`));
        sheets = null;
        done = true;
      }
      return;
    }
    if (sheets && tag.depth === 2 && tag.is("sheet")) {
      if (tag.kind === CLOSE) {
        last.end = tag.end;
        return;
      }
      names.push(tag.get("name") ?? "");
      most = Math.max(most, Number(tag.get("sheetId")) || 0);
      last = { end: tag.end, prefix: tag.prefix, relation: tag.entries().map((each) => each.name).find((each) => /^[^:]+:id$/.test(each)) };
    }
  });
  if (!done || !space) throw new PatchError("markup", { what: "sheets" });
  return { splices: splices.done(), sheetId: most + 1, space };
}

/** An empty worksheet's part, in the namespace `space`. */
export const emptySheet = (space) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<worksheet xmlns="${escapeAttribute(space)}"><sheetData/></worksheet>`;

// ---------- relationships and content types ----------
/** An id no relationship of the part `bytes` (a .rels) has. */
export function freeRelation(bytes) {
  let most = 0;
  scanTags(bytes, (tag) => {
    if (tag.kind === CLOSE || !tag.is("Relationship")) return;
    const number = /^rId([0-9]{1,9})$/i.exec(tag.get("Id") ?? "");
    if (number) most = Math.max(most, Number(number[1]));
  });
  return `rId${most + 1}`;
}

/** The type of the relationships of `kind` in `bytes` (a .rels), as the file writes it (Strict's or Transitional's), or `usual`. */
export function relationType(bytes, kind, usual = `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}`) {
  let found = null;
  let strict = false;
  scanTags(bytes, (tag) => {
    if (tag.kind === CLOSE || !tag.is("Relationship")) return;
    const type = tag.get("Type") ?? "";
    if (relKind(type) === kind) found ??= type;
    strict ||= type.startsWith("http://purl.oclc.org/ooxml/");
  });
  return found ?? (strict ? `http://purl.oclc.org/ooxml/officeDocument/relationships/${kind}` : usual);
}

// The end of a part's root, where a child more goes: { at, start (its tag's bytes, when it is closed in itself), prefix }.
function endOfRoot(bytes) {
  let root = null;
  scanTags(bytes, (tag) => {
    if (tag.depth === 0) root = tag.kind === SELF ? { at: tag.at, start: bytes.slice(tag.at, tag.end), prefix: tag.prefix, name: tag.local } : { at: tag.at, start: null, prefix: tag.prefix, name: tag.local };
  });
  return root;
}
function withChildren(bytes, splices, make) {
  const root = endOfRoot(bytes);
  const xml = make(root.prefix);
  if (!xml) return;
  if (root.start) splices.add(root.at, root.start, bytesOf(`${opened(textOfBytes(root.start))}${xml}</${root.prefix}${root.name}>`));
  else splices.add(root.at, EMPTY, bytesOf(xml));
}

/** Part `name`'s relationships (`bytes` of its .rels) without those to `gone` (part names) and with `added` ([{ id, type, target }]). */
export function patchRelations(bytes, name, { gone = [], added = [] }) {
  const splices = createSplices();
  const folded = new Set(gone.map((each) => each.toLowerCase()));
  let from = -1;
  scanTags(bytes, (tag) => {
    if (tag.depth !== 1 || !tag.is("Relationship")) return;
    if (tag.kind === CLOSE) {
      if (from >= 0) splices.add(from, bytes.slice(from, tag.end), EMPTY);
      from = -1;
      return;
    }
    if (/^external$/i.test(tag.get("TargetMode") ?? "")) return;
    if (!folded.has(resolveTarget(name, tag.get("Target"))?.toLowerCase())) return;
    if (tag.kind === SELF) splices.add(tag.at, bytes.slice(tag.at, tag.end), EMPTY);
    else from = tag.at;
  });
  withChildren(bytes, splices, (prefix) => added.map(({ id, type, target }) => `<${prefix}Relationship Id="${escapeAttribute(id)}" Type="${escapeAttribute(type)}" Target="${escapeAttribute(target)}"/>`).join(""));
  return splices.done();
}

/** [Content_Types].xml without the parts `gone` and with `added` ([{ name, type }]). */
export function patchTypes(bytes, { gone = [], added = [] }) {
  const splices = createSplices();
  const folded = new Set(gone.map((each) => `/${each.toLowerCase()}`));
  let from = -1;
  scanTags(bytes, (tag) => {
    if (tag.depth !== 1 || !tag.is("Override")) return;
    if (tag.kind === CLOSE) {
      if (from >= 0) splices.add(from, bytes.slice(from, tag.end), EMPTY);
      from = -1;
      return;
    }
    if (!folded.has((tag.get("PartName") ?? "").replace(/^\/*/, "/").toLowerCase())) return;
    if (tag.kind === SELF) splices.add(tag.at, bytes.slice(tag.at, tag.end), EMPTY);
    else from = tag.at;
  });
  withChildren(bytes, splices, (prefix) => added.map(({ name, type }) => `<${prefix}Override PartName="/${escapeAttribute(name)}" ContentType="${escapeAttribute(type)}"/>`).join(""));
  return splices.done();
}

/** The target of a relationship from part `from` to part `to`: relative where they are in one folder or below, else from the root. */
export function targetFrom(from, to) {
  const folder = from.slice(0, from.lastIndexOf("/") + 1);
  return to.startsWith(folder) ? to.slice(folder.length) : `/${to}`;
}

export { relsOf };
