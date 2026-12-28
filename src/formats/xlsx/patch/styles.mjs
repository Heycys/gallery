import { closedInItself, escapeAttribute, opened, withAttributes } from "./cell.mjs";
import { splicesFrom } from "./splices.mjs";
import { CLOSE, OPEN, PatchError, SELF, bytesOf, scanTags, textOfBytes } from "./tags.mjs";
import { ALIGNS, groundOf, isHex, withAlign, withInk } from "./xf.mjs";

// A cell's format changed in the styles part (docs/folders.md "Editing a workbook"): formats are only ever added, at the end of their
// list, so that every number a cell, a row or a table already holds means what it did. A new one is the cell's own copied with the one
// thing changed (its number format, its font's bold, italic or colour, its ground, where its words stand across it: the rest of the <xf>
// with its protection as it is written), and one the file has already is used, not added again.
//   openStyles(bytes) → { count, unlocked(xf) (a cell of it may be changed on a protected sheet), restyle(xf, { like (another
//   format's number: that one in its place, the rest changed in it), number, bold, italic, align (./xf.mjs ALIGNS), ink, ground (six hex
//   digits each, or null for none) }) → the number of the format so changed, splices() }
// `number` is a format's id (14: the date as the reader's own system writes it) or its code ("0.00%"; a built-in one goes by its id
// where the file does not give that id another code). Pure.

/** Excel's own limit of a workbook's cell formats (a file with more it does not open). */
export const XFS_MOST = 64_000;
/** The first two fills are Excel's own whatever a file writes there: none, and a pattern of dots. */
const FILLS_OWN = ['patternType="none"', 'patternType="gray125"'];
/** The items of one of its lists, at most: no program writes more, and each is held by its place. */
const ITEMS_MOST = 70_000;
const CODE_MOST = 255;
/** The built-in formats that are the same in every language. */
const BUILT_IN = new Map([["General", 0], ["0", 1], ["0.00", 2], ["#,##0", 3], ["#,##0.00", 4], ["0%", 9], ["0.00%", 10], ["0.00E+00", 11], ["# ?/?", 12], ["# ??/??", 13], ["mm:ss", 45], ["[h]:mm:ss", 46], ["##0.0E+0", 48], ["@", 49]]);
const FIRST_OWN = 164; // the ids below are Excel's

// The number format codes written into a file that does not have them yet: with one Excel cannot read (a colour in another language, a
// quote left open, digits among a date's letters) it does not open the workbook at all, so only the plain kinds are, part by part (at
// most four, ";" between; the fourth is the text's, words and @ alone): a number with or without its colour, a fraction, a date or a time,
// General, words alone, and the text's (@) last; money signs, words in quotes and the few signs that stand for themselves around a number.
const LITERAL = String.raw`(?:"[^"\\]*"|\\[^]|_[^]|[ ()+\-$]|\[\$[^\[\]"-]{1,8}-[0-9A-F]{1,4}\]|[^\u0000-\u007f])`;
const part = (body) => new RegExp(String.raw`^(?!.*\[\$.*\[\$)(?:${body})$`, "is"); // two money signs with a language: not read either
// Outside quotes Excel reads a letter or sign that is not ASCII as the ASCII one it looks like: é and ｅ are an e (a date's: no file it opens),
// ％ is a %, ０ and 〇 are a 0. So of those only what was found to stand for itself there (tests/unit/sheet-looks-excel.mjs): Chinese,
// Japanese and Korean, money signs, and the signs below; the rest in quotes, or after a \.
const BARE = /^(?:(?![\u3007\uff00-\uff65])[\x20-\x7e\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Sc}\u00a0§©«°±²³µ·»¼½¾×÷–—‘’“”†‡•…‰′″※℃℉№™Ω\u2190-\u22ff\u2460-\u2473\u2500-\u27bf\u3001-\u3003\u3008-\u3011\u3014\u3015\u3380-\u33df\ufe0f\u{1f300}-\u{1faff}])*$/u;
const KEPT_OUT = /"[^"]*"|[\\_][^]|\[\$[^\]]*\]/gu; // what is not outside quotes: words in them, a sign after \ or _, a money sign with its language
const PART = [
  String.raw`(?:\[(?:Red|Blue|Green|Black|White|Yellow|Cyan|Magenta)\])?${LITERAL}*(?:\* )?${LITERAL}*(?:#,##0|0{1,15}|#|\?\?)(?:\.(?:0{1,15}|#{1,15}))?(?:E\+0{1,3}|%)?${LITERAL}*`,
  String.raw`# \?{1,3}/\?{1,3}`,
  String.raw`(?:y{4}|y{2}|m{1,5}|d{1,4}|aaaa?|上午/下午)(?:"[^"\\]*"|\\?[-/ .]|,? |y{4}|y{2}|m{1,5}|d{1,4}|aaaa?|[年月日])*(?:h{1,2}(?::mm(?::ss(?:\.0{1,3})?)?)?)?(?: AM/PM)?`,
  String.raw`(?:上午/下午)?h{1,2}(?:(?::|"[^"\\]*"|时)mm(?:(?::|"[^"\\]*"|分)ss(?:\.0{1,3}|"[^"\\]*"|秒)?|"[^"\\]*"|分)?)?(?: AM/PM)?`,
  String.raw`(?:\[h{1,2}\]:mm(?::ss)?|(?:\[mm\]|mm):ss(?:\.0)?)`,
  "General",
  String.raw`${LITERAL}*(?:\* )?${LITERAL}*`, // words alone, or none at all: a zero shown as "-"
].map(part);
const GENERAL = part("General");
const LAST = part(String.raw`${LITERAL}*@?${LITERAL}*`);
const PARTS_MOST = 4;
/** Whether a number format's code is one that is written into a file that does not have it (above). */
export const readable = (code) => {
  const parts = code.match(/(?:"[^"]*"|[\\_*][^]|[^;"\\_*])+|(?<=;|^)(?=;|$)/g) ?? [];
  if (parts.join(";") !== code || parts.length > PARTS_MOST) return false;
  const bare = code.replace(KEPT_OUT, "");
  if (!BARE.test(bare) || bare.includes("e+")) return false; // (a power of ten's E is a capital: 0e+0 is a date's e)
  const kinds = (index) => (index === PARTS_MOST - 1 ? [LAST, GENERAL] : index === parts.length - 1 ? [...PART, LAST] : PART);
  return parts.every((each, index) => kinds(index).some((kind) => kind.test(each)));
};

const attributesOf = (tag) => [...tag.matchAll(/([^\s=/<>]+)\s*=\s*("[^"]*"|'[^']*')/g)].map(([, name, value]) => [name, value.slice(1, -1)]);
// What two elements are the same by: their attributes in one order, what is in them without the white space between its tags.
const sameness = (xml) => {
  const start = /^<(?:"[^"]*"|'[^']*'|[^>"'])*>/.exec(xml)[0];
  const inside = start.endsWith("/>") ? "" : xml.slice(start.length, xml.lastIndexOf("</"));
  return JSON.stringify([attributesOf(start).sort((a, b) => (a[0] < b[0] ? -1 : 1)), inside.replace(/>\s+</g, "><").trim().replace(/\s*\/>/g, "/>")]);
};

/** The styles part `bytes`, opened to add formats to (above). */
export function openStyles(bytes) {
  const lists = { numFmts: null, fonts: null, fills: null, cellXfs: null }; // each { at, end (its start tag), closeAt, prefix, items: [[from, to]] }
  const codes = new Map(); // a number format's id → its code
  const free = new Set(); // the formats not locked
  let root = null;
  let list = null;
  let from = 0;
  scanTags(bytes, (tag) => {
    if (tag.depth === 0) {
      if (!tag.is("styleSheet")) throw new PatchError("kind", { what: tag.local });
      if (tag.kind !== CLOSE) root = { end: tag.end, prefix: tag.prefix, self: tag.kind === SELF };
      return;
    }
    if (tag.depth === 1) {
      if (tag.kind === CLOSE) {
        if (list) list.closeAt = tag.at;
        list = null;
        return;
      }
      const name = tag.local;
      if (!Object.hasOwn(lists, name) || lists[name]) return;
      lists[name] = { name, at: tag.at, end: tag.end, closeAt: tag.end, self: tag.kind === SELF, prefix: tag.prefix, items: [] };
      if (tag.kind === OPEN) list = lists[name];
      return;
    }
    if (!list) return;
    if (tag.depth === 2) {
      if (tag.kind !== CLOSE) from = tag.at;
      if (list.items.length >= ITEMS_MOST) throw new PatchError("part", { what: list.name });
      if (tag.kind !== OPEN) list.items.push([from, tag.end]);
      if (tag.kind !== CLOSE && list.name === "numFmts" && Number.isSafeInteger(Number(tag.get("numFmtId") ?? NaN))) codes.set(Number(tag.get("numFmtId")), tag.get("formatCode") ?? "");
    } else if (tag.depth === 3 && list.name === "cellXfs" && tag.kind !== CLOSE && tag.is("protection") && /^(0|false|off)$/.test(tag.get("locked") ?? "")) free.add(list.items.length);
  });
  if (root.self || !lists.fonts || !lists.cellXfs || lists.cellXfs.items.length === 0) throw new PatchError("styles");

  const added = { numFmts: [], fonts: [], fills: [], cellXfs: [] };
  const known = { fonts: null, fills: null, cellXfs: null }; // sameness → its number, made when first asked for
  const xmlOf = (name, index) => {
    const { items } = lists[name];
    return index < items.length ? textOfBytes(bytes.subarray(...items[index])) : added[name][index - items.length];
  };
  const totalOf = (name) => (lists[name]?.items.length ?? 0) + added[name].length;
  /** The number of `xml` in list `name`: of the first one that is the same, else of itself added. */
  const placed = (name, xml) => {
    if (!known[name]) {
      known[name] = new Map();
      for (let index = totalOf(name) - 1; index >= (name === "fills" ? FILLS_OWN.length : 0); index -= 1) known[name].set(sameness(xmlOf(name, index)), index);
    }
    const key = sameness(xml);
    if (known[name].has(key)) return known[name].get(key);
    const index = totalOf(name);
    if (name === "cellXfs" && index >= XFS_MOST) throw new PatchError("many-formats", { most: XFS_MOST });
    added[name].push(xml);
    known[name].set(key, index);
    return index;
  };

  const numberFormat = (number) => {
    if (Number.isSafeInteger(number) && number >= 0) {
      if (number >= FIRST_OWN && !codes.has(number)) throw new PatchError("value", { what: "format" });
      return number;
    }
    // eslint-disable-next-line no-control-regex
    if (typeof number !== "string" || number === "" || number.length > CODE_MOST || /[\u0000-\u001f\ufffe\uffff]/.test(number)) throw new PatchError("value", { what: "format" });
    for (const [id, code] of codes) if (code === number) return id;
    if (!readable(number)) throw new PatchError("value", { what: "format" });
    const builtIn = BUILT_IN.get(number);
    if (builtIn !== undefined && !codes.has(builtIn)) return builtIn;
    const id = Math.max(FIRST_OWN - 1, ...codes.keys()) + 1;
    codes.set(id, number);
    added.numFmts.push(`<${lists.numFmts?.prefix ?? root.prefix}numFmt numFmtId="${id}" formatCode="${escapeAttribute(number)}"/>`);
    return id;
  };

  // The fill of a ground of colour `ground`; null: none, the first.
  const fillOf = (ground) => {
    if (ground === null) return 0;
    if (!lists.fills) throw new PatchError("styles");
    const { prefix } = lists.fills;
    while (totalOf("fills") < FILLS_OWN.length) added.fills.push(`<${prefix}fill><${prefix}patternFill ${FILLS_OWN[totalOf("fills")]}/></${prefix}fill>`);
    return placed("fills", groundOf(prefix, ground));
  };

  // Font `index` with bold, italic and its colour as `wanted` says (undefined: as it is).
  const fontWith = (index, wanted) => {
    if (index >= totalOf("fonts")) throw new PatchError("styles");
    const xml = xmlOf("fonts", index);
    const has = { bold: false, italic: false };
    const parts = []; // [name or null, xml] of what is in it
    const raw = bytesOf(xml);
    let start = "";
    let own = "";
    let at = 0;
    scanTags(raw, (tag) => {
      if (tag.depth === 0) {
        if (tag.kind !== CLOSE) {
          start = textOfBytes(raw.subarray(tag.at, tag.end));
          own = tag.prefix;
        }
        return;
      }
      if (tag.depth !== 1) return;
      if (tag.kind !== CLOSE) {
        at = tag.at;
        const name = tag.is("b") ? "bold" : tag.is("i") ? "italic" : null;
        if (name) has[name] = !/^(0|false|off)$/.test(tag.get("val") ?? "");
        parts.push([name, ""]);
      }
      if (tag.kind !== OPEN) parts[parts.length - 1][1] = textOfBytes(raw.subarray(at, tag.end));
    });
    const next = { bold: wanted.bold ?? has.bold, italic: wanted.italic ?? has.italic };
    const inside = `${next.bold ? `<${own}b/>` : ""}${next.italic ? `<${own}i/>` : ""}${parts.filter(([name]) => name === null).map(([, each]) => each).join("")}`;
    const styled = next.bold === has.bold && next.italic === has.italic ? xml : inside ? `${opened(start)}${inside}</${own}font>` : closedInItself(start);
    const inked = wanted.ink === undefined ? styled : withInk(styled, wanted.ink);
    return inked === xml ? index : placed("fonts", inked);
  };

  return {
    get count() {
      return totalOf("cellXfs");
    },
    unlocked: (xf) => free.has(xf),
    restyle(own, { like: xf = own, number, bold, italic, align, ink, ground } = {}) {
      if (!(xf >= 0 && xf < totalOf("cellXfs"))) throw new PatchError("styles", { xf });
      if (align !== undefined && !ALIGNS.includes(align)) throw new PatchError("value", { what: "align" });
      if ([ink, ground].some((each) => each !== undefined && each !== null && !isHex(each))) throw new PatchError("value", { what: "color" });
      const was = xmlOf("cellXfs", xf);
      const xml = align === undefined ? was : withAlign(was, align);
      const start = /^<(?:"[^"]*"|'[^']*'|[^>"'])*>/.exec(xml)[0];
      const attributes = new Map(attributesOf(start));
      const changes = [];
      if (number !== undefined) {
        const id = numberFormat(number);
        if (String(id) !== (attributes.get("numFmtId") ?? "0")) changes.push(["numFmtId", id], ["applyNumberFormat", 1, ["xfId", "borderId", "fillId", "fontId", "numFmtId"]]);
      }
      if (bold !== undefined || italic !== undefined || ink !== undefined) {
        const font = Number(attributes.get("fontId") ?? 0);
        const next = fontWith(font, { bold, italic, ink });
        if (next !== font) changes.push(["fontId", next, ["numFmtId"]], ["applyFont", 1, ["applyNumberFormat", "xfId", "borderId", "fillId", "fontId"]]);
      }
      if (ground !== undefined) {
        const next = fillOf(ground);
        if (String(next) !== (attributes.get("fillId") ?? "0")) changes.push(["fillId", next, ["fontId", "numFmtId"]], ["applyFill", 1, ["applyFont", "applyNumberFormat", "xfId", "borderId", "fillId", "fontId"]]);
      }
      if (xml !== was) changes.push(["applyAlignment", 1, ["applyBorder", "applyFill", "applyFont", "applyNumberFormat", "xfId", "borderId", "fillId", "fontId"]]);
      if (changes.length === 0) return xf;
      const index = placed("cellXfs", withAttributes(start, changes) + xml.slice(start.length));
      if (free.has(xf)) free.add(index);
      return index;
    },
    splices() {
      const out = [];
      for (const name of ["numFmts", "fonts", "fills", "cellXfs"]) {
        if (added[name].length === 0) continue;
        const found = lists[name];
        const xml = added[name].join("");
        if (!found) { // only the number formats may be missing: they come first of all
          out.push({ at: root.end, cut: new Uint8Array(0), put: bytesOf(`<${root.prefix}numFmts count="${added[name].length}">${xml}</${root.prefix}numFmts>`) });
          continue;
        }
        const start = textOfBytes(bytes.subarray(found.at, found.end));
        const counted = /\scount\s*=/.test(start) ? withAttributes(start, [["count", totalOf(name)]]) : start;
        if (found.self) out.push({ at: found.at, cut: bytes.slice(found.at, found.end), put: bytesOf(`${opened(counted)}${xml}</${found.prefix}${name}>`) });
        else {
          if (counted !== start) out.push({ at: found.at, cut: bytes.slice(found.at, found.end), put: bytesOf(counted) });
          out.push({ at: found.closeAt, cut: new Uint8Array(0), put: bytesOf(xml) });
        }
      }
      return splicesFrom(out);
    },
  };
}
