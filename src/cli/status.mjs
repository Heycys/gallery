import path from "node:path";
import { formatOf } from "../formats/registry.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { quoteSheet } from "../editor/page/sheet-view/map.mjs";
import { commandArguments, UsageError } from "./arguments.mjs";

// gallery status [--json] (./usage.mjs): what the reader has open in the browser, from the running server (the workbench's
// tabs report to it: shared/presence.mjs, src/workbench/presence.mjs, src/workbench/app/session/presence.ts). Reads only:
// it never starts a server and never makes a workspace. With no server it says so (exit 0): nothing is open.
// A local folder's Markdown document open (~fp-<id>/doc-<eight>) has its selection and caret said by its .md's lines
// (markdownPlaces, docs/folders.md "The commands"): the blocks its page names found in the file's view.
// A text page open (code, a .txt, a JSON, a CSV's raw lines, a Markdown's source: A9, editor/page/text-view/place.mjs) tells its lines
// itself, no block to look for: its selection `src/a.ts:12:3 到 15:9`, its caret `src/a.ts:40:7` (textPlaces), with the version of the file
// the page's text is of, and whether the file is that version still (entry.fileVersion: a line may have moved when it is not).
// An Excel workbook's page (X5) tells the cells selected, `销售!B2:C5` (the sheet's name, the range as Excel writes it: entry.selection.cells),
// the first words of them and how many, and whether what the reader changed is saved; no version of the file.

const seconds = (value) => (value < 5 ? "刚刚" : value < 60 ? `${value} 秒前` : value < 3600 ? `${Math.round(value / 60)} 分钟前` : `${Math.round(value / 3600)} 小时前`);
const SAVED = {
  saved: "已保存",
  pending: "有修改还没保存",
  conflict: (entry) => `有冲突（${entry.conflicts} 处）没处理`,
  offline: "没连上 Gallery 的服务，修改暂存在浏览器里",
};
const saved = (entry) => (typeof SAVED[entry.save] === "function" ? SAVED[entry.save](entry) : SAVED[entry.save] ?? entry.save);
const quoted = (text) => `「${text}」`;
// A split window's pane (entry.pane, shared/presence.mjs): the one beside the pane the reader works in (aside) says so; the one they
// are in says which side it is.
const SIDE = { left: "左侧", right: "右侧" };
const sideOf = (entry) => (SIDE[entry.pane] ? `（分屏的${SIDE[entry.pane]}）` : "");
const viewing = (entry) => {
  if (entry.aside) {
    const side = SIDE[entry.pane] ? `（${SIDE[entry.pane]}）` : "";
    return entry.visible ? `分屏的另一侧显示着${side}` : `分屏的另一侧${side}，窗口太窄或标签页在后台，没显示出来`;
  }
  return (entry.visible && entry.focused ? "正在看" : entry.visible ? "标签页显示着，窗口没有焦点" : "标签页在后台") + sideOf(entry);
};

/** What the problem with an entry is, in the words the command prints after `问题：`, or null when it is saved. */
export function problemOf(entry) {
  const name = entry.kind === "page" ? `自定义页 ${entry.slug}` : entry.slug;
  if (entry.save === "conflict") return `${name} 有 ${entry.conflicts} 处冲突，用户还没处理：先让用户在页面上处理，再改文件，否则他那边会再弹冲突。`;
  if (entry.save === "pending") return `${name} 有修改还没保存：先让用户处理（等页面显示已保存），再改文件，否则他那边会弹冲突。`;
  if (entry.save === "offline") return `${name} 的修改暂存在浏览器里，没连上 Gallery 的服务：先让用户处理，再改文件。`;
  return null;
}

// A local folder's Markdown document's places (entry.markdown, markdownPlaces'): wiki/a.md:12-15、20, and blocks
// not in the file yet.
const placesSaid = (markdown, ranges) => ranges.map((range, index) => (index === 0 ? placeSaid(markdown.path, range) : range.endLine > range.line ? `${range.line}-${range.endLine}` : String(range.line))).join("、");
const placeSaid = (relative, { line, endLine }) => `${relative}:${line}${endLine > line ? `-${endLine}` : ""}`;
const missingSaid = (markdown) => (markdown.missing.length ? `；块 ${markdown.missing.join("、")} 还不在文件里（页面上的修改还没保存）` : "");

// A text page's place (its selection's `lines`, its caret's line and column) as the file's: src/a.ts:12:3 到 15:9, src/a.ts:12:3 到 9 (one line), src/a.ts:40:7.
const fileOf = ({ file }) => {
  const shown = path.relative(process.cwd(), file) || file;
  return (shown.startsWith("..") || path.isAbsolute(shown) ? file : shown).split(path.sep).join("/");
};
export const textSelectionSaid = (entry) => {
  const { line, column, endLine, endColumn } = entry.selection.lines;
  const where = fileOf(entry);
  return endLine > line ? `${where}:${line}:${column} 到 ${endLine}:${endColumn}` : `${where}:${line}:${column} 到 ${endColumn}`;
};
export const textCaretSaid = (entry) => `${fileOf(entry)}:${entry.caret.line}:${entry.caret.column ?? 1}`;
// A workbook's selection as an address says it (gallery open --cell takes it back): 销售!B2:C5, 'Q1 report'!B2.
export const cellsSaid = ({ sheet, range }) => `${quoteSheet(sheet)}!${range}`;
const isCellsPlace = (entry) => Boolean(entry.selection?.cells);
const isTextPlace = (entry) => Boolean(entry.selection?.lines || (!entry.selection && entry.caret?.line));
// The version the place is of (the page's text), said against the file's now: the lines may have moved when they differ.
const placeVersionOf = (entry) => entry.selection?.version ?? entry.caret?.version ?? null;
const versionLine = (entry) => {
  const seen = placeVersionOf(entry);
  if (!seen && !entry.fileVersion) return null;
  const [then, now] = [seen?.slice(0, 8), entry.fileVersion?.slice(0, 8)];
  if (!then) return `   版本：文件现在是 ${now}`;
  if (!now) return `   版本：这是文件 ${then} 那一版的行号`;
  return then === now ? `   版本：${now}（文件还是页面上这一版，行号可以直接用）` : `   版本：这是文件 ${then} 那一版的行号，文件现在是 ${now}：它在那之后改过，行号可能挪了，先 gallery read 看一遍再改`;
};

/** The lines that say one open entry. */
function entryLines(entry, at, last) {
  const head = `${at + 1}. ${entry.kind === "page" ? "@" : ""}${entry.slug}（${entry.title || "未命名"}）${entry.kind === "page" ? "  自定义页" : ""}${last ? "  最近用的" : ""}`;
  const lines = [head, `   ${viewing(entry)}，${seconds(entry.idle)}有操作`];
  if (entry.file) lines.push(`   文件：${entry.file}`);
  // An Excel workbook's page (X5): the cells selected, by their sheet and range.
  if (isCellsPlace(entry)) {
    const many = entry.selection.length > 1 ? `，共 ${entry.selection.length.toLocaleString("en-US")} 格` : "";
    lines.push(`   选中：${entry.selection.text ? `${quoted(entry.selection.text)}${entry.selection.truncated ? "…" : ""}` : "（空格）"}（${cellsSaid(entry.selection.cells)}${many}）`);
    lines.push(`   保存：${saved(entry)}`);
    return lines;
  }
  // A text page: what is selected, or the caret, by the file's lines, the page's own (A9: ./locate.mjs, place.mjs).
  if (isTextPlace(entry)) {
    if (entry.selection) lines.push(`   选中：${quoted(entry.selection.text)}${entry.selection.truncated ? "…" : ""}（${textSelectionSaid(entry)}，行:列，结尾的列在最后一个字后面）`);
    else lines.push(`   光标在 ${textCaretSaid(entry)}${entry.caret.text ? `：${quoted(entry.caret.text)}` : "（空行）"}`);
    const version = versionLine(entry);
    if (version) lines.push(version);
    lines.push(`   保存：${saved(entry)}`);
    if (entry.notes) lines.push(`   批注：${entry.notes} 条`);
    return lines;
  }
  // A local folder's Markdown document: what is selected, or the caret, by the file's lines (markdownPlaces).
  const markdown = entry.markdown;
  if (markdown && entry.selection) {
    const where = markdown.selection?.length ? `（${placesSaid(markdown, markdown.selection)}${missingSaid(markdown)}）` : markdown.missing.length ? `（块 ${markdown.missing.join("、")} 还不在文件里：页面上的修改还没保存）` : "";
    lines.push(`   选中：${quoted(entry.selection.text)}${entry.selection.truncated ? "…" : ""}${where}`);
    for (const { line, text } of markdown.excerpt) lines.push(`     ${String(line).padStart(String(markdown.excerpt.at(-1).line).length)} │ ${text}`);
    lines.push(`   保存：${saved(entry)}`);
    if (entry.notes) lines.push(`   批注：${entry.notes} 条`);
    return lines;
  }
  if (markdown && entry.caret) {
    lines.push(`   光标在${markdown.caret ? ` ${placeSaid(markdown.path, markdown.caret)}` : markdown.missing.length ? `块 ${markdown.missing[0]}（还不在文件里：页面上的修改还没保存）` : "大标题或一个文件里没有的地方"}${entry.caret.text ? `：${quoted(entry.caret.text)}` : "（空的）"}`);
    for (const { line, text } of markdown.excerpt) lines.push(`     ${String(line).padStart(String(markdown.excerpt.at(-1).line).length)} │ ${text}`);
    lines.push(`   保存：${saved(entry)}`);
    if (entry.notes) lines.push(`   批注：${entry.notes} 条`);
    return lines;
  }
  if (entry.selection) {
    const blocks = entry.selection.blocks.length ? `（块 ${entry.selection.blocks.join("、")}${entry.selection.kind === "blocks" ? "，整块选中" : ""}）` : "";
    lines.push(`   选中：${quoted(entry.selection.text)}${entry.selection.truncated ? "…" : ""}${blocks}`);
  } else if (entry.caret) {
    lines.push(`   光标在${entry.caret.block ? `块 ${entry.caret.block}` : "一个文件里还没有 id 的块"}${entry.caret.text ? `：${quoted(entry.caret.text)}` : "（空的）"}`);
  }
  lines.push(`   保存：${saved(entry)}`);
  if (entry.notes) lines.push(`   批注：${entry.notes} 条`);
  return lines;
}

/** What the server says is open, said as the command prints it (an array of lines). */
export function statusLines(answer, port) {
  const open = answer.open ?? [];
  if (open.length === 0) return [`Gallery 在运行（端口 ${port}），浏览器里没有打开的文档。`];
  const lines = [`Gallery 在运行（端口 ${port}），浏览器里开着 ${open.length} 个文档或页面（最近用的在最前）：`];
  open.forEach((entry, at) => lines.push(...entryLines(entry, at, at === 0)));
  for (const entry of open) {
    const problem = problemOf(entry);
    if (problem) lines.push(`问题：${problem}`);
  }
  const first = open[0];
  if (first && isCellsPlace(first) && first.file) {
    const { sheet, range } = first.selection.cells;
    const rows = range.match(/\d+/g);
    lines.push(`提示：用户说「这个格」「这几格」「这里」，指的多半是第一个：选中的格子，在 ${first.file} 的工作表「${sheet}」的 ${range}（gallery read <文件> --sheet ${/\s/.test(sheet) ? `"${sheet}"` : sheet} --rows ${rows[0]}${rows[1] && rows[1] !== rows[0] ? `-${rows[1]}` : ""} 读那几行，行号和 Excel 的一样；改这几格用 gallery cells <文件> --set "表名!B12=值"，用户也能在页面上改）。`);
    return lines;
  }
  if (first && isTextPlace(first) && first.file) {
    lines.push(`提示：用户说「这一段」「这里」「这行」，指的多半是第一个：选中的那几行，没有选中就是光标所在的行，在 ${first.file}${first.selection ? ` 的第 ${first.selection.lines.line}${first.selection.lines.endLine > first.selection.lines.line ? `-${first.selection.lines.endLine}` : ""} 行` : ` 的第 ${first.caret.line} 行`}（gallery read <文件> --lines 12-15 读那几行，行号和这里一样）。`);
    return lines;
  }
  const places = first?.markdown ? (first.selection ? first.markdown.selection : first.markdown.caret ? [first.markdown.caret] : null) : null;
  if (first?.markdown && places?.length && first.file) {
    lines.push(`提示：用户说「这一段」「这里」「这篇」，指的多半是第一个：选中的字所在的块，没有选中就是光标所在的块，在 ${first.file} 的第 ${places.map(({ line, endLine }) => (endLine > line ? `${line}-${endLine}` : line)).join("、")} 行（gallery read 给这篇的每一行编了号）。`);
  } else if (first && !first.markdown && (first.selection || first.caret?.block) && first.file) {
    lines.push(`提示：用户说「这一段」「这里」「这篇」，指的多半是第一个：选中的字所在的块，没有选中就是光标所在的块；在 ${first.file} 里按 data-block-id 找到它。`);
  }
  return lines;
}

/**
 * Where an open entry's selection and caret are in its file, for a local folder's Markdown document (stage P4a,
 * docs/folders.md "The commands"): the blocks the page names found in the .md by its view's map (the shadow ids its page
 * has: ./markdown-docs.mjs markdownView, read only), as the file's lines: { path (in its folder), selection: [{ line,
 * endLine }] (merged where they touch) | null, caret: { line, endLine } | null, missing: [ids the file has not: an edit
 * not saved yet], excerpt: [{ line, text }] (the first two lines with words there, 60 characters each at most) }; null
 * for any other entry, or a file that does not read.
 */
export async function markdownPlaces(entry) {
  if (!/^~fp-[a-z2-7]{26}\/[a-z2-7]{26}$/.test(entry?.slug ?? "") ||!(entry.selection || entry.caret)) return null;
  // A text page (the source view of a Markdown: A9) tells its lines itself; there is no block of it to find in the file; nor has a
  // workbook's page (X5: cells), a file of bytes that is never read as text.
  if (isTextPlace(entry) || isCellsPlace(entry)) return null;
  const docs = await import("./markdown-docs.mjs");
  const doc = await docs.entryDocument(entry.slug);
  const read = doc && (await docs.readMarkdown(doc.file));
  if (!read || read.problem === "encoding") return null;
  const lines = docs.linesOf(read.md);
  // A Gallery document that is one .html (3d): its blocks found in the file by their data-block-id (an element's range, its
  // start tag to its end tag), as its lines. A Markdown document's by its view's map.
  // (The block to line mapping is src/formats/markdown/lines.mjs's, which the source view keeps its place by too.)
  const gallery = doc.format === "gallery-html" || (doc.format !== "markdown" && /\.html?$/i.test(doc.file));
  const units = gallery ? (await import("../formats/gallery-html/blocks.mjs")).galleryBlocks(read.md) : (await docs.markdownView(doc, read.text)).units ?? [];
  const byId = new Map(units.filter((unit) => unit.id).map((unit) => [unit.id, unit]));
  const missing = [];
  const rangeOf = (id) => {
    const unit = byId.get(id);
    if (!unit) missing.push(id);
    return unit ? lines.rangeOf(unit.start, unit.end) : null;
  };
  const selection = entry.selection ? docs.mergedRanges(entry.selection.blocks.map(rangeOf).filter(Boolean)) : null;
  const caret = !entry.selection && entry.caret?.block ? rangeOf(entry.caret.block) : null;
  const first = selection?.[0] ?? caret;
  const excerpt = [];
  for (let line = first?.line ?? 0; first && line <= first.endLine && excerpt.length < 2; line++) {
    const text = lines.text(line);
    if (!text.trim()) continue;
    excerpt.push({ line, text: [...text].length > 60 ? `${[...text].slice(0, 60).join("")}…` : text });
  }
  return { path: doc.relative, selection: entry.selection ? selection : null, caret, missing, excerpt };
}

export async function run(argv) {
  const { positional, options } = commandArguments({ options: ["--json"], argv });
  if (positional.length > 1) throw new UsageError("Name one file at most: gallery status [<file>] says what the reader has open (of that file alone, when named).");
  // 3d: a file named by its path (or a local folder's address): what the reader has open of it alone.
  let only = null;
  if (positional.length === 1) {
    const { fileNamed } = await import("./markdown-docs.mjs");
    only = await fileNamed(positional[0], { bytes: true });
    if (!only) throw new UsageError(`${positional[0]} names no file Gallery shows (a .md, .html, .csv, .jsonl, .txt, .json, .yaml…, or a local folder's address): gallery status [<file>].`);
    if (only.refused) {
      console.error(`问题：${only.refused}`);
      process.exitCode = 1;
      return;
    }
  }
  const json = options.has("--json");
  const server = await findPreviewServer({ answering: true, timeout: 3000 });
  if (!server) {
    if (json) console.log(JSON.stringify({ running: false, open: [] }, null, 2));
    else console.log("Gallery 没在运行，浏览器里没有打开的文档。");
    return;
  }
  let answer = null;
  let problem = null;
  try {
    const response = await fetch(`http://127.0.0.1:${server.port}/__gallery/workspace/status`, { headers: { "X-Gallery-Token": server.token }, signal: AbortSignal.timeout(10000) });
    answer = await response.json().catch(() => null);
    if (!answer?.ok) problem = answer?.reason === "unknown" ? "运行着的 Gallery 还不会报告这个（它是旧版本）：运行 gallery stop，再运行 gallery open --no-browser 换成新的。" : `Gallery 的服务没有给出结果（${answer?.reason ?? `HTTP ${response.status}`}）。`;
  } catch (error) {
    problem = `连不上 Gallery 的服务（端口 ${server.port}）：${error.message}`;
  }
  if (problem) {
    console.error(`问题：${problem}`);
    process.exitCode = 1;
    return;
  }
  // A file named: its own entries alone (its project's runtime and its file id: ~fp-<folder id>/<file id>, ~fp-<file id>/<file id>
  // for a file opened by itself), none when it is not open.
  if (only) {
    const slug = only.docId && only.project ? `~${only.project}/${only.docId}` : null;
    answer.open = (answer.open ?? []).filter((entry) => slug !== null && entry.slug === slug);
    if (answer.last && answer.last.slug !== slug) answer.last = null;
    if (!answer.open.length && !json) {
      console.log(`Gallery 在运行（端口 ${server.port}），浏览器里没有打开 ${only.file}。`);
      return;
    }
  }
  // A local folder's document's selection and caret said by the file's lines (markdownPlaces: a Markdown document's, a Gallery document's).
  // The version of each file now (A9: what the page's lines are compared with).
  const { versionOfFile } = await import("./locate.mjs");
  for (const entry of answer.open ?? []) {
    const markdown = await markdownPlaces(entry).catch(() => null);
    if (markdown) entry.markdown = markdown;
    // A workbook's bytes are not hashed for a line (its page tells no version: nothing of it moves under the reader).
    if (entry.file && formatOf(entry.file)?.binary !== true) entry.fileVersion = await versionOfFile(entry.file);
  }
  if (answer.last && answer.open?.[0] && answer.last.tab === answer.open[0].tab) {
    if (answer.open[0].markdown) answer.last.markdown = answer.open[0].markdown;
    if (answer.open[0].fileVersion) answer.last.fileVersion = answer.open[0].fileVersion;
  }
  if (json) console.log(JSON.stringify({ running: true, port: server.port, open: answer.open ?? [], last: answer.last ?? null }, null, 2));
  else for (const line of statusLines(answer, server.port)) console.log(line);
}
