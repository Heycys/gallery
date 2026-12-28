import fs from "node:fs/promises";
import path from "node:path";
import { folderKey } from "../shared/folders.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { commandArguments, oldLayoutSource, RetiredError, slugRefusal, UsageError } from "./arguments.mjs";
import { parseRange, versionOfFile, versionSaid } from "./locate.mjs";
import { fileArgument } from "./markdown-docs.mjs";

// gallery read <file> [--format full|markdown|text|html|json] [--outline|--map] [--block <id>|--section <id|words>]
// (./usage.mjs): a document as one reads it, written nowhere (the view: src/transfer/read-view.mjs; made 2026-11-14). A file
// Gallery shows, named by its path or a local folder's address (~fp-<id>/<link>; 3d: ./markdown-docs.mjs fileNamed), read by
// its format: a Gallery document that is one .html its lines the file's (2b), a Markdown document its lines numbered
// (./markdown-read.mjs, docs/folders.md "The commands"), a plain page or a data file its lines as they are, a plain text file (.txt,
// .log, .json, .yaml, .yml: by its path too since MF-16a) its text alone (./plain-docs.mjs).
// It reads the file as it is now, needs no server and changes no file, block id or export (gallery.mjs MAKES_NOTHING); what Gallery
// keeps of it (its versions, its review: ./markdown-edits.mjs keepFile, G10's mid 1) is kept from then on, as any command naming it keeps it. When
// the server runs and the reader's page has edits not saved yet or a conflict (what gallery status says), a 提示 line says so:
// the file is behind the page. A word that names no file (a slug, an old workspace's address or its doc.html) is refused in one
// line (./arguments.mjs slugRefusal), exit 1.

// What the default view says of its left column (5a-H, 3rd: written whole for a file, not an old document's legend with doc.html replaced).
const LEGEND_FILE = "左栏是这个 .html 文件的行号和块的 data-block-id。┌─ … └─ 是装着别的块、或 Markdown 写不出的块，── 是一个块的开头，{…} 是文件里的类和属性。只用来读：要改就按原文改这个文件，不要拿这里的文字写回文件。";

const when = (ms) => {
  const at = new Date(ms);
  const two = (number) => String(number).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
};

// What the server says of the page of `file` when its edits are not in the file yet: a 提示 line, or null (none open, all saved, no server).
async function unsavedOf(file) {
  const server = await findPreviewServer({ answering: true, timeout: 3000 }).catch(() => null);
  if (!server) return null;
  try {
    const response = await fetch(`http://127.0.0.1:${server.port}/__gallery/workspace/status`, { headers: { "X-Gallery-Token": server.token }, signal: AbortSignal.timeout(5000) });
    const answer = await response.json().catch(() => null);
    const entry = (answer?.open ?? []).find((each) => each.kind === "document" && each.file && folderKey(each.file) === folderKey(file) && each.save && each.save !== "saved");
    if (!entry) return null;
    const said = entry.save === "conflict" ? `有 ${entry.conflicts} 处冲突用户还没处理` : entry.save === "offline" ? "有修改暂存在浏览器里（没连上 Gallery 的服务）" : "有修改还没保存";
    return { save: entry.save, conflicts: entry.conflicts ?? 0, line: `提示：浏览器里这篇${said}：下面是文件里的样子，没有那些修改。改文件前先让用户在页面上处理完（gallery status 看）。` };
  } catch {
    return null;
  }
}

/** The command line read: { name, format, mode ("read", "outline", "map"), blockAsked, sectionAsked (--block's and --section's, or null), linesAsked, sheetAsked, rowsAsked, looksAsked (an Excel workbook's: --sheet's name, --rows' rows, --looks) }. A mistake throws a UsageError. */
export function readArguments(argv) {
  const { positional, options, values } = commandArguments({ options: ["--json", "--outline", "--map", "--looks"], values: ["--format", "--block", "--section", "--lines", "--sheet", "--rows"], argv });
  if (positional.length !== 1) throw new UsageError(positional.length ? `Name one document: gallery read <document> (${positional.length} named).` : "Name a document: gallery read <document>.");
  const asked = values.get("--format");
  if (asked !== undefined && !["full", "markdown", "text", "html", "json"].includes(asked)) throw new UsageError(`No format ${asked}: full (the default: every block), markdown, text, html or json.`);
  if (options.has("--json") && asked !== undefined && asked !== "json") throw new UsageError(`--json is --format json: not with --format ${asked}.`);
  const format = options.has("--json") ? "json" : asked ?? "full";
  if (options.has("--outline") && options.has("--map")) throw new UsageError("--outline lists the headings, --map every block: give one.");
  const mode = options.has("--outline") ? "outline" : options.has("--map") ? "map" : "read";
  if (mode !== "read" && !["full", "json"].includes(format)) throw new UsageError(`--${mode} is written as the default view or as --format json, not as ${format}.`);
  if (values.has("--block") && values.has("--section")) throw new UsageError("--block reads a block, --section a heading's section: give one.");
  // A9: --lines 40-45 reads those lines of a text file, a plain page or a data file (numbered, as the file has them).
  const linesAsked = values.has("--lines") ? parseRange(values.get("--lines")) : null;
  if (values.has("--lines") && !linesAsked) throw new UsageError(`--lines takes a line (40) or lines (40-45), counted from 1: ${values.get("--lines")}`);
  if (linesAsked && mode !== "read") throw new UsageError(`--lines reads lines: not with --${mode}.`);
  // X5: --sheet <name> and --rows 40-45 read an Excel workbook (./sheet-docs.mjs): its sheet by name, its rows by the sheet's own numbers (from 1).
  const rowsRead = values.has("--rows") ? parseRange(values.get("--rows")) : null;
  if (values.has("--rows") && !rowsRead) throw new UsageError(`--rows takes a row (40) or rows (40-45), counted from 1 as the sheet counts them: ${values.get("--rows")}`);
  if (rowsRead && rowsRead.endLine > 1_048_576) throw new UsageError(`--rows: a sheet has 1,048,576 rows at most: ${values.get("--rows")}`);
  if ((values.has("--sheet") || values.has("--rows")) && mode !== "read") throw new UsageError(`--sheet and --rows read a workbook's rows: not with --${mode}.`);
  // --looks: how the workbook's cells look and how wide its columns are, in the words gallery cells takes (./sheet-looks.mjs).
  if (options.has("--looks") && (mode !== "read" || !["full", "json"].includes(format))) throw new UsageError(`--looks says how a workbook's cells look, in the default view or as --format json: not with --${mode === "read" ? `format ${format}` : mode}.`);
  return { name: positional[0], format, mode, blockAsked: values.get("--block") ?? null, sectionAsked: values.get("--section") ?? null, linesAsked, sheetAsked: values.get("--sheet") ?? null, rowsAsked: rowsRead, looksAsked: options.has("--looks") };
}

async function readWorkbook(named, asked) {
  if (asked.linesAsked || asked.blockAsked || asked.sectionAsked) throw new UsageError("--lines, --block and --section read lines and blocks: an Excel workbook is read by --sheet and --rows (the sheet's own row numbers).");
  if (asked.mode !== "read") throw new UsageError(`--${asked.mode} lists headings and blocks: an Excel workbook has sheets, gallery read lists them.`);
  if (!["full", "text", "markdown", "json"].includes(asked.format)) throw new UsageError("An Excel workbook is read as --format text, markdown or json (or the default view): it has no HTML.");
  return (await import("./sheet-docs.mjs")).readWorkbook(named, asked);
}

export async function run(argv) {
  const asked = readArguments(argv);
  if (/^@/.test(asked.name)) throw new UsageError(`${asked.name} is a custom page, not a document: gallery read reads documents (a custom page's cards: gallery page list, gallery page check ${asked.name.slice(1)}).`);
  // A file Gallery shows, named by its path or a local folder's address (3d: ./markdown-docs.mjs fileNamed), read by its format:
  // a Markdown document its lines numbered (./markdown-read.mjs); a Gallery document that is one .html its lines the file's (2b);
  // a plain page or a data file its lines as they are (./plain-docs.mjs). Nothing written of it.
  const { fileNamed } = await import("./markdown-docs.mjs");
  // A plain text file (.txt, .log, .json, .yaml, .yml) by its path too (MF-16a, D17), as every command takes one since MF-16c.
  const named = await fileNamed(asked.name, { bytes: true });
  if (!named) throw new RetiredError(slugRefusal(asked.name));
  if (asked.linesAsked && (named.format === "markdown" || named.format === "gallery-html")) throw new UsageError("--lines reads the lines of a text file, a plain page or a data file; a Markdown or Gallery document is read whole, or by --block or --section (gallery read <file> --map lists them).");
  if (named.refused) {
    console.error(`问题：${named.refused}`);
    process.exitCode = 1;
    return;
  }
  // An Excel workbook (X5: ./sheet-docs.mjs): its sheets as the page shows them, in the pool's worker; its file's versions are not kept (it has none).
  if (named.format === "xlsx") return readWorkbook(named, asked);
  if (asked.sheetAsked || asked.rowsAsked || asked.looksAsked) throw new UsageError("--sheet, --rows and --looks read an Excel workbook (.xlsx, .xlsm): a code file, a plain page, a CSV or a JSONL is read by --lines, a Markdown file or a Gallery document by --block and --section.");
  // The file kept by Gallery from now on, what it holds now among its versions (G10's mid 1: the version before the Agent's change,
  // which gallery revert takes back though no page of it was ever opened; ./markdown-edits.mjs keepFile). The file is not written.
  await (await import("./markdown-edits.mjs")).keepFile(named);
  if (named.format === "markdown") {
    const { readMarkdownDocument } = await import("./markdown-read.mjs");
    const subpages = named.root && named.id && !named.passed ? await subpagesFor({ root: named.root, page: named.relative, format: "markdown", settings: named.settings }) : null;
    return readMarkdownDocument(named, asked, { unsaved: await unsavedOf(named.file), subpages });
  }
  if (named.format === "gallery-html") {
    // An old document's source (./arguments.mjs oldLayoutSource; not a Gallery document of 0.5.0): migrated first, never read as a workspace's.
    if ((await readGalleryHtml(asked, named)) === OLD_LAYOUT) throw new RetiredError(slugRefusal(named.file));
    return;
  }
  const { readPlainDocument } = await import("./plain-docs.mjs");
  return readPlainDocument(named, asked, { unsaved: await unsavedOf(named.file) });
}

// A page's subpages (docs/folders.md "Subpages": the folder of its name beside it, a sidebar folder's page alone): ./subpages-disk.mjs
// subpagesOf's, or null for none (nothing read of them but their names, an .html's first 8 KB). What gallery read says of them
// last (subpagesLine) and its --format json's `subpages` (subpagesJson).
async function subpagesFor(asked) {
  const { subpagesOf } = await import("./subpages-disk.mjs");
  return subpagesOf(asked).catch(() => null);
}

// A Gallery document that is one .html (2b): its place (its registered folder's root its resource root; a file in no folder
// its own, its assets/ alone), what it says of itself (its header's title and icon, its head's description), its hint line
// read as an empty line (Gallery shows none: its lines numbered as the file's all the same), then as any document.
const OLD_LAYOUT = Symbol("an old layout's document");
async function readGalleryHtml(asked, doc) {
  const { galleryFileNamed } = await import("./gallery-file.mjs");
  const { folderLine } = await import("./markdown-docs.mjs");
  const named = await galleryFileNamed(doc.file, { exists: true });
  if (named.refused) {
    console.error(`问题：${named.refused}`);
    process.exitCode = 1;
    return;
  }
  const { blankDraftNote, headOf, verdict } = await import("../formats/gallery-html/index.mjs");
  const written = await fs.readFile(named.file, "utf8").catch(() => null);
  if (written === null) {
    console.error(`问题：${named.file} 读不出来。`);
    process.exitCode = 1;
    return;
  }
  // An old document's source (doc.html with doc.json beside it, its .html one, or in an old workspace: ./arguments.mjs oldLayoutSource): refused (the caller: migrate it first).
  if (!verdict(written).gallery && oldLayoutSource(named.file)) return OLD_LAYOUT;
  if (!verdict(written).gallery) {
    console.error(`问题：${named.file} 不是 Gallery 文档（<head> 里没有 <meta name="gallery:format">，或者没有 <main class="doc-page">）：它是普通网页，Gallery 照原样显示它；要读就直接读这个文件。`);
    process.exitCode = 1;
    return;
  }
  const { makePlace } = await import("../core/documents/place.mjs");
  const { sharedFileRegistry } = await import("../server/file-registry.mjs");
  const { bareFolderId } = await import("../shared/project-id.mjs");
  const registry = sharedFileRegistry();
  const record = named.folder ? registry.at(bareFolderId(named.folder.id), named.folder.relative) : registry.at(null, named.file);
  const slug = doc.docId ?? record?.fileId ?? path.basename(named.file);
  const place = makePlace({ fileId: slug, folderId: named.folder ? bareFolderId(named.folder.id) : null, sourcePath: named.file, baseDir: path.dirname(named.file), resourceRoot: named.folder ? named.folder.root : path.join(path.dirname(named.file), "assets"), locationRevision: String(record?.revision ?? "0"), ...(named.folder ? { relativePath: named.folder.relative } : {}) });
  const none = Object.freeze({ address: null, workbench: false, fileId: null, name: null, block: null, place: null, stray: false });
  const places = Object.freeze({ placeOf: (id) => (id === slug ? place : null), resolveLink: () => none });
  const head = headOf(written);
  const title = /<h1\b[^>]*class="[^"]*\bdoc-title\b[^"]*"[^>]*>([\s\S]*?)<\/h1>/i.exec(written)?.[1]?.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim() || head.title || "";
  const icon = /<div\b[^>]*class="doc-icon"[^>]*>([^<]{1,16})<\/div>/i.exec(written)?.[1]?.trim() ?? null;
  // Its properties (the script in its head: src/formats/gallery-html/property-table.mjs), written first.
  const { galleryPropertiesFacts } = await import("../formats/gallery-html/property-table.mjs");
  const properties = galleryPropertiesFacts(written);
  const metadata = { ...(title ? { title } : {}), ...(icon ? { icon } : {}), ...(head.description ? { description: head.description } : {}), ...(properties ? { properties } : {}) };
  const { folderSettings } = await import("../shared/folders.mjs");
  const subpages = named.folder ? await subpagesFor({ root: named.folder.root, page: named.folder.relative, format: "gallery-html", settings: folderSettings(named.folder.id) }) : null;
  return readPlaced({ asked, slug, addressed: null, root: named.folder?.root ?? path.dirname(named.file), place, places, file: named.file, source: blankDraftNote(written), metadata, shown: named.file, label: named.folder?.relative ?? path.basename(named.file), subpages, paged: Boolean(named.folder), unkept: doc.docId ? null : folderLine(doc) });
}

// Document `slug` at `place` (its folder's resolver `places`), its text `source`, what it says of itself `metadata`, read as asked.
// The lines that say how to read more name it by its path (`shown`), as every command takes it (fileArgument: from the folder
// the command runs in, quoted with a space), its head by its path in its folder (`label`), never by its file id, which no command
// takes (5a-H, 3rd: read --outline said gallery read <file id> --section <id>).
async function readPlaced({ asked, slug, addressed, root, place, places, file, source, metadata, shown, label, subpages = null, paged = false, unkept = null }) {
  const { subpagesJson, subpagesLine } = await import("./subpages-disk.mjs");
  const subLine = subpagesLine(subpages);
  const called = fileArgument({ file: shown });
  const folder = place?.baseDir;
  const stat = await fs.stat(file);
  const unsaved = await unsavedOf(file);
  const view = await import("../transfer/read-view.mjs");
  // The Markdown is the export's: its page blocks by the titles they show (render/page-chips.mjs, as 复制页面内容).
  const { drawPageChips, linkTargets } = asked.format === "markdown" ? await import("../render/page-chips.mjs") : {};
  const opened = await view.openForReading(source, drawPageChips ? { drawn: (text) => drawPageChips(text, { targetOf: linkTargets(place, places), mode: "words" }) } : {});
  const model = view.nodesOf(opened);
  const reading = view.viewOf(opened, model, { folder, place, workspace: root });
  const title = (typeof metadata?.title === "string" && metadata.title.trim()) || (model.title ? reading.tools.words(model.title) : "") || slug;
  const facts = { slug, called, label, title, emoji: metadata?.icon ?? null, description: typeof metadata?.description === "string" ? metadata.description : "", properties: metadata?.properties ?? null, path: path.resolve(file), folder: path.resolve(root), lines: opened.lines, edited: stat.mtimeMs, version: await versionOfFile(file) };

  // The part asked for: a block (--block, or an address naming one), a section (--section), else the page.
  const part = choosePart({ ...asked, called }, addressed, model, reading, view);
  if (part.refused) {
    console.error(`问题：${part.refused}`);
    process.exitCode = 1;
    return;
  }
  const { nodes, said } = part;
  if (asked.format === "html") return printHtml(opened, nodes, model, unsaved);
  if (asked.format === "markdown") {
    if (unsaved) console.error(unsaved.line);
    // A whole document's as its offline file carries it for 复制为完整文本 and 导出为 Markdown (view.wholeReadings), a part's of its nodes.
    const markdown = part.whole ? (await view.wholeReadings(source, { place, targets: await view.readingTargets(source, { place, places }), root, title: metadata?.title, name: slug, text: false })).markdown : await view.markdownText(opened, { title, nodes, place });
    const losses = view.markdownLosses(view.allOf(nodes));
    console.log(markdown);
    console.log("");
    console.log(`<!-- gallery read --format markdown：导出用的 Markdown，${losses.length ? `写不出：${losses.join("；")}；也没有块的 id 和行号` : "没有块的 id 和行号"}。完整的：gallery read ${called}${said ? ` ${said.option}` : ""} -->`);
    return;
  }
  if (asked.format === "text") {
    if (unsaved) console.error(unsaved.line);
    console.log(part.whole ? (await view.wholeReadings(source, { place, targets: await view.readingTargets(source, { place, places }), root, title: metadata?.title, name: slug })).text : view.textLines(nodes, reading).join("\n"));
    return;
  }
  if (asked.format === "json") return printJson({ opened, model, reading, view, nodes, part, facts, unsaved, asked, subpages: paged ? subpagesJson(subpages) : null });
  // The default view, an outline or a map.
  const head = headLines(facts, opened, model, part, unsaved, unkept);
  const tail = subLine ? ["", subLine] : [];
  if (asked.mode === "outline") return void console.log([...head, "", ...outlineLines(nodes, model, reading, view, called), ...tail].join("\n"));
  if (asked.mode === "map") return void console.log([...head, "", ...mapLines(nodes, reading, view, called), ...tail].join("\n"));
  const rows = view.fullRows(nodes, reading);
  const missed = view.unwritten(rows, nodes);
  const unseen = part.whole ? model.unseen : [];
  const units = view.allOf(nodes).filter((node) => node.type === "unit").length;
  const end = [];
  const gaps = [
    ...reading.missing.map(({ node, why }) => `第 ${node.line ?? "?"} 行的${view.nameOf(node)}${node.id ? ` ${node.id}` : ""}：${why}`),
    ...missed.map((node) => `第 ${node.line ?? "?"} 行的${view.nameOf(node)}${node.id ? ` ${node.id}` : ""}：没有写出来`),
    ...unseen.map(({ tag, line }) => `第 ${line ?? "?"} 行的 <${tag}>：页面上看不到，没有写出来`),
  ];
  if (gaps.length) end.push(`提示：上面不全，有 ${gaps.length} 处没有照块写出，读这个文件的这几行：`, ...gaps.map((gap) => `  - ${gap}`));
  else end.push(`全部 ${units} 块都在上面${part.whole ? "" : `（${said.words}）`}，没有省略。`);
  console.log([...head, "", ...view.gutterLines(rows), "", ...end, ...(subLine ? [subLine] : [])].join("\n"));
}

// The nodes to read: { nodes, whole, said: { words, option } }, or { refused }.
function choosePart(asked, addressed, model, reading, view) {
  const byId = (id) => model.all.find((node) => node.id === id) ?? model.all.find((node) => node.el?.nodeType === 1 && node.el.getAttribute("id") === id) ?? null;
  const blockId = asked.blockAsked ?? (asked.sectionAsked ? null : addressed);
  if (blockId) {
    const node = byId(blockId);
    if (!node) return { refused: `这篇文档没有块 ${blockId}（gallery read ${asked.called} --map 列出每块的 id）。` };
    return { nodes: [node], whole: false, said: { words: `块 ${blockId}`, option: `--block ${blockId}` } };
  }
  if (asked.sectionAsked) {
    let node = byId(asked.sectionAsked);
    if (!node) {
      const headings = model.all.filter(view.listedHeading);
      const exact = headings.filter((heading) => reading.tools.words(heading.el) === asked.sectionAsked.trim());
      const near = exact.length ? exact : headings.filter((heading) => reading.tools.words(heading.el).includes(asked.sectionAsked.trim()));
      if (near.length > 1) return { refused: `有 ${near.length} 个标题是「${asked.sectionAsked}」：${near.map((heading) => `${heading.id ?? "（没有 id）"} 第 ${heading.line} 行「${reading.tools.words(heading.el)}」`).join("；")}。用 --section <id> 选一个。` };
      if (near.length === 0) return { refused: `这篇文档没有块 ${asked.sectionAsked}，也没有这样的标题（gallery read ${asked.called} --outline 列出标题）。` };
      node = near[0];
    }
    if (view.listedHeading(node)) return { nodes: view.sectionOf(node, model.roots), whole: false, said: { words: `标题「${reading.tools.words(node.el)}」的一节`, option: `--section ${node.id ?? asked.sectionAsked}` } };
    // A block that holds blocks (a section, a tab, a disclosure): itself, its blocks with it.
    if (node.children.length) return { nodes: [node], whole: false, said: { words: `块 ${node.id ?? asked.sectionAsked}`, option: `--block ${node.id ?? asked.sectionAsked}` } };
    const around = view.sectionAround(node, model.roots);
    if (!around) return { refused: `块 ${asked.sectionAsked} 不在哪个标题下面：用 --block ${asked.sectionAsked} 读它。` };
    return { nodes: around.nodes, whole: false, said: { words: `标题「${reading.tools.words(around.heading.el)}」的一节`, option: `--section ${around.heading.id ?? asked.sectionAsked}` } };
  }
  return { nodes: model.roots, whole: true, said: null };
}

// (`unkept`: a document the sidebar does not list, nothing opened: no version of it kept, said as a Markdown file's: ./markdown-docs.mjs folderLine.)
function headLines(facts, opened, model, part, unsaved, unkept) {
  const lines = [`${facts.emoji && /\p{Extended_Pictographic}/u.test(facts.emoji) ? `${facts.emoji} ` : ""}${facts.title}（${facts.label}）`];
  lines.push(`文件：${facts.path} · ${facts.lines} 行 · 上次编辑 ${when(facts.edited)}${facts.version ? ` · 版本 ${versionSaid(facts.version)}` : ""}`);
  if (unkept) lines.push(unkept);
  if (facts.description) lines.push(`说明：${facts.description}`);
  lines.push(...propertyLines(facts.properties));
  if (!part.whole) {
    const first = part.nodes[0];
    const last = part.nodes.at(-1);
    const [from, to] = [first.line ?? "?", last.endLine ?? "?"];
    lines.push(`这里只有${part.said.words}：第 ${from === to ? from : `${from}–${to}`} 行（整篇：gallery read ${facts.called}）`);
  }
  if (part.whole && model.code.length) {
    const said = model.code.map(({ tag, line, endLine, charts }) => `${tag === "style" ? "样式" : "脚本"} 第 ${line}–${endLine} 行${charts.length ? `（定义图表 ${charts.join("、")}）` : ""}`);
    lines.push(`页面自己的：${said.join("；")}`);
  }
  if (opened.natural) lines.push("提示：文件里有 Agent 写的普通 HTML，Gallery 显示时按自己的块读它（下次导出或用户第一次编辑时写进文件，gallery check 列出改什么）：下面是读出来的块，行号是文件的。");
  if (unsaved) lines.push(unsaved.line);
  lines.push(LEGEND_FILE);
  return lines;
}

// A Gallery document's properties (galleryPropertiesFacts'), first: where they are in its <head>, then their source as written
// (its nesting indented as it is), each line under the heading; what keeps them from being read, said.
const PROBLEMS = {
  type: (problem) => `type="${problem.words}" 不是 YAML 或 TOML，Gallery 不当属性读`,
  unclosed: () => "没有 </script>，<head> 在它里面断了",
  yaml: (problem) => `第 ${problem.line} 行的 YAML 读不懂（${problem.words.slice(0, 80)}）`,
  shape: () => "不是一组「键: 值」，页面上只能整块显示",
  count: (problem) => `<head> 里有 ${problem.words} 个，Gallery 只读写第一个`,
};
function propertyLines(properties) {
  if (!properties) return [];
  const kind = properties.kind === "toml" ? "TOML" : properties.kind === "yaml" ? "YAML" : properties.type ?? "?";
  const at = properties.line === properties.endLine ? `第 ${properties.line} 行` : `第 ${properties.line}–${properties.endLine} 行`;
  const problem = properties.problem ? `；${PROBLEMS[properties.problem.kind]?.(properties.problem) ?? properties.problem.kind}` : "";
  const source = typeof properties.source === "string" && properties.source !== "" ? properties.source.split(/\r\n|\n|\r/) : [];
  return [`属性（<head> 里的 <script data-gallery-properties>，${at}，${kind}${problem}）：${source.length ? "" : "空的"}`, ...source.map((line) => `  ${line}`)];
}

// The headings (as the page's 目录 lists them), indented by level, with how many blocks each one's section holds.
function outlineLines(nodes, model, reading, view, called) {
  const all = view.allOf(nodes);
  const headings = all.filter(view.listedHeading);
  if (headings.length === 0) return [`没有标题。gallery read ${called} --map 列出每一块。`];
  const top = Math.min(...headings.map((node) => Number(node.el.localName[1])));
  const rows = [];
  // The block that owns the box a heading stands in, or one around it (a Sheet panel's tab), on a line of its own before it.
  const ownerAround = (node) => {
    for (let at = node; at; at = at.parent) {
      const owner = view.ownerOf(at, model.all);
      if (owner) return owner;
    }
    return null;
  };
  for (const node of headings) {
    const level = Number(node.el.localName[1]);
    const owner = ownerAround(node);
    if (owner && !rows.some((row) => row.node === owner)) {
      const title = view.VIEWS[owner.kind]?.title?.(owner, reading);
      rows.push({ text: `${"  ".repeat(Math.max(0, level - top - 1))}▸ ${view.nameOf(owner)}${title ? `「${title}」` : ""}`, line: owner.line, id: owner.id, node: owner });
    }
    const under = view.allOf(view.sectionOf(node, model.roots)).filter((one) => one.type === "unit").length - 1;
    rows.push({ text: `${"  ".repeat(level - top)}${reading.tools.words(node.el) || "（空标题）"}（h${level}${under ? `，下面 ${under} 块` : ""}）`, line: node.line, id: node.id, node });
  }
  return [`标题 ${headings.length} 个（读一节：gallery read ${called} --section <id>）：`, ...view.gutterLines(rows), ...outlinedLines(all, reading, view, called)];
}

// The blocks of a kind its definition lists in the outline (`read.outline`: a database, 多维表格), each on a line
// under the heading it follows: what it holds (its kind's `title`) and its id, so that one is read alone (--block)
// without the rest of the document.
function outlinedLines(all, reading, view, called) {
  const rows = [];
  let heading = null;
  for (const node of all) {
    if (view.listedHeading(node)) heading = reading.tools.words(node.el);
    if (node.type !== "unit" || !view.VIEWS[node.kind]?.outline) continue;
    const title = view.VIEWS[node.kind]?.title?.(node, reading);
    rows.push({ text: `${heading ? `「${heading}」下：` : ""}${title ?? view.nameOf(node)}`, line: node.line, id: node.id, node });
  }
  if (rows.length === 0) return [];
  const unnamed = rows.some((row) => !row.id);
  const names = [...new Set(rows.map((row) => view.nameOf(row.node)))].join("、");
  return ["", `${names} ${rows.length} 个（只读一个：gallery read ${called} --block <id>${unnamed ? "；左栏没有 id 的，读它所在的一节" : ""}）：`, ...view.gutterLines(rows)];
}

// Every block on a line, indented by depth: what it is called, then what names it (a tab's name) or, for a
// block that holds none, its first words.
function mapLines(nodes, reading, view, called) {
  const rows = [];
  const base = nodes[0] ? depth(nodes[0]) : 0;
  for (const node of view.allOf(nodes)) {
    const name = view.nameOf(node);
    const title = node.type !== "loose" ? view.VIEWS[node.kind]?.title?.(node, reading) : null;
    let words = title || (node.children.length ? "" : reading.words(node).find((line) => line.trim()) ?? "");
    words = words.replace(/\s+/g, " ").trim();
    if ([...words].length > 48) words = `${[...words].slice(0, 48).join("")}…`;
    rows.push({ text: `${"  ".repeat(depth(node) - base)}${name}${words ? `  ${words}` : ""}`, line: node.line, id: node.id, node });
  }
  return [`${rows.length} 块（读一块：gallery read ${called} --block <id>）：`, ...view.gutterLines(rows)];
}
const depth = (node) => (node.parent ? depth(node.parent) + 1 : 0);

// The file's own text of the part: the page's <main> for the whole, else from the first block of the part
// to the end of its last, exactly (with the indentation of its first line), or the whole lines when the
// file still holds natural HTML (its lines are the page's, its offsets are not).
function printHtml(opened, nodes, model, unsaved) {
  if (unsaved) console.error(unsaved.line);
  const main = opened.document.querySelector("main");
  const places = (nodes === model.roots && main ? [opened.placeOf(main)] : nodes.map((node) => (node.start === null ? null : { start: node.start, end: node.end }))).filter(Boolean);
  if (places.length === 0) return void console.log("");
  const start = Math.min(...places.map((place) => place.start));
  const end = Math.max(...places.map((place) => place.end));
  if (opened.text === opened.source) {
    const lineStart = opened.source.lastIndexOf("\n", start - 1) + 1;
    const lead = /^[ \t]*$/.test(opened.source.slice(lineStart, start)) ? lineStart : start;
    return void console.log(opened.source.slice(lead, end));
  }
  const lines = opened.source.split("\n");
  const [from, to] = [opened.lineOf(start), opened.lineOf(Math.max(start, end - 1))];
  console.log(lines.slice(from - 1, to).join("\n"));
}

async function printJson({ opened, model, reading, view, nodes, part, facts, unsaved, asked, subpages = null }) {
  const { markdownWriter } = await import("../transfer/markdown.mjs");
  const writer = await markdownWriter(opened.document);
  const listed = asked.mode === "outline" ? view.allOf(nodes).filter(view.listedHeading) : view.allOf(nodes);
  const blocks = [];
  for (const node of listed) blocks.push(view.nodeData(node, reading, writer));
  const rows = asked.mode === "read" ? view.fullRows(nodes, reading) : [];
  const missed = asked.mode === "read" ? view.unwritten(rows, nodes) : [];
  console.log(JSON.stringify({
    document: { slug: facts.slug, title: facts.title, icon: facts.emoji, description: facts.description, file: facts.path, folder: facts.folder, lines: facts.lines, edited: new Date(facts.edited).toISOString(), version: facts.version },
    // A Gallery document's properties, where it has them: { kind, type, count, line, endLine, source (as written), sourceLine, data
    // (what it reads as), problem }.
    ...(facts.properties ? { properties: facts.properties } : {}),
    format: "json",
    mode: asked.mode,
    part: part.whole ? null : { option: part.said.option, words: part.said.words, line: part.nodes[0]?.line ?? null, endLine: part.nodes.at(-1)?.endLine ?? null },
    natural: opened.natural,
    unsaved: unsaved ? { save: unsaved.save, conflicts: unsaved.conflicts } : null,
    code: part.whole ? model.code : [],
    blocks,
    missing: [
      ...reading.missing.map(({ node, why }) => ({ n: node.n, line: node.line, why })),
      ...missed.map((node) => ({ n: node.n, line: node.line, why: "not written" })),
      ...(part.whole ? model.unseen.map(({ tag, line }) => ({ n: null, line, why: `<${tag}> shows nothing` })) : []),
    ],
    // A page of a sidebar's folder: its subpages (docs/folders.md "Subpages"), [] for none.
    ...(subpages ? { subpages } : {}),
  }, null, 2));
}
