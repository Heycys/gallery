// A quote as text, and lines as a host counts them (the SDK's quoteAsText, linesForLf, linesFromLf, cutWords, client.ts): for a host
// that takes nothing but text into its conversation, the words a reader quoted written as Gallery's 复制引用给 Agent writes them
// (src/shared/host-quote.mjs quoteText), in the language asked; and for one whose editor ends a line at LF alone (a CR alone ends one
// for Gallery, as CommonMark and CodeMirror read it), its line numbers and Gallery's turned into each other (src/shared/text-lines.mjs,
// the one rule every system counts lines by). Nothing here reads the panel: it works on a quote or a text the host holds.

import type { LineRange, Quote } from "./client.ts";
import { quoteText } from "../shared/host-quote.mjs";
import { LANGUAGES, inLanguage } from "../shared/i18n/index.mjs";
import { cutText, fromLfLines, lfLines } from "../shared/text-lines.mjs";

const line = (value: unknown, what: string): number => {
  if (!Number.isInteger(value) || (value as number) < 1) throw new TypeError(`${what}: a line, from 1`);
  return value as number;
};
const rangeOf = (lines: LineRange): LineRange => {
  if (!lines || typeof lines !== "object") throw new TypeError("lines: { start, end }, from 1");
  const start = line(lines.start, "lines.start");
  const end = line(lines.end, "lines.end");
  if (end < start) throw new TypeError("lines: its end at or after its start");
  return { start, end };
};
const textOf = (text: unknown): string => {
  if (typeof text !== "string") throw new TypeError("text: the document's words, a string");
  return text;
};

/** Quote `quote` as text (client.ts quoteAsText). */
export function quoteAsText(quote: Quote, { lang, ...options }: { label?: string; version?: string | null; note?: string; most?: number; unit?: "cp" | "utf16"; lang?: "zh" | "en" } = {}): string {
  if (!quote || typeof quote !== "object") throw new TypeError("quoteAsText: a quote (the panel's quote())");
  if (quote.view !== "image" && (typeof quote.text !== "string" || !quote.lines)) throw new TypeError("quoteAsText: a quote of words has its text and lines");
  const write = () => (quoteText as unknown as (q: Quote, o: object) => string)(quote, options);
  if (lang === undefined) return write();
  if (!Object.hasOwn(LANGUAGES, lang)) throw new TypeError("quoteAsText: lang zh or en");
  return inLanguage(lang, write) as string;
}

/** Gallery's lines of `text` as a program that ends a line at LF alone numbers them. */
export function linesForLf(text: string, lines: LineRange): LineRange {
  return lfLines(textOf(text), rangeOf(lines)) as LineRange;
}

/** The lines a program that ends a line at LF alone says, as Gallery's lines of `text`. */
export function linesFromLf(text: string, lines: LineRange): LineRange {
  return fromLfLines(textOf(text), rangeOf(lines)) as LineRange;
}

/** Words cut at a bound, never inside a character. */
export function cutWords(text: string, { most, unit }: { most?: number; unit?: "cp" | "utf16" } = {}): { text: string; cut: { total: number } | null } {
  if (most !== undefined && (!Number.isInteger(most) || most < 0)) throw new TypeError("cutWords: most, a whole number from 0");
  if (unit !== undefined && unit !== "cp" && unit !== "utf16") throw new TypeError("cutWords: unit cp or utf16");
  const words = cutText(textOf(text), { ...(most === undefined ? {} : { most }), ...(unit === undefined ? {} : { unit }) }) as { text: string; cut?: { total: number } | null };
  return { text: words.text, cut: words.cut ?? null };
}
