// Usage: node tests/probes/office-word.mjs [--out <folder>] [--pages 4] [--no-paste] [--silence 120]
//        node tests/probes/office-word.mjs --write-fixtures <folder>   (only writes the folder of documents it checks, no Word needed)
//
// 复制为富文本 and 导出为 Word held to the Word on this machine (docs/testing.md "Rich text and Word"). Not part of kit:check and not of the browser scenarios: run it by hand on a Windows machine
// where Word is installed (Office 2016 or newer; a machine without Word, or not Windows, says so and stops with exit code 2).
// The Word half is office-word.ps1 (a Word of its own through COM: invisible, no alerts, macros off, every file opened read only).
// What it does:
//   1. a folder of the rich fixtures (tests/fixtures/rich/: all-blocks.html, notes.md, a picture and a CSV beside them) made in
//      --out (default: a new folder in the system's temporary one, kept: the Word files, the PDFs and the page pictures are the
//      result), and its own three roots (GALLERY_DATA_DIR, GALLERY_ASSETS_DIR, GALLERY_DEFAULT_WORKSPACE) beside it, so that
//      nothing of the person's is read or written;
//   2. each of them exported as Word by the command (gallery export <file> --format docx: a Gallery document, a Markdown file, each
//      with its pictures and without them, --no-files): what the .docx's own XML says it holds (the tables, the inline pictures,
//      the formulas, the footnotes, the links), as the expectation (found on its first run: two tables of a page one after the other
//      are one table in Word unless a paragraph is between them);
//   3. each .docx opened by Word, read only: it must open without a repair (the file is opened with repair off, so a damaged one
//      fails or waits on a dialog, which the watchdog below turns into a failure), and Word's own counts (Tables, InlineShapes,
//      OMaths, Footnotes, Hyperlinks) must be the XML's; its text read back (its Chinese as written, a soft break joined, a code line's
//      indent, nothing of this computer's); a PDF saved, and its first pages drawn from it as pictures (--pages, 4 by default);
//   4. the rich text 复制为富文本 makes of the same two documents (the clipboard's dialect: the route's own steps, here in process)
//      put into a new Word document by Word's own HTML import, counted the same way (what Word makes of the tables, the pictures
//      and the data: addresses of it is the finding; its differences from the HTML are reported, not failed);
//   5. the paste itself (Selection.Paste of CF_HTML) only where the clipboard is empty or holds plain text alone: the text is kept
//      and put back, nothing else is touched; with anything else on it (a picture, files, rich text) the step is skipped and
//      the result says why.
// The watchdog: no word from the script in --silence seconds (a dialog waiting for someone: the repair prompt) stops that Word, by its
// process id alone (a Word the person has open is never stopped: the script refuses to start where its new Word is not a process of
// its own). Results: <out>/results.json, a table on the screen; the exit code is 1 when a .docx is not what its XML says.

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const argument = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1] : fallback;
};
const flag = (name) => process.argv.includes(name);
const fail = (message, code = 1) => {
  console.error(message);
  process.exit(code);
};

// ---------- the fixtures, in a folder ----------
// A picture of colour: a gradient with a frame, so that a wrong size, a flip or a crop shows.
function pngOf(width, height) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const at = y * (width * 3 + 1);
    rows[at] = 0;
    for (let x = 0; x < width; x++) {
      const frame = x < 4 || y < 4 || x >= width - 4 || y >= height - 4;
      const pixel = frame ? [0x22, 0x22, 0x22] : [Math.round((255 * x) / width), Math.round((255 * y) / height), 0xa0];
      rows.set(pixel, at + 1 + x * 3);
    }
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const fixture = (name) => fs.readFile(path.join(repository, "tests", "fixtures", "rich", name), "utf8").then((text) => text.replace(/\r\n/g, "\n"));
// The chart type the fixture's chart card names: a declared chart is drawn by a type the document's own script defines, and the
// fixture itself defines none (its chart is an empty card), so the probe's copy defines one, in plain SVG.
const BARS = `<script>
DocCharts.define("bars", ({ host, data, tokens, width, height }) => {
  const w = Math.max(width, 280), h = height ?? 200, left = 36, top = 12, bottom = 28, step = (w - left - 12) / data.length;
  const peak = Math.max(...data.map((row) => row["工时"]));
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", w);
  svg.setAttribute("height", h);
  const add = (tag, attributes, words) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (words) node.textContent = words;
    svg.append(node);
  };
  add("line", { x1: left, x2: w - 8, y1: h - bottom, y2: h - bottom, stroke: tokens.muted });
  data.forEach((row, at) => {
    const bar = ((h - top - bottom) * row["工时"]) / peak;
    add("rect", { x: left + at * step + step * 0.2, y: h - bottom - bar, width: step * 0.6, height: bar, rx: 4, fill: tokens.series[0] });
    add("text", { x: left + at * step + step / 2, y: h - 8, "text-anchor": "middle", "font-size": 13, fill: tokens.muted }, row["名称"]);
    add("text", { x: left + at * step + step / 2, y: h - bottom - bar - 4, "text-anchor": "middle", "font-size": 13, fill: tokens.muted }, String(row["工时"]));
  });
  host.append(svg);
});
</script>`;
// The fixture's own drawing is a 10 by 10 box with a word at the default size (a glyph the size of the card); the probe's copy has a sized one.
const FLOW = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 80" width="240" height="120"><rect x="8" y="20" width="52" height="40" rx="6" fill="#dbeafe" stroke="#2563eb"/><text x="34" y="45" text-anchor="middle" font-size="14">节点</text><path d="M60 40 H100" stroke="#2563eb" stroke-width="2"/><rect x="100" y="20" width="52" height="40" rx="6" fill="#dcfce7" stroke="#16a34a"/><text x="126" y="45" text-anchor="middle" font-size="14">结果</text></svg>`;
// The documents the probe checks, written into `folder` with the files they name beside them (assets/): the Gallery fixture without its
// picture of the web (an export of a Gallery document refuses one, and Word would go to fetch it), and the Markdown fixture with a
// picture of its folder after its table.
async function writeFixtures(folder) {
  await fs.mkdir(path.join(folder, "assets"), { recursive: true });
  await fs.writeFile(path.join(folder, "assets", "photo.png"), pngOf(480, 240));
  await fs.writeFile(path.join(folder, "assets", "data.csv"), "名称,数量\n甲,3\n乙,12\n");
  await fs.writeFile(path.join(folder, "assets", "report.pdf"), "%PDF-1.4\n%%EOF\n");
  const gallery = (await fixture("all-blocks.html"))
    .replace(/<figure class="doc-image"><img src="https:[^\n]*\n/, "")
    .replace(/<svg viewBox="0 0 10 10"><text x="1" y="5">节点<\/text><\/svg>/, FLOW)
    .replace("</body>", `${BARS}\n</body>`);
  const markdown = (await fixture("notes.md")).replace("\n公式 $a^2", "\n![示例图片](assets/photo.png)\n\n公式 $a^2");
  await fs.writeFile(path.join(folder, "all-blocks.html"), gallery);
  await fs.writeFile(path.join(folder, "notes.md"), markdown);
  return { gallery, markdown };
}
if (argument("--write-fixtures", null)) {
  const folder = path.resolve(argument("--write-fixtures"));
  await writeFixtures(folder);
  console.log(`The documents the probe checks are written in ${folder}`);
  process.exit(0);
}

// ---------- Word on this machine ----------
if (process.platform !== "win32") fail("This probe needs Windows with Word installed (it drives Word through COM).", 2);
const wordProgram = (() => {
  const asked = spawnSync("reg", ["query", String.raw`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\WINWORD.EXE`, "/ve"], { encoding: "utf8" });
  const registered = /REG_SZ\s+(.+?)\s*$/m.exec(asked.stdout ?? "")?.[1];
  const usual = ["C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE", "C:\\Program Files (x86)\\Microsoft Office\\root\\Office16\\WINWORD.EXE", "C:\\Program Files\\Microsoft Office\\Office16\\WINWORD.EXE"];
  return [registered, ...usual].find((file) => file && existsSync(file)) ?? null;
})();
if (!wordProgram) fail("No Word on this machine (WINWORD.EXE): nothing to verify against.", 2);

const out = path.resolve(argument("--out", path.join(os.tmpdir(), `gallery-office-word-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}`)));
const pages = Math.max(0, Number(argument("--pages", "4")) || 0);
const silence = Math.max(30, Number(argument("--silence", "120")) || 120) * 1000;
const project = path.join(out, "project");
const state = path.join(out, "state");
await fs.mkdir(path.join(project, "assets"), { recursive: true });
for (const name of ["data", "assets", "folder"]) await fs.mkdir(path.join(state, name), { recursive: true });

// What nothing here may touch: the person's own data. Every command and in-process step below runs with these.
const environment = {
  ...process.env,
  GALLERY_DATA_DIR: path.join(state, "data"), GALLERY_ASSETS_DIR: path.join(state, "assets"), GALLERY_DEFAULT_WORKSPACE: path.join(state, "folder"),
  GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_LANGUAGE: "zh", NODE_DISABLE_COMPILE_CACHE: "1",
};
Object.assign(process.env, environment);

const { gallery: galleryText, markdown: markdownText } = await writeFixtures(project);
const galleryFile = path.join(project, "all-blocks.html");
const markdownFile = path.join(project, "notes.md");

// ---------- 2. the exports, and what their XML holds ----------
const { readZip } = await import("../../src/transfer/zip.mjs");
const subjects = [
  { name: "all-blocks", kind: "gallery", file: galleryFile, files: true },
  { name: "all-blocks-no-files", kind: "gallery", file: galleryFile, files: false },
  { name: "notes", kind: "markdown", file: markdownFile, files: true },
  { name: "notes-no-files", kind: "markdown", file: markdownFile, files: false },
];
const count = (text, pattern) => (text.match(pattern) ?? []).length;
// What a .docx says it holds, counted in its XML as Word counts (the tables of the top level, a nested one apart).
function factsOf(bytes) {
  const parts = new Map(readZip(bytes).map((part) => [part.name, part.data]));
  const text = (name) => parts.get(name)?.toString("utf8") ?? "";
  const document = text("word/document.xml");
  let depth = 0;
  let top = 0;
  let nested = 0;
  for (const [mark] of document.matchAll(/<w:tbl>|<\/w:tbl>/g)) {
    if (mark === "<w:tbl>") {
      if (depth === 0) top += 1;
      else nested += 1;
      depth += 1;
    } else depth -= 1;
  }
  return {
    tables: top, nestedTables: nested,
    inlineShapes: count(document, /<wp:inline[\s>]/g), anchored: count(document, /<wp:anchor[\s>]/g),
    oMaths: count(document, /<m:oMath>/g), hyperlinks: count(document, /<w:hyperlink[\s>]/g),
    footnotes: count(text("word/footnotes.xml"), /<w:footnote (?![^>]*w:type=)/g),
    media: [...parts.keys()].filter((name) => name.startsWith("word/media/")).length,
    bytes: bytes.length,
  };
}
await fs.mkdir(path.join(out, "docx"), { recursive: true });
const exported = [];
for (const subject of subjects) {
  const file = path.join(out, "docx", `${subject.name}.docx`);
  const made = spawnSync(process.execPath, ["--max-old-space-size=2048", path.join(repository, "src", "cli", "bin.mjs"), "export", subject.file, "--format", "docx", "--out", file, "--force", ...(subject.files ? [] : ["--no-files"])], { env: environment, encoding: "utf8", cwd: project, timeout: 180_000 });
  if (made.status !== 0 || !existsSync(file)) fail(`gallery export of ${path.basename(subject.file)} failed (${made.status}): ${made.stdout}${made.stderr}`);
  const facts = factsOf(await fs.readFile(file));
  exported.push({ ...subject, docx: file, facts });
  console.log(`exported ${subject.name}.docx: ${JSON.stringify(facts)}`);
}

// ---------- 4. the rich text, as 复制为富文本 makes it (the route's own steps, in process) ----------
const { makePlace } = await import("../../src/core/documents/place.mjs");
const { richConverted } = await import("../../src/transfer/jobs.mjs");
const { materialized, placedPicture } = await import("../../src/transfer/rich/materialize.mjs");
const { pageCharts } = await import("../../src/transfer/rich/word.mjs");
const { galleryChartsPage } = await import("../../src/server/gallery-export.mjs");
const { markdownPicture } = await import("../../src/server/markdown-picture.mjs");
const { filesNamed } = await import("../../src/server/folder-scan.mjs");
const { fileNamed, readMarkdown, viewOptions } = await import("../../src/cli/markdown-docs.mjs");
const { closeSharedBrowser, findBrowser } = await import("../../src/transfer/browser.mjs");
const placeOf = (file, fileId) => makePlace({ fileId, folderId: null, sourcePath: file, baseDir: path.dirname(file), resourceRoot: project, locationRevision: "0", relativePath: path.relative(project, file).replace(/\\/g, "/") });
const clipboards = [];
await fs.mkdir(path.join(out, "clipboard"), { recursive: true });
{
  const place = placeOf(galleryFile, "all-blocks");
  const converted = await richConverted({ source: galleryText, place, title: "富文本样例", dialect: "clipboard", dialected: true });
  const made = await materialized(converted, {
    dialect: "clipboard", pictureOf: async (src) => placedPicture(place, src),
    charts: pageCharts(() => galleryChartsPage({ place, directory: path.join(state, "data") })),
  });
  clipboards.push({ name: "all-blocks", html: made.html, text: made.text, notes: made.notes });
}
{
  const doc = await fileNamed(markdownFile);
  const read = await readMarkdown(doc.file);
  const place = placeOf(markdownFile, "notes");
  const root = doc.root ?? doc.base;
  const named = new Map();
  const filesCalled = (name) => {
    if (!named.has(name.toLowerCase())) named.set(name.toLowerCase(), filesNamed(root, name, { settings: doc.settings ?? {} }));
    return named.get(name.toLowerCase());
  };
  const converted = await richConverted({ markdown: { text: read.text, options: viewOptions(doc) }, place, title: "notes", dialect: "clipboard", dialected: true });
  const made = await materialized(converted, {
    dialect: "clipboard", pictureOf: async (src, { wiki } = {}) => (await markdownPicture({ place, root, dialect: doc.dialect ?? {}, filesCalled }, src, wiki))?.path ?? null,
  });
  clipboards.push({ name: "notes", html: made.html, text: made.text, notes: made.notes });
}
await closeSharedBrowser?.();
const browser = Boolean(findBrowser() && existsSync(findBrowser()));
for (const clip of clipboards) {
  clip.htmlFile = path.join(out, "clipboard", `${clip.name}.html`);
  clip.textFile = path.join(out, "clipboard", `${clip.name}.txt`);
  await fs.writeFile(clip.htmlFile, clip.html);
  await fs.writeFile(clip.textFile, clip.text);
  console.log(`rich text of ${clip.name}: ${(clip.html.length / 1024).toFixed(0)} KB of HTML, ${count(clip.html, /<table[\s>]/g)} tables, ${count(clip.html, /<img[\s>]/g)} pictures, notes ${JSON.stringify(clip.notes)}`);
}

// ---------- 3 and 5. Word ----------
const jobFile = path.join(out, "job.json");
const resultFile = path.join(out, "word-result.json");
await fs.rm(resultFile, { force: true });
const job = {
  result: resultFile, noPaste: flag("--no-paste"),
  files: exported.map((one) => ({ name: one.name, docx: one.docx, text: path.join(out, "docx", `${one.name}.txt`), pdf: path.join(out, "pdf", `${one.name}.pdf`) })),
  html: clipboards.map((clip) => ({
    name: clip.name, html: clip.htmlFile, plain: clip.textFile, copy: path.join(out, "clipboard", `${clip.name}-for-word.html`),
    text: path.join(out, "clipboard", `${clip.name}-imported.txt`), pdf: path.join(out, "pdf", `${clip.name}-rich-import.pdf`),
    pasteText: path.join(out, "clipboard", `${clip.name}-pasted.txt`), pastePdf: path.join(out, "pdf", `${clip.name}-rich-paste.pdf`),
  })),
};
await fs.writeFile(jobFile, JSON.stringify(job, null, 2));

let wordPid = null;
const ran = await new Promise((resolve) => {
  const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-STA", "-File", path.join(repository, "tests", "probes", "office-word.ps1"), "-JobFile", jobFile], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let timer = null;
  let stuck = false;
  const watch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stuck = true;
      console.error(`Word said nothing for ${silence / 1000} s: a dialog is waiting (the repair prompt?). Stopping the Word this probe started${wordPid ? ` (process ${wordPid})` : ""}.`);
      if (wordPid) spawnSync("taskkill", ["/PID", String(wordPid), "/T", "/F"]);
      child.kill();
    }, silence);
  };
  watch();
  const heard = (chunk) => {
    for (const line of chunk.toString("utf8").split(/\r?\n/).filter(Boolean)) {
      console.log(`  word: ${line}`);
      const pid = /Word started by this script: process id (\d+)/.exec(line);
      if (pid) wordPid = Number(pid[1]);
    }
    watch();
  };
  child.stdout.on("data", heard);
  child.stderr.on("data", heard);
  child.on("close", (status) => {
    clearTimeout(timer);
    resolve({ status, stuck });
  });
});
if (ran.status === 2 || ran.status === 3) fail("Word did not start for this probe (see above): nothing was opened.", 2);
const answered = existsSync(resultFile) ? JSON.parse((await fs.readFile(resultFile, "utf8")).replace(/^\uFEFF/, "")) : null;

// ---------- the pictures of the PDFs' pages ----------
// What Word saved as a PDF drawn as PNG pictures by pdf.js in this machine's Chrome or Edge (a page of this probe's own on a local port,
// pdf.js served from node_modules; nothing leaves the machine): the pictures of Word's own layout the person is shown. None where no
// browser is found (the PDFs are the result then).
async function pagePictures(pdfs) {
  const executablePath = findBrowser();
  if (!pages || !executablePath || !pdfs.length) return [];
  const http = await import("node:http");
  const library = path.join(repository, "node_modules", "pdfjs-dist", "build");
  const served = new Map([["/pdf.mjs", path.join(library, "pdf.mjs")], ["/pdf.worker.mjs", path.join(library, "pdf.worker.mjs")]]);
  let current = null;
  const server = http.createServer(async (request, response) => {
    const url = request.url.split("?")[0];
    try {
      if (url === "/") return response.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><meta charset=utf-8><title>pdf</title>");
      if (url === "/doc.pdf" && current) return response.writeHead(200, { "Content-Type": "application/pdf" }).end(await fs.readFile(current));
      if (served.has(url)) return response.writeHead(200, { "Content-Type": "text/javascript" }).end(await fs.readFile(served.get(url)));
    } catch {}
    return response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { startBrowser } = await import("../../src/transfer/browser.mjs");
  const started = await startBrowser({ executablePath });
  const made = [];
  try {
    const page = await started.browser.newPage();
    await page.setViewport({ width: 900, height: 900 });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    for (const { pdf, dir } of pdfs) {
      if (!existsSync(pdf)) continue;
      current = pdf;
      await fs.mkdir(dir, { recursive: true });
      const drawn = await page.evaluate(async (most, scale) => {
        const pdfjs = await import("/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.mjs";
        const loading = pdfjs.getDocument({ url: `/doc.pdf?at=${Date.now()}` });
        const opened = await loading.promise;
        const pictures = [];
        for (let number = 1; number <= Math.min(opened.numPages, most); number++) {
          const sheet = await opened.getPage(number);
          const viewport = sheet.getViewport({ scale });
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await sheet.render({ canvasContext: canvas.getContext("2d"), canvas, viewport }).promise;
          pictures.push(canvas.toDataURL("image/png").split(",")[1]);
        }
        const total = opened.numPages;
        await loading.destroy();
        return { pictures, total };
      }, pages, 1.6);
      for (const [at, data] of drawn.pictures.entries()) {
        const file = path.join(dir, `page-${at + 1}.png`);
        await fs.writeFile(file, Buffer.from(data, "base64"));
        made.push(file);
      }
    }
  } finally {
    await started.close();
    await new Promise((resolve) => server.close(resolve));
  }
  return made;
}
const pictured = await pagePictures([
  ...job.files.map((entry) => ({ pdf: entry.pdf, dir: path.join(out, "pages", entry.name) })),
  ...job.html.flatMap((entry) => [{ pdf: entry.pdf, dir: path.join(out, "pages", `${entry.name}-rich-import`) }, { pdf: entry.pastePdf, dir: path.join(out, "pages", `${entry.name}-rich-paste`) }]),
]).catch((error) => {
  console.error(`The pictures of the pages were not made: ${error?.message ?? error}`);
  return [];
});

// ---------- the verdict ----------
const problems = [];
const notes = [];
const rows = [];
const ok = (condition, message) => {
  if (!condition) problems.push(message);
  return condition;
};
ok(!ran.stuck, "Word stopped answering (a repair prompt or another dialog)");
ok(answered, "Word wrote no result");
const textOf = async (file) => (existsSync(file) ? (await fs.readFile(file, "utf8")).replace(/\r/g, "\n") : "");
// What each kind of document's text must hold in Word: its Chinese as written, a soft break joined, a code line's indent kept, nothing of this computer's.
const LOCAL = [/127\.0\.0\.1/, /localhost/i, /~fp-/, /__gallery/, /[A-Za-z]:[\\/](?:Users|Program|Windows|code)/i, /\/(?:Users|home)\//];
const wanted = {
  gallery: [[/富文本样例/, "its title"], [/软换行不该变成空格/, "a Chinese soft break joined"], [/English words keep one space/, "an English soft break one space"], [/ {4}# 四个空格缩进/, "a code line's four spaces"], [/\treturn a \+ b/, "a code line's tab"], [/脚注的内容/, "its footnote", "footnote"], [/合并两列/, "a merged cell's words"]],
  markdown: [[/方案笔记/, "its title"], [/这是一段中文，写到一半换了一行/, "a Chinese soft break joined"], [/English lines keep a space/, "an English soft break one space"], [/两个空格/, "a code line's spaces"], [/脚注里的说明/, "its footnote", "footnote"]],
};
for (const one of exported) {
  const word = answered?.files?.find((entry) => entry.name === one.name);
  const row = { name: `${one.name}.docx`, kind: "docx" };
  rows.push(row);
  if (!word) {
    ok(false, `${one.name}.docx: Word gave no answer`);
    continue;
  }
  ok(word.opened && !word.error, `${one.name}.docx: Word did not open it without repair (${word.error ?? "no answer"})`);
  ok(word.readOnly, `${one.name}.docx: not opened read only`);
  const expected = one.facts;
  // A table of the top level, or all of them (Word has said either: the file's own count of the two is kept).
  row.tables = `${word.tables}/${expected.tables}${expected.nestedTables ? ` (+${expected.nestedTables} nested)` : ""}`;
  ok(word.tables === expected.tables || word.tables === expected.tables + expected.nestedTables, `${one.name}.docx: Word counts ${word.tables} tables, its XML ${expected.tables} (+${expected.nestedTables} nested)`);
  row.pictures = `${word.inlineShapes}/${expected.inlineShapes}`;
  ok(word.inlineShapes === expected.inlineShapes, `${one.name}.docx: Word counts ${word.inlineShapes} inline pictures, its XML ${expected.inlineShapes}`);
  ok(word.linkedPictures === 0, `${one.name}.docx: ${word.linkedPictures} pictures are links, not in the file`);
  row.formulas = `${word.oMaths}/${expected.oMaths}`;
  ok(word.oMaths === expected.oMaths, `${one.name}.docx: Word counts ${word.oMaths} formulas, its XML ${expected.oMaths}`);
  row.footnotes = `${word.footnotes}/${expected.footnotes}`;
  ok(word.footnotes === expected.footnotes, `${one.name}.docx: Word counts ${word.footnotes} footnotes, its XML ${expected.footnotes}`);
  row.links = `${word.hyperlinks}/${expected.hyperlinks}`;
  ok(word.hyperlinks === expected.hyperlinks, `${one.name}.docx: Word counts ${word.hyperlinks} links, its XML ${expected.hyperlinks}`);
  row.pages = word.pages;
  ok(word.pdfSaved, `${one.name}.docx: no PDF saved`);
  ok(word.author === "Gallery" || word.author === "" || word.author === null, `${one.name}.docx: author is ${word.author}`);
  const text = await textOf(job.files.find((entry) => entry.name === one.name).text);
  const footnotes = (word.footnoteTexts ?? []).join("\n");
  if (one.files) for (const [pattern, what, where] of wanted[one.kind]) ok(pattern.test(where === "footnote" ? footnotes : text), `${one.name}.docx: Word's ${where === "footnote" ? "footnotes lack" : "text lacks"} ${what}`);
  for (const pattern of LOCAL) ok(!pattern.test(text), `${one.name}.docx: Word's text holds ${pattern}`);
  if (!one.files) ok(word.inlineShapes === 0, `${one.name}.docx: ${word.inlineShapes} pictures in a file made without its pictures`);
}
for (const clip of clipboards) {
  const word = answered?.html?.find((entry) => entry.name === clip.name);
  const row = { name: `${clip.name} rich text, Word's HTML import`, kind: "html" };
  rows.push(row);
  const expectedTables = count(clip.html, /<table[\s>]/g);
  const expectedImages = count(clip.html, /<img[\s>]/g);
  if (!word) {
    notes.push(`${clip.name} rich text: Word gave no answer for its HTML`);
    continue;
  }
  row.tables = `${word.tables}/${expectedTables}`;
  row.pictures = `${word.pictures + word.linkedPictures}/${expectedImages}`;
  row.formulas = word.oMaths;
  row.footnotes = word.footnotes;
  row.links = word.hyperlinks;
  row.pages = word.pages;
  ok(word.opened && !word.error, `${clip.name} rich text: Word could not take its HTML (${word.error})`);
  if (word.tables !== expectedTables) notes.push(`${clip.name} rich text: Word makes ${word.tables} tables of the HTML's ${expectedTables}`);
  if (word.pictures + word.linkedPictures !== expectedImages) notes.push(`${clip.name} rich text: Word makes ${word.pictures + word.linkedPictures} pictures of the HTML's ${expectedImages} (${word.linkedPictures} of them links)`);
  if (word.otherInline) notes.push(`${clip.name} rich text: ${word.otherInline} inline shape(s) besides the pictures (a rule's line: an <hr>)`);
  const text = await textOf(path.join(out, "clipboard", `${clip.name}-imported.txt`));
  for (const pattern of LOCAL) ok(!pattern.test(text), `${clip.name} rich text: Word's text holds ${pattern}`);
}
const paste = answered?.paste ?? null;
if (paste?.ran) {
  for (const result of paste.results ?? []) {
    const clip = clipboards.find((one) => one.name === result.name);
    const expectedTables = clip ? count(clip.html, /<table[\s>]/g) : 0;
    const expectedImages = clip ? count(clip.html, /<img[\s>]/g) : 0;
    rows.push({ name: `${result.name} rich text, pasted`, kind: "paste", tables: `${result.tables}/${expectedTables}`, pictures: `${result.pictures + result.linkedPictures}/${expectedImages}`, formulas: result.oMaths, footnotes: result.footnotes, links: result.hyperlinks, pages: result.pages });
    ok(result.pasted && !result.error, `${result.name} rich text: the paste failed (${result.error})`);
    if (result.tables !== expectedTables) notes.push(`${result.name} rich text, pasted: Word makes ${result.tables} tables of the HTML's ${expectedTables}`);
    if (result.pictures + result.linkedPictures !== expectedImages) notes.push(`${result.name} rich text, pasted: Word makes ${result.pictures + result.linkedPictures} pictures of the HTML's ${expectedImages} (${result.linkedPictures} of them links)`);
  }
  ok(paste.restored !== false || paste.restoredNot, "the clipboard was not put back");
} else if (paste) notes.push(`The paste into Word was skipped: ${paste.why}`);

console.log("");
console.log(`Word ${answered?.word?.version ?? "?"} (build ${answered?.word?.build ?? "?"}), ${browser ? "a browser found for charts and formulas" : "no Chrome or Edge: charts as tables, formulas as TeX"}; counts are Word's / the file's (an HTML's: the HTML's):`);
const widths = { name: 44, tables: 12, pictures: 10, formulas: 9, footnotes: 10, links: 7, pages: 6 };
const line = (row) => Object.entries(widths).map(([key, width]) => String(row[key] ?? "").padEnd(width)).join("");
console.log(line({ name: "", tables: "tables", pictures: "pictures", formulas: "formulas", footnotes: "footnotes", links: "links", pages: "pages" }));
for (const row of rows) console.log(line(row));
for (const note of notes) console.log(`note: ${note}`);
const results = { out, word: answered?.word ?? null, browser, rows, notes, problems, paste, files: answered?.files ?? [], html: answered?.html ?? [], clipboards: clipboards.map(({ name, notes: said }) => ({ name, notes: said })) };
await fs.writeFile(path.join(out, "results.json"), JSON.stringify(results, null, 2));
console.log(`\nResults: ${path.join(out, "results.json")}\nPDFs: ${path.join(out, "pdf")}\nPage pictures: ${path.join(out, "pages")}`);
if (problems.length) {
  for (const problem of problems) console.error(`FAIL ${problem}`);
  process.exit(1);
}
console.log(`Checked ${exported.length} Word files against Word ${answered?.word?.version ?? ""} and the rich text of ${clipboards.length} documents: ${problems.length} problems.`);
process.exit(0);
