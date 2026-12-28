import "./workspace-env.mjs";
import assert from "node:assert/strict";
import nodeFs from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { formatById, formatOf, formats, loadFormat } from "../../src/formats/registry.mjs";
import { plainView } from "../../src/formats/text/index.mjs";
import { JSON_TREE_LIMIT, TEXT_EDIT_LIMIT, TEXT_HISTORY_LIMIT, TEXT_LIMITED_LIMIT, TEXT_LINE_LIMIT, TEXT_LINE_SHOWN, TEXT_LONG_LINE, TEXT_PAGE_LIMIT, shownLines, textAbilities, textTier } from "../../src/shared/text-tiers.mjs";
import { DATA_FORMATS, SKIPPED_FILES, TEXT_FORMATS, previewFolder, scanFolder, skippedFile } from "../../src/server/folder-scan.mjs";
import { HIDEABLE_FORMATS, folderSettingsIn } from "../../src/shared/folders.mjs";
import { FORMATS, PREVIEWS } from "../../src/shared/format-rows.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { countSaid, previewSaid } from "../../src/cli/folder.mjs";
import { reportLines } from "../../src/shared/search.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// MF-1 (docs/folders.md "Plain text", "Which formats show"): the formats text
// (.txt, .log), json and yaml (MF-3 and MF-8 made .txt, .log and YAML edit; JSON still read only); their view and its tiers (src/shared/text-tiers.mjs); no read of a file past 2 MB;
// the lockfiles a column never lists; every write port of the runtime refusing a plain text file (the Markdown engine itself
// too), nothing of the folder written; 文件夹设置's 显示的格式 (settings.hidden): left out of the tree, the search and "@", the
// counts, its file's id kept as it is hidden and shown again, a hidden .json still served to a plain page, whose page a change
// of it shows again. The browser's side is tests/browser/scenarios.mjs folderTextFormats.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-formats-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const TOKEN = "d".repeat(32);

// ---------- the formats ----------
{
  for (const [name, id] of [["a.txt", "text"], ["B.TXT", "text"], ["server.log", "text"], ["a.json", "json"], ["A.JSON", "json"], ["a.yaml", "yaml"], ["a.YML", "yaml"],
    ["a.jsonl", "jsonl"], ["a.md", "markdown"], ["a.xml", "code"], ["a.toml", "code"], ["a.json5", null], ["a.txt.bak", null]]) assert.equal(formatOf(name)?.id ?? null, id, name);
  for (const id of ["text", "json", "yaml"]) {
    const adapter = formats.byId(id);
    const row = adapter.row;
    assert.deepEqual([row.family, row.view, row.edit, row.planner, row.limits.read], ["text", "text", false, "text", TEXT_LIMITED_LIMIT], `${id}: a row of plain text`);
    assert.equal(row.engine, undefined, `${id}: no engine edits it (the runtime's edit routes by the row's engine)`);
    const can = adapter.capabilities({ size: 10 });
    if (id === "text" || id === "json" || id === "yaml") {
      // MF-3: a .txt or .log edits on the text surface, its own text's versions kept; its plan of units (./text/plan.mjs). MF-7: a
      // .json alike, its tree's edits planned by ./json/plan.mjs. MF-8: a .yaml or .yml as a .txt. The size tiers of 2026-12-12:
      // edited up to 20 MB, versions kept up to 2 MB (each the whole text).
      assert.deepEqual([can.edit, can.history, row.textEdit], [true, true, true], `${id}: edited as text (${JSON.stringify(can)})`);
      assert.equal(typeof adapter.planEdit, "function", `${id}: its units planned`);
      const noVersions = adapter.capabilities({ size: TEXT_HISTORY_LIMIT + 1 });
      assert.ok(noVersions.edit === true && typeof noVersions.history === "string", `${id}: past 2 MB edited, no versions`);
      assert.equal(adapter.capabilities({ size: TEXT_EDIT_LIMIT }).edit, true, `${id}: 20 MB to the byte edited`);
      const large = adapter.capabilities({ size: TEXT_EDIT_LIMIT + 1 });
      assert.ok(typeof large.edit === "string" && typeof large.history === "string", `${id}: past 20 MB read only, no versions`);
      continue;
    }
    assert.ok(typeof can.edit === "string" && typeof can.source === "string" && typeof can.history === "string" && row.textEdit === false, `${id}: nothing it can be written by (${JSON.stringify(can)})`);
    assert.equal(adapter.planEdit, undefined, `${id}: no plan of an edit`);
  }
  // Read whole up to the limit; past it its size alone, never its text (a 1 GB .log).
  const big = { size: TEXT_LIMITED_LIMIT + 1, text: async () => assert.fail("a file past the limit read whole"), bytes: async () => assert.fail("nor by range") };
  assert.deepEqual(await formats.byId("text").read(big), { size: TEXT_LIMITED_LIMIT + 1 });
  assert.deepEqual(await formats.byId("yaml").read(big), { size: TEXT_LIMITED_LIMIT + 1 });
  assert.deepEqual(await formats.byId("text").read({ size: TEXT_LIMITED_LIMIT, text: async () => "whole" }), { text: "whole" }, "20 MB to the byte read whole");
  assert.deepEqual(await formats.byId("json").read({ size: 4, text: async () => "{}\n" }), { text: "{}\n" });
}

// ---------- the view, the tiers ----------
{
  // The size tiers of 2026-12-12 (src/shared/text-tiers.mjs textAbilities, one rule for the page, the writes and the commands), one
  // byte either side of each bound, a size or a line exactly at one in the lower tier.
  assert.deepEqual([TEXT_EDIT_LIMIT, TEXT_LIMITED_LIMIT, JSON_TREE_LIMIT, TEXT_LONG_LINE, TEXT_LINE_LIMIT], [20_000_000, 20_000_000, 10_000_000, 100_000, 1_000_000]);
  const of = (format, size, longest = 0) => textAbilities(format, { size, longest });
  for (const format of ["text", "json", "yaml"]) {
    for (const size of [0, 10, 1_999_999, 2_000_000, 2_000_001, 9_999_999, 10_000_000, 10_000_001, 19_999_999, 20_000_000]) {
      const can = of(format, size);
      assert.deepEqual([can.tier, can.readWhole, can.editText, can.simple], ["edit", true, true, false], `${format} ${size}: edited whole`);
      assert.equal(textTier(size, { format }), "edit");
    }
    for (const size of [20_000_001, 50_000_000]) {
      assert.deepEqual(of(format, size), { tier: "stream", readWhole: false, editText: false, buildTree: false, editTree: false, simple: false, opens: "text" }, `${format} ${size}: streamed`);
      assert.equal(textTier(size, { format }), "stream");
    }
    // A line: up to 100,000 bytes shown as ever; past it a JSON's or YAML's simplified (a .txt's never: no colors to take away), edited
    // up to 1,000,000 bytes; past that read only (the limited tier; a JSON's tree up to 10 MB still edits it).
    for (const longest of [99_999, 100_000]) assert.equal(of(format, 10, longest).simple, false, `${format} a line of ${longest}`);
    for (const longest of [100_001, 999_999, 1_000_000]) assert.deepEqual([of(format, 10, longest).editText, of(format, 10, longest).simple], [true, format !== "text"], `${format} a line of ${longest}`);
    for (const longest of [1_000_001, 5_000_000]) {
      const can = of(format, 10, longest);
      assert.deepEqual([can.editText, can.simple, can.tier], [false, true, format === "json" ? "edit" : "limited"], `${format} a line of ${longest}`);
    }
  }
  // A JSON's tree: built and edited up to 10 MB, the page opening in it; past 10 MB built when asked, read only, the page opening
  // in its text; a minified JSON (one line past 1 MB) up to 10 MB its tree edits, its text read only; past 10 MB the limited tier.
  for (const size of [10, 10_000_000]) assert.deepEqual([of("json", size).buildTree, of("json", size).editTree, of("json", size).opens], [true, true, "tree"], `json ${size}`);
  for (const size of [10_000_001, 20_000_000]) assert.deepEqual([of("json", size).buildTree, of("json", size).editTree, of("json", size).opens, of("json", size).editText], [true, false, "text", true], `json ${size}`);
  assert.deepEqual(of("json", 10_000_000, 1_000_001), { tier: "edit", readWhole: true, editText: false, buildTree: true, editTree: true, simple: true, opens: "tree" }, "a minified JSON of 10 MB");
  assert.deepEqual(of("json", 10_000_001, 1_000_001), { tier: "limited", readWhole: false, editText: false, buildTree: false, editTree: false, simple: true, opens: "text" }, "a minified JSON past 10 MB: the limited tier");
  for (const format of ["text", "yaml"]) assert.deepEqual([of(format, 10).buildTree, of(format, 10).editTree], [false, false], `${format}: no tree`);
  assert.equal(textTier(10, { longest: 1_000_001 }), "limited", "a line too long for the editor");
  assert.equal(textTier(10, { longest: 1_000_001, format: "json" }), "edit", "a JSON's tree edits it");
  const long = "x".repeat(TEXT_LINE_SHOWN + 5);
  assert.equal(shownLines(`a\n${long}\nb`), `a\n${"x".repeat(TEXT_LINE_SHOWN)}…\nb`, "a long line cut where it is shown");
  const pairs = `${"x".repeat(TEXT_LINE_SHOWN - 1)}😀😀`;
  assert.ok(!/[\uD800-\uDBFF]…/.test(shownLines(pairs)), "never between the halves of a surrogate pair");
  const { view } = await loadFormat(formatById("text"));
  const shown = view("﻿\n第一行\n<b>不是标签</b> & 'x'\n", { name: "笔记.txt", lang: "en" });
  assert.deepEqual(shown.title, { text: "笔记.txt", source: "name" }, "its title: its file's name");
  assert.match(shown.text, /<title>笔记\.txt<\/title>/);
  assert.match(shown.text, /<h1 class="doc-title">笔记\.txt<\/h1>/);
  assert.match(shown.text, /<html lang="en">/);
  assert.ok(shown.text.includes("&lt;b&gt;不是标签&lt;/b&gt; &amp;") && !shown.text.includes("<b>"), "escaped: nothing of it markup");
  assert.ok(!shown.text.includes("﻿"), "its byte-order mark taken off");
  assert.match(shown.text, /<pre data-text-view="text" style="[^"]*">\n\n第一行/, "a newline first doubled (the parser drops the one after <pre>)");
  assert.deepEqual(reportLines(shown.text), ["第一行", "<b>不是标签</b> & 'x'"], "the search's lines: its text's (its title the index's apart)");
  assert.match((await loadFormat(formatById("json"))).view('{"a": 1}', { name: "a.json" }).text, /<pre data-text-view="json"/);
  assert.match((await loadFormat(formatById("yaml"))).view("a: 1", { name: "a.yml" }).text, /<pre data-text-view="yaml"/);
  assert.ok(!plainView("", { name: "空.txt" }).text.includes("<pre"), "an empty file: no <pre>");
  assert.match(plainView("x", { name: "a.log", size: TEXT_PAGE_LIMIT + 1 }).text, /<p data-folder-problem="large" data-folder-size="2000001"><\/p>/, "past the limit: a line saying so");
}

// ---------- the lockfiles, the setting ----------
{
  for (const name of SKIPPED_FILES) assert.ok(skippedFile(name) && skippedFile(`sub/${name}`), name);
  assert.ok(skippedFile("Package-Lock.json"), "any case");
  assert.ok(skippedFile("gallery.json"), "the root's gallery.json");
  assert.ok(!skippedFile("sub/gallery.json") && !skippedFile("package.json") && !skippedFile("lock.json"));
  assert.deepEqual(HIDEABLE_FORMATS, ["markdown", "web-html", "xlsx", "csv", "json", "jsonl", "yaml", "text", "latex", "image", "pdf", "audio", "video"], "every format but a Gallery document's (and a code file's: never listed), and what Gallery only looks at");
  const settingsState = path.join(temporary, "settings-state");
  await write(path.join(settingsState, "settings.json"), JSON.stringify({ version: 1, hidden: ["yaml", "gallery-html", "bogus", "json"] }));
  assert.deepEqual(folderSettingsIn(settingsState).hidden, ["json", "yaml"], "what it can hide alone, in the registry's order");
  await write(path.join(settingsState, "settings.json"), JSON.stringify({ version: 1, hidden: "json" }));
  assert.deepEqual(folderSettingsIn(settingsState).hidden, []);
  // The settings card names each format it can hide (FolderSettings.tsx FORMAT_SWITCHES).
  const card = await fs.readFile(path.join(projectRoot, "src", "workbench", "app", "features", "sidebar", "FolderSettings.tsx"), "utf8");
  for (const format of HIDEABLE_FORMATS) assert.ok(card.includes(`format: '${format}'`) || card.includes(`with: '${format}'`), `a switch of ${format}`);
  for (const { id, match } of PREVIEWS) assert.ok(match.extensions.every((extension) => new RegExp(`tip: .*\\${extension}[、']`).test(card)), `the switch of ${id} says each of its extensions`);
  // Its icon in the sidebar (SidebarFolder.tsx FORMAT_ICONS), one of icons.ts.
  const sidebar = await fs.readFile(path.join(projectRoot, "src", "workbench", "app", "features", "sidebar", "SidebarFolder.tsx"), "utf8");
  const icons = await fs.readFile(path.join(projectRoot, "src", "workbench", "app", "components", "icons.ts"), "utf8");
  for (const [format, icon] of [["text", "fileType"], ["json", "fileBracesCorner"], ["yaml", "fileSliders"], ["latex", "fileSigma"], ["xlsx", "sheets"]]) {
    assert.ok(new RegExp(`\\b${format}: '${icon}'`).test(sidebar), `${format}'s icon`);
    assert.ok(icons.includes(`  ${icon}: '<svg viewBox="0 0 24 24" class="lu">`), `${icon} drawn on Lucide's grid`);
  }
}

// ---------- the counts ----------
{
  assert.equal(countSaid(10, 1, 2, 0, 0, 3), "4 篇 Markdown、2 个表格、3 个文本文件和 1 个网页");
  assert.equal(countSaid(3, 0, 0, 0, 0, 3), "3 个文本文件");
  // Markdown is what is left once every other kind is counted: a new format is in one of these, or it is said to be Markdown (an Excel workbook was).
  assert.deepEqual(FORMATS.filter((row) => row.register === "scan" && !TEXT_FORMATS.has(row.id) && !DATA_FORMATS.has(row.id)).map((row) => row.id), ["markdown", "gallery-html", "web-html", "gallery-legacy"]);
  assert.equal(previewSaid({ documents: 5, text: 2, folders: 1 }), "找到 3 篇 Markdown 和 2 个文本文件，分在 1 个文件夹里");
}

// ---------- a folder ----------
const root = path.join(temporary, "project");
const state = path.join(temporary, "project-state");
await write(path.join(root, "note.md"), "# 笔记\n\n正文\n");
await write(path.join(root, "other.md"), "# 另一篇\n");
await write(path.join(root, "notes.txt"), "第一行 苹果\n<b>不是标签</b>\n");
await write(path.join(root, "logs", "run.log"), "started 香蕉\n");
await write(path.join(root, "data.json"), '{"fruit": "橘子"}\n');
await write(path.join(root, "conf.yaml"), "name: 葡萄\n");
await write(path.join(root, "conf", "app.yml"), "a: 1\n");
await write(path.join(root, "big.log"), `${"大文件 西瓜\n".repeat(Math.ceil(3_000_000 / 16))}`);
await write(path.join(root, "page.html"), `<!doctype html>\n<html><head><meta charset="utf-8"><title>看板</title></head>\n<body><p>一</p><script>fetch('./data.json');</script></body></html>\n`);
for (const name of ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml"]) await write(path.join(root, name), "{}\n");
await write(path.join(root, "app", "Package-Lock.json"), "{}\n");
await write(path.join(root, "app", "package.json"), '{"name": "app"}\n');

// The scan and the card's count: the lockfiles none, the text files counted apart, what the settings hide none.
{
  const { docs } = await scanFolder(root, { settings: { exclude: [], gitignore: true } });
  assert.deepEqual([...docs].filter(([, format]) => ["text", "json", "yaml"].includes(format)).sort(), [["app/package.json", "json"], ["big.log", "text"], ["conf.yaml", "yaml"], ["conf/app.yml", "yaml"], ["data.json", "json"], ["logs/run.log", "text"], ["notes.txt", "text"]]);
  assert.ok(![...docs.keys()].some((relative) => /lock|shrinkwrap/i.test(relative)), "no lockfile");
  const preview = await previewFolder(root, { exclude: [], gitignore: true });
  assert.deepEqual([preview.documents, preview.text, preview.html], [10, 7, 1]);
  const hidden = await previewFolder(root, { exclude: [], gitignore: true, hidden: ["json", "markdown"] });
  assert.deepEqual([hidden.documents, hidden.text, hidden.html], [6, 5, 1], "what the settings hide: not counted");
}

const quiet = { warn() {}, info() {} };
const runtime = createFolderRuntime({ id: "fp-ccc333", root, state, watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const raw = (url, { method = "GET", headers = {} } = {}) => new Promise((resolve, reject) => {
  const target = new URL(url);
  const request = http.request({ host: "127.0.0.1", port: target.port, path: target.pathname + target.search, method, headers: { Host: target.host, ...headers } }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString("utf8") }));
  });
  request.on("error", reject);
  request.end();
});
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const tree = async (dir = "") => (await (await fetch(`${origin}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json());
const listed = async () => {
  const top = await tree();
  return [...top.documents.map((doc) => [doc.name, doc.format]), ...top.folders.map((folder) => [`${folder.name}/`, "dir"])].sort((a, b) => a[0].localeCompare(b[0]));
};
const searched = async (words) => (await runtime.search(words, { wait: 5000 })).results.map((result) => result.doc.path).sort();
const until = async (test, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 25))) if (await test()) return true;
  return false;
};
function stream(slug) {
  const heard = [];
  const controller = new AbortController();
  const done = fetch(`${origin}/__gallery/events?slug=${slug}`, { signal: controller.signal }).then(async (response) => {
    const decoder = new TextDecoder();
    for await (const chunk of response.body) for (const line of decoder.decode(chunk).split("\n")) if (line.startsWith("data: ")) heard.push(line.slice(6));
  }).catch(() => {});
  return { heard, close: () => { controller.abort(); return done; } };
}
// Every file of the folder and its bytes: what a refused write must leave as it was.
const snapshot = async () => {
  const files = {};
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else files[path.relative(root, full).split(path.sep).join("/")] = (await fs.readFile(full)).toString("base64");
    }
  };
  await walk(root);
  return files;
};

try {
  // ---------- listed, opened on the text surface (MF-3) ----------
  const textId = idOf("notes.txt");
  const jsonId = idOf("data.json");
  const bigId = idOf("big.log");
  const noteId = idOf("note.md");
  assert.ok(textId && jsonId && bigId && noteId && idOf("conf.yaml") && idOf("logs/run.log"));
  assert.ok(!runtime.store().list().some((doc) => /lock|shrinkwrap/i.test(doc.path)), "no record of a lockfile");
  assert.deepEqual(await listed(), [["app/", "dir"], ["big.log", "text"], ["conf.yaml", "yaml"], ["conf/", "dir"], ["data.json", "json"], ["logs/", "dir"], ["note.md", "markdown"], ["notes.txt", "text"], ["other.md", "markdown"], ["page.html", "web-html"]]);
  assert.deepEqual((await tree("app")).documents.map((doc) => doc.name), ["package.json"], "a package.json is a JSON file, its lockfile none");

  // The text surface's page (src/server/folder-text.mjs): its text in its data (the markup holds none of it), the module of
  // text-view/ and the surface's stamped address, no editor of a document's, no kit.
  const configOf = (body) => JSON.parse(/<script type="application\/json" id="gallery-data"[^>]*>([\s\S]*?)<\/script>/.exec(body)?.[1] ?? "null");
  const page = await raw(`${origin}/generated/${textId}.html`);
  assert.equal(page.status, 200);
  const pageConfig = configOf(page.body);
  assert.equal(pageConfig.text, "第一行 苹果\n<b>不是标签</b>\n", "its text as it is, in its data");
  assert.ok(!page.body.includes("<b>") && !page.body.includes("苹果\n"), "nothing of it in the markup");
  assert.ok(page.body.includes("src/editor/page/text-view/index.mjs") && !page.body.includes("src/editor/page/editor.mjs") && !/\/kit\/ui\.js/.test(page.body), "the text page: no document editor, no kit");
  assert.match(pageConfig.surface, /^\/kit\/surface\/surface\.js\?v=[a-f0-9]{16}$/, "the surface by its stamped address");
  assert.deepEqual([pageConfig.format, pageConfig.editable, pageConfig.why, pageConfig.language, pageConfig.history], ["text", true, null, null, true], "a .txt edits");
  assert.match(pageConfig.version.source, /^h:[a-f0-9]{16}$/);
  assert.equal(pageConfig.version.source, `h:${pageConfig.sse}`, "its version of the very bytes its text is");
  assert.equal((page.body.match(/<script/g) ?? []).length, 3, "three scripts, each the page's nonce");
  const jsonConfig = configOf((await raw(`${origin}/generated/${jsonId}.html`)).body);
  assert.deepEqual([jsonConfig.text, jsonConfig.format, jsonConfig.editable, jsonConfig.why, jsonConfig.language, jsonConfig.tree], ['{"fruit": "橘子"}\n', "json", true, null, "lang-json", true], "a JSON edits (MF-7), read as JSON (its language's chunk), its tree");

  // Past 2 MB: MF-9's limited tier shows a .log read only (its page reads it once, for itself); the search index still
  // never reads a file past 2 MB (unchanged: ./folder-text.mjs's own read for its tier is apart from it).
  const reads = [];
  const saved = { readFile: fs.readFile, open: fs.open, createReadStream: nodeFs.createReadStream, readFileSync: nodeFs.readFileSync };
  const spied = (file) => { if (path.basename(String(file)) === "big.log") reads.push(String(file)); };
  fs.readFile = (file, ...rest) => { spied(file); return saved.readFile.call(fs, file, ...rest); };
  fs.open = (file, ...rest) => { spied(file); return saved.open.call(fs, file, ...rest); };
  nodeFs.createReadStream = (file, ...rest) => { spied(file); return saved.createReadStream.call(nodeFs, file, ...rest); };
  nodeFs.readFileSync = (file, ...rest) => { spied(file); return saved.readFileSync.call(nodeFs, file, ...rest); };
  let bigPage;
  try {
    bigPage = await raw(`${origin}/generated/${bigId}.html`);
  } finally {
    Object.assign(fs, { readFile: saved.readFile, open: saved.open });
    Object.assign(nodeFs, { createReadStream: saved.createReadStream, readFileSync: saved.readFileSync });
  }
  assert.equal(bigPage.status, 200);
  const bigConfig = configOf(bigPage.body);
  // 3 MB: edited (the size tiers of 2026-12-12), its text not in the markup (past 1 MB: fetched, its version, its hash and whether
  // it edits of that read: none of them in the page, nothing edited before it), no versions kept (past 2 MB).
  assert.deepEqual([bigConfig.problem, bigConfig.editable, bigConfig.text, bigConfig.tier, bigConfig.view, bigConfig.why, bigConfig.fetch, bigConfig.version, bigConfig.sse, bigConfig.history], [null, false, "", "edit", false, null, true, null, null, false], "its page small, its text fetched after");
  assert.ok(!bigPage.body.includes("西瓜"));
  assert.ok(reads.length > 0, "its own page reads it once (the limited tier shows it)");
  reads.length = 0;
  Object.assign(fs, { readFile: (file, ...rest) => { spied(file); return saved.readFile.call(fs, file, ...rest); } });
  try {
    assert.deepEqual(await searched("西瓜"), [], "not in the search (its index reads no file past 2 MB)");
  } finally {
    fs.readFile = saved.readFile;
  }
  assert.deepEqual(reads, [], "big.log not read for the search");

  // The search finds a text file by its lines.
  assert.deepEqual(await searched("苹果"), ["notes.txt"]);
  assert.deepEqual(await searched("橘子"), ["data.json"]);
  assert.deepEqual(await searched("葡萄"), ["conf.yaml"]);

  // ---------- every write port but its own refuses it, nothing of the folder written ----------
  const before = await snapshot();
  const refused = async (route, body, why) => {
    const answer = await post(route, body);
    assert.ok(answer.status >= 400 && answer.status < 500 && answer.body?.ok === false, `${route} ${why}: ${answer.status} ${JSON.stringify(answer.body)}`);
    return answer;
  };
  const commit = await refused("/__gallery/edit/commit", { slug: textId, opening: null, texts: [], units: [], touch: [] }, "a commit");
  assert.deepEqual([commit.status, commit.body.reason], [400, "format"], "said: only shown");
  await refused("/__gallery/edit/commit", { slug: jsonId, opening: null, texts: [{ text: "x" }], units: [], touch: [] }, "a JSON's");
  await refused("/__gallery/edit/reverted", { slug: textId, opening: null }, "a revert");
  await refused("/__gallery/edit/changes", { slug: textId, action: "list" }, "the review's");
  await refused("/__gallery/md/properties", { slug: textId, opening: null, properties: [] }, "properties");
  assert.equal((await fetch(`${origin}/__gallery/md/properties?doc=${textId}`)).status, 404, "no properties bar");
  // A .txt keeps its own history (MF-3: tests/unit/text-surface.mjs), a .json too (MF-7: tests/unit/json-edits.mjs), a YAML too
  // (MF-8: tests/unit/yaml-surface.mjs).
  assert.equal((await post("/__gallery/edit/history", { slug: idOf("conf.yaml"), action: "versions" })).status, 200, "a YAML's history kept (MF-8)");
  assert.equal((await post("/__gallery/folder/text-edit", { slug: jsonId, version: jsonConfig.version, request: "req-json-1", base: jsonConfig.sse, tree: { kind: "key", path: [9], keys: [["nope", 0]], words: "x" } })).body?.conflicts?.[0]?.reason, "changed", "a JSON's tree edit of keys it has not: a conflict, nothing written");
  assert.equal((await post("/__gallery/edit/history", { slug: textId, action: "versions" })).status, 200, "a .txt's history kept");
  await refused("/__gallery/edit/upload", { slug: textId, kind: "image", data: "data:image/png;base64,iVBORw0KGgo=" }, "a picture put in the folder");
  await refused("/__gallery/folder/set", { slug: textId, title: "新标题" }, "a title");
  await refused("/__gallery/folder/set", { slug: textId, look: { font: "serif" } }, "a look");
  await refused("/__gallery/workspace/look-save", { slug: textId }, "保存为文档版式");
  await refused("/__gallery/workspace/todo", { slug: textId, items: [{ index: 0, checked: true }] }, "a to-do");
  await refused("/__gallery/folder/data-edit", { slug: jsonId, kind: "cell", row: 0, column: 0, value: "x" }, "a data file's write");
  await refused("/__gallery/folder/data-paste", { slug: jsonId, op: { kind: "paste", rows: [{ n: 1, h: "", cells: [{ col: 0, words: "x" }] }] } }, "a data file's paste");
  await refused("/__gallery/folder/table-dialect", { slug: textId, dialect: null }, "a CSV's dialect");
  await refused("/__gallery/folder/duplicate", { slug: textId }, "创建副本");
  await refused("/__gallery/edit/annotations", { slug: textId, action: "add" }, "批注");
  assert.equal((await raw(`${origin}/generated/${textId}.html?version=${"a".repeat(16)}`)).status, 404, "no version's page");
  assert.equal((await raw(`${origin}/generated/${textId}.html?review=1`)).status, 404, "no review's page");
  // The Markdown engine itself takes none (the runtime's edit store holds it to a Markdown file: engineFormat).
  const engine = await runtime.edits().answer("commit", { slug: textId, opening: null, texts: [], units: [], touch: [] });
  assert.ok(engine[0] >= 400 && engine[1]?.ok === false, `the Markdown engine refuses a .txt: ${JSON.stringify(engine)}`);
  const engineHistory = await runtime.edits().answer("history", { slug: textId, action: "versions" });
  assert.ok(engineHistory[0] >= 400, `nor keeps its history: ${JSON.stringify(engineHistory)}`);
  assert.deepEqual(await snapshot(), before, "not a byte of the folder written, nothing made in it");
  // Its icon is Gallery's (its data folder, never the folder): set.
  assert.equal((await post("/__gallery/workspace/icon", { slug: textId, icon: "📄" })).status, 200);
  assert.deepEqual(await snapshot(), before);
  // A rename is the file's name alone: its id and its bytes as they were.
  const renamed = await post("/__gallery/folder/rename", { slug: textId, name: "笔记" });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.body.doc.path, "笔记.txt", "its extension kept");
  assert.equal(idOf("笔记.txt"), textId, "the same id");
  assert.equal(runtime.store().recordOf(textId).format, "text");
  assert.equal(await fs.readFile(path.join(root, "笔记.txt"), "utf8"), "第一行 苹果\n<b>不是标签</b>\n", "its text untouched");
  // Never renamed to a name the column passes over by that name alone (a lockfile, the root's gallery.json: folder-scan.mjs
  // skippedFile; MF-1's review): its record would go, and its id, history and favorites with it. Refused (409 "name", not
  // "taken": deps/ holds no lockfile), nothing renamed, the records as they were.
  await write(path.join(root, "deps", "x.json"), "{}\n");
  await write(path.join(root, "deps", "y.yaml"), "a: 1\n");
  await runtime.noticed(["deps/x.json", "deps/y.yaml"]);
  const [xId, yId] = [idOf("deps/x.json"), idOf("deps/y.yaml")];
  assert.ok(xId && yId);
  for (const [slug, name, to] of [[xId, "package-lock", "deps/package-lock.json"], [xId, "npm-shrinkwrap", "deps/npm-shrinkwrap.json"], [yId, "pnpm-lock", "deps/pnpm-lock.yaml"], [jsonId, "gallery", "gallery.json"]]) {
    const answer = await post("/__gallery/folder/rename", { slug, name });
    assert.deepEqual([answer.status, answer.body?.reason], [409, "name"], `renamed to ${to}: ${JSON.stringify(answer.body)}`);
    assert.match(answer.body.message, /锁文件/, "said why");
    assert.equal(await fs.access(path.join(root, ...to.split("/"))).then(() => true, () => false), false, `no ${to}`);
  }
  assert.deepEqual([idOf("deps/x.json"), idOf("deps/y.yaml"), idOf("data.json")], [xId, yId, jsonId], "their records as they were");

  // ---------- 显示的格式 ----------
  // A plain page that loads data.json (its frame's fetch, by the content source: its Referer the page).
  const pageId = idOf("page.html");
  assert.equal((await raw(`${origin}/generated/${pageId}.html`)).status, 200);
  const source = runtime.content();
  const at = (relative, options) => raw(`${source.origin}/c/${source.capability}/fp-ccc333/${relative}`, options);
  const fetched = await at("data.json", { headers: { Referer: `${source.origin}/c/${source.capability}/fp-ccc333/page.html` } });
  assert.deepEqual([fetched.status, fetched.body], [200, '{"fruit": "橘子"}\n']);

  assert.deepEqual([(await refused("/__gallery/folder/settings", { hidden: ["gallery-html"] }, "a Gallery document's never hidden")).body.reason], ["hidden"]);
  await refused("/__gallery/folder/settings", { hidden: "json" }, "a list");
  const beforeHiding = await snapshot();
  const hide = await post("/__gallery/folder/settings", { hidden: ["yaml", "json"] });
  assert.equal(hide.status, 200, JSON.stringify(hide.body));
  assert.deepEqual(hide.body.settings.hidden, ["json", "yaml"], "in the registry's order");
  assert.deepEqual((await (await fetch(`${origin}/__gallery/folder/settings`)).json()).settings.hidden, ["json", "yaml"]);
  const settingsKept = JSON.parse(await fs.readFile(path.join(state, "settings.json"), "utf8"));
  assert.deepEqual(settingsKept.hidden, ["json", "yaml"], "kept in Gallery's data folder (settings.json)");
  const hiddenList = await listed();
  assert.ok(!hiddenList.some(([, format]) => format === "json" || format === "yaml"), JSON.stringify(hiddenList));
  assert.ok(hiddenList.some(([name]) => name === "笔记.txt"), "a text file still listed");
  assert.equal(runtime.shows(jsonId), false);
  assert.equal(runtime.shows(idOf("笔记.txt")), true);
  assert.deepEqual(await searched("橘子"), [], "not in the search");
  assert.equal(idOf("data.json"), jsonId, "its record kept: the same id");
  assert.deepEqual(await snapshot(), beforeHiding, "hiding writes nothing of the folder");
  // A folder holding documents of the hidden formats alone (app/: package.json; conf/: app.yml; deps/: x.json, y.yaml) is no
  // folder of the tree, nor when the folder is read again: 刷新, its exclusions changed, a .gitignore written (MF-1's review: a
  // read again listed the scan's every folder).
  const dirs = async () => (await listed()).filter(([, format]) => format === "dir").map(([name]) => name);
  assert.deepEqual(await dirs(), ["logs/"], "hidden: the folders of hidden formats alone not listed");
  assert.equal((await post("/__gallery/folder/refresh", {})).status, 200);
  assert.deepEqual(await dirs(), ["logs/"], "刷新");
  assert.equal((await post("/__gallery/folder/settings", { exclude: ["none-such/"] })).status, 200);
  assert.deepEqual(await dirs(), ["logs/"], "its exclusions changed");
  await write(path.join(root, ".gitignore"), "none-such-either/\n");
  await runtime.noticed([".gitignore"]);
  assert.deepEqual(await dirs(), ["logs/"], "a .gitignore written");

  // Still served to the page that loads it, and its change shows that page again.
  assert.equal((await at("data.json")).status, 200, "the content source serves it all the same");
  const events = stream(pageId);
  try {
    assert.ok(await until(() => events.heard.length >= 1), "told its version as it connects");
    await write(path.join(root, "data.json"), '{"fruit": "柚子"}\n');
    await runtime.noticed(["data.json"]);
    assert.ok(await until(() => events.heard.length >= 2), `a hidden .json the page loaded changed: the page told (${JSON.stringify(events.heard)})`);
    assert.notEqual(events.heard[1], events.heard[0]);
  } finally {
    await events.close();
  }
  assert.equal(idOf("data.json"), jsonId, "changed while hidden: the same id");

  // "@": a hidden Markdown file none of its list.
  const mentioned = async () => (await (await fetch(`${origin}/__gallery/folder/mentions?from=${noteId}`)).json()).pages.map((each) => each.slug).sort();
  assert.ok((await mentioned()).includes(idOf("other.md")));
  assert.equal((await post("/__gallery/folder/settings", { hidden: ["markdown", "json", "yaml"] })).status, 200);
  assert.ok(!(await mentioned()).includes(idOf("other.md")), "a hidden format's documents not in @'s list");
  assert.ok(!(await listed()).some(([, format]) => format === "markdown"));

  // Shown again: the same ids, listed, searched.
  const shownAgain = await post("/__gallery/folder/settings", { hidden: [] });
  assert.deepEqual(shownAgain.body.settings.hidden, []);
  const back = await listed();
  assert.ok(back.some(([name, format]) => name === "data.json" && format === "json") && back.some(([name]) => name === "conf.yaml") && back.some(([name]) => name === "note.md"), JSON.stringify(back));
  assert.equal((await tree()).documents.find((doc) => doc.name === "data.json").id, jsonId, "shown again with its id: its favorites and history kept");
  assert.deepEqual(await dirs(), ["app/", "conf/", "deps/", "logs/"], "their folders listed again");
  assert.deepEqual(await searched("柚子"), ["data.json"]);
  assert.ok((await mentioned()).includes(idOf("other.md")));

  // Plain pages hidden, a Gallery document new to the registry (MF-1's second review): its folder listed as soon as it is taken
  // in, whether it was written while no server ran (the start's read) or while one watches (one batch), never one batch late. The
  // folder list is worked out again once the new .html's record says what it is; before, it was the name's format, web-html.
  {
    const galleryPage = (title) => `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="gallery:format" content="1"><title>${title}</title></head>\n<body><main class="doc-page"><header class="doc-header"><h1 class="doc-title">${title}</h1></header>\n<p>正文</p>\n</main></body></html>\n`;
    const other = path.join(temporary, "pages");
    const otherState = path.join(temporary, "pages-state");
    await write(path.join(otherState, "settings.json"), JSON.stringify({ version: 1, hidden: ["web-html"] }));
    await write(path.join(other, "sub", "report.html"), galleryPage("报告"));
    await write(path.join(other, "plain", "page.html"), "<!doctype html>\n<html><head><title>页</title></head><body><p>一</p></body></html>\n");
    const pages = createFolderRuntime({ id: "fp-eee555", root: other, state: otherState, watch: false, token: TOKEN, logger: quiet });
    await pages.ready;
    const pagesServer = http.createServer((request, response) => pages.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    await new Promise((resolve) => pagesServer.listen(0, "127.0.0.1", resolve));
    const at = `http://127.0.0.1:${pagesServer.address().port}`;
    try {
      const treeOf = async (dir = "") => {
        const response = await fetch(`${at}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`);
        return { status: response.status, body: await response.json().catch(() => null) };
      };
      const top = await treeOf();
      assert.deepEqual(top.body.folders.map((folder) => folder.name), ["sub"], `written before the start: its folder listed, the plain page's not (${JSON.stringify(top.body.folders)})`);
      const sub = await treeOf("sub");
      assert.deepEqual([sub.status, sub.body?.documents?.map((doc) => [doc.name, doc.format])], [200, [["report.html", "gallery-html"]]]);
      await write(path.join(other, "later", "new.html"), galleryPage("新的"));
      await pages.noticed(["later/new.html"]);
      assert.deepEqual((await treeOf()).body.folders.map((folder) => folder.name), ["later", "sub"], "written while watched: listed after its one batch");
      assert.equal((await treeOf("later")).status, 200);
    } finally {
      await new Promise((resolve) => pagesServer.close(resolve));
      pagesServer.closeAllConnections?.();
      await pages.close();
    }
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  server.closeAllConnections?.();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
console.log("Checked the plain text formats (MF-1, MF-3): .txt, .log, .json, .yaml and .yml listed, each on the text surface's page (its text in its data, never its markup; a .txt editable, a JSON too, read as JSON, with its tree (MF-7); past 2 MB its page saying so and the file never read whole), searched by their lines; no lockfile listed; every write port but the surface's own refusing them (the edit routes, the Markdown engine itself, a YAML's history and text edit, a JSON's tree edit of keys it has not, properties, a picture, a title or look, a to-do, a data write, 创建副本, 批注, a version's and a review's page), nothing of the folder written, a rename keeping its id and none to a lockfile's name or the root's gallery.json; 显示的格式 hiding a format from the tree, the search, @ and the counts, its id kept as it is hidden and shown again, a hidden .json still served to a plain page whose page its change shows again, a folder of hidden formats alone listed by no read again (刷新, the exclusions, a .gitignore).");
