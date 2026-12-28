import { COLUMNS_MOST, plainPx, pxOfWidth } from "../../../shared/column-widths.mjs";
import { createSplices } from "./splices.mjs";
import { CLOSE, OPEN, SELF, bytesOf, scanBlocks, textOfBytes } from "./tags.mjs";

// What lies over a sheet's columns, as one of them takes another width (docs/folders.md "Editing a workbook", "A column's width"). A
// drawing says of a picture or a chart the two places it reaches from and to, each a column and how far into it, and how it goes with
// the cells: with them in place and size (nothing said, or editAs="twoCell": a chart as Excel puts one in), in place alone
// ("oneCell": a picture), or not at all ("absolute"). The first is right as it stands when a column under it is wider. The others
// would be stretched as the file is opened next, so their places are said anew where they were, at the size they had: what Excel does
// itself as a column is drawn (asked of it, the two ends in the column drawn too). Whatever says its size itself (oneCellAnchor,
// absoluteAnchor), a form's controls (said in three parts at once) and an anchor in words not known here stay as they are written.
// Pure: a drawing part's blocks in, splices out.

const EMU = 9525; // of a px
const ENDS = { from: 0, to: 1 };

/** px of every column of a sheet, `runs` its <cols> ({ min, max, width, hidden }) and `format` its sheetFormatPr's ({ defaultColWidth, baseColWidth }), as Excel shows it. */
function widthsOf(runs, format, digit) {
  const out = new Float64Array(COLUMNS_MOST).fill(plainPx(format, digit));
  for (const { min, max, width, hidden } of runs) out.fill(hidden ? 0 : pxOfWidth(width ?? 0, digit), min, max + 1);
  return out;
}

/** The drawing part `blocks` gives, of a sheet whose columns were `was` and are `now` (their runs), its splices. */
export async function patchAnchors(blocks, { was, now, format, digit }) {
  const splices = createSplices();
  const [before, after] = [widthsOf(was, format, digit), widthsOf(now, format, digit)];
  // (a place further into its column than that is wide is at its end)
  const placeIn = (widths, { col, off }) => {
    let sum = Math.min(off, widths[col] * EMU);
    for (let each = 0; each < col; each += 1) sum += widths[each] * EMU;
    return sum;
  };
  const atPlace = (widths, place) => {
    let rest = Math.max(0, Math.round(place));
    let col = 0;
    for (; col < COLUMNS_MOST - 1 && rest >= widths[col] * EMU; col += 1) rest -= widths[col] * EMU;
    return { col, off: rest };
  };

  let anchor = null; // { free, ends: [{ col, off, places: [{ at, bytes }] }] }
  let end = null; // the end being read
  let words = null; // the number being read: { name, from }
  const settle = () => {
    const [from, to] = anchor.ends;
    if (!from?.whole || !to?.whole) return;
    if (Math.max(from.col, to.col) >= COLUMNS_MOST) return;
    const at = [from, to].flatMap(({ places }) => [places.col.at, places.colOff.at]);
    if (at.some((each, index) => each < at[index - 1])) return;
    const wide = placeIn(before, to) - placeIn(before, from);
    const start = anchor.free ? placeIn(before, from) : placeIn(after, from);
    // (one that is where it was, as wide as it was, says what it said)
    const put = (own, place) => {
      if (placeIn(after, own) === place) return;
      const next = atPlace(after, place);
      splices.add(own.places.col.at, own.places.col.bytes, bytesOf(String(next.col)));
      splices.add(own.places.colOff.at, own.places.colOff.bytes, bytesOf(String(next.off)));
    };
    if (anchor.free) put(from, start);
    put(to, start + wide);
  };
  await scanBlocks(blocks, (tag, scanner) => {
    if (tag.depth === 1) {
      if (tag.is("twoCellAnchor") && tag.kind === OPEN) {
        const says = tag.get("editAs");
        if (says === "oneCell" || says === "absolute") anchor = { free: says === "absolute", ends: [] };
      } else if (tag.kind === CLOSE && anchor) {
        settle();
        anchor = null;
      }
      return;
    }
    if (!anchor) return;
    if (tag.depth === 2) {
      const which = tag.is("from") ? "from" : tag.is("to") ? "to" : null;
      end = null;
      if (which === null || tag.kind !== OPEN) return;
      end = anchor.ends[ENDS[which]] = { col: null, off: null, places: {}, whole: false };
      return;
    }
    if (tag.depth !== 3 || !end || tag.kind === SELF) return;
    if (tag.kind === OPEN) {
      words = { from: tag.end };
      scanner.hold(tag.end);
      return;
    }
    const name = tag.is("col") ? "col" : tag.is("colOff") ? "colOff" : null;
    if (name && words) {
      const bytes = scanner.slice(words.from, tag.at);
      const said = textOfBytes(bytes);
      const value = /^\s*\d{1,12}\s*$/.test(said) ? Number(said) : null; // (a place in inches, one left of its column: not these)
      end[name === "col" ? "col" : "off"] = value;
      end.places[name] = { at: words.from, bytes };
      end.whole = end.col !== null && end.off !== null;
    }
    words = null;
    scanner.hold(Infinity);
  });
  return splices.done();
}
