import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { cellsOf, cellText } from "../../src/formats/csv/index.mjs";
import { encodeText } from "../../src/formats/csv/encode.mjs";
import { createDataDocs } from "../../src/server/folder-data.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { walk } from "../../src/server/row-index.mjs";
import { editWords, parseJson, typedNode } from "../../src/shared/json-tree.mjs";
import { storeWriter } from "./fixtures/data-writes.mjs";

// The property test of a data file's structure changed by Gallery (docs/folders.md "Changing a data file's structure", T4
// U7): random CSVs (quotes, line breaks in cells, CRLF and LF, a BOM, GB18030, UTF-16, tabs and semicolons, short rows, a
// header or none, a last line ending or none) and random JSONL (nested values, keys written twice, \u escapes, big
// integers, lines that are no object), a random change each time: the file read back exactly as the change makes it (the
// bytes of every cell it does not touch as they were), 撤销 the file byte for byte as it was, 重做 as the change left it; a
// refusal leaves it as it was. Each kind of change at least RUNS times applied (`node folder-data-structure-props.mjs
// [runs] [seed]`: the suite's 300 a kind, about 3 minutes; 2000 a kind, about 20, for a change of the writes themselves).

const RUNS = Number(process.argv[2]) || 300;
const SEED = Number(process.argv[3]) || 20261214;
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-structure-props-")));
const quiet = { warn() {}, info() {}, error() {} };
const root = path.join(temporary, "folder");
await fs.mkdir(root, { recursive: true });
await fs.writeFile(path.join(root, "p.csv"), "a\n1\n");
await fs.writeFile(path.join(root, "p.jsonl"), '{"a":1}\n');
const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, "state"), watch: false, token: "p".repeat(32), logger: quiet });
await runtime.ready;
const store = runtime.store();
const docs = createDataDocs({ fileOf: (id) => store.fileOf(id), recordOf: (id) => store.recordOf(id), meta: { read: async () => ({}), change: async () => {} }, write: storeWriter(store), logger: quiet });
const idOf = (name) => store.list().find((doc) => doc.path === name).id;
const CSV_ID = idOf("p.csv");
const JSONL_ID = idOf("p.jsonl");
const fileOf = (id) => store.fileOf(id);

// A seeded random (mulberry32).
let seed = SEED >>> 0;
const random = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (n) => Math.floor(random() * n);
const pick = (list) => list[int(list.length)];

// ---------- the files ----------
let lineEnding = "\n"; // the line ending of the file made last
const WORDS = ["", "", "a", "b1", "12", "3.50", "中文", "é", "x y", " sp ", "q\"t", "l1\nl2", "l1\r\nl2", "进行中", "完成", "进行中", "完成", "-7", "😀"];
function makeCsv() {
  const delimiter = pick([",", ",", ",", "\t", ";"]);
  const eol = pick(["\n", "\r\n"]);
  const encoding = pick(["utf-8", "utf-8", "utf-8-bom", "gb18030", "utf-16le"]);
  const width = 1 + int(5);
  const count = 2 + int(8);
  const lines = [];
  const quotedAlways = random() < 0.15;
  for (let row = 0; row < count; row++) {
    const cells = row === 0 && random() < 0.8 ? Array.from({ length: width }, (_, at) => `col${at}${random() < 0.2 ? "名" : ""}`) : Array.from({ length: random() < 0.25 ? 1 + int(width) : width }, () => {
      let words = pick(WORDS);
      if (words === "😀" && encoding === "gb18030") words = "x";
      if (random() < 0.05) words = `a${delimiter}b`;
      return words;
    });
    lines.push(cells.map((words) => cellText(words, { delimiter, quote: '"' }, { quoted: quotedAlways || random() < 0.1 })).join(delimiter));
  }
  const ending = random() < 0.7;
  lineEnding = eol;
  const text = lines.join(eol) + (ending ? eol : "");
  const own = encoding === "utf-8-bom" ? "utf-8" : encoding;
  const body = encodeText(text, own);
  const bom = encoding === "utf-8-bom" ? Buffer.from([0xef, 0xbb, 0xbf]) : encoding === "utf-16le" ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0);
  return Buffer.concat([bom, body]);
}
const KEYS = ["id", "name", "st", "n", "tags", "nested", "x", "名字"];
function value(depth = 0) {
  const roll = random();
  if (roll < 0.3) return JSON.stringify(pick(["open", "done", "open", "a b", "中文", "😀", "", "进行中"]));
  if (roll < 0.38) return pick(['"\\u0041bc"', '"tab\\there"', '"q\\"x"']);
  if (roll < 0.55) return pick(["1", "-2", "3.50", "1e3", "12345678901234567890", "0"]);
  if (roll < 0.65) return pick(["true", "false", "null"]);
  if (depth > 1) return '"deep"';
  if (roll < 0.8) return `[${Array.from({ length: int(3) }, () => value(depth + 1)).join(",")}]`;
  return objectText(depth + 1);
}
function keyText(key) {
  if (key === "name" && random() < 0.2) return '"n\\u0061me"';
  return JSON.stringify(key);
}
function objectText(depth = 0) {
  const count = int(5);
  const keys = [];
  for (let at = 0; at < count; at++) {
    const key = pick(KEYS);
    if (keys.includes(key) && random() < 0.9) continue; // a key written twice, now and then
    keys.push(key);
  }
  const colon = pick([":", ": "]);
  const comma = pick([",", ", "]);
  const inner = keys.map((key) => `${keyText(key)}${colon}${value(depth)}`).join(comma);
  return random() < 0.1 ? `{ ${inner} }` : `{${inner}}`;
}
function makeJsonl() {
  const count = 2 + int(8);
  const lines = [];
  for (let at = 0; at < count; at++) {
    const roll = random();
    lines.push(roll < 0.05 ? "[1,2]" : roll < 0.08 ? "not json" : roll < 0.1 ? "" : objectText());
  }
  const eol = pick(["\n", "\r\n"]);
  lineEnding = eol;
  return Buffer.from(lines.join(eol) + (random() < 0.8 ? eol : ""), "utf8");
}

// The file's rows as the entry reads them (bytes each) and what is between them.
async function fileRows(id) {
  const entry = docs.entry(id);
  const rows = [];
  let tail = false;
  await walk(fileOf(id), { offset: entry.bom, row: 0, cut: entry.cut, visit: (row, start, end, bytes, facts) => {
    rows.push(Buffer.from(bytes));
    if (facts.tail) tail = true;
  } });
  return { rows, tail, entry };
}
async function open(id, bytes) {
  docs.forget(id);
  await fs.writeFile(fileOf(id), bytes);
  const read = await docs.rows(id, { from: 0, count: 500 });
  assert.ok(read?.ok !== false, JSON.stringify(read));
  return read;
}
const opened = (read, n) => {
  const at = (number) => read.rows.find((row) => row.n === number);
  return { n, h: at(n).h, prev: at(n - 1)?.h ?? (n === 1 ? read.hh ?? "" : ""), next: at(n + 1)?.h ?? "", version: read.version };
};
// The file as rows `rows` (bytes, or text the entry's encoding writes) make it: its BOM, a line ending between each two and
// after the last when `ending`.
function fileOf2(entry, original, rows, ending) {
  const bom = original.subarray(0, entry.bom);
  const eol = entry.format === "csv" ? encodeText(lineEnding, entry.encoding) : Buffer.from(lineEnding);
  const parts = [bom];
  rows.forEach((row, at) => {
    if (at) parts.push(eol);
    parts.push(typeof row === "string" ? encodeText(row, entry.encoding) : row);
  });
  if (ending && rows.length) parts.push(eol);
  return Buffer.concat(parts);
}
// A change's 撤销 and 重做: the file as it was, then as the change left it.
async function undoRedo(id, answer, before, after, label) {
  const undone = await docs.edit(id, { step: answer.back });
  assert.ok(undone.ok, `${label}: 撤销 ${JSON.stringify(undone)}`);
  assert.ok((await fs.readFile(fileOf(id))).equals(before), `${label}: 撤销 gives the bytes back`);
  const redone = await docs.edit(id, { step: undone.back });
  assert.ok(redone.ok, `${label}: 重做 ${JSON.stringify(redone)}`);
  assert.ok((await fs.readFile(fileOf(id))).equals(after), `${label}: 重做 gives the change's bytes`);
}
const show = (bytes) => JSON.stringify(bytes.toString("latin1"));

// ---------- CSV columns and options ----------
async function csvColumn(kind) {
  const original = makeCsv();
  const read = await open(CSV_ID, original);
  const { rows, tail, entry } = await fileRows(CSV_ID);
  const dialect = entry.dialect;
  const texts = rows.map((bytes) => entry.decoder.decode(bytes));
  const parsed = texts.map((text) => (text === "" ? null : cellsOf(text, dialect, { spans: true })));
  const width = Math.max(1, ...parsed.map((each) => each?.cells.length ?? 0));
  const header = Boolean(dialect.header);
  let op;
  if (kind === "column-insert") op = { kind, at: int(width + 1), name: pick(["新列", "n", "名字 x", "", "😀", `a${dialect.delimiter}b`]) };
  else if (kind === "column-delete") op = { kind, at: int(width) };
  else if (kind === "column-move") {
    const from = int(width);
    let to = int(width);
    if (to === from) to = (from + 1) % Math.max(2, width);
    op = { kind, from, to };
  } else {
    const candidates = [];
    parsed.forEach((each, row) => {
      if (!each || (header && row === 0)) return;
      each.cells.forEach((cell, at) => cell.trim() && !/[\r\n]/.test(cell) && candidates.push({ at, from: cell.trim() })); // (an option is one line)
    });
    if (!candidates.length) return "none";
    const { at, from } = pick(candidates);
    const to = pick(["处理中", "done", "x y", "完成", "进行中", "q\"", "😀"]);
    if (to === from) return "none";
    op = { kind, at, from, to };
  }
  const answer = await docs.edit(CSV_ID, { op: { ...op, gen: read.gen, hh: read.hh } });
  const now = await fs.readFile(fileOf(CSV_ID));
  const label = `${kind} ${JSON.stringify(op)} on ${show(original)} (seed ${SEED})`;
  if (!answer.ok) {
    assert.ok(now.equals(original), `${label}: refused (${answer.reason}), the file as it was`);
    const loose = parsed.some((each, row) => each && (each.loose || each.spans.map((span) => texts[row].slice(span.start, span.end)).join(dialect.delimiter) !== texts[row]));
    const reasons = { quoted: loose, "last-column": kind === "column-delete" && width <= 1, encoding: true, quote: !dialect.quote, "empty-end": true };
    assert.ok(reasons[answer.reason], `${label}: refused for no reason of its (${answer.reason})`);
    return "refused";
  }
  // Each row as the change makes it, its cells as written (each untouched cell's bytes as they were).
  const expected = texts.map((text, row) => {
    const each = parsed[row];
    // A blank line has no cell (a header's gets the name of a column put in).
    if (!each && !(header && row === 0 && op.kind === "column-insert")) return text;
    const raws = each ? each.spans.map((span) => text.slice(span.start, span.end)) : [];
    const isHeader = header && row === 0;
    if (op.kind === "column-insert") {
      if (isHeader) {
        while (raws.length < op.at) raws.push("");
        raws.splice(op.at, 0, cellText(op.name, dialect));
      } else if (raws.length > op.at) raws.splice(op.at, 0, "");
    } else if (op.kind === "column-delete") {
      if (raws.length > op.at) raws.splice(op.at, 1);
    } else if (op.kind === "column-move") {
      // A short row: the empty cells it lacks moved as any other (the cells between shift), none added past what it needs.
      if (raws.length > Math.min(op.from, op.to)) {
        const count = raws.length;
        while (raws.length < Math.max(op.from, op.to) + 1) raws.push("");
        const [cell] = raws.splice(op.from, 1);
        raws.splice(op.to, 0, cell);
        while (raws.length > count && raws.at(-1) === "") raws.pop();
      }
    } else if (!isHeader && raws.length > op.at && each.cells[op.at].trim() === op.from) raws[op.at] = cellText(op.to, dialect, { quoted: each.spans[op.at].quoted });
    return raws.join(dialect.delimiter);
  });
  // A last row of no line ending left of no cell: written as an empty quoted cell.
  if (tail && expected.at(-1) === "" && texts.at(-1) !== "") expected[expected.length - 1] = `${dialect.quote}${dialect.quote}`;
  const made = fileOf2(entry, original, expected, !tail);
  assert.equal(show(now), show(made), `${label}: the file as the change makes it`);
  await undoRedo(CSV_ID, answer, original, now, label);
  return "ok";
}

// ---------- JSONL keys and options ----------
const entriesOf = (text) => {
  try {
    const read = parseJson(text, { spans: true });
    return read.value?.[0] === "o" ? read : null;
  } catch {
    return null;
  }
};
async function jsonlKey(kind) {
  const original = makeJsonl();
  const read = await open(JSONL_ID, original);
  const { rows, tail, entry } = await fileRows(JSONL_ID);
  const texts = rows.map((bytes) => bytes.toString("utf8").replace(/\r$/, ""));
  const lines = texts.map(entriesOf);
  let op;
  if (kind === "key-rename") op = { kind, from: pick(KEYS), to: pick([...KEYS, "title", "新键"]) };
  else if (kind === "key-delete") op = { kind, key: pick(KEYS) };
  else op = { kind, key: pick(["st", "name", "x"]), from: pick(["open", "done", "中文", "a b"]), to: pick(["开放", "closed", "done", "q\"x"]) };
  if (op.kind === "key-rename" && op.from === op.to) return "none";
  if (op.kind === "option-rename" && op.from === op.to) return "none";
  const answer = await docs.edit(JSONL_ID, { op: { ...op, gen: read.gen } });
  const now = await fs.readFile(fileOf(JSONL_ID));
  const label = `${kind} ${JSON.stringify(op)} on ${JSON.stringify(original.toString())} (seed ${SEED})`;
  const key = op.kind === "key-rename" ? op.from : op.key;
  const named = (line) => (line ? line.value[1].filter(([own]) => own === key).length : 0);
  if (!answer.ok) {
    assert.ok(now.equals(original), `${label}: refused (${answer.reason}), the file as it was`);
    const twice = lines.some((line) => named(line) > 1);
    const taken = op.kind === "key-rename" && lines.some((line) => named(line) === 1 && line.value[1].some(([own]) => own === op.to));
    assert.ok({ "duplicate-key": twice, "key-exists": taken }[answer.reason], `${label}: refused for no reason of its (${answer.reason})`);
    return "refused";
  }
  const after = (await fileRows(JSONL_ID)).rows.map((bytes) => bytes.toString("utf8").replace(/\r$/, ""));
  assert.equal(after.length, texts.length, `${label}: as many lines`);
  texts.forEach((text, at) => {
    const line = lines[at];
    const touched = line && (op.kind === "option-rename" ? line.value[1].some(([own, node]) => own === key && node[0] === "s" && node[1] === op.from) : named(line) === 1);
    if (!touched) return assert.equal(after[at], text, `${label}: line ${at} untouched`);
    const next = entriesOf(after[at]);
    assert.ok(next, `${label}: line ${at} still an object (${after[at]})`);
    const raw = (source, span) => source.slice(span[0], span[1]);
    const was = line.value[1].map(([own, node], index) => ({ own, node, key: raw(text, line.spans.entries[index].key), value: raw(text, line.spans.entries[index].value.at) }));
    const is = next.value[1].map(([own, node], index) => ({ own, node, key: raw(after[at], next.spans.entries[index].key), value: raw(after[at], next.spans.entries[index].value.at) }));
    if (op.kind === "key-delete") {
      const kept = was.filter((each) => each.own !== key);
      assert.deepEqual(is.map((each) => [each.key, each.value]), kept.map((each) => [each.key, each.value]), `${label}: line ${at}, the other entries as written`);
    } else if (op.kind === "key-rename") {
      assert.deepEqual(is.map((each) => [each.own, each.value]), was.map((each) => [each.own === key ? op.to : each.own, each.value]), `${label}: line ${at}`);
      is.forEach((each, index) => was[index].own !== key && assert.equal(each.key, was[index].key));
    } else {
      assert.deepEqual(is.map((each) => [each.key, each.own === key && was.find((one) => one.own === key).node[1] === op.from ? ["s", op.to] : each.value]), was.map((each) => [each.key, each.own === key && each.node[0] === "s" && each.node[1] === op.from ? ["s", op.to] : each.value]), `${label}: line ${at}`);
      is.forEach((each) => each.own === key && assert.deepEqual(each.node, ["s", op.to]));
    }
    // What lies between the entries (the braces, colons, commas, spaces) as it was where no entry went.
    if (op.kind !== "key-delete") {
      const skeleton = (source, spans) => {
        let out = "";
        let at2 = 0;
        for (const span of spans.entries) {
          out += source.slice(at2, span.key[0]) + "K" + source.slice(span.key[1], span.value.at[0]) + "V";
          at2 = span.value.at[1];
        }
        return out + source.slice(at2);
      };
      assert.equal(skeleton(after[at], next.spans), skeleton(text, line.spans), `${label}: line ${at}'s separators`);
    }
  });
  void tail;
  void entry;
  await undoRedo(JSONL_ID, answer, original, now, label);
  return "ok";
}

// ---------- rows: put in, a copy, taken out, moved ----------
async function rowOp(kind) {
  const csv = random() < 0.6;
  const id = csv ? CSV_ID : JSONL_ID;
  const original = csv ? makeCsv() : makeJsonl();
  const read = await open(id, original);
  const { rows, tail, entry } = await fileRows(id);
  const header = csv && entry.dialect.header ? 1 : 0;
  const total = rows.length - header;
  if (total < 1) return "none";
  const rowOf = (n) => n - 1 + header;
  let op;
  let expected;
  if (kind === "insert") {
    const n = 1 + int(total);
    const below = random() < 0.4;
    const count = 1 + int(3);
    op = { kind, ...opened(read, n), gen: read.gen, below, count };
    expected = (made) => {
      const list = [...rows];
      list.splice(rowOf(n) + (below ? 1 : 0), 0, ...made);
      return list;
    };
  } else if (kind === "duplicate") {
    const n = 1 + int(total);
    op = { kind, ...opened(read, n), gen: read.gen };
    expected = () => {
      const list = [...rows];
      list.splice(rowOf(n) + 1, 0, rows[rowOf(n)]);
      return list;
    };
  } else if (kind === "delete") {
    if (total < 2) return "none";
    const ns = [...new Set(Array.from({ length: 1 + int(Math.min(4, total - 1)) }, () => 1 + int(total)))];
    op = { kind, rows: ns.map((n) => opened(read, n)), gen: read.gen };
    expected = () => rows.filter((_, row) => row < header || !ns.includes(row - header + 1));
  } else {
    if (total < 2) return "none";
    const first = 1 + int(total);
    const last = Math.min(total, first + int(3));
    const ns = [];
    for (let n = first; n <= last; n++) ns.push(n);
    const to = random() < 0.2 ? null : 1 + int(total);
    if (to !== null && to >= first && to <= last) return "none";
    op = { kind, rows: ns.map((n) => opened(read, n)), to: to === null ? null : { n: to, h: opened(read, to).h }, gen: read.gen };
    expected = () => {
      const block = rows.slice(rowOf(first), rowOf(last) + 1);
      const rest = rows.filter((_, row) => row < rowOf(first) || row > rowOf(last));
      const place = to === null ? rest.length : rowOf(to) < rowOf(first) ? rowOf(to) : rowOf(to) - block.length; // before row `to`
      rest.splice(place, 0, ...block);
      return rest;
    };
  }
  const answer = await docs.edit(id, { op });
  const now = await fs.readFile(fileOf(id));
  const label = `${kind} ${JSON.stringify(op)} on ${show(original)} (seed ${SEED})`;
  if (answer.same) {
    assert.ok(now.equals(original));
    return "none";
  }
  if (!answer.ok) {
    assert.ok(now.equals(original), `${label}: refused (${answer.reason}), the file as it was`);
    assert.ok(["quoted", "large", "empty-end", "last-quoted"].includes(answer.reason) || (answer.reason === "empty-last" && tail), `${label}: refused (${answer.reason})`);
    return "refused";
  }
  const after = (await fileRows(id)).rows;
  let made = [];
  if (kind === "insert") {
    made = after.slice(rowOf(op.n) + (op.below ? 1 : 0), rowOf(op.n) + (op.below ? 1 : 0) + op.count);
    for (const bytes of made) {
      if (csv) assert.ok(cellsOf(entry.decoder.decode(bytes), entry.dialect).cells.every((cell) => cell === ""), `${label}: a row put in is empty`);
      else assert.equal(bytes.toString(), "{}", `${label}: a record put in is empty`);
    }
  }
  const want = fileOf2(entry, original, expected(made), !tail);
  assert.equal(show(now), show(want), `${label}: the file as the change makes it`);
  await undoRedo(id, answer, original, now, label);
  return "ok";
}

// ---------- a JSONL's block of values ----------
async function jsonlPaste() {
  const original = makeJsonl();
  const read = await open(JSONL_ID, original);
  const { rows } = await fileRows(JSONL_ID);
  const texts = rows.map((bytes) => bytes.toString("utf8").replace(/\r$/, ""));
  const ns = [...new Set(Array.from({ length: 1 + int(rows.length) }, () => 1 + int(rows.length)))].sort((a, b) => a - b);
  const op = { kind: "paste", gen: read.gen, rows: [] };
  const plan = new Map();
  for (const n of ns) {
    const line = entriesOf(texts[n - 1]);
    const keys = [...new Set(Array.from({ length: 1 + int(3) }, () => pick(KEYS)))];
    const cells = keys.map((key) => {
      const values = line ? line.value[1].filter(([own]) => own === key) : [];
      const node = values[0]?.[1];
      return { key, words: pick(["7", "x", "中文", "", "1.50", "true", "a b"]), seen: node && node[0] !== "o" && node[0] !== "a" ? editWords(node) : null };
    });
    plan.set(n, cells);
    op.rows.push({ ...opened(read, n), cells });
  }
  const answer = await docs.paste(JSONL_ID, { op });
  const now = await fs.readFile(fileOf(JSONL_ID));
  const label = `paste ${JSON.stringify(op.rows.map((row) => [row.n, row.cells]))} on ${JSON.stringify(original.toString())} (seed ${SEED})`;
  if (!answer.ok) {
    assert.ok(now.equals(original), `${label}: refused (${answer.reason}), the file as it was`);
    assert.ok(answer.reason === "cells" && answer.cells.every((cell) => ["bytes", "bad", "object", "value", "duplicate-key", "changed", "large"].includes(cell.reason)), `${label}: ${JSON.stringify(answer)}`);
    return "refused";
  }
  if (answer.same || now.equals(original)) return "none";
  const after = (await fileRows(JSONL_ID)).rows.map((bytes) => bytes.toString("utf8").replace(/\r$/, ""));
  texts.forEach((text, at) => {
    const cells = plan.get(at + 1);
    if (!cells) return assert.equal(after[at], text, `${label}: line ${at} untouched`);
    const next = entriesOf(after[at]);
    assert.ok(next, `${label}: line ${at}`);
    const was = entriesOf(text);
    for (const { key, words } of cells) {
      const values = next.value[1].filter(([own]) => own === key);
      const old = was.value[1].find(([own]) => own === key)?.[1] ?? null;
      if (!values.length) {
        assert.ok(words === "" && !old, `${label}: line ${at}, ${key} put in`);
        continue;
      }
      // As one value typed there would be (a string stays one, a number emptied null, a key not there yet typed by its words).
      assert.deepEqual(values[0][1], typedNode(words, old), `${label}: line ${at}, ${key}`);
    }
    // The entries it did not paste into as they were written.
    const pasted = new Set(cells.map((cell) => cell.key));
    const others = (line, source) => line.value[1].map(([own], index) => [own, source.slice(...line.spans.entries[index].key), source.slice(...line.spans.entries[index].value.at)]).filter(([own]) => !pasted.has(own));
    assert.deepEqual(others(next, after[at]), others(was, text), `${label}: line ${at}'s other entries`);
  });
  await undoRedo(JSONL_ID, answer, original, now, label);
  return "ok";
}

const kinds = [
  ["column-insert", () => csvColumn("column-insert")],
  ["column-delete", () => csvColumn("column-delete")],
  ["column-move", () => csvColumn("column-move")],
  ["option-rename (CSV)", () => csvColumn("option-rename")],
  ["key-rename", () => jsonlKey("key-rename")],
  ["key-delete", () => jsonlKey("key-delete")],
  ["option-rename (JSONL)", () => jsonlKey("option-rename")],
  ["insert", () => rowOp("insert")],
  ["duplicate", () => rowOp("duplicate")],
  ["delete (rows)", () => rowOp("delete")],
  ["move", () => rowOp("move")],
  ["paste (JSONL)", () => jsonlPaste()],
];
const said = [];
const started = Date.now();
try {
  for (const [name, run] of kinds) {
    const counts = { ok: 0, refused: 0, none: 0 };
    const begun = Date.now();
    while (counts.ok < RUNS) {
      counts[await run()]++;
      assert.ok(counts.refused + counts.none < RUNS * 4, `${name}: refused ${counts.refused} times, nothing to do ${counts.none} times, written ${counts.ok}`);
    }
    said.push(`${name} ${counts.ok} (refused ${counts.refused}, ${((Date.now() - begun) / 1000).toFixed(1)} s)`);
  }
} finally {
  docs.close();
  await runtime.close();
}
console.log(`Checked the structure changes on random files (seed ${SEED}, ${((Date.now() - started) / 1000).toFixed(0)} s): each written as the change makes it, every untouched cell's bytes as they were, 撤销 and 重做 byte for byte, a refusal writing nothing: ${said.join("; ")}.`);
