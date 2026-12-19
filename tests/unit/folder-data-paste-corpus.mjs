import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { encodeText } from "../../src/formats/csv/encode.mjs";
import { createDataDocs } from "../../src/server/folder-data.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { readSample, samplesOf } from "../fixtures/formats/index.mjs";
import { rngOf } from "../fixtures/formats/generate.mjs";
import { createTally, judgeWrite } from "./format-corpus-kit.mjs";
import { storeWriter } from "./fixtures/data-writes.mjs";

// MF-14's three rates (docs/testing.md "The formats corpus"):
// random blocks pasted (folder-data.mjs paste) on every CSV of the corpus (a BOM and CRLF, LF, CRLF and a CR alone in one
// file, a quoted cell of two lines, no last line ending, GB18030, UTF-16 LE, ragged rows) and on three made here (a
// semicolon's dialect, a TSV, 2,000 rows with quoted line breaks among them: the index's checkpoints), each block's cells of
// words that need quotes, a line break, a quote, a delimiter, Chinese, a character beyond the BMP, nothing, some rows of it
// past the last row; each paste judged against what an independent reading of the file says it should be (the records and
// their fields read here, not by src/formats/csv/: RFC 4180, the rows by the file's first line ending, quotes kept where a
// cell had them or needs them), then undone and judged against the file as it was. Silent corruption must be none; a paste
// this reading says can be written and Gallery refused is counted too (a refusal must not buy the rates).
//
// GALLERY_PASTE_FUZZ_ROUNDS (blocks a sample, 24 by default) and GALLERY_PASTE_FUZZ_SEED (1) run it as the stage's fuzz.

const ROUNDS = Number(process.env.GALLERY_PASTE_FUZZ_ROUNDS ?? 24);
const SEED = Number(process.env.GALLERY_PASTE_FUZZ_SEED ?? 1);
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-paste-corpus-"));
const quiet = { warn() {}, info() {} };

// ---------- the independent reading ----------
// A file's text (its mark kept apart), its records (each its text's range, its line ending's end) cut by the file's first
// line ending (LF, a CR before it its own; a CR alone only when the first is one), a quote's toggle outside them.
function readFile(text, { delimiter, quote }) {
  const mark = text.startsWith("﻿") ? "﻿" : "";
  const body = text.slice(mark.length);
  const first = /\r\n|\n|\r/.exec(body)?.[0] ?? "\n";
  const lone = first === "\r";
  const records = [];
  let start = 0;
  let inside = false;
  for (let at = 0; at < body.length; at++) {
    const char = body[at];
    if (quote && char === quote) inside = !inside;
    else if (!inside && (char === "\n" || (lone && char === "\r" && body[at + 1] !== "\n"))) {
      const end = char === "\n" && body[at - 1] === "\r" ? at - 1 : at;
      records.push({ start, end, next: at + 1 });
      start = at + 1;
    }
  }
  if (start < body.length) records.push({ start, end: body.length, next: body.length });
  return { mark, body, eol: first, records, fields: (record) => fieldsOf(body.slice(record.start, record.end), { delimiter, quote }) };
}
// A record's fields: each its range in the record, quoted or not, its value; `odd`: a quote that RFC 4180 does not allow.
function fieldsOf(text, { delimiter, quote }) {
  const fields = [];
  let odd = false;
  let at = 0;
  for (;;) {
    const start = at;
    let value = "";
    let quoted = false;
    if (quote && text[at] === quote) {
      quoted = true;
      at++;
      for (;;) {
        if (at >= text.length) {
          odd = true;
          break;
        }
        if (text[at] === quote) {
          if (text[at + 1] === quote) {
            value += quote;
            at += 2;
            continue;
          }
          at++;
          break;
        }
        value += text[at++];
      }
      if (at < text.length && text[at] !== delimiter) {
        odd = true;
        while (at < text.length && text[at] !== delimiter) at++;
      }
    } else {
      while (at < text.length && text[at] !== delimiter) at++;
      value = text.slice(start, at);
      if (quote && value.includes(quote)) odd = true;
    }
    fields.push({ start, end: at, quoted, value });
    if (at >= text.length) break;
    at++; // the delimiter
  }
  return { fields, odd };
}
// A cell's words as RFC 4180 writes them: quoted where the cell was, or where they hold the delimiter, a line break or a quote.
const written = (words, { delimiter, quote }, quoted = false) => (quoted || words.includes(delimiter) || /[\r\n]/.test(words) || (quote && words.includes(quote)) ? `${quote}${words.split(quote).join(quote + quote)}${quote}` : words);

// What the paste of `block` at data row `top` (from 1), column `left` should leave: { text } or { unwritable: why }.
function expectedOf(file, { header }, dialect, top, left, block, encodable) {
  const { body, records } = file;
  const first = header ? 1 : 0;
  const data = records.length - first;
  // No line ending after the last record: a last record left empty written as an empty quoted cell (no quote: unwritable),
  // its 0 bytes no record at all (MF-14's review, its #7).
  const ended = body.length === 0 || /[\n]$/.test(body) || (file.eol === "\r" && body.endsWith("\r"));
  let next = body;
  const changes = [];
  for (let index = 0; index < block.length && top - 1 + index < data; index++) {
    const record = records[first + top - 1 + index];
    const text = body.slice(record.start, record.end);
    const { fields, odd } = fieldsOf(text, dialect);
    const words = block[index];
    const differs = words.some((each, at) => (fields[left + at]?.value ?? (each === "" ? "" : null)) !== each);
    if (!differs) continue;
    if (odd) return { unwritable: "odd" };
    let made = text;
    const past = words.map((each, at) => left + at).filter((col) => col >= fields.length && words[col - left] !== "");
    if (past.length) for (let col = fields.length; col <= Math.max(...past); col++) made += `${dialect.delimiter}${col - left >= 0 && col - left < words.length ? written(words[col - left], dialect) : ""}`;
    for (let at = words.length - 1; at >= 0; at--) {
      const field = fields[left + at];
      if (!field) continue;
      made = made.slice(0, field.start) + written(words[at], dialect, field.quoted) + made.slice(field.end);
    }
    if (made === "" && !ended && record.end === body.length) {
      if (!dialect.quote) return { unwritable: "empty-end" };
      made = dialect.quote.repeat(2);
    }
    changes.push({ start: record.start, end: record.end, made });
  }
  for (const { made } of changes) if (!encodable(made)) return { unwritable: "encoding" };
  for (const change of changes.reverse()) next = next.slice(0, change.start) + change.made + next.slice(change.end);
  const extra = block.slice(Math.max(0, data - (top - 1)));
  if (extra.length) {
    // Never after a last record whose quotes break RFC 4180 or never close (the new rows would be read into it: the review's
    // #6); each new row as wide as the header (none: the last record), the block's right edge at least (its #12).
    const last = records.at(-1);
    if (last && fieldsOf(body.slice(last.start, last.end), dialect).odd) return { unwritable: "odd" };
    const base = !records.length ? 1 : fieldsOf(body.slice(records[header ? 0 : records.length - 1].start, records[header ? 0 : records.length - 1].end), dialect).fields.length;
    const rows = extra.map((words, index) => {
      const wide = Math.max(base, left + words.length, 1);
      const row = Array.from({ length: wide }, (_, col) => written(col >= left && col - left < words.length ? words[col - left] : "", dialect)).join(dialect.delimiter);
      return row === "" && !ended && index === extra.length - 1 ? (dialect.quote ? dialect.quote.repeat(2) : null) : row;
    });
    if (rows.includes(null)) return { unwritable: "empty-end" };
    if (!rows.every(encodable)) return { unwritable: "encoding" };
    next += rows.map((row) => (ended ? `${row}${file.eol}` : `${file.eol}${row}`)).join("");
  }
  return { text: file.mark + next };
}

// ---------- the samples ----------
const made = {
  "semicolon.csv": Buffer.from('id;name;note\r\n1;"a;b";x\r\n2;"multi\r\nline";"say ""hi"""\r\n3;;\r\n4;plain;end\r\n'),
  "tabs.tsv": Buffer.from('id\tname\tnote\n1\t"a\tb"\tx\n2\tplain\t\n3\t"two\nlines"\tz\n'),
  "many.csv": Buffer.from(`id,city,note\n${Array.from({ length: 2000 }, (_, at) => `${at + 1},${["上海", "北京", "广州"][at % 3]},${at % 97 === 0 ? `"line ${at}\nnext, ""q"""` : `n${at}`}`).join("\n")}\n`),
};
const samples = [
  ...samplesOf("csv").map((sample) => ({ id: sample.id, format: "csv", name: path.basename(sample.file), bytes: readSample(sample) })),
  ...Object.entries(made).map(([name, bytes]) => ({ id: `made/${name}`, format: "csv", name, bytes })),
];
const root = path.join(temporary, "folder");
await fs.mkdir(root, { recursive: true });
for (const sample of samples) await fs.writeFile(path.join(root, sample.name), sample.bytes);
const runtime = createFolderRuntime({ id: "fp-pc0001", root, state: path.join(temporary, "state"), watch: false, token: "q".repeat(32), logger: quiet });
await runtime.ready;
const store = runtime.store();
const docs = createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta: { read: async () => ({}), change: async () => {} }, write: storeWriter(store), logger: quiet });

const WORDS = ["x", "42", "长一点的文字", "a,b", "a;b", "tab\there", 'say "hi"', "two\nlines", "crlf\r\nlines", "", "😀 beyond", "上海", " spaced "];
const tally = createTally();
const unexpected = [];
let pastes = 0;
let undos = 0;
let refusedFine = 0;
try {
  for (const sample of samples) {
    const random = rngOf(SEED * 7919 + sample.id.length * 131 + sample.id.charCodeAt(sample.id.length - 5));
    const file = path.join(root, sample.name);
    const id = store.list().find((doc) => doc.path === sample.name).id;
    const config = await docs.opened(id);
    const { encoding, delimiter, quote } = config.dialect;
    const dialect = { delimiter, quote };
    const decoder = new TextDecoder(encoding, { ignoreBOM: true });
    const encode = (text) => (encoding === "utf-8" ? Buffer.from(text, "utf8") : encodeText(text, encoding));
    // The independent reading's encoder: UTF-8's and UTF-16's Node's own; GB18030's checked first to give the file back.
    assert.deepEqual(encode(decoder.decode(sample.bytes)), sample.bytes, `${sample.id}: its text encoded again is its bytes`);
    const encodable = (text) => encode(text) !== null;
    for (let round = 0; round < ROUNDS; round++) {
      const before = await fs.readFile(file);
      const shown = await docs.rows(id, { from: 0, count: 400 });
      let rows = shown.rows;
      for (let from = rows.length; from < shown.total; from += 400) rows = rows.concat((await docs.rows(id, { from, count: 400 })).rows);
      const header = config.dialect.header;
      const width = Math.max(shown.width ?? 0, ...rows.map((row) => row.cells?.length ?? 0)); // where the block goes
      const total = rows.length;
      const top = 1 + Math.floor(random() * Math.max(1, total));
      const tall = 1 + Math.floor(random() * Math.min(sample.name === "many.csv" ? 30 : 5, total - top + 3));
      const left = Math.floor(random() * Math.max(1, width));
      const wide = 1 + Math.floor(random() * Math.min(3, Math.max(1, width - left)));
      const block = Array.from({ length: tall }, () => Array.from({ length: random() < 0.15 ? Math.max(1, wide - 1) : wide }, () => WORDS[Math.floor(random() * WORDS.length)]));
      const byN = new Map(rows.map((row) => [row.n, row]));
      const opRows = [];
      for (let index = 0; index < block.length && top + index <= total; index++) {
        const row = byN.get(top + index);
        opRows.push({ n: row.n, h: row.h ?? "", prev: byN.get(row.n - 1)?.h ?? (row.n === 1 ? shown.hh ?? "" : ""), next: byN.get(row.n + 1)?.h ?? "", version: shown.version,
          cells: block[index].map((words, at) => ({ col: left + at, words, seen: row.cells?.[left + at] ?? null })) });
      }
      const extra = block.slice(Math.max(0, total - (top - 1)));
      const last = rows.at(-1);
      const op = { kind: "paste", gen: shown.gen, rows: opRows, append: extra.length ? { after: last ? { n: last.n, h: last.h } : null, col: left, rows: extra } : null };
      const answer = await docs.paste(id, { op });
      const after = await fs.readFile(file);
      const meant = expectedOf(readFile(decoder.decode(before), dialect), { header }, dialect, top, left, block, encodable);
      pastes++;
      const label = `${sample.id} round ${round}: block ${JSON.stringify(block)} at row ${top}, column ${left}`;
      if (!answer.ok) {
        if (meant.text !== undefined && after.equals(before)) unexpected.push(`${label}: refused (${answer.reason} ${JSON.stringify(answer.cells ?? "")}) though it can be written`);
        else refusedFine++;
        tally.add({ id: sample.id, format: "csv" }, judgeWrite({ before, after, expected: before, accepted: false }), label);
        if (!after.equals(before)) await fs.writeFile(file, before);
        continue;
      }
      const expected = meant.text !== undefined ? encode(meant.text) : null;
      const verdict = expected ? judgeWrite({ before, after, expected, accepted: true }) : { outcome: "corrupt", why: `written though ${meant.unwritable}` };
      tally.add({ id: sample.id, format: "csv" }, verdict, label);
      if (answer.same || !answer.back) continue;
      // Undone: the file as it was, byte for byte.
      const back = await docs.edit(id, { step: answer.back });
      const undone = await fs.readFile(file);
      undos++;
      tally.add({ id: sample.id, format: "csv" }, judgeWrite({ before: after, after: undone, expected: before, accepted: back.ok }), `${label}: undone (${back.reason ?? "ok"})`);
      if (!back.ok) unexpected.push(`${label}: its undoing refused (${back.reason})`);
      if (!undone.equals(before)) await fs.writeFile(file, before);
    }
  }
} finally {
  docs.close();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
console.log(tally.report?.() ?? tally.line());
tally.assertNoSilentCorruption();
assert.deepEqual(unexpected, [], "every paste the independent reading can write written, and undone");
console.log(`Checked MF-14's pastes on the CSV corpus and three made here (seed ${SEED}, ${ROUNDS} blocks a sample): ${pastes} pastes and ${undos} undoings judged, ${refusedFine} refused as they must be (a record's odd quotes, a character the encoding has none for).\n  ${tally.line()}`);
