import { closedInItself, opened, withAttributes } from "./cell.mjs";
import { CLOSE, OPEN, bytesOf, scanTags, textOfBytes } from "./tags.mjs";

// One element of a workbook's lists of formats (a font, a fill, a cell's format) taken apart and put together again: what is not named here
// stays as it is written, in its place (docs/folders.md "Editing a workbook", "A look"). Pure.
//   partsOf(xml) → { start (its start tag), prefix ("" or "x:"), name (its own), parts: [{ name, tag (its start tag), xml }] }
//   made({ start, prefix, name }, parts) → the element with `parts` in it (none: closed in itself)
//   withAlign(xml, align) → a cell's format with its words at the left, the center or the right, or as Excel puts them ("auto")
//   withInk(xml, ink) → a font in colour `ink` (six hex digits; null: the automatic one, Excel's black)
//   groundOf(prefix, ground) → the fill of a ground of one colour

export function partsOf(xml) {
  const raw = bytesOf(xml);
  const out = { start: "", prefix: "", name: "", parts: [] };
  let from = 0;
  scanTags(raw, (tag) => {
    if (tag.depth > 1 || (tag.depth === 0 && tag.kind === CLOSE)) return;
    const own = textOfBytes(raw.subarray(tag.at, tag.end));
    if (tag.depth === 0) {
      Object.assign(out, { start: own, prefix: tag.prefix, name: tag.local });
      return;
    }
    if (tag.kind !== CLOSE) {
      from = tag.at;
      out.parts.push({ name: tag.local, tag: own, xml: "" });
    }
    if (tag.kind !== OPEN) out.parts.at(-1).xml = textOfBytes(raw.subarray(from, tag.end));
  });
  return out;
}

export const made = ({ start, prefix, name }, parts) => (parts.length ? `${opened(start)}${parts.map((each) => each.xml).join("")}</${prefix}${name}>` : closedInItself(start));

/** Whether `value` is a colour as it is given here: six hex digits, in small letters. */
export const isHex = (value) => typeof value === "string" && /^[0-9a-f]{6}$/.test(value);
const rgbOf = (hex) => `FF${hex.toUpperCase()}`; // (Excel writes the first byte so; it goes by nothing it says)

// What Excel writes after a font's colour.
const AFTER_COLOR = new Set(["name", "family", "charset", "scheme"]);
export function withInk(xml, ink) {
  const own = partsOf(xml);
  const parts = own.parts.filter(({ name }) => name !== "color");
  if (ink === null) return parts.length === own.parts.length ? xml : made(own, parts);
  const at = parts.findIndex(({ name }) => AFTER_COLOR.has(name));
  return made(own, parts.toSpliced(at < 0 ? parts.length : at, 0, { xml: `<${own.prefix}color rgb="${rgbOf(ink)}"/>` }));
}
export const groundOf = (prefix, ground) => `<${prefix}fill><${prefix}patternFill patternType="solid"><${prefix}fgColor rgb="${rgbOf(ground)}"/><${prefix}bgColor indexed="64"/></${prefix}patternFill></${prefix}fill>`;

/** Where a cell's words may stand across it, as the menu says it ("auto": a number at the right, a text at the left, as Excel does). */
export const ALIGNS = Object.freeze(["auto", "left", "center", "right"]);

// (Up and down, the wrapping, an indent and the rest of <alignment> are its own attributes: they stay.)
export function withAlign(xml, align) {
  const own = partsOf(xml);
  const at = own.parts.findIndex((each) => each.name === "alignment");
  const has = at < 0 ? null : /\shorizontal\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(own.parts[at].tag);
  const now = has?.[1] ?? has?.[2] ?? "general";
  if (now === (align === "auto" ? "general" : align)) return xml;
  if (at < 0) return made(own, [{ xml: `<${own.prefix}alignment horizontal="${align}"/>` }, ...own.parts]); // (first of what a format holds)
  const { tag, xml: whole } = own.parts[at];
  const next = withAttributes(tag, [["horizontal", align === "auto" ? null : align]]);
  const empty = !/\s[^\s=/>]+\s*=/.test(next) && tag.endsWith("/>");
  return made(own, empty ? own.parts.toSpliced(at, 1) : own.parts.with(at, { ...own.parts[at], xml: next + whole.slice(tag.length) }));
}
