import { escapeText } from "../../shared/escape.mjs";

// A local folder's .csv and .tsv (docs/folders.md
// "CSV and JSONL"): shown as a table, never written. This module is what reads one, pure (no file, no clock):
//   cellsOf         one record's text read into its cells by RFC 4180 (a quoted cell holds the delimiter, a line break and
//                   "" for a quote; what follows a closing quote before the delimiter is kept as words, the record said loose)
//   recordsOf       a text cut into its records (a line break inside quotes stays in its record), each with its range
//   detectEncoding  what a file's first bytes are written in (a BOM, strict UTF-8, else GB18030, else Windows-1252)
//   detectDialect   its delimiter, quote and whether its first record is a header, from a sample of its text
//   csvReading      both of its first bytes, or as the reader chose them: how its table reads it and 转换为 alike; wordsIn: all its words so
//   view            what the folder's search reads of a small one (its rows as lines)
// The server's index of a large file finds its records' bytes by the same rule (src/server/row-index.mjs).

const BOM = /^\uFEFF/;

/** The delimiters a dialect may have, in the order detection prefers them (a .tsv's tab first). */
export const DELIMITERS = Object.freeze([",", "\t", ";", "|"]);
/** The quotes: the double quote of RFC 4180, a single quote, none. */
export const QUOTES = Object.freeze(['"', "'", ""]);
/** The encodings a reader may choose (TextDecoder's names). */
export const ENCODINGS = Object.freeze(["utf-8", "gb18030", "big5", "shift_jis", "utf-16le", "utf-16be", "windows-1252"]);

/** A dialect as stored (meta.json's `table`) made whole and safe: { delimiter, quote, header, encoding, detected }. */
export function dialectOf(stored, fallback = {}) {
  const pick = (value, list, otherwise) => (list.includes(value) ? value : otherwise);
  const base = { delimiter: ",", quote: '"', header: true, encoding: "utf-8", detected: true, ...fallback };
  return {
    delimiter: pick(stored?.delimiter, DELIMITERS, base.delimiter),
    quote: pick(stored?.quote, QUOTES, base.quote),
    header: typeof stored?.header === "boolean" ? stored.header : base.header,
    encoding: pick(stored?.encoding, ENCODINGS, base.encoding),
    detected: stored?.detected === false ? false : true,
  };
}

/**
 * One record's text (its line ending taken off) read into its cells: { cells, loose }. `quote` "" reads no quote. A cell
 * that starts with the quote runs to the closing quote (a doubled quote one quote of its words, a delimiter or a line
 * break words too); anything between that closing quote and the next delimiter is kept as words and the record is
 * `loose`, as is one whose quote never closes (its cell runs to the end). A quote inside an unquoted cell is a word.
 */
export function cellsOf(text, { delimiter = ",", quote = '"' } = {}, { spans: keep = false } = {}) {
  const source = String(text ?? "");
  const cells = [];
  const spans = keep ? [] : null; // each cell's [start, end] in `text` (its quotes in), and whether it is quoted
  let loose = false;
  let at = 0;
  const end = source.length;
  for (;;) {
    const from = at;
    if (quote && source[at] === quote) {
      let words = "";
      at++;
      for (;;) {
        const close = source.indexOf(quote, at);
        if (close < 0) {
          words += source.slice(at);
          at = end;
          loose = true;
          break;
        }
        words += source.slice(at, close);
        if (source[close + 1] === quote) {
          words += quote;
          at = close + 2;
          continue;
        }
        at = close + 1;
        break;
      }
      if (at < end && !source.startsWith(delimiter, at)) {
        const next = source.indexOf(delimiter, at);
        const stop = next < 0 ? end : next;
        words += source.slice(at, stop);
        loose = true;
        at = stop;
      }
      cells.push(words);
      spans?.push({ start: from, end: at, quoted: true });
    } else {
      const next = source.indexOf(delimiter, at);
      const stop = next < 0 ? end : next;
      cells.push(source.slice(at, stop));
      at = stop;
      spans?.push({ start: from, end: at, quoted: false });
    }
    if (at >= end) break;
    at += delimiter.length;
    if (at >= end) {
      cells.push(""); // a delimiter last: an empty cell after it
      spans?.push({ start: at, end: at, quoted: false });
      break;
    }
  }
  return keep ? { cells, loose, spans } : { cells, loose };
}

/**
 * Cell words `words` as a record of `dialect` writes them (docs/folders.md "Writing a data file"): in quotes, a quote
 * doubled, when they hold the delimiter, the quote, a line break, or the cell they replace was quoted (`quoted`), else
 * as they are. A dialect with no quote cannot write a delimiter or a line break in a cell: null.
 */
export function cellText(words, { delimiter = ",", quote = '"' } = {}, { quoted = false } = {}) {
  const text = String(words ?? "");
  const breaks = text.includes(delimiter) || text.includes("\n") || text.includes("\r");
  if (!quote) return breaks ? null : text;
  if (quoted || breaks || text.includes(quote)) return `${quote}${text.split(quote).join(quote + quote)}${quote}`;
  return text;
}

/**
 * Text `text` cut into its records: [{ text (no line ending), start, end (its range in `text`, the line ending after
 * `end`) }]. A line break inside quotes stays in its record; CRLF, LF and a CR alone each end one (`eol`: "\n", the CRLF
 * and LF of almost every file, or "\r" for a file of CRs alone). A last line with no line ending is a record; nothing
 * after a last line ending is none. `cut`: the text is the start of a longer one, so its last record (which may go on)
 * is left out.
 */
export function recordsOf(text, { quote = '"', eol = "\n", cut = false } = {}) {
  const source = String(text ?? "");
  const records = [];
  let start = 0;
  let inQuote = false;
  for (let at = 0; at < source.length; at++) {
    const char = source[at];
    if (quote && char === quote) inQuote = !inQuote;
    else if (char === eol && !inQuote) {
      const stop = eol === "\n" && source[at - 1] === "\r" ? at - 1 : at;
      records.push({ text: source.slice(start, stop), start, end: stop });
      start = at + 1;
    }
  }
  if (start < source.length && !cut) records.push({ text: source.slice(start), start, end: source.length });
  return records;
}

/**
 * The line ending a sample's records end with, as a file writes it: the first outside quotes ("\r\n" or "\n"), "\r" when it
 * has CRs and no LF outside them, `none` ("\n") for none. A line break inside `quote`s is its cell's (a file of CRs alone whose quoted
 * cell holds an LF, an Excel cell of two lines pasted into it, is still one of CRs: MF-14's review, its #9); `quote` "" reads none.
 */
export function lineEnding(sample, quote = '"', none = "\n") {
  const text = String(sample ?? "");
  let inQuote = false;
  let cr = false;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (quote && char === quote) inQuote = !inQuote;
    else if (!inQuote) {
      if (char === "\n") return text[at - 1] === "\r" ? "\r\n" : "\n";
      if (char === "\r") cr = true;
    }
  }
  return cr ? "\r" : none;
}
/** The line ending a sample's records end with: "\r" for a file of CRs alone (lineEnding: outside `quote`s), else "\n" (CRLF and LF alike). */
export const eolOf = (sample, quote = '"') => (lineEnding(sample, quote) === "\r" ? "\r" : "\n");

// A sample's bytes cut back to whole characters for a strict decoder: up to 3 bytes off its end (`cut`: the file goes on).
function decodes(bytes, encoding, cut) {
  for (let off = 0; off <= (cut ? 3 : 0); off++) {
    try {
      new TextDecoder(encoding, { fatal: true }).decode(bytes.subarray(0, Math.max(0, bytes.length - off)));
      return true;
    } catch {}
  }
  return false;
}

/** How many bytes of a BOM of `encoding` `bytes` starts with (0 for none). */
export function bomOf(bytes, encoding) {
  if (encoding === "utf-8" && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 3;
  if (encoding === "utf-16le" && bytes[0] === 0xff && bytes[1] === 0xfe) return 2;
  if (encoding === "utf-16be" && bytes[0] === 0xfe && bytes[1] === 0xff) return 2;
  return 0;
}

/**
 * The encoding of a file whose first bytes are `bytes` (`cut`: the file is longer): a BOM's (UTF-8, UTF-16 LE or BE);
 * UTF-16 by its zero bytes (every other byte zero in a mostly Latin text); strict UTF-8 (ASCII is); else GB18030 when the
 * bytes read as it strictly (the GBK files of a Chinese Excel); else Windows-1252.
 */
export function detectEncoding(bytes, { cut = false } = {}) {
  if (bomOf(bytes, "utf-8")) return "utf-8";
  if (bomOf(bytes, "utf-16le")) return "utf-16le";
  if (bomOf(bytes, "utf-16be")) return "utf-16be";
  const length = Math.min(bytes.length, 4096) & ~1;
  if (length >= 4) {
    let even = 0;
    let odd = 0;
    for (let at = 0; at < length; at += 2) {
      if (bytes[at] === 0) even++;
      if (bytes[at + 1] === 0) odd++;
    }
    const half = length / 2;
    if (odd > half * 0.3 && even < half * 0.05) return "utf-16le";
    if (even > half * 0.3 && odd < half * 0.05) return "utf-16be";
  }
  if (decodes(bytes, "utf-8", cut)) return "utf-8";
  if (decodes(bytes, "gb18030", cut)) return "gb18030";
  return "windows-1252";
}

/** The first bytes of a file its encoding and dialect are worked out from, this many. */
export const SAMPLE = 64 * 1024;
/**
 * How a CSV is read, the one answer its table (src/server/folder-data.mjs) and 转换为 (src/server/document-lifecycle.mjs) go by:
 * `bytes` its first SAMPLE bytes or more, `size` the file's, `held` the dialect it is held to (the reader's choice; an open table's),
 * null for none. { dialect (`held`, else `detected`), detected (worked out from those SAMPLE bytes), bom (the bytes of its BOM),
 * sample (their words) }.
 */
export function csvReading(bytes, { size = bytes.length, name = "", held = null } = {}) {
  const first = bytes.subarray(0, SAMPLE);
  const cut = size > SAMPLE;
  const wordsBy = (encoding) => new TextDecoder(encoding).decode(first.subarray(bomOf(first, encoding)));
  const encoding = detectEncoding(first, { cut });
  const words = wordsBy(encoding);
  const detected = { ...detectDialect(words, { name, cut }), encoding, detected: true };
  const dialect = held ? dialectOf(held) : detected;
  return { dialect, detected, bom: bomOf(first, dialect.encoding), sample: dialect.encoding === encoding ? words : wordsBy(dialect.encoding) };
}
/** All the words of a file (`bytes`, whole) in `encoding`, its BOM off: { text, broken (how many of its characters are U+FFFD, for bytes that are none of the encoding's) }. */
export function wordsIn(bytes, encoding) {
  const own = bytes.subarray(bomOf(bytes, encoding));
  const text = new TextDecoder(encoding, { ignoreBOM: true }).decode(own);
  return { text, broken: text.includes("\ufffd") && !decodes(own, encoding, false) ? text.split("\ufffd").length - 1 : 0 };
}

const NUMERIC = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:[eE][+-]?\d+)?%?$/;
/** Whether cell words `words` read as a number (1, -2.5, 1e3, 1,234.5, 12%). */
export const numeric = (words) => {
  const text = String(words ?? "").trim();
  return text !== "" && /\d/.test(text) && NUMERIC.test(text);
};

// Whether the first record of `rows` (cells) is a header: the vote of each column whose other cells agree on something its
// first cell does not (numbers under a word, one length under another); undecided, a first record of words alone, each
// different and none empty, is one.
function headerOf(rows) {
  if (!rows.length) return true;
  const [first, ...rest] = rows;
  const words = first.every((cell) => cell.trim() !== "" && !numeric(cell)) && new Set(first.map((cell) => cell.trim())).size === first.length;
  if (!rest.length) return words;
  let votes = 0;
  for (let column = 0; column < first.length; column++) {
    const values = rest.map((row) => row[column]).filter((cell) => cell !== undefined && cell.trim() !== "");
    if (values.length < 1) continue;
    const head = first[column] ?? "";
    if (values.filter(numeric).length >= values.length * 0.8) votes += numeric(head) ? -1 : 1;
    else {
      const lengths = new Set(values.map((value) => value.length));
      if (lengths.size === 1) votes += lengths.has(head.length) ? -1 : 1;
    }
  }
  return votes > 0 ? true : votes < 0 ? false : words;
}

/**
 * The dialect of a file from `sample` (the start of its text, `cut` when the file goes on): { delimiter, quote, header }.
 * The delimiter whose records most often have one count of cells, more than one (ties: the order of DELIMITERS, a .tsv's
 * `name` tab first); the double quote unless the sample has none and its cells are quoted with single quotes; a header by
 * its columns' vote (headerOf).
 */
export function detectDialect(sample, { name = "", cut = false } = {}) {
  const text = String(sample ?? "");
  const order = /\.tsv$/i.test(name) ? ["\t", ...DELIMITERS.filter((each) => each !== "\t")] : DELIMITERS;
  let quote = '"';
  if (!text.includes('"') && /(^|[,\t;|\n])'[^'\n]*'(?=[,\t;|\r\n]|$)/.test(text)) quote = "'";
  const eol = eolOf(text, quote);
  const records = recordsOf(text, { quote, eol, cut }).filter((record) => record.text !== "").slice(0, 80);
  let best = { delimiter: order[0], score: -1 };
  for (const delimiter of order) {
    const counts = records.map((record) => cellsOf(record.text, { delimiter, quote }).cells.length);
    if (!counts.length) continue;
    const tally = new Map();
    for (const count of counts) tally.set(count, (tally.get(count) ?? 0) + 1);
    const [mode, often] = [...tally].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    const score = mode > 1 ? Math.round((often / counts.length) * 20) : 0;
    if (score > best.score) best = { delimiter, score };
  }
  const rows = records.slice(0, 50).map((record) => cellsOf(record.text, { delimiter: best.delimiter, quote }).cells);
  return { delimiter: best.delimiter, quote, header: headerOf(rows) };
}

/** The words of column `at` a table shows over it: its header's, else 列 N (`said`: the reader's words for 列 {0}). */
export const columnName = (header, at, said = (n) => `列 ${n}`) => (header && String(header[at] ?? "").trim() ? String(header[at]).trim() : said(at + 1));

/**
 * The view the folder's search reads of a small CSV (2 MB at most, read as UTF-8; options: name, its file's name):
 * { text (a page in the kit's shape, a paragraph a record, its cells side by side), title: { text, source: "name" }, headings: [] }.
 */
export function view(text, { name = "" } = {}) {
  const source = String(text ?? "").replace(BOM, "");
  const dialect = detectDialect(source.slice(0, 65536), { name, cut: source.length > 65536 });
  const records = recordsOf(source, { quote: dialect.quote, eol: eolOf(source.slice(0, 65536), dialect.quote) }).slice(0, 20000);
  const lines = records.map((record) => cellsOf(record.text, dialect).cells.join("  ").trim()).filter(Boolean);
  const title = String(name);
  const page = `<main class="doc-page"><header class="doc-header"><h1 class="doc-title">${escapeText(title)}</h1></header>\n${lines.map((line) => `<p>${escapeText(line)}</p>`).join("\n")}\n</main>`;
  return { text: page, title: { text: title, source: "name" }, headings: [] };
}
