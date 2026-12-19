// Plain text and source pages use one-pixel steps. A global choice fixes the basis (the font whose px the reader saw)
// across files and folders. Before that, a step is relative to the current font, as in older Gallery versions.

// Which of the kept fonts a file named `name` reads by: a .log's, a .json's (code: MF-7 keeps it in the code's monospace, MF-9
// having given a .txt the text font), a YAML's (the same: its indentation is its structure, MF-8), a code file's (A2: one font for all of
// them, as it is code), a LaTeX source's (its own: a source read in monospace as Overleaf and TeXstudio show it, its commands and
// alignments lined up), the rest a .txt's.
export const textKindOf = (name, format = null) => (format === "code" ? "code" : format === "latex" ? "tex" : /\.log$/i.test(String(name)) ? "log" : /\.json$/i.test(String(name)) ? "json" : /\.ya?ml$/i.test(String(name)) ? "yaml" : "txt");
export const defaultTextFont = (kind) => kind === "txt" ? "sans" : "mono";

/** The least and the most step (the monospace 10px to 28px, the text font 12.5px to 30.5px). */
export const TEXT_STEP_LEAST = -3;
export const TEXT_STEP_MOST = 15;
/** The sizes of before (shared/document-look.mjs SIZE_WORDS, a document's three words of before), by their step. */
const NAMED = Object.freeze({ default: 0, small: -1, large: 2 });
/** Each font's px at the default step. */
const BASE = Object.freeze({ mono: 13, sans: 15.5 });

/** The step `value` says (an integer within the bounds, or a word of before), else null (a size not known). */
export function textStepOf(value) {
  if (typeof value === "string" && Object.hasOwn(NAMED, value)) return NAMED[value];
  if (typeof value === "string" && /^-?\d{1,2}$/.test(value)) value = Number(value); // the stream's "text-look <step>"
  return Number.isInteger(value) && value >= TEXT_STEP_LEAST && value <= TEXT_STEP_MOST ? value : null;
}
/** The step `value` says, the default (0) for one not known. */
export const textStep = (value) => textStepOf(value) ?? 0;

/**
 * Read the size from the shared basis if any, keeping line height specific to the actual font: { px (its text), line (a line's height), number (its line numbers' size) }.
 * The monospace's lines an even number of px at about one and a half times the text (12px on 18px, 13px on 20px, 15px on 22px:
 * the three of before as they were), the text font's at 1.75 times it (15.5px on 27px as before); the numbers a step under the text
 * of the default's 12px, half a pixel a step (the three of before's 11px, 12px and 13px as they were).
 */
export function textLookOf(step, font = "mono", basis = font) {
  const at = textStep(step);
  const px = (basis === "sans" ? BASE.sans : BASE.mono) + at;
  const line = font === "sans" ? Math.round(px * 1.75) : 2 * Math.round(px * 0.75);
  return { px, line, number: 12 + Math.round(at * 0.6) };
}
/** The height of a line of the stream page (its rows one height each, whatever the font: the monospace's) at step `step`. */
export const streamLineOf = (step, basis) => textLookOf(step, "mono", basis).line;
/** The number the card shows for a step in a font: its px, "15.5" or "13". */
export const textSizeSaid = (step, font) => String(textLookOf(step, font).px);
