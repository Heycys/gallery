import { unitTags } from "../formats/markdown/check.mjs";
import { UsageError } from "./arguments.mjs";
import { versionOfRead, versionSaid } from "./locate.mjs";
import { endingSaid, fileArgument, folderLine, iconOf, linesOf, markdownView, numberedLines, readMarkdown } from "./markdown-docs.mjs";

// gallery read of a local folder's Markdown document (stage P4a, docs/folders.md "The commands"; ./read.mjs hands it
// over): the .md as the file is now, every line numbered (an Agent edits it by those lines with its own file tools:
// the skill's "Markdown in a local folder"), never a line left out; --outline its headings with the lines of each
// one's section, --map each block (each unit of its view, render.mjs) with its lines and the id its page gives it,
// --block and --section one of them; --format markdown the text as it is, text its words (as the page shows them:
// transfer/read-view.mjs on its view), json all of it as one object; html none (a .md has no HTML of its own). Reads
// only.

const LEGEND = "左栏是这个 .md 的行号。改它：用文件工具只改要改的行（不重排、不跑格式化工具、不加块 id，front matter、行尾和 BOM 照旧），改完运行 gallery check <文件>。";

const when = (ms) => {
  const at = new Date(ms);
  const two = (number) => String(number).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
};

/**
 * The headings of a view (`view`, its file's lines `lines`), each with its section's lines: [{ id (its unit's; null for
 * the big title's opening heading 1), depth, text, anchor, title, line, endLine (the last line before the next heading of
 * its depth or higher, blank lines at the end left out) }], in the file's order.
 */
export function headingsOf(view, lines) {
  // The view's headings (render.mjs `headings`): each of a unit by its id, the one the big title took by the title's range.
  const units = new Map((view.units ?? []).map((unit) => [unit.id, unit]));
  const found = [];
  for (const each of view.headings ?? []) {
    const unit = each.id ? units.get(each.id) : null;
    const range = unit ? lines.rangeOf(unit.start, unit.end) : each.title && view.title?.start >= 0 ? lines.rangeOf(view.title.start, view.title.end) : null;
    if (range) found.push({ id: unit ? each.id : null, depth: each.depth, text: each.text, anchor: each.anchor, title: Boolean(each.title), ...range });
  }
  found.sort((a, b) => a.line - b.line);
  return found.map((heading, index) => {
    const next = found.slice(index + 1).find((other) => other.depth <= heading.depth);
    let end = next ? next.line - 1 : lines.count;
    while (end > heading.line && !lines.text(end).trim()) end--;
    return { ...heading, sectionEnd: end };
  });
}

/** Each unit of a view with its lines: [{ id, name, tag, line, endLine, parent (its container's id, or null), depth, words }]. */
export function blocksOf(view, lines) {
  const tags = unitTags(view.text);
  const units = view.units ?? [];
  const depthOf = (unit) => (unit.parent === null || unit.parent === undefined ? 0 : depthOf(units[unit.parent]) + 1);
  return units.map((unit) => {
    const range = lines.rangeOf(unit.start, unit.end);
    let words = lines.text(range.line).trim();
    if ([...words].length > 48) words = `${[...words].slice(0, 48).join("")}…`;
    return { id: unit.id, name: tags.get(unit.id)?.name ?? unit.type, tag: tags.get(unit.id)?.tag ?? null, ...range, parent: unit.parent === null || unit.parent === undefined ? null : units[unit.parent]?.id ?? null, depth: depthOf(unit), words };
  });
}

// The part asked for: { from, to, whole, words, option, ids (the blocks of the part, for --format text) } or { refused }.
function choosePart({ blockAsked, sectionAsked, name }, addressed, headings, blocks, lines) {
  const blockId = blockAsked ?? (sectionAsked ? null : addressed);
  if (blockId) {
    const block = blocks.find((each) => each.id === blockId);
    if (!block) return { refused: `这篇没有块 ${blockId}（gallery read ${name} --map 列出每块的 id）。` };
    return { from: block.line, to: block.endLine, whole: false, words: `块 ${blockId}`, option: `--block ${blockId}`, ids: [blockId] };
  }
  if (sectionAsked) {
    const wanted = sectionAsked.trim();
    let heading = headings.find((each) => each.id === wanted);
    if (!heading) {
      const block = blocks.find((each) => each.id === wanted);
      if (block) {
        heading = headings.filter((each) => each.line <= block.line && each.sectionEnd >= block.endLine).at(-1);
        if (!heading) return { refused: `块 ${wanted} 不在哪个标题下面：用 --block ${wanted} 读它。` };
      } else {
        const exact = headings.filter((each) => each.text === wanted);
        const near = exact.length ? exact : headings.filter((each) => each.text.includes(wanted));
        if (near.length > 1) return { refused: `有 ${near.length} 个标题是「${wanted}」：${near.map((each) => `${each.id ?? "（大标题）"} 第 ${each.line} 行「${each.text}」`).join("；")}。用 --section <id> 选一个。` };
        if (near.length === 0) return { refused: `这篇没有块 ${wanted}，也没有这样的标题（gallery read ${name} --outline 列出标题）。` };
        heading = near[0];
      }
    }
    const ids = blocks.filter((each) => each.line >= heading.line && each.endLine <= heading.sectionEnd).map((each) => each.id);
    return { from: heading.line, to: heading.sectionEnd, whole: false, words: `标题「${heading.text}」的一节`, option: `--section ${heading.id ?? JSON.stringify(heading.text)}`, ids, heading };
  }
  return { from: 1, to: lines.count, whole: true, words: null, option: null, ids: null };
}

/**
 * gallery read for Markdown document `doc` (./markdown-docs.mjs markdownNamed's), `asked` as ./read.mjs readArguments
 * reads the command line, `unsaved` its 提示 when the reader's page has edits not in the file yet.
 */
export async function readMarkdownDocument(doc, asked, { unsaved = null, subpages = null } = {}) {
  // Its subpages (docs/folders.md "Subpages": ./subpages-disk.mjs subpagesOf's, the caller's), said last in the default view and its
  // --outline and --map, and in --format json's `subpages` ([] for none, for a page of a sidebar's folder).
  const { subpagesJson, subpagesLine } = await import("./subpages-disk.mjs");
  const subLine = subpagesLine(subpages);
  const tail = subLine ? ["", subLine] : [];
  if (asked.format === "html") throw new UsageError(`${doc.relative} is Markdown, with no HTML of its own: read it as it is (the default, its lines numbered) or with --format markdown.`);
  const read = await readMarkdown(doc.file);
  if (!read) {
    console.error(`问题：读不了 ${doc.file}。`);
    process.exitCode = 1;
    return;
  }
  const name = fileArgument(doc);
  const view = await markdownView(doc, read.text);
  const lines = linesOf(read.md);
  const headings = headingsOf(view, lines);
  const blocks = blocksOf(view, lines);
  const part = choosePart({ ...asked, name }, doc.block, headings, blocks, lines);
  if (part.refused) {
    console.error(`问题：${part.refused}`);
    process.exitCode = 1;
    return;
  }
  const inPart = (each) => part.whole || (each.line >= part.from && each.endLine <= part.to);
  if (asked.format === "markdown") {
    if (unsaved) console.error(unsaved.line);
    const text = part.whole ? read.md.replace(/(?:\r\n|\n|\r)$/, "") : Array.from({ length: part.to - part.from + 1 }, (_, at) => lines.text(part.from + at)).join("\n");
    return void console.log(text);
  }
  if (asked.format === "text") {
    if (unsaved) console.error(unsaved.line);
    return void console.log(await wordsOf(view, part));
  }
  const icon = await iconOf(doc);
  if (asked.format === "json") {
    const listed = asked.mode === "outline" ? [] : blocks.filter(inPart);
    console.log(JSON.stringify({
      document: { file: doc.file, folder: doc.root, folderId: doc.id, path: doc.relative, doc: doc.docId, title: view.title?.text ?? "", icon, listed: Boolean(doc.root) && !doc.passed, lines: lines.count, eol: endingSaid(read.eol), bom: read.bom, problem: read.problem, edited: new Date(read.stat.mtimeMs).toISOString(), version: versionOfRead(read) },
      format: "json",
      mode: asked.mode,
      part: part.whole ? null : { option: part.option, words: part.words, line: part.from, endLine: part.to },
      unsaved: unsaved ? { save: unsaved.save, conflicts: unsaved.conflicts } : null,
      headings: headings.filter(inPart).map(({ id, depth, text, anchor, title, line, endLine, sectionEnd }) => ({ id, depth, text, anchor, title, line, endLine, sectionEnd })),
      blocks: listed.map(({ id, name: kind, line, endLine, parent, depth }) => ({ id, name: kind, line, endLine, parent, depth })),
      ...(asked.mode === "read" ? { text: Array.from({ length: part.to - part.from + 1 }, (_, at) => lines.text(part.from + at)).join("\n") } : {}),
      ...(doc.root && !doc.passed ? { subpages: subpagesJson(subpages) } : {}),
    }, null, 2));
    return;
  }
  const head = [`${icon && /\p{Extended_Pictographic}/u.test(icon) ? `${icon} ` : ""}${view.title?.text || doc.name}（${doc.relative}）`];
  head.push(`文件：${doc.file} · ${lines.count} 行 · 行尾 ${endingSaid(read.eol)}${read.bom ? " · 开头有 BOM" : ""} · 上次编辑 ${when(read.stat.mtimeMs)}${versionOfRead(read) ? ` · 版本 ${versionSaid(versionOfRead(read))}` : ""}`);
  head.push(folderLine(doc));
  if (!part.whole) head.push(`这里只有${part.words}：第 ${part.from === part.to ? part.from : `${part.from}-${part.to}`} 行（整篇：gallery read ${name}）`);
  if (read.problem === "encoding") head.push("提示：这个文件不是 UTF-8，下面硬按 UTF-8 读（读不出的字是 �）：Gallery 只能看、不能改它。");
  if (read.problem === "large") head.push("提示：文件超过 2 MB：Gallery 只能看、不能改它。");
  if (view.costly?.weight !== undefined) head.push("提示：这个 Markdown 文件太大（块太多），Gallery 在页面上编辑它会太慢、太占内存：页面上只读显示它的原文，不能改，也没有块和标题；下面是它的原文。拆成几个小一点的文件就能编辑。");
  else if (view.costly) head.push(`提示：Gallery 读这个 Markdown 超过了 ${Math.round(view.costly.limit / 1000)} 秒（或者太占内存）：页面上只读显示它的原文，不能改，也没有块和标题；下面是它的原文。`);
  if (unsaved) head.push(unsaved.line);
  head.push(LEGEND);
  const width = String(lines.count).length;
  if (asked.mode === "outline") {
    const listed = headings.filter(inPart);
    if (!listed.length) return void console.log([...head, "", `没有标题。gallery read ${name} --map 列出每一块。`, ...tail].join("\n"));
    const top = Math.min(...listed.map((each) => each.depth));
    const rows = listed.map((heading) => {
      const under = blocks.filter((each) => each.parent === null && each.line > heading.line && each.endLine <= heading.sectionEnd).length;
      return { place: `${heading.line}-${heading.sectionEnd}`, id: heading.id ?? "", text: `${"  ".repeat(heading.depth - top)}${heading.text || "（空标题）"}（${heading.title ? "大标题，" : ""}h${heading.depth}${under ? `，下面 ${under} 块` : ""}）` };
    });
    return void console.log([...head, "", `标题 ${listed.length} 个，左栏是每一节的行（读一节：gallery read ${name} --section <id 或标题的字>）：`, ...gutter(rows), ...tail].join("\n"));
  }
  if (asked.mode === "map") {
    const listed = blocks.filter(inPart);
    const base = listed.length ? Math.min(...listed.map((each) => each.depth)) : 0;
    const rows = listed.map((block) => ({ place: block.endLine > block.line ? `${block.line}-${block.endLine}` : String(block.line), id: block.id, text: `${"  ".repeat(Math.max(0, block.depth - base))}${block.name}${block.words ? `  ${block.words}` : ""}` }));
    return void console.log([...head, "", `${listed.length} 块，左栏是每块的行和 id（读一块：gallery read ${name} --block <id>）：`, ...gutter(rows), ...tail].join("\n"));
  }
  const end = part.whole ? `全部 ${lines.count} 行都在上面，没有省略。` : `第 ${part.from}-${part.to} 行都在上面（${part.words}），没有省略。`;
  console.log([...head, "", ...numberedLines(lines, part.from, part.to, width), "", end, ...(subLine ? [subLine] : [])].join("\n"));
}

// Rows with a place (lines) and an id in the left column, as gallery read's gutter (transfer/read-view.mjs gutterLines).
function gutter(rows) {
  const placeWidth = Math.max(1, ...rows.map((row) => row.place.length));
  const idWidth = Math.max(0, ...rows.map((row) => row.id.length));
  return rows.map((row) => `${row.place.padStart(placeWidth)}${idWidth ? ` ${row.id.padEnd(idWidth)}` : ""} │ ${row.text}`.trimEnd());
}

// The words of the part as the page shows them (transfer/read-view.mjs on the view, the front matter's bar left out: its
// words are the file's front matter, read with --format markdown).
async function wordsOf(view, part) {
  const reading = await import("../transfer/read-view.mjs");
  const start = view.text.indexOf('<div class="doc-md-front"');
  const text = start < 0 ? view.text : view.text.slice(0, start) + view.text.slice(view.text.indexOf("</details></div>", start) + "</details></div>".length);
  const opened = await reading.openForReading(text);
  const model = reading.nodesOf(opened);
  const words = reading.viewOf(opened, model, {});
  if (part.whole) return reading.textLines(model.roots, words).join("\n");
  const ids = new Set(part.ids);
  const nodes = model.all.filter((node) => node.id && ids.has(node.id) && !(node.parent && node.parent.id && ids.has(node.parent.id)));
  return reading.textLines(nodes, words).join("\n");
}
