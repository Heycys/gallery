import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { detectDialect } from "../../src/formats/csv/index.mjs";
import { formats } from "../../src/formats/registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { HIDEABLE_FORMATS, folderSettingsIn } from "../../src/shared/folders.mjs";
import { NEW_FORMATS, NEW_KINDS, newKindOf, plainStarter } from "../../src/shared/new-kinds.mjs";
import { parseJson } from "../../src/shared/json-tree.mjs";
import { blankTable } from "../../src/editor/page/data-view/model.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// MF-17 (D18, D21; docs/folders.md "New documents"): the kinds of file 新建
// makes (src/shared/new-kinds.mjs) held to the format registry, to the hideable formats and to the ＋ menu's own list
// (features/sidebar/newMenu.tsx); what each starts with, in both languages; `POST /__gallery/folder/new` taking each kind and refusing
// the rest (.log, a plain page, an extension that is not the kind's), a JSON made since MF-7 (.json holding {}), a YAML since MF-8
// (.yaml, a command's .yml), a hidden kind made all the same (A3, Q7: its facts `unlisted: "hidden"`), no kind said for the ＋ by the tree, a `newFormat` an earlier build kept in
// settings.json no longer read, none written. The browser's side is
// tests/browser/scenarios/folder-new-menu.mjs (folderNewOther, folderNewTop) and folder-2b.mjs (folderNewKinds).

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-new-kinds-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const TOKEN = "e".repeat(32);

// ---------- the list ----------
{
  assert.deepEqual(NEW_FORMATS, ["gallery-html", "markdown", "xlsx", "csv", "json", "jsonl", "yaml", "text", "latex"], "Gallery document first, Markdown, then the others in the rows' order: the tables together, the data, the texts (JSON: MF-7, YAML: MF-8, a workbook since 0.5.5, LaTeX last)");
  for (const kind of NEW_KINDS) {
    const row = formats.byId(kind.id)?.row;
    assert.ok(row, `${kind.id} is a format of the registry`);
    assert.ok(kind.extension.startsWith(".") && (row.match.extensions ?? []).includes(kind.extension), `${kind.id}: its extension ${kind.extension} is one the registry reads as it`);
    assert.ok(kind.name.test(`x${kind.extension}`) && kind.name.test(`x${kind.extension.toUpperCase()}`), `${kind.id}: its name test takes its own extension, in any case`);
    assert.ok(!kind.name.test("x.log"), `${kind.id}: no .log`);
    if (kind.id !== "gallery-html") assert.ok(HIDEABLE_FORMATS.includes(kind.id), `${kind.id}: a format a folder may hide (the route refuses it then)`);
    assert.equal(newKindOf(kind.id), kind);
  }
  for (const format of ["web-html", "gallery-legacy", "log", "jsonc", "", undefined, null, "__proto__"]) assert.equal(newKindOf(format), undefined, `${format}: no kind`);
  // A JSON (MF-7): made .json, a command's name .json alone (any case).
  const json = newKindOf("json");
  assert.equal(json?.extension, ".json");
  assert.ok(["x.json", "X.JSON", "配置.json"].every((name) => json.name.test(name)) && !["x.jsonl", "x.json5", "x.jsonc", "x.txt", "x.json.bak"].some((name) => json.name.test(name)), "a JSON's names: .json alone");
  // A YAML (MF-8): made .yaml, a command's name .yaml or .yml (any case), nothing else.
  const yaml = newKindOf("yaml");
  assert.equal(yaml?.extension, ".yaml");
  assert.ok(["x.yaml", "x.yml", "X.YML"].every((name) => yaml.name.test(name)) && !["x.json", "x.ymlx", "x.txt", "x.yaml.bak"].some((name) => yaml.name.test(name)), "a YAML's names: .yaml or .yml alone");
  // An Excel workbook: made .xlsx, never an .xlsm (what it holds, and the route: tests/unit/sheet-new.mjs).
  const book = newKindOf("xlsx");
  assert.equal(book?.extension, ".xlsx");
  assert.ok(["x.xlsx", "X.XLSX", "预算.xlsx"].every((name) => book.name.test(name)) && !["x.xlsm", "x.xls", "x.xlsb", "x.xltx", "x.xlsx.bak", "x.csv", "x"].some((name) => book.name.test(name)), "a workbook's names: .xlsx alone");
  // A LaTeX source: made .tex, a command's name .tex alone (a .bib, a .sty: written by the Agent's own tools).
  const latex = newKindOf("latex");
  assert.equal(latex?.extension, ".tex");
  assert.ok(["x.tex", "X.TEX", "论文.tex"].every((name) => latex.name.test(name)) && !["x.bib", "x.sty", "x.cls", "x.ltx", "x.tex.bak", "x.txt"].some((name) => latex.name.test(name)), "a LaTeX source's names: .tex alone");
  assert.ok(NEW_KINDS.filter((kind) => kind.titled).map((kind) => kind.id).join() === "gallery-html,markdown", "only a Gallery document and a Markdown note are renamed by a first title");
  // What each starts with (a Gallery document's and a Markdown note's are the lifecycle's: tests/unit/document-lifecycle.mjs).
  // A CSV and a JSONL a table of four columns over three empty rows (the user's of 2026-12-17, as a database made from the "/"
  // menu has three empty records): named 列 1 to 列 4 (Column 1 to Column 4 where Gallery writes English); a CSV's header and three
  // lines of empty cells, comma separated, LF, read as a header and three rows; a JSONL's three records of the four keys holding "".
  assert.equal(plainStarter("csv", "zh"), "列 1,列 2,列 3,列 4\n,,,\n,,,\n,,,\n");
  assert.equal(plainStarter("csv", "en"), "Column 1,Column 2,Column 3,Column 4\n,,,\n,,,\n,,,\n");
  const dialect = detectDialect(plainStarter("csv", "zh"), { name: "未命名.csv" });
  assert.deepEqual([dialect.delimiter, dialect.header], [",", true], "the new CSV reads as comma separated, its first line a header");
  assert.equal(plainStarter("jsonl", "zh"), '{"列 1":"","列 2":"","列 3":"","列 4":""}\n'.repeat(3));
  assert.equal(plainStarter("jsonl", "en"), '{"Column 1":"","Column 2":"","Column 3":"","Column 4":""}\n'.repeat(3));
  // Its page opens such a blank table on 表格 (a JSONL's else on 记录): every record of the whole file an object of keys holding "".
  const served = (text, done = true) => {
    const rows = text.split("\n").filter(Boolean).map((line, n) => ({ n, tree: parseJson(line).value }));
    return { done, total: rows.length, rows };
  };
  assert.ok(blankTable(served(plainStarter("jsonl", "zh")), "jsonl") && blankTable(served(plainStarter("jsonl", "en")), "jsonl"), "a new JSONL is a blank table");
  assert.ok(!blankTable(served(plainStarter("jsonl", "zh")), "csv"), "a JSONL's alone");
  assert.ok(!blankTable(served('{"列 1":"","列 2":"张三"}\n'), "jsonl"), "a value typed: no longer blank");
  assert.ok(!blankTable(served('{"a":""}\n{}\n'), "jsonl") && !blankTable(served('{"a":""}\n[]\n'), "jsonl") && !blankTable(served('{"a":0}\n'), "jsonl"), "an empty record, an array, a number: no");
  assert.ok(!blankTable(served(""), "jsonl"), "an empty file: no record, 记录 as before");
  assert.ok(!blankTable(served(plainStarter("jsonl", "zh"), false), "jsonl") && !blankTable({ ...served(plainStarter("jsonl", "zh")), total: 9 }, "jsonl"), "not read to its end: no");
  assert.ok(!blankTable({ done: true, total: 1, rows: [{ n: 0, bad: "end", raw: "{" }] }, "jsonl"), "a bad line: no");
  for (const format of ["text", "yaml", "markdown"]) assert.equal(plainStarter(format, "zh") + plainStarter(format, "en"), "", `${format}: empty`);
  // A JSON an empty object and a line break, in either language (its tree opens on it: an empty file is no JSON).
  assert.equal(plainStarter("json", "zh"), "{}\n");
  assert.equal(plainStarter("json", "en"), "{}\n");
  // A .tex the least document there is, in either language (its class and an empty body: no language's package chosen for the reader).
  for (const language of ["zh", "en"]) assert.equal(plainStarter("latex", language), "\\documentclass{article}\n\n\\begin{document}\n\n\\end{document}\n");
  // The ＋ menu's own list: a row for each kind that is not first or second (the Gallery document and Markdown are its own rows).
  const menu = await fs.readFile(path.join(projectRoot, "src/workbench/app/features/sidebar/newMenu.tsx"), "utf8");
  const listed = [...menu.matchAll(/\{ format: '([a-z-]+)', icon:/g)].map((each) => each[1]);
  assert.deepEqual(listed, NEW_FORMATS.slice(2), "新建其他… ›: one row for each other kind, in their order");
  for (const format of ["gallery-html", "markdown"]) assert.ok(menu.includes(`make(id, dir, '${format}', after, under)`), `a row of its own for ${format}`);
  // The user's order of 2026-12-17: the kinds (新建其他… named so since, 其他格式 before), a line, 新建文件夹, 导入为 Gallery 文档….
  assert.ok(["新建 Gallery 文档", "新建 Markdown", "新建其他…", "新建文件夹", "导入为 Gallery 文档…"].map((label) => menu.indexOf(`t('${label}')`)).every((at, index, all) => at > 0 && (index === 0 || at > all[index - 1])), "the order: Gallery document, Markdown, 新建其他…, 新建文件夹, 导入为 Gallery 文档…");
  assert.ok(!menu.includes("t('其他格式')") && !menu.includes("icon: 'blocks'"), "no 其他格式 with the four blocks any more");
  assert.ok(!/useNewFormat|newTip|newFormatOf/.test(await fs.readFile(path.join(projectRoot, "src/workbench/app/features/sidebar/SidebarFolder.tsx"), "utf8")), "no kind remembered by the sidebar");
}

// ---------- a settings.json of an earlier build ----------
{
  const state = path.join(temporary, "state-old");
  await write(path.join(state, "settings.json"), JSON.stringify({ version: 1, exclude: [], gitignore: true, newFormat: "markdown", hidden: ["csv"] }));
  const settings = folderSettingsIn(state);
  assert.ok(!("newFormat" in settings), "the kind an earlier build kept is not read");
  assert.deepEqual(settings.hidden, ["csv"], "the rest as it was");
  await write(path.join(state, "settings.json"), "{ not json");
  assert.ok(!("newFormat" in folderSettingsIn(state)), "a file that does not read: no error");
}

// ---------- the route ----------
const quiet = { warn() {}, info() {} };
const root = path.join(temporary, "folder");
const state = path.join(temporary, "state");
await write(path.join(root, "a.md"), "# A\n");
await write(path.join(root, "sub", "b.md"), "# B\n");
// tree-place's: a folder of three by name (c, d, e), where 新建 puts its row (`place`).
for (const name of ["c", "d", "e"]) await write(path.join(root, "placed", `${name}.md`), `# ${name}\n`);
await write(path.join(state, "settings.json"), JSON.stringify({ version: 1, exclude: [], gitignore: true, newFormat: "markdown" }));
const runtime = createFolderRuntime({ id: "fp-fff666", root, state, watch: false, token: TOKEN, logger: quiet });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const tree = async (dir = "") => (await (await fetch(`${origin}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json());
const read = (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8");
try {
  const before = await tree();
  assert.ok(!("newFormat" in before), "the tree says no kind for the ＋");
  // None said: a Gallery document, whatever the folder holds (a folder of Markdown alone, a stored newFormat of markdown).
  const none = await post("/__gallery/folder/new", { dir: "" });
  assert.deepEqual([none.status, none.body.doc.path, none.body.doc.format], [200, "未命名.html", "gallery-html"], JSON.stringify(none));
  assert.match(await read("未命名.html"), /<meta name="gallery:format" content="1">/, "Gallery's starter");
  // Each kind: its name, its format, what it holds, listed at once; a second: " 2".
  for (const [format, name, text, listedFormat] of [["markdown", "未命名.md", "", "markdown"], ["csv", "未命名.csv", "列 1,列 2,列 3,列 4\n,,,\n,,,\n,,,\n", "csv"], ["jsonl", "未命名.jsonl", '{"列 1":"","列 2":"","列 3":"","列 4":""}\n'.repeat(3), "jsonl"], ["text", "未命名.txt", "", "text"], ["json", "未命名.json", "{}\n", "json"], ["yaml", "未命名.yaml", "", "yaml"], ["latex", "未命名.tex", "\\documentclass{article}\n\n\\begin{document}\n\n\\end{document}\n", "latex"]]) {
    const made = await post("/__gallery/folder/new", { dir: "", format });
    assert.deepEqual([made.status, made.body.doc.path, made.body.doc.format, made.body.doc.dir ?? ""], [200, name, listedFormat, ""], JSON.stringify(made));
    assert.equal(await read(name), text, `${format}: what it holds`);
    assert.ok((await tree()).documents.some((doc) => doc.path === name && doc.format === listedFormat), `${format}: listed at once`);
    const again = await post("/__gallery/folder/new", { dir: "", format });
    assert.equal(again.body.doc.path, name.replace(/(\.[a-z]+)$/, " 2$1"), `${format}: taken, ' 2'`);
    assert.ok(runtime.store().placeholder(made.body.doc.id) === (format === "markdown"), `${format}: a placeholder name only where a first title renames it`);
  }
  // In a folder.
  const inside = await post("/__gallery/folder/new", { dir: "sub", format: "csv" });
  assert.equal(inside.body.doc.path, "sub/未命名.csv", JSON.stringify(inside));
  assert.equal(await read("sub/未命名.csv"), "列 1,列 2,列 3,列 4\n,,,\n,,,\n,,,\n");
  assert.equal((await post("/__gallery/folder/new", { dir: "missing", format: "text" })).status, 404, "a folder that is not there");
  // tree-place (the user's 2026-12-17 item 37): `place`, where 新建 puts its row among the folder's documents (order.json).
  {
    const ids = async () => (await tree("placed")).documents.map((doc) => doc.path);
    assert.deepEqual(await ids(), ["placed/c.md", "placed/d.md", "placed/e.md"], "by name before");
    const d = (await tree("placed")).documents.find((doc) => doc.path === "placed/d.md").id;
    const below = await post("/__gallery/folder/new", { dir: "placed", format: "markdown", place: { after: d } });
    assert.equal(below.status, 200, JSON.stringify(below));
    assert.deepEqual(await ids(), ["placed/c.md", "placed/d.md", "placed/未命名.md", "placed/e.md"], "right below the one open (by name it would be last)");
    const end = await post("/__gallery/folder/new", { dir: "placed", format: "text", place: {} });
    assert.deepEqual(await ids(), ["placed/c.md", "placed/d.md", "placed/未命名.md", "placed/e.md", "placed/未命名.txt"], "{}: at its end");
    const other = (await tree("sub")).documents.find((doc) => doc.path === "sub/b.md").id;
    const elsewhere = await post("/__gallery/folder/new", { dir: "placed", format: "csv", place: { after: other } });
    assert.equal(elsewhere.status, 200);
    assert.equal((await ids()).at(-1), "placed/未命名.csv", "one not in that folder: at its end");
    // Its first title renames it (titled): the id stays, so does its place.
    const renamed = await post("/__gallery/folder/titled", { slug: below.body.doc.id, title: "Aaa" });
    assert.equal(renamed.status, 200, JSON.stringify(renamed));
    assert.deepEqual((await ids()).slice(0, 4), ["placed/c.md", "placed/d.md", "placed/Aaa.md", "placed/e.md"], "renamed by its title: still below d");
    // 全部文件 (folder/entries, by the disk's names) puts the new ones as the column does: Aaa.md below d.md, the two of {} at the end.
    const entries = async () => (await (await fetch(`${origin}/__gallery/folder/entries?dir=placed`)).json()).files.map((file) => file.path);
    assert.deepEqual(await entries(), ["placed/c.md", "placed/d.md", "placed/Aaa.md", "placed/e.md", "placed/未命名.txt", "placed/未命名.csv"], "全部文件: the same places");
    // No list written (the review's: 新建 never fixes the folder's order): only each new one's anchor (order.json's `after`).
    const stored = async () => JSON.parse(await fs.readFile(path.join(state, "order.json"), "utf8")).dirs.placed;
    assert.deepEqual((await stored()).docs, [], "no list of the folder's documents");
    assert.deepEqual(Object.keys((await stored()).after), [below.body.doc.id, end.body.doc.id, elsewhere.body.doc.id], "an anchor for each new one");
    // None (a command's): by name among the rest (before the ones put at the end), no anchor.
    const command = await post("/__gallery/folder/new", { dir: "placed", format: "markdown" });
    assert.deepEqual(await ids(), ["placed/c.md", "placed/d.md", "placed/Aaa.md", "placed/e.md", command.body.doc.path, "placed/未命名.txt", "placed/未命名.csv"], "no place: by name, before the ones put at the end");
    assert.ok(!JSON.stringify(await stored()).includes(command.body.doc.id), "a command's new file in no list, no anchor");
    // The rest still by name (the review's repro): e.md renamed b0.md goes up to its name's place; a file another program writes (a0.md)
    // sorts in by name too, not after a list.
    const e = (await tree("placed")).documents.find((doc) => doc.path === "placed/e.md").id;
    assert.equal((await post("/__gallery/folder/rename", { slug: e, name: "b0.md" })).status, 200);
    await write(path.join(root, "placed", "a0.md"), "# a0\n");
    assert.equal((await post("/__gallery/folder/refresh", {})).status, 200);
    assert.deepEqual(await ids(), ["placed/a0.md", "placed/b0.md", "placed/c.md", "placed/d.md", "placed/Aaa.md", command.body.doc.path, "placed/未命名.txt", "placed/未命名.csv"], "renamed and added: by name, the new ones where 新建 put them");
    // A new one below a new one: in turn below it; two below the same one: the latest nearest it.
    const under = await post("/__gallery/folder/new", { dir: "placed", format: "text", place: { after: below.body.doc.id } });
    const nearer = await post("/__gallery/folder/new", { dir: "placed", format: "csv", place: { after: d } });
    const at = async (doc) => (await tree("placed")).documents.findIndex((each) => each.id === doc.body.doc.id);
    assert.deepEqual([await at(nearer) - (await ids()).indexOf("placed/d.md"), await at(below) - await at(nearer), await at(under) - await at(below)], [1, 1, 1], JSON.stringify(await ids()));
    // A drag writes the whole level (the column's order of then): the anchors of that folder gone, the order as it showed.
    const shown = (await tree("placed")).documents.map((doc) => doc.id);
    assert.equal((await post("/__gallery/folder/order", { dir: "placed", docs: shown })).status, 200);
    assert.ok(!("after" in (await stored())), "a drag's list: no anchors left");
    assert.deepEqual((await tree("placed")).documents.map((doc) => doc.id), shown, "as it showed");
    for (const doc of (await tree("placed")).documents) await fs.rm(path.join(root, ...doc.path.split("/")));
  }
  // What is no kind, and a name that is not its kind's: refused, nothing written.
  const files = async () => (await fs.readdir(root)).sort().join("|");
  const snapshot = await files();
  for (const format of ["web-html", "log", "gallery-legacy", "html", 5, ""]) {
    const refused = await post("/__gallery/folder/new", { dir: "", format });
    assert.deepEqual([refused.status, refused.body.ok], [400, false], `${format}: refused ${JSON.stringify(refused.body)}`);
  }
  for (const [format, name] of [["text", "x.log"], ["text", "x.md"], ["csv", "x.tsv"], ["jsonl", "x.ndjson"], ["csv", "x.txt"], ["markdown", "x.txt"], ["gallery-html", "x.csv"], ["json", "x.jsonl"], ["json", "x.txt"], ["jsonl", "x.json"], ["text", "x.json"], ["yaml", "x.json"], ["yaml", "x.txt"], ["text", "x.yaml"], ["json", "x.yaml"], ["latex", "x.bib"], ["latex", "x.txt"], ["text", "x.tex"]]) {
    const refused = await post("/__gallery/folder/new", { dir: "", format, name });
    assert.deepEqual([refused.status, refused.body.reason], [400, "name"], `${format} named ${name}: refused ${JSON.stringify(refused.body)}`);
  }
  assert.equal(await files(), snapshot, "nothing written by a refusal");
  // By a command's name: its file, the starter; taken: 409.
  const named = await post("/__gallery/folder/new", { dir: "", format: "csv", name: "客户.csv" });
  assert.deepEqual([named.status, named.body.doc.path, await read("客户.csv")], [200, "客户.csv", "列 1,列 2,列 3,列 4\n,,,\n,,,\n,,,\n"]);
  assert.equal((await post("/__gallery/folder/new", { dir: "", format: "csv", name: "客户.csv" })).status, 409, "taken: never written over");
  assert.ok(!runtime.store().placeholder(named.body.doc.id), "a named file is no draft");
  // A JSON named by a command: its file, {} and a line break, listed as a JSON.
  const config = await post("/__gallery/folder/new", { dir: "", format: "json", name: "配置.json" });
  assert.deepEqual([config.status, config.body.doc.path, config.body.doc.format, await read("配置.json")], [200, "配置.json", "json", "{}\n"], JSON.stringify(config));
  // A YAML named .yml by a command: its file, empty, listed as a YAML.
  const yml = await post("/__gallery/folder/new", { dir: "", format: "yaml", name: "配置.yml" });
  assert.deepEqual([yml.status, yml.body.doc.path, yml.body.doc.format, await read("配置.yml")], [200, "配置.yml", "yaml", ""], JSON.stringify(yml));
  // The settings card's write drops the kind an earlier build kept.
  const hidden = await post("/__gallery/folder/settings", { hidden: ["csv"] });
  assert.equal(hidden.status, 200, JSON.stringify(hidden));
  assert.ok(!("newFormat" in JSON.parse(await fs.readFile(path.join(state, "settings.json"), "utf8"))), "settings.json written without it");
  // A hidden kind (A3, Q7): made all the same, its facts saying the column does not list it (400 `hidden` before).
  const madeHidden = await post("/__gallery/folder/new", { dir: "", format: "csv" });
  assert.deepEqual([madeHidden.status, madeHidden.body.doc?.unlisted], [200, "hidden"], JSON.stringify(madeHidden));
  assert.ok((await fs.readdir(root)).includes(madeHidden.body.doc.path), "the table made");
  assert.equal((await post("/__gallery/folder/new", { dir: "", format: "csv", name: "命令.csv" })).status, 200, "named by a command: made though hidden");
  assert.equal((await post("/__gallery/folder/new", { dir: "", format: "text" })).status, 200, "a kind not hidden: made");
  // Nothing wrote a kind into settings.json along the way.
  assert.ok(!("newFormat" in JSON.parse(await fs.readFile(path.join(state, "settings.json"), "utf8"))), "no kind kept");
} finally {
  await new Promise((resolve) => server.close(resolve));
  server.closeAllConnections?.();
  await runtime.close();
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
console.log("Checked what 新建 makes (MF-17): the kinds held to the registry and the ＋ menu, the starters in both languages, the route taking each kind (a Gallery document when none is said), refusing .log, a plain page and a name of another kind, a JSON made since MF-7 ({} and a line break), a YAML since MF-8 (.yaml, a command's .yml), a hidden kind made all the same (unlisted hidden), an earlier build's newFormat no longer read, and `place` (tree-place): right below the document open, at the folder's end, by name with none, the same in 全部文件, the rest of the folder still by name (an anchor each, no list), gone at a drag.");
