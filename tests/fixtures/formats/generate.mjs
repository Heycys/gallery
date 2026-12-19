// Usage: node tests/fixtures/formats/generate.mjs <kind> [--mb 2 | --bytes N | --items N | --rows N --columns N | --lines N] --out <file>
//        node tests/fixtures/formats/generate.mjs --list
//
// The big files of the formats corpus (MF-0 of the multi-format work): made by this script when a probe or a
// test wants them, never kept in git (tests/fixtures/formats/README.md). Every kind is deterministic (a seeded generator: the same
// arguments, the same bytes) and written in 4 MB pieces, so that a gigabyte is no memory. Kinds:
//   json         an array of records, `--mb` megabytes ("a 2 MB and a 10 MB JSON": the editing tier's and the restricted tier's edges)
//   json-items   a root array of `--items` small values (100,000: the root MF-7's tree pages)
//   jsonl        lines like a service's log, ~230 bytes each, a request id past 2^53 on each, a bad line and a key written twice in
//                the first screen (the shape tests/unit/folder-data-large.mjs has made since P7)
//   log          log lines, `--mb` megabytes; `--long-line <bytes>` puts one line of that many bytes in the middle of it
//   txt          prose of Chinese and Latin text, `--mb` megabytes
//   yaml         a list of records in block style, `--mb` megabytes
//   csv          `--rows` rows of `--columns` columns (a header of them first)
//   md           a Markdown document of `--bytes` bytes (headings, paragraphs, lists, a table, code, quotes, links)
// The functions are exported for the probe (tests/probes/formats-baseline.mjs) and the tests.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MB = 1024 * 1024;

/** A seeded generator of numbers in [0, 1) (the same in every run and on every machine). */
export function rngOf(seed = 1) {
  let state = (seed >>> 0) || 1;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

const CITIES = ["上海", "北京", "广州", "Shenzhen", "Hangzhou"];
const LEVELS = ["info", "warn", "error", "debug"];
const WORDS = "alpha beta gamma delta 文档 本地 文件夹 笔记 项目 计划 search index markdown gallery 周报 会议 总结 设计 测试 发布 the of and 的 了 是".split(" ");
const words = (random, count) => Array.from({ length: count }, () => WORDS[Math.floor(random() * WORDS.length)]).join(" ");

/** The records of the json and yaml kinds: record `at`. */
export const record = (at) => ({
  id: at,
  name: `用户 ${at}`,
  email: `user${at}@example.com`,
  score: ((at * 37) % 1000) / 10,
  active: at % 3 === 0,
  tags: [`a${at % 7}`, `b${at % 11}`],
  address: { city: CITIES[at % CITIES.length], zip: String(100000 + (at % 899999)) },
  note: at % 5 === 0 ? null : `第 ${at} 条记录的备注，带 "引号" 和 反斜杠 ${String.fromCharCode(92)} 与 emoji 😀`,
});

/** One line of the jsonl kind (a request id past 2^53 on it): line `at`. */
export const jsonlLine = (at) => `{"ts":"2026-12-06T08:${String(Math.floor(at / 60) % 60).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}.000Z","level":"${LEVELS[at % 4]}","msg":"处理请求 ${at}","path":"/api/orders/${at % 977}","ms":${(at * 37) % 900},"request_id":${9007199254740993n + BigInt(at)},"user":{"id":${at % 5000},"city":"上海"}}`;

/** One line of the log kind: line `at`. */
export const logLine = (at) => `2026-12-10T${String(Math.floor(at / 3600) % 24).padStart(2, "0")}:${String(Math.floor(at / 60) % 60).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}.${String((at * 7) % 1000).padStart(3, "0")}Z ${["INFO ", "WARN ", "ERROR", "DEBUG"][at % 4]} [worker-${at % 8}] handled request id=${at} path=/api/orders/${at % 977} took=${(at * 37) % 900}ms 处理完成`;

// Pieces of bytes written to `file` as `next()` makes them (null: the end), 4 MB at most in memory at a time.
async function writeParts(file, next) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const handle = await fs.open(file, "w");
  let size = 0;
  try {
    for (;;) {
      const part = next();
      if (part === null || part === undefined) break;
      const bytes = typeof part === "string" ? Buffer.from(part) : part;
      let at = 0;
      while (at < bytes.length) at += (await handle.write(bytes, at, bytes.length - at)).bytesWritten;
      size += bytes.length;
    }
  } finally {
    await handle.close();
  }
  return size;
}

// A piece of about 1 MB made of `lines` calls of `line(index)` joined (and, when it is not the first, led) by `join`.
function lineParts(line, { join = "\n", lead = "", tail = "", first = 0, until = Infinity, piece = 20000 } = {}) {
  let index = first;
  let started = false;
  return () => {
    if (index >= until) return null;
    const lines = [];
    for (let count = 0; count < piece && index < until; count++) lines.push(line(index++));
    const text = (started ? join : lead) + lines.join(join);
    started = true;
    return text + (index >= until ? tail : "");
  };
}

/**
 * A JSON array of records of `bytes` bytes at least (`bytes` of them: the last record that crosses it ends the array), written
 * to `file`; the size written.
 */
export async function writeJson(file, { bytes = 2 * MB } = {}) {
  let written = 0;
  let index = 0;
  let closed = false;
  return writeParts(file, () => {
    if (closed) return null;
    const lines = [];
    for (let count = 0; count < 2000; count++) {
      const line = `  ${JSON.stringify(record(index++))}`;
      lines.push(line);
      written += Buffer.byteLength(line) + 2;
      if (written >= bytes) break;
    }
    let text = (index <= lines.length ? "[\n" : ",\n") + lines.join(",\n");
    if (written >= bytes) {
      text += "\n]\n";
      closed = true;
    }
    return text;
  });
}

/** A JSON array of `items` small values (numbers, short strings, now and then a small array), written to `file`. */
export async function writeJsonItems(file, { items = 100000 } = {}) {
  return writeParts(file, lineParts((at) => (at % 10 === 0 ? `["k${at}",${at}]` : at % 3 === 0 ? `"item ${at}"` : String(at)), { join: ",", lead: "[", tail: "]\n", until: items }));
}

/**
 * A JSONL file of `bytes` bytes: the first 2000 lines are the first screen (a bad line as line 6, a key written twice as line 7,
 * a number past 2^53 on every one), then blocks of 20,000 lines repeated until the size is reached.
 */
export async function writeJsonl(file, { bytes = 100 * MB } = {}) {
  const first = Array.from({ length: 2000 }, (_, at) => (at === 5 ? "{bad json, 原样显示" : at === 6 ? '{"k":1,"k":2,"big":12345678901234567890}' : jsonlLine(at))).join("\n") + "\n";
  const block = Buffer.from(Array.from({ length: 20000 }, (_, at) => jsonlLine(at + 2000)).join("\n") + "\n");
  let written = 0;
  return writeParts(file, () => {
    if (written >= bytes) return null;
    const part = written === 0 ? Buffer.from(first) : block;
    written += part.length;
    return part;
  });
}

/** A log of `bytes` bytes at least; `longLine` (bytes): one line of that length (with an emoji across the 10,000th character) in the middle. */
export async function writeLog(file, { bytes = 2 * MB, longLine = 0 } = {}) {
  const long = longLine ? longLineOf(longLine) : null;
  let written = 0;
  let index = 0;
  let placed = !long;
  return writeParts(file, () => {
    if (written >= bytes) return null;
    const lines = [];
    for (let count = 0; count < 5000 && written < bytes; count++) {
      const line = !placed && written >= (bytes - longLine) / 2 ? ((placed = true), long) : logLine(index++);
      lines.push(line);
      written += Buffer.byteLength(line) + 1;
    }
    return lines.join("\n") + "\n";
  });
}

/** One long line of `bytes` bytes (ASCII but for an emoji whose two UTF-16 halves are the 10,000th and the 10,001st units). */
export function longLineOf(bytes) {
  const random = rngOf(11);
  const head = `2026-12-10T08:00:00.000Z INFO [worker-1] dumped state `;
  const unit = "0123456789abcdefghijklmnopqrstuvwxyz";
  const out = [head];
  let length = head.length;
  while (length < 9999) {
    out.push(unit[Math.floor(random() * unit.length)]);
    length++;
  }
  out.push("😀"); // units 9999 and 10000 (zero-based): a cut at 10,000 units splits the pair
  length += 2;
  const rest = Math.max(0, bytes - Buffer.byteLength(out.join("")));
  out.push(Array.from({ length: rest }, () => unit[Math.floor(random() * unit.length)]).join(""));
  return out.join("");
}

/** Prose of `bytes` bytes at least: paragraphs of Chinese and Latin words. */
export async function writeText(file, { bytes = 2 * MB } = {}) {
  const random = rngOf(5);
  let written = 0;
  return writeParts(file, () => {
    if (written >= bytes) return null;
    const paragraphs = [];
    for (let count = 0; count < 400; count++) paragraphs.push(`${words(random, 30 + Math.floor(random() * 50))}。`);
    const text = paragraphs.join("\n\n") + "\n\n";
    written += Buffer.byteLength(text);
    return text;
  });
}

/** A YAML list of records in block style, `bytes` bytes at least. */
export async function writeYaml(file, { bytes = 2 * MB } = {}) {
  let written = 0;
  let index = 0;
  return writeParts(file, () => {
    if (written >= bytes) return null;
    const out = [];
    for (let count = 0; count < 1000; count++) {
      const each = record(index++);
      out.push(`- id: ${each.id}`, `  name: "${each.name}"`, `  email: ${each.email}`, `  score: ${each.score}`, `  active: ${each.active}`, "  tags:", ...each.tags.map((tag) => `    - ${tag}`), "  address:", `    city: ${each.address.city}`, `    zip: "${each.address.zip}"`, `  note: ${each.note === null ? "null" : JSON.stringify(each.note)}`);
    }
    const text = (written === 0 ? "# generated by tests/fixtures/formats/generate.mjs\n" : "") + out.join("\n") + "\n";
    written += Buffer.byteLength(text);
    return text;
  });
}

/** A CSV of `rows` rows and `columns` columns (a header first, `c1`…): cells of numbers and short words, a quoted one now and then. */
export async function writeCsv(file, { rows = 1000, columns = 10 } = {}) {
  const random = rngOf(3);
  const header = Array.from({ length: columns }, (_, at) => `列${at + 1}`).join(",");
  const cell = (row, column) => (column % 7 === 3 ? `"${words(random, 2)}, 带逗号"` : column % 5 === 0 ? String(row * 31 + column) : words(random, 1));
  return writeParts(file, lineParts((at) => (at === 0 ? header : Array.from({ length: columns }, (_, column) => cell(at, column + 1)).join(",")), { join: "\r\n", tail: "\r\n", until: rows + 1, piece: 500 }));
}

/** A Markdown document of `bytes` bytes (within about 2 KB) as a string: sections of a heading, paragraphs, lists, a table, a code fence, a quote and links. */
export function markdownOfSize(bytes = 100 * 1024) {
  const random = rngOf(9);
  const out = ["# 一份长的 Markdown 文档", "", "这是为了量首屏而生成的文档：标题、段落、列表、表格、代码和引用都有，中英文混排。", ""];
  let size = out.join("\n").length;
  for (let section = 1; size < bytes; section++) {
    const parts = [
      `## 第 ${section} 节 ${words(random, 2)}`, "",
      `${words(random, 60)}。**${words(random, 2)}** 和 *${words(random, 2)}*，还有 \`code${section}\` 与 [链接 ${section}](https://example.com/${section})。`, "",
      `${words(random, 80)}。`, "",
      `- ${words(random, 6)}`, `- ${words(random, 6)}`, `  - ${words(random, 4)}`, `- [ ] ${words(random, 4)}`, `- [x] ${words(random, 4)}`, "",
      `1. ${words(random, 5)}`, `2. ${words(random, 5)}`, "",
      "| 列 A | 列 B | 列 C |", "| --- | --- | --- |", `| ${words(random, 1)} | ${words(random, 2)} | ${section * 7} |`, `| ${words(random, 1)} | ${words(random, 2)} | ${section * 11} |`, "",
      "```js", `const section = ${section};`, `console.log("第 ${section} 节", section);`, "```", "",
      `> ${words(random, 12)}`, "",
    ];
    const text = parts.join("\n");
    out.push(text);
    size += text.length + 1;
  }
  return out.join("\n") + "\n";
}

/**
 * Markdown of dense tables, about `bytes` bytes (UTF-8, cut at a table): a one-line paragraph, then a table of 4 columns
 * (a name, words, a number, a state) and 12 rows, again and again. The Markdown re-measure's "table" sample
 * (the re-measure of 2026-12-12: the same generator and seed, the same bytes): at
 * 1048576 bytes, 1,463 tables of 77,540 cells (tests/probes/md-page-trace.mjs --kind table, md-table-equivalence.mjs).
 */
export function denseTablesOfSize(bytes) {
  let state = 22 >>> 0; // mulberry32, as the re-measure's (not rngOf's)
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const latin = () => ["alpha", "beta", "gamma", "delta", "search", "index", "markdown", "gallery"][Math.floor(random() * 8)];
  const out = ["# 密表\n"];
  let size = Buffer.byteLength(out[0]) + 1;
  for (let at = 1; size < bytes; at++) {
    const rows = ["| 名称 | 说明 | 数量 | 状态 |", "| --- | --- | ---: | --- |"];
    for (let r = 0; r < 12; r++) rows.push(`| ${latin()} ${r} | ${words(random, 3)} | ${at * 13 + r} | ${["完成", "进行中", "todo", "blocked"][r % 4]} |`);
    const text = [`${latin()} 表 ${at}：${words(random, 4)}。`, "", ...rows, ""].join("\n");
    out.push(text);
    size += Buffer.byteLength(text) + 1;
  }
  return out.join("\n") + "\n";
}

/** The kinds above, each `(file, options) => Promise<size>` (md written whole). */
export const KINDS = Object.freeze({
  json: (file, { bytes }) => writeJson(file, { bytes }),
  "json-items": (file, { items }) => writeJsonItems(file, { items }),
  jsonl: (file, { bytes }) => writeJsonl(file, { bytes }),
  log: (file, { bytes, longLine }) => writeLog(file, { bytes, longLine }),
  txt: (file, { bytes }) => writeText(file, { bytes }),
  yaml: (file, { bytes }) => writeYaml(file, { bytes }),
  csv: (file, { rows, columns }) => writeCsv(file, { rows, columns }),
  md: async (file, { bytes }) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const text = markdownOfSize(bytes);
    await fs.writeFile(file, text);
    return Buffer.byteLength(text);
  },
});

/** The files this script can make by name (what README.md says of them): name -> [kind, options]. */
export const NAMED = Object.freeze({
  "json-2mb.json": ["json", { bytes: 2 * MB }],
  "json-10mb.json": ["json", { bytes: 10 * MB }],
  "json-100k-items.json": ["json-items", { items: 100000 }],
  "jsonl-100mb.jsonl": ["jsonl", { bytes: 100 * MB }],
  "log-2mb.log": ["log", { bytes: 2 * MB }],
  "log-10mb.log": ["log", { bytes: 10 * MB }],
  "log-long-line-2mb.log": ["log", { bytes: 2 * MB, longLine: 1024 * 1024 }],
  "txt-2mb.txt": ["txt", { bytes: 2 * MB }],
  "txt-10mb.txt": ["txt", { bytes: 10 * MB }],
  "yaml-2mb.yaml": ["yaml", { bytes: 2 * MB }],
  "yaml-10mb.yaml": ["yaml", { bytes: 10 * MB }],
  "csv-500-columns.csv": ["csv", { rows: 200, columns: 500 }],
  "md-100kb.md": ["md", { bytes: 100 * 1024 }],
});

/** Makes the named file (a key of NAMED) in `directory`; the path and the size. */
export async function makeNamed(name, directory) {
  const entry = NAMED[name];
  if (!entry) throw new Error(`no generated file named ${name}: ${Object.keys(NAMED).join(", ")}`);
  const file = path.join(directory, name);
  return { file, size: await KINDS[entry[0]](file, entry[1]) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name, fallback) => {
    const at = args.indexOf(name);
    return at === -1 ? fallback : args[at + 1];
  };
  if (args.includes("--list") || args.length === 0) {
    console.log(`kinds: ${Object.keys(KINDS).join(", ")}\nnamed files (--named <name> --out <directory>):\n${Object.entries(NAMED).map(([name, [kind, options]]) => `  ${name}  ${kind} ${JSON.stringify(options)}`).join("\n")}`);
  } else if (flag("--named", null)) {
    const made = await makeNamed(flag("--named", ""), path.resolve(flag("--out", ".")));
    console.log(`${made.file}: ${made.size} bytes`);
  } else {
    const kind = args[0];
    if (!KINDS[kind]) throw new Error(`no kind ${kind}: ${Object.keys(KINDS).join(", ")}`);
    const out = flag("--out", null);
    if (!out) throw new Error("--out <file> says where it goes");
    const bytes = flag("--bytes", null) ? Number(flag("--bytes", 0)) : Number(flag("--mb", 2)) * MB;
    const size = await KINDS[kind](path.resolve(out), { bytes, items: Number(flag("--items", 100000)), rows: Number(flag("--rows", 1000)), columns: Number(flag("--columns", 10)), longLine: Number(flag("--long-line", 0)) });
    console.log(`${path.resolve(out)}: ${size} bytes`);
  }
}
