import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { lineCount, lineOf, lineStarts, unitAtLine } from "../formats/markdown/lines.mjs";
import { TEXT_EDIT_LIMIT } from "../shared/text-tiers.mjs";
import { UsageError } from "./arguments.mjs";

// gallery open <file> --line N[-M] | --heading "<words>" | --block <id> (./usage.mjs, docs/folders.md "The commands"): the file opened where the Agent says, so that "look at line 120" and "look at that section" take the
// reader there. Where a file's place is, by its format:
//   a Markdown file, a Gallery document (the blocks): --line the block that holds the line, --heading the block of the heading, --block
//     that block: the address names the block (#…/<block id>), which the workbench scrolls to as it does for a block's link. The blocks
//     by their lines are the server's (POST …/__gallery/folder/source-lines, the table the source view keeps its place by); where it
//     has none (a file past 2 MB, not UTF-8, too costly to read: the page is the file's text) the line is the address's (?line=),
//     --heading found by the headings the text's lines make (src/formats/markdown/outline-lines.mjs);
//   a plain page, a CSV, a JSONL (no blocks, no headings): --line opens its source or raw view at the line (?view=source|raw&line=);
//   code, a .txt, a JSON, a YAML (a text page): --line is the address's (?line=), the page shows the lines at the top and selects them.
// The address's ?line= is the workbench's (src/workbench/app/state/revealLine.ts); a file's lines are CommonMark's (an LF, CR or CRLF each
// ends one), as the editor and `gallery status` number them. The file's version (the first 16 hex of the hash of its bytes, gallery
// history's names it by their first 8) goes with every place: what `gallery status` says the reader's selection is of.

/** The options that name a place (each takes a value). */
export const PLACE_VALUES = ["--line", "--heading", "--block"];

const RANGE = /^(\d{1,9})(?:-(\d{1,9}))?$/;
const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** `word` (40, 40-45) as { line, endLine } (from 1, the end not before the start), or null. */
export function parseRange(word) {
  const found = RANGE.exec(String(word ?? "").trim());
  if (!found) return null;
  const [line, endLine] = [Number(found[1]), found[2] === undefined ? Number(found[1]) : Number(found[2])];
  return line >= 1 && endLine >= line ? { line, endLine } : null;
}

/**
 * The place the command line asks for (`values`: commandArguments' Map): { by: "line", line, endLine } | { by: "heading", words } |
 * { by: "block", id }, or null for none. One place at most: a mistake of the command line is a UsageError (exit 2).
 */
export function placeAsked(values) {
  const [line, heading, block] = PLACE_VALUES.map((name) => values.get(name));
  if ([line, heading, block].filter((each) => each !== undefined).length > 1) throw new UsageError("--line, --heading and --block each name a place: give one.");
  if (line !== undefined) {
    const range = parseRange(line);
    if (!range) throw new UsageError(`--line takes a line (40) or lines (40-45), counted from 1: ${line}`);
    return { by: "line", ...range };
  }
  if (heading !== undefined) {
    const words = heading.replace(/\s+/g, " ").trim();
    if (!words) throw new UsageError("--heading takes the heading's words.");
    return { by: "heading", words };
  }
  if (block !== undefined) {
    if (!BLOCK_ID.test(block)) throw new UsageError(`--block takes a block's id (gallery read <file> --map lists them): ${block}`);
    return { by: "block", id: block };
  }
  return null;
}

/** The version of a file read as `read` (./markdown-docs.mjs readMarkdown's): the first 16 hex of its bytes' hash, null where it was not read. */
export const versionOfRead = (read) => (read?.bytes ? createHash("sha256").update(read.bytes).digest("hex").slice(0, 16) : null);
/** The version of the file at `file` now (a file past 64 MB is not read: null), or null where it is not there. */
export async function versionOfFile(file) {
  try {
    if ((await fs.stat(file)).size > 64_000_000) return null;
    return createHash("sha256").update(await fs.readFile(file)).digest("hex").slice(0, 16);
  } catch {
    return null;
  }
}
/** A version as the commands say it in a line (gallery history's names: the first 8). */
export const versionSaid = (version) => (version ? version.slice(0, 8) : null);

/** `file`'s version and its text as the commands read it (a file past 20 MB is not read: { stat, skipped }), or null where it is not there. */
export async function readForPlace(file) {
  const { readMarkdown } = await import("./markdown-docs.mjs");
  return readMarkdown(file, { limit: TEXT_EDIT_LIMIT, large: TEXT_EDIT_LIMIT });
}

// What a format has by way of a place: the files whose pages are made of blocks, the ones that show a text of lines (code among them),
// and the ones whose lines are in another view of them (a plain page's source, a data file's raw lines).
const OF_BLOCKS = new Set(["markdown", "gallery-html"]);
const OF_LINES = new Set(["text", "json", "yaml", "latex", "code"]);
const OF_VIEW = { "web-html": "source", csv: "raw", jsonl: "raw" };
const KIND = { "web-html": "普通网页", csv: "CSV 表格", jsonl: "JSONL 记录", markdown: "Markdown", "gallery-html": "Gallery 文档", text: "文本文件", json: "JSON 文件", yaml: "YAML 文件", latex: "LaTeX 源文件", code: "代码文件" };

const spanSaid = ({ line, endLine }) => (endLine > line ? `第 ${line}-${endLine} 行` : `第 ${line} 行`);

/** The headings of a file's text as { line, level, text }: a Markdown's by its lines, a Gallery document's by its elements. */
async function headingsOf(format, read) {
  if (format === "markdown") return (await import("../formats/markdown/outline-lines.mjs")).outlineOf(read.md).headings;
  const starts = lineStarts(read.md);
  return (await import("../formats/gallery-html/blocks.mjs")).galleryHeadings(read.md).map((heading) => ({ line: lineOf(starts, heading.start), level: heading.level, text: heading.text }));
}

/** The one heading `words` names among `headings` (exactly, else by the words in them, any case): { heading } or { refused }. */
export function headingNamed(headings, words, called) {
  const same = (text) => text.replace(/\s+/g, " ").trim();
  const exact = headings.filter((each) => same(each.text) === words);
  const near = exact.length ? exact : headings.filter((each) => same(each.text).toLowerCase().includes(words.toLowerCase()));
  if (near.length > 1) return { refused: `有 ${near.length} 个标题含「${words}」：${near.map((each) => `第 ${each.line} 行「${each.text}」`).join("；")}。用 --line 指定那一行，或把标题的字写全。` };
  if (!near.length) return { refused: `没有标题含「${words}」（gallery read ${called} --outline 列出标题）。` };
  return { heading: near[0] };
}

/**
 * The place `asked` (placeAsked's) of the file `doc` ({ format, name }: the server's record of it) whose text was read as `read`,
 * found for the address to give the reader:
 *   { place: { block } | { line, endLine, face? }, said: [what the command prints], found: { by, line, endLine, block, heading? } }
 * or { refused } (what to say after 问题：; exit 1). `blocks()` asks the server for the file's blocks by their lines
 * ([{ id, startLine, endLine }] | null), `called` is how a command names the file.
 */
export async function locatePlace({ asked, doc, read, blocks, called }) {
  const format = doc.format ?? null;
  const kind = KIND[format] ?? "这种文件";
  const text = read && !read.skipped ? read.md : null;
  const total = text === null ? null : lineCount(text);
  if (asked.by === "block") {
    if (!OF_BLOCKS.has(format)) return { refused: `${doc.name} 是${kind}，没有块（--block 只给 Gallery 文档和 Markdown）：${OF_LINES.has(format) || OF_VIEW[format] ? "按行定位用 --line。" : "它没有可定位的地方。"}` };
    const table = await blocks();
    if (!table) return { refused: `${doc.name} 在页面上是它的原文（文件太大、太费或不是 UTF-8），没有块：用 --line。` };
    const unit = table.find((each) => each.id === asked.id);
    if (!unit) return { refused: `${doc.name} 没有块 ${asked.id}（gallery read ${called} --map 列出每块的 id）。` };
    return { place: { block: unit.id }, said: [`定位：块 ${unit.id}（${spanSaid({ line: unit.startLine, endLine: unit.endLine })}）`], found: { by: "block", line: unit.startLine, endLine: unit.endLine, block: unit.id } };
  }
  if (asked.by === "heading") {
    if (!OF_BLOCKS.has(format) || text === null) return { refused: `${doc.name} 是${kind}，没有标题可找（--heading 只给 Gallery 文档和 Markdown）：${OF_LINES.has(format) || OF_VIEW[format] ? "按行定位用 --line。" : "它没有可定位的地方。"}` };
    const named = headingNamed(await headingsOf(format, read), asked.words, called);
    if (named.refused) return { refused: named.refused };
    const where = await atLine({ format, line: named.heading.line, endLine: named.heading.line, blocks, total });
    const title = `标题「${named.heading.text}」`;
    // The document's own title (no block of its own, before the first block): the page opens at its top as it is.
    if (where.exact === false && where.before) return { place: { line: named.heading.line, endLine: named.heading.line, top: true }, said: [`定位：${title}（第 ${named.heading.line} 行）是文档的大标题：页面一打开就在它那里`], found: { by: "heading", line: named.heading.line, endLine: named.heading.line, block: null, heading: named.heading.text } };
    return { place: where.place, said: [`定位：${title}（第 ${named.heading.line} 行）${where.block ? `在块 ${where.block}` : ""}`], found: { by: "heading", line: named.heading.line, endLine: named.heading.line, block: where.block ?? null, heading: named.heading.text } };
  }
  // A line, or lines.
  if (!OF_BLOCKS.has(format) && !OF_LINES.has(format) && !OF_VIEW[format]) return { refused: `${doc.name} 是${kind}，没有行可定位。` };
  if (total !== null && asked.line > total) return { refused: `${doc.name} 只有 ${total} 行，没有第 ${asked.line} 行。` };
  const endLine = total !== null ? Math.min(asked.endLine, total) : asked.endLine;
  const clamped = endLine < asked.endLine ? [`提示：${doc.name} 只有 ${total} 行，定位到最后一行为止。`] : [];
  const span = { line: asked.line, endLine };
  const where = await atLine({ format, ...span, blocks, total });
  const found = { by: "line", ...span, block: where.block ?? null };
  if (where.block) {
    const first = where.unit;
    const last = endLine > asked.line ? where.last : null;
    const inside = where.exact === false ? "（这一行是空行，或在 front matter 里，落在后面的第一块）" : "";
    return { place: where.place, said: [`定位：${spanSaid(span)}在块 ${where.block}（${spanSaid({ line: first.startLine, endLine: first.endLine })}）${last && last.id !== first.id ? `，到块 ${last.id} 止；地址打开在第一块` : ""}${inside}`, ...clamped], found: { ...found, endBlock: last?.id ?? where.block } };
  }
  if (OF_VIEW[format]) return { place: { ...span, face: OF_VIEW[format] }, said: [`定位：${spanSaid(span)}（${kind}的${OF_VIEW[format] === "source" ? "源码" : "原文"}视图：表格或网页上没有行，打开在它的${OF_VIEW[format] === "source" ? "源码" : "原文"}里）`, ...clamped], found };
  return { place: { ...span }, said: [`定位：${spanSaid(span)}（页面把它放在窗口顶上并选中）`, ...clamped], found };
}

// Where lines `line` to `endLine` land for a file of `format`: a file of blocks whose server has the table, the block (and the last
// one) with the place that names it; any other, the lines themselves. `before`: the line is before the first block.
async function atLine({ format, line, endLine, blocks }) {
  if (!OF_BLOCKS.has(format)) return { place: { line, endLine } };
  const table = await blocks();
  if (!table?.length) return { place: { line, endLine } };
  const first = unitAtLine(table, line);
  if (!first) return { place: { line, endLine } };
  const last = endLine > line ? unitAtLine(table, endLine) : null;
  return { place: { block: first.unit.id }, block: first.unit.id, unit: first.unit, last: last?.unit ?? null, exact: first.exact, before: first.unit.startLine > line && first.unit === table[0] };
}
