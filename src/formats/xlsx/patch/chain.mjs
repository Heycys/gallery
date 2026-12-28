import { addressOf } from "../sheet.mjs";
import { createSplices } from "./splices.mjs";
import { CLOSE, SELF, bytesOf, scanBlocks } from "./tags.mjs";

// The calculation chain (xl/calcChain.xml: the order Excel last calculated the formulas in) without the cells that are formulas no
// longer (docs/folders.md "Editing a workbook"): one that is listed and holds no formula, and Excel does not open the workbook. A
// cell may be listed more than once: every entry of it goes. An entry that leaves out its sheet (i) is of the same sheet as the one
// before it, so the first left behind a cut gets the i it relied on. The one the chain then begins with is no child (s) of one before
// it: Excel does not open a workbook whose chain begins with a child (further on, one whose parent went is taken). A new formula needs no entry (Excel puts it in as it calculates),
// and one written over another loses the other's: an entry says whether its formula is an array's, and has to be right about it.

const EMPTY = new Uint8Array(0);
const keyOf = (row, col) => row * 16384 + col;

/**
 * The chain (its `blocks` as they stream) without `gone` ([{ sheet (the sheet's sheetId), cells: [[row, col]] }]): { splices, empty } (`empty`: no entry
 * is left, and the part itself is to go).
 */
export async function patchChain(blocks, gone) {
  const wanted = new Map(gone.map(({ sheet, cells }) => [sheet, new Set(cells.map(([row, col]) => keyOf(row, col)))]));
  const splices = createSplices();
  let sheet = null; // the sheet of the entry under way
  let left = 0;
  let lost = false; // the entry that said `sheet` was cut, and none left behind it says it yet
  let cut = false; // whether any went yet
  let from = -1; // an entry written open (<c …></c>) that goes
  await scanBlocks(blocks, (tag, scanner) => {
    if (tag.depth !== 1 || !tag.is("c")) return;
    if (tag.kind === CLOSE) {
      if (from >= 0) splices.add(from, scanner.slice(from, tag.end), EMPTY);
      from = -1;
      scanner.hold(Infinity);
      return;
    }
    const said = tag.get("i");
    if (said !== null) {
      sheet = Number(said);
      lost = false;
    }
    const place = addressOf(tag.get("r"));
    if (place && wanted.get(sheet)?.has(keyOf(place.row, place.col))) {
      lost ||= said !== null;
      cut = true;
      if (tag.kind === SELF) splices.add(tag.at, scanner.slice(tag.at, tag.end), EMPTY);
      else scanner.hold((from = tag.at));
      return;
    }
    left += 1;
    if (lost) splices.add(tag.nameEnd, EMPTY, bytesOf(` i="${sheet}"`));
    lost = false;
    const child = left === 1 && cut ? tag.entries().find((each) => each.name === "s") : null;
    if (child) splices.add(child.space, scanner.slice(child.space, child.end), EMPTY);
  });
  return { splices: splices.done(), empty: left === 0 };
}
