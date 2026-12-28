import { COLORS } from "./colors.mjs";

// The colours the cells of a workbook are given from the menu (docs/folders.md "Editing a workbook", "A look"): eight of Gallery's nine
// (no brown: beside the orange it is told from it by nobody), each a ground and a colour of the words, as six hex digits. They are written
// into the file as they are, so they are the ones of a light page, where Excel shows them: a ground is the deeper pale one Gallery
// gives words in a line (its paler one is hardly seen between Excel's lines), words the palette's own hue as dark as
// reads on white (4.5 to 1). Asked by the page for its swatches and by the server for what a name writes.
const INKS = { gray: "716e69", orange: "ad6525", yellow: "996f27", green: "478261", blue: "3578c3", purple: "9462b0", pink: "c14b8a", red: "cd4a41" };

/** Each { name, label (its Chinese name: said by ./i18n's t), ink, ground }, in the palette's order. */
export const SHEET_COLORS = Object.freeze(COLORS.filter(({ name }) => INKS[name]).map(({ name, label, mark }) => Object.freeze({ name, label, ink: INKS[name], ground: mark[0].slice(1) })));
