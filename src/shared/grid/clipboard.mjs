// The clipboard of a table (a table's core: docs/render.md "A table's core"): what a table copies and what it reads of a
// paste. A table's cells copied are written as TSV and as a table (tsvOf, htmlOf: what a spreadsheet pastes as cells); a
// paste is read by readPaste, the clipboard's table where it holds one (text/html: what Excel, Sheets, Numbers and
// LibreOffice put there, tableOf), else its text as TSV (parseTsv). A database's cells pasted in a cell being edited are
// told by isGridPaste (tableClip: what the table last copied); a database's CSV is toCSV.
import { displayText, getValue } from './types.mjs';

/** The cells one paste puts in at most (a data file's: past it, said and nothing pasted). */
export const PASTE_CELLS_MOST = 10_000;

/**
 * What the table last copied as cells. A paste in a cell being edited that is a grid of cells (with
 * tabs or line breaks, or just what the table copied) pastes as cells, from this one on, rather than
 * putting all its words in this one.
 */
export const tableClip = { last: '' };
export function isGridPaste(text, multiLineText) {
  const t = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (!t)
    return false;
  if (t === tableClip.last.replace(/\n$/, '') && /[\t\n]/.test(t))
    return true;
  if (t.includes('\t'))
    return true;
  // A cell of words (a title, a text) holds several lines; any other with a line break is several cells.
  return !multiLineText && t.includes('\n');
}

/**
 * The CSV of `rows`, the columns `props` (those a view shows), each formula worked out of every column
 * there is (`all`: a hidden one too). A field a spreadsheet would take for a formula (=, +, -, @, a tab or
 * a carriage return first) starts with ' there, so that it is words, but a number as it shows (-5, -12%).
 */
export function toCSV(rows, props, all = props) {
  const byId = Object.fromEntries([...all, ...props].map(c => [c.id, c]));
  const words = (s) => (/^[=+\-@\t\r]/.test(s) && !/^[-+]?[\d,]*\.?\d+(?:e[-+]?\d+)?%?$/i.test(s) ? "'" + s : s);
  const esc = (s) => { const t = words(s); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const lines = [props.map(c => esc(c.name)).join(',')];
  for (const r of rows)
    lines.push(props.map(c => esc(displayText(getValue(r, c, byId), c))).join(','));
  return '﻿' + lines.join('\n');
}
/**
 * Cells `block` (rows of words) as TSV, as a spreadsheet writes them: cells by tabs, rows by line breaks, a cell holding a
 * tab, a line break or a quote in quotes (its quotes doubled).
 */
export const tsvOf = (block) => block.map((cells) => cells.map((words) => (/[\t\n"]/.test(words) ? `"${words.replace(/"/g, '""')}"` : words)).join('\t')).join('\n');

const escaped = (words) => words.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
/**
 * Cells `block` (rows of words) as a table of the clipboard's text/html: what a spreadsheet (Excel, Sheets, 飞书) pastes as
 * cells, a cell's line breaks kept in it (Excel's same-cell <br>) and its spaces as they are (tableOf reads it back so).
 */
export const htmlOf = (block) => `<table><tbody>${block.map((cells) => `<tr>${cells.map((words) => `<td style="white-space:pre-wrap">${escaped(words).replace(/\r?\n/g, '<br style="mso-data-placement:same-cell">')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

/**
 * What a paste of `data` (a DataTransfer) holds as cells (rows of words): its table (text/html, tableOf) unless its text is
 * what the table copied last (tableClip: its own cells, read from their words), else its text as TSV (parseTsv); null where
 * it holds nothing (no words but a line ending).
 */
export function readPaste(data) {
  const text = data?.getData('text/plain') ?? '';
  // (The system's clipboard may give its line endings back as CRLF: the same words.)
  const own = Boolean(lined(text)) && lined(text) === lined(tableClip.last);
  const table = !own && data?.types?.includes('text/html') ? tableOf(data.getData('text/html')) : null;
  return table ?? readWords(text);
}

// Words with their line endings LF and no last one.
const lined = (text) => String(text ?? '').replace(/\r\n?/g, '\n').replace(/\n$/, '');

/** Words `text` pasted read as cells (parseTsv; a line break in a cell LF), or null where it is none but a line ending. */
export function readWords(text) {
  const words = lined(text);
  return words ? parseTsv(words) : null;
}

/**
 * Text `text` read as TSV, as it is written when the clipboard has no table (text/html) to read: its rows, each its cells'
 * words. Cells by tabs, rows by CRLF, LF or a CR alone; one last line ending ends the last row (no row after it: Sheets'
 * block whose last row is empty loses that row, its text/html keeps it). Excel and Sheets wrap a cell in quotes (its quotes
 * doubled) only when it holds a tab or a line break, so a cell is read as quoted only when it starts with a quote, every quote
 * inside it is doubled, its last closes right before a tab, a line ending or the end, and what is inside holds a tab or a line
 * break; any other cell is its words as they are, up to the next tab or line ending ("Hello" with its quotes, 5" screen, "a"b:
 * MF-14's review, its #8). A block so read whose rows are of several widths, while every quote read as a character gives
 * rows of one width, is read that way (Excel's ditto marks, a lone " above 8": `"\t8"` is a quoted cell or two cells, the
 * text alone cannot tell; a block copied from a sheet is a rectangle). A block quoted as LibreOffice and RFC 4180 quote (every
 * cell that holds a quote quoted, its quotes doubled, at least one such; every quoted cell holding a tab, a line break or a
 * quote; no quote in any other cell) is read so ("""Hello""" is "Hello" there).
 */
export function parseTsv(text) {
  const source = String(text ?? "");
  if (source.includes('"')) {
    const rfc = readTsv(source, "rfc");
    if (rfc.strict) return rfc.rows;
  }
  const quoted = readTsv(source, "excel");
  if (!quoted.quotes || widths(quoted.rows) === 1) return quoted.rows;
  const plain = readTsv(source, "none").rows;
  return widths(plain) === 1 ? plain : quoted.rows;
}
// How many widths the rows of a block have.
const widths = (rows) => new Set(rows.map((row) => row.length)).size;
// The rows of TSV `source` (parseTsv), its quoted cells read by `rule`: "excel" (those holding a tab or a line break), "rfc"
// (any), "none" (every quote a character). `quotes`: whether a cell was read as quoted; `strict` (rfc): the block quoted as
// RFC 4180 quotes it (parseTsv).
function readTsv(source, rule) {
  const rows = [];
  let row = [];
  let at = 0;
  let quotes = false;
  let strict = true;
  let doubled = false;
  const ending = (char) => char === undefined || char === "\t" || char === "\n" || char === "\r";
  for (;;) {
    let cell = null;
    if (rule !== "none" && source[at] === '"') {
      // Its closing quote: the first not doubled; one followed by anything but a tab, a line ending or the end: not quoted.
      let words = "";
      let from = at + 1;
      for (;;) {
        const quote = source.indexOf('"', from);
        if (quote < 0) break;
        if (source[quote + 1] === '"') {
          words += `${source.slice(from, quote)}"`;
          from = quote + 2;
          continue;
        }
        if (ending(source[quote + 1])) {
          words += source.slice(from, quote);
          if (rule === "rfc" || /[\t\r\n]/.test(words)) {
            cell = words;
            at = quote + 1;
            quotes = true;
            if (!/[\t\r\n"]/.test(words)) strict = false;
            if (words.includes('"')) doubled = true;
          }
        }
        break;
      }
    }
    if (cell === null) {
      let end = at;
      while (!ending(source[end])) end++;
      cell = source.slice(at, end);
      at = end;
      if (cell.includes('"')) strict = false;
    }
    row.push(cell);
    const done = () => ({ rows, quotes, strict: strict && doubled });
    if (at >= source.length) {
      rows.push(row);
      return done();
    }
    if (source[at] === "\t") {
      at++;
      continue;
    }
    at += source[at] === "\r" && source[at + 1] === "\n" ? 2 : 1;
    rows.push(row);
    row = [];
    if (at >= source.length) return done();
  }
}

// The cells a table on the clipboard may come to at most once its merged cells are spread out (past them: its text/plain).
const TABLE_CELLS_MOST = PASTE_CELLS_MOST; // its text counted first (a data file's paste event): past it, said there
// Characters that stand for a space, a line break no white-space rule takes away (cellWords below).
const KEPT_SPACE = "";
const KEPT_BREAK = "";
const SOFT_BREAK = ""; // a block's bounds inside a cell (a <p>, a <div>): a line break between two, none at its ends
const SKIPPED = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "HEAD", "TITLE", "META", "LINK", "XML"]);
const BLOCKS = new Set(["DIV", "P", "LI", "UL", "OL", "TABLE", "TR", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE"]);

/**
 * The rows of the table on a clipboard's text/html, each its cells' words: what Excel, Sheets, Numbers and LibreOffice put
 * there besides their text (MF-14's review, its #8, #13: a cell's bounds and the block's rows told by the table itself, never
 * by quotes in the text). Null when it holds no table, or holds words outside it (a page's selection: its text/plain is what
 * was copied), or its merged cells would spread past TABLE_CELLS_MOST. Read by `Parser` (DOMParser) as a document that is
 * never shown and runs nothing: its words alone are taken, nothing of it goes into the page. A merged cell (colspan,
 * rowspan) is its words in its first cell and empty cells in the rest, as Excel's text writes it. A cell's words as the table
 * shows them: a <br> a line break, runs of spaces and line breaks of the markup one space, none at a line's ends (a
 * white-space of pre, pre-wrap, pre-line or break-spaces in its style keeps them), a tab a tab (Excel writes a cell's tab as
 * it is), Excel's mso-spacerun spaces (&nbsp;) spaces, a &nbsp; of its own (a cell's U+00A0) kept; a paragraph of no
 * words (Word's empty one: <o:p>&nbsp;</o:p>) neither words nor a line, a cell of one <br> alone empty (blank, onlyBreak);
 * Google Sheets' (google-sheets-html-origin, data-sheets-root) as they are, a <br> a line break.
 */
export function tableOf(html, Parser = globalThis.DOMParser) {
  const markup = String(html ?? "");
  if (!markup || !/<table[\s>]/i.test(markup) || !Parser || /[-]/.test(markup)) return null;
  let doc;
  try {
    // Windows' CF_HTML header (Version:, StartHTML: ...), where a browser leaves it on.
    doc = new Parser().parseFromString(markup.replace(/^Version:\d[^<]*/, ""), "text/html");
  } catch {
    return null;
  }
  const table = doc.querySelector("table");
  if (!table || !table.rows?.length) return null;
  if (wordsOutside(doc.body, table)) return null;
  const rows = [];
  const taken = []; // rows of columns a rowspan above holds
  let cells = 0;
  // Google Sheets' markup has no spaces or line breaks of its own between or inside its cells (its tags one after another):
  // a cell's text there is its words as they are.
  const sheets = /google-sheets-html-origin|data-sheets-root/i.test(markup);
  const trs = [...table.rows];
  for (let r = 0; r < trs.length; r++) {
    const row = rows[r] ?? (rows[r] = []);
    let col = 0;
    for (const cell of trs[r].cells) {
      while (taken[r]?.[col]) col++;
      const across = Math.min(1000, Math.max(1, Number.parseInt(cell.getAttribute("colspan") ?? "1", 10) || 1));
      const spanned = Number.parseInt(cell.getAttribute("rowspan") ?? "1", 10);
      const down = Math.min(trs.length - r, spanned === 0 ? trs.length - r : Math.max(1, spanned || 1));
      cells += across * down;
      if (cells > TABLE_CELLS_MOST) return null;
      const words = cellWords(cell, sheets);
      for (let dr = 0; dr < down; dr++) {
        const target = rows[r + dr] ?? (rows[r + dr] = []);
        for (let dc = 0; dc < across; dc++) {
          target[col + dc] = dr === 0 && dc === 0 ? words : "";
          if (dr > 0) (taken[r + dr] ??= [])[col + dc] = true;
        }
      }
      col += across;
    }
    // A row of no cells (an empty <tr>) is one empty cell, as Excel's text writes an empty row, and counts as one (300,000
    // of them once made a block of 300,000 rows that no cell limit saw: the review of MF-14's fixes, its #11).
    if (!row.length && ++cells > TABLE_CELLS_MOST) return null;
  }
  // A row whose cells a rowspan left out before its own: those empty; a row of none, one empty cell.
  return rows.map((row) => (row.length ? Array.from(row, (words) => words ?? "") : [""]));
}
// Whether `root` holds words outside `table` (scripts, styles and the like aside).
function wordsOutside(root, table) {
  if (!root) return false;
  const visit = (node) => {
    if (node === table) return false;
    if (node.nodeType === 3) return /\S/.test(node.data.replace(/ /g, " "));
    if (node.nodeType !== 1 || SKIPPED.has(node.nodeName.toUpperCase())) return false;
    for (const child of node.childNodes) if (visit(child)) return true;
    return false;
  };
  return visit(root);
}
// Whether a paragraph `node` of a cell holds no words: no text but white space and &nbsp; (outside Excel's mso-spacerun,
// where it is a space), no picture; Word's paragraph mark (<o:p>, its &nbsp;) and a <br> in it aside. Word writes an empty
// cell, and an empty paragraph in a cell, so (src/editor/page/clipboard/import/office.mjs fillEmptyParagraphs: its &nbsp;
// is no word); its text/plain has nothing there (the review of MF-14's fixes, its #7: before, U+00A0 written into the file).
function blank(node, spacerun) {
  for (const child of node.childNodes) {
    if (child.nodeType === 3) {
      if (spacerun ? /[^ \t\r\n\f]/.test(child.data) : /\S/.test(child.data)) return false;
      continue;
    }
    if (child.nodeType !== 1) continue;
    const name = child.nodeName.toUpperCase();
    if (SKIPPED.has(name) || name === "O:P" || name === "BR") continue;
    if (name === "IMG") return false;
    if (!blank(child, spacerun || /mso-spacerun\s*:\s*yes/i.test(child.getAttribute("style") ?? ""))) return false;
  }
  return true;
}
// Whether cell `cell` holds one <br> and nothing else but white space.
function onlyBreak(cell) {
  let breaks = 0;
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        if (/[^ \t\r\n\f]/.test(child.data)) return false;
        continue;
      }
      if (child.nodeType !== 1) continue;
      const name = child.nodeName.toUpperCase();
      if (SKIPPED.has(name)) continue;
      if (name === "BR") breaks++;
      else if (name === "IMG" || !walk(child)) return false;
    }
    return true;
  };
  return walk(cell) && breaks === 1;
}
// A table cell's words as the table shows them (tableOf).
function cellWords(cell, asIs = false) {
  let out = "";
  const modeOf = (node, mode) => {
    const style = node.getAttribute?.("style") ?? "";
    const found = /white-space\s*:\s*([a-z-]+)/i.exec(style)?.[1]?.toLowerCase();
    if (node.nodeName.toUpperCase() === "PRE") return "pre";
    if (found === "pre" || found === "pre-wrap" || found === "break-spaces") return "pre";
    if (found === "pre-line") return "line";
    if (found === "normal" || found === "nowrap") return "normal";
    return mode;
  };
  const visit = (node, mode, spacerun) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        let words = child.data;
        if (spacerun) words = words.replace(/ /g, KEPT_SPACE);
        if (mode === "pre") words = words.replace(/\r\n?|\n/g, KEPT_BREAK).replace(/ /g, KEPT_SPACE);
        else if (mode === "line") words = words.replace(/[ \f]*(\r\n?|\n)[ \f]*/g, KEPT_BREAK).replace(/[ \f]+/g, " ");
        else words = words.replace(/[ \r\n\f]+/g, " ");
        out += words;
        continue;
      }
      if (child.nodeType !== 1) continue;
      const name = child.nodeName.toUpperCase();
      if (SKIPPED.has(name) || name === "O:P") continue; // Word's paragraph mark: its &nbsp; is no word
      if (name === "BR") {
        out += KEPT_BREAK;
        continue;
      }
      const block = BLOCKS.has(name);
      // An empty paragraph (Word's, its words a &nbsp; or none): no words and no line of the cell's.
      if (block && name !== "TABLE" && name !== "TR" && !asIs && modeOf(child, mode) !== "pre" && blank(child, spacerun)) continue;
      const bound = () => {
        if (block && out && !out.endsWith(KEPT_BREAK) && !out.endsWith(SOFT_BREAK)) out += SOFT_BREAK;
      };
      bound();
      visit(child, asIs ? "pre" : modeOf(child, mode), spacerun || /mso-spacerun\s*:\s*yes/i.test(child.getAttribute("style") ?? ""));
      bound();
    }
  };
  // A cell of one line break alone (an empty cell as a page's table writes it): empty.
  if (!asIs && onlyBreak(cell)) return "";
  visit(cell, asIs ? "pre" : modeOf(cell, "normal"), false);
  return out
    .replace(/ {2,}/g, " ")
    .replace(/ ?([]) ?/g, "$1")
    .replace(/^[ ]+|[ ]+$/g, "")
    .replace(/+/g, "\n")
    .replace(//g, " ")
    .replace(//g, "\n");
}
