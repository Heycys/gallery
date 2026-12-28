import { TAKEN } from "../../../shared/column-widths.mjs";

// A number (a date, a percent) wider than its cell: `####` in its place, as a sheet program shows it, never its first digits alone, which
// read as another number (docs/folders.md "Excel workbooks" "The page"). Its cell's padding is given up first, so that what a sheet program
// shows whole in the file's own column width is whole here too; decimals alone are cut where the whole part shows. The cell's card says it
// whole. Widths are added up from the characters', each measured once: nothing is laid out as the rows go by.

/** px of a cell's width its words do not have with its padding given up (`tight`; else TAKEN). */
const TAKEN_TIGHT = 5;
const DECIMALS = /^([^\d]*[\d,]+\.)\d+$/;

/** How the words of numbers fit their cells: `host` holds the ruler (one of the cells' own look); `widthOf(words, bold)` its measure, px. */
export function createNumberFit(host) {
  const ruler = document.createElement("div");
  ruler.className = "sv-ruler";
  ruler.setAttribute("aria-hidden", "true");
  host.append(ruler);
  const widths = new Map();
  function charWidth(char, bold) {
    const key = `${bold ? "b" : ""}${char}`;
    if (!widths.has(key)) {
      ruler.classList.toggle("b", bold);
      ruler.textContent = char.repeat(20);
      const width = ruler.getBoundingClientRect().width / 20;
      ruler.textContent = "";
      if (!width) return 0; // (the page is not laid out now: measured again as it is)
      widths.set(key, width);
    }
    return widths.get(key);
  }
  const widthOf = (words, bold) => [...words].reduce((sum, char) => sum + charWidth(char, bold), 0);
  /** Number words `words` in a cell `width` px wide: { words, tight (its padding given up), hashed }. */
  return Object.assign(function fit(words, width, bold = false) {
    const wide = widthOf(words, bold);
    if (wide <= width - TAKEN) return { words, tight: false, hashed: false };
    const plain = words.trim();
    const most = width - TAKEN_TIGHT;
    if (widthOf(plain, bold) <= most) return { words: plain, tight: true, hashed: false };
    const [, whole] = DECIMALS.exec(plain) ?? [];
    if (whole && widthOf(whole, bold) + charWidth("0", bold) <= width - TAKEN) return { words: plain, tight: false, hashed: false };
    return { words: "#".repeat(Math.max(1, Math.floor(most / (charWidth("#", bold) || 1)))), tight: true, hashed: true };
  }, { widthOf });
}
