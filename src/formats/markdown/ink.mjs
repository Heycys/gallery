import { COLORS } from "../../shared/colors.mjs";

// The colors of words in a Markdown file (052-md-marks: 0.5.2's notes 6.5, the plan's 2.4): a text color written
// `<span style="color: #…">`, a background `<span style="background-color: #…">`, the value the light one of Gallery's nine
// colors (src/shared/colors.mjs: a text color its `text`, a background its `mark`, the deeper fill of words in a line), which
// Obsidian and VS Code draw and GitHub shows as words. Read back (render.mjs htmlFormat) only where the span is exactly one
// of those (its one attribute a style of one declaration, of one of those values: the case of its hex, spaces and a last `;`
// aside), as Gallery's color, drawn as the kit draws it (its dark one in the dark): any other span, value or declaration
// stays the read-only fragment it was. A yellow background is the file's `<mark>` (or a vault's ==…==) as before; a span of
// its value reads as it too.
//
// A color's name in a style (inline.mjs, render.mjs: the engine's and the view's words alike): a text color "ink-<name>", a
// background "mark-<name>", the yellow one "mark" (a <mark>'s, a vault's ==…==).

const LIGHT = 0;
const TEXT = new Map(COLORS.map(({ name, text }) => [text[LIGHT], name]));
const FILL = new Map(COLORS.map(({ name, mark }) => [mark[LIGHT], name]));
const BY_NAME = new Map(COLORS.map((color) => [color.name, color]));

/** Gallery's nine colors' names (the kit's doc-text-<name>, doc-highlight-<name>). */
export const INK_NAMES = COLORS.map(({ name }) => name);

/** A text color's or a background's style part: "ink-<name>", "mark-<name>", "mark" (yellow's background). */
export const inkPart = (family, name) => (family === "text" ? `ink-${name}` : name === "yellow" ? "mark" : `mark-${name}`);

/** The color a style part names: { family: "text" | "highlight", name }, or null for a part of no color. */
export function partInk(part) {
  if (part === "mark") return { family: "highlight", name: "yellow" };
  const found = /^(ink|mark)-([a-z]+)$/.exec(part ?? "");
  return found && BY_NAME.has(found[2]) ? { family: found[1] === "ink" ? "text" : "highlight", name: found[2] } : null;
}

/** A style part with its color's name left out (a part of no color as it is): what a token lines up by when its color changed. */
export const inkFamily = (part) => {
  const ink = partInk(part);
  return ink ? (ink.family === "text" ? "ink" : "mark") : part;
};

/**
 * The color an opening tag of a file's (`html`: `<span style="…">`, alone) gives its words: { family, name }, or null where it is
 * not exactly one of Gallery's (another attribute, two declarations, another value or property, an entity in it).
 */
export function inkOfTag(html) {
  const found = /^<span\s+style\s*=\s*(?:"([^"<>&]*)"|'([^'<>&]*)')\s*>$/i.exec(String(html).trim());
  if (!found) return null;
  const declaration = /^\s*(color|background-color)\s*:\s*(#[0-9a-f]{6})\s*;?\s*$/i.exec(found[1] ?? found[2]);
  if (!declaration) return null;
  const value = declaration[2].toLowerCase();
  const text = declaration[1].toLowerCase() === "color";
  const name = (text ? TEXT : FILL).get(value);
  return name ? { family: text ? "text" : "highlight", name } : null;
}

/** The opening tag a file is written with for a color: `<span style="color: #…">`, `<span style="background-color: #…">`. */
/** The opening and closing tags of a background of color `name` (yellow a <mark>, another its <span style>), or null. */
export const backgroundTags = (name) => (name === "yellow" ? ["<mark>", "</mark>"] : BY_NAME.has(name) ? [inkTag({ family: "highlight", name }), "</span>"] : null);

export function inkTag({ family, name }) {
  const color = BY_NAME.get(name);
  if (!color) return null;
  return family === "text" ? `<span style="color: ${color.text[LIGHT]}">` : `<span style="background-color: ${color.mark[LIGHT]}">`;
}

/** The kit's class of a color, as the page shows it: doc-text-<name>, doc-highlight-<name>. */
export const inkClass = ({ family, name }) => `doc-${family === "text" ? "text" : "highlight"}-${name}`;

const INK_CLASS = new RegExp(`^doc-(text|highlight)-(${INK_NAMES.join("|")})$`);
/**
 * The colors a span of the kit's classes `names` (a class attribute's, split) gives its words, the text color first: [{ family,
 * name }], or null where one is no ink class of the kit's, or it has two text colors or two backgrounds (none: null too).
 */
export function inksOfClasses(names) {
  const found = names.filter(Boolean).map((name) => INK_CLASS.exec(name));
  if (!found.length || found.some((one) => !one)) return null;
  const text = found.filter((one) => one[1] === "text");
  const fill = found.filter((one) => one[1] === "highlight");
  if (text.length > 1 || fill.length > 1) return null;
  return [...text, ...fill].map((one) => ({ family: one[1], name: one[2] }));
}

/**
 * Words (`body`, Markdown) in a color, as a Markdown file writes them: a yellow background <mark>, in a vault (`obsidian`) ==…==
 * and a background of Obsidian's colours ==🔴…== (its six: obsidian-marks.mjs, given as `emoji`); any other inkTag's span.
 * `tag(text)` writes an HTML tag (the caller's: a conversion protects its `<`).
 */
export function inkWords(body, { family, name }, { obsidian = false, emoji = {}, tag = (text) => text } = {}) {
  if (family === "highlight" && obsidian && (name === "yellow" || Object.hasOwn(emoji, name))) return `==${name === "yellow" ? "" : emoji[name]}${body}==`;
  if (family === "highlight" && name === "yellow") return `${tag("<mark>")}${body}${tag("</mark>")}`;
  return `${tag(inkTag({ family, name }))}${body}${tag("</span>")}`;
}
