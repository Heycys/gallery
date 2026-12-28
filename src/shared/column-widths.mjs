// A workbook's column in the file's words and in px (docs/folders.md "Editing a workbook", "A column's width"), as Excel turns one into
// the other: by the page that draws the columns, and by the server that writes one, so that a width written reads back as the px drawn.
// The file says a width in characters, its padding with them: how many of the widest digit of the workbook's own font (`digit`, px on a
// screen of 96 to the inch: src/formats/xlsx/digits.mjs), in 256ths. Asked of Excel 16 (15 fonts, 37 widths each, and what it does of a
// sheet that says a default width, a base width or neither): the px below are its px, every one.

/** The columns of a sheet, and the characters a column is wide at most (Excel's own bounds). */
export const COLUMNS_MOST = 16_384;
const CHARACTERS_MOST = 255;
/** px a column shows at least (its letters, an edge to take); one narrower in the file shows so, and none is drawn narrower. */
export const LEAST = 24;
/** px of a cell on the page its words do not have: its padding and the line at its right. */
export const TAKEN = 13;
/** px a column fitted to what it shows is at most: one long sentence is no reason to push all the others out of the view. */
export const FIT_MOST = 600;

/** px of a column besides its characters: two each side of them at least, and the line. */
const paddingOf = (digit) => 2 * Math.ceil(digit / 4) + 1;
/** px of the widest column there may be. */
export const mostOf = (digit) => CHARACTERS_MOST * digit + paddingOf(digit);

/** px of a column `width` wide in the file, as Excel shows it. */
export const pxOfWidth = (width, digit) => Math.trunc(((256 * width + Math.trunc(128 / digit)) / 256) * digit);
/** px of a column so many characters wide as Excel's own 列宽 says it: that many digits, the padding beside them. */
export const pxOfCharacters = (characters, digit) => Math.max(LEAST, Math.min(mostOf(digit), Math.round(characters * digit) + paddingOf(digit)));
/** The same the other way: what Excel's 列宽 says of a column `px` wide, two decimals at most. */
export const charactersOfPx = (px, digit) => Math.max(0, Math.round(((px - paddingOf(digit)) / digit) * 100) / 100);
/** What the file says of a column `px` wide. */
export const widthOfPx = (px, digit) => Math.trunc((px * 256) / digit) / 256;

/** px of a column the page draws for one `px` wide in the file. */
export const shownPx = (px, digit) => Math.max(LEAST, Math.min(mostOf(digit), px));

/** px of the columns a sheet says nothing of (its head's `defaultColWidth`, `baseColWidth`): the default it says, else room for its base characters, 8 px at a time. */
export const plainPx = (head, digit) =>
  (head?.defaultColWidth ? pxOfWidth(head.defaultColWidth, digit) : Math.ceil(((head?.baseColWidth || 8) * digit + paddingOf(digit)) / 8) * 8);
