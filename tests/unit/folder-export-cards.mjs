import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import nodeFs from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addFolder, forgetFolder, readFolders } from "../../src/shared/folders.mjs";
import { forgetCatalog } from "../../src/shared/component-catalog.mjs";
import { globalPlaces } from "../../src/shared/gallery-paths.mjs";
import { projectBase } from "../../src/shared/workspace-address.mjs";

// What the offline file of a registered folder's Gallery document embeds of what its blocks read of the documents (the cards'
// facts: context.workspace; src/server/folder-snapshot.mjs, docs/folders.md "Exported"), by each of its three ways out: the
// workbench's 导出 (the folder runtime's /__gallery/transfer/export), gallery export <file.html> with no server (a runtime of
// the folder made by the command) and with one (the server's runtime: /__gallery/folder/export-snapshot). Two folders registered, A's 计划.html holding to-dos, a keyed table and a block of the user's
// that reads the documents: the file holds A's to-dos (its Markdown note's among them), its own document's facts under its
// Native ID and the table its block asked for, of the kinds its blocks were seen to query alone (none seen: every kind), and
// nothing of B, no file id, no folder's id, no fp-; nothing is written into the user's folders. A file opened by itself (no
// folder): itself alone. The snapshot itself (folderSnapshot): the user's words kept as written whatever they look like (a
// to-do or a cell of a file id's shape, a column named folder), one of the folder's own ids in them embedding nothing (said
// by the command); a document of no id of its own named "doc" in its offline file.

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-export-cards-"));
const data = process.env.GALLERY_DATA_DIR;
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const PLAN = "3e3e3e3e-0000-4000-8000-00000000000a";
const HOME = "3e3e3e3e-0000-4000-8000-00000000000b";
const ALONE = "3e3e3e3e-0000-4000-8000-00000000000c";
const doc = (title, id, body) => `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<meta name="gallery:id" content="${id}">\n<title>${title}</title>\n</head>\n<body>\n<main class="doc-page" data-doc-id="${id}">\n  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>\n${body}\n</main>\n</body>\n</html>\n`;
const TABLE = '<div class="doc-table-wrap" data-doc-chart-source="q4"><table>\n<thead><tr><th>任务</th><th>负责人</th></tr></thead>\n<tbody><tr><td>写周报</td><td>我</td></tr><tr><td>开会</td><td>小王</td></tr><tr><td>复盘</td><td>我</td></tr></tbody>\n</table></div>';
// A block of the user's, placed in documents, that reads the documents (its needs: workspace).
async function workBlock(components) {
  const folder = path.join(components, "local", "work");
  await write(path.join(folder, "kit.js"), 'DocKit.component({ id: "local/work", async mount(host, context) { const out = document.createElement("p"); out.className = "work-out"; host.append(out); try { const todos = await context.workspace.query("todos", { done: false }); out.textContent = todos.data.map((todo) => todo.text).join("、"); } catch (error) { out.textContent = "offline: " + error.code; } } });\n');
  await write(path.join(folder, "template.html"), '<div data-doc-component="local/work"></div>\n');
  await write(path.join(folder, "component.json"), JSON.stringify({ id: "local/work", apiVersion: 1, version: "1.0.0", name: { zh: "我的工作", en: "My work" }, description: { zh: "文档里的待办", en: "The documents' to-dos" }, words: "work", parts: {}, runtime: { generated: [":scope > .work-out"] }, places: ["document"], needs: ["workspace"] }, null, 2));
}
// Every file and folder under `root`, as paths from it.
async function entries(root) {
  const found = [];
  const walk = async (folder) => {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const at = path.join(folder, entry.name);
      found.push(path.relative(root, at));
      if (entry.isDirectory()) await walk(at);
    }
  };
  await walk(root);
  return found.sort();
}
// Every file id the FileRegistry holds (each shard: <data>/**/files.json) and every registered folder's id.
async function idsKept() {
  const registry = readFolders();
  const ids = new Set([...registry.folders, ...registry.forgotten].map((entry) => entry.id));
  const walk = async (folder) => {
    for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const at = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(at);
      else if (entry.name === "files.json") {
        const shard = JSON.parse(await fs.readFile(at, "utf8").catch(() => "{}"));
        for (const id of Object.keys(shard.files ?? {})) ids.add(id);
      }
    }
  };
  await walk(data);
  return [...ids].filter((id) => /^(fp-)?[a-z2-7]{26}$/.test(id)).map((id) => id.replace(/^fp-/, ""));
}
const FILE_ID = /(?<![a-z2-7])[a-z2-7]{25}[aeimquy4](?![a-z2-7])/;
// The snapshot an offline file embeds (its script[data-doc-snapshot]), or null for none.
const snapshotOf = (text) => {
  const found = /<script type="application\/json" data-doc-snapshot data-at="([^"]+)">([\s\S]*?)<\/script>/.exec(text ?? "");
  return found ? JSON.parse(found[2]) : null;
};
// gallery export <file> --out <out>, run from the source with `env` beside the tests' own (never a spawnSync: the server it
// asks runs in this process).
async function galleryExport(file, out, env = {}, { hint = false } = {}) {
  const given = { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", ...env };
  for (const [name, value] of Object.entries(env)) if (value === undefined) delete given[name];
  const child = spawn(process.execPath, [path.join(repo, "src", "cli", "bin.mjs"), "export", file, "--out", out], { env: given, cwd: temporary });
  let said = "";
  child.stdout.on("data", (chunk) => { said += chunk; });
  child.stderr.on("data", (chunk) => { said += chunk; });
  const timer = setTimeout(() => child.kill(), 180_000);
  const code = await new Promise((resolve) => child.on("close", resolve));
  clearTimeout(timer);
  assert.equal(code, 0, `gallery export ${file}: ${said}`);
  if (hint) assert.ok(said.includes("提示："), `gallery export ${file} said no hint: ${said}`);
  else assert.ok(!said.includes("提示："), `gallery export ${file} said: ${said}`);
  return said;
}
// Every kind a snapshot can hold, none of them seen queried: the export embeds them all (0.4.3's).
const EVERY = ["todos", "recent", "stats", "activity", "document"];
// What an export of A's 计划.html must hold, and must not: `keys` the snapshot's (the kinds its blocks were seen to query, every
// kind where none was; `tables` where it asked for its table).
async function checkPlan(text, label, { keys }) {
  const snapshot = snapshotOf(text);
  assert.ok(snapshot, `${label}: a snapshot embedded`);
  assert.deepEqual(Object.keys(snapshot).sort(), [...keys].sort(), `${label}: the kinds its blocks were seen to query alone: ${JSON.stringify(Object.keys(snapshot))}`);
  assert.deepEqual(snapshot.todos.map((todo) => todo.text).sort(), ["买菜", "开会", "写周报"].sort(), `${label}: A's to-dos, its Markdown note's among them: ${JSON.stringify(snapshot.todos)}`);
  const note = snapshot.todos.find((todo) => todo.text === "买菜");
  const own = snapshot.todos.filter((todo) => todo.text !== "买菜");
  assert.ok(own.every((todo) => todo.slug === PLAN && todo.ref.slug === PLAN && todo.title === "季度计划"), `${label}: its own to-dos under its Native ID (the file's main[data-doc-id])`);
  assert.equal(note.slug, "doc-1", `${label}: the note named by the export's number (a slug's shape)`);
  assert.equal(note.ref.slug, "doc-1");
  assert.equal(snapshot.document?.slug, PLAN, `${label}: its own document's facts, by its Native ID`);
  assert.equal(snapshot.document.title, "季度计划");
  if (keys.includes("recent")) assert.deepEqual(snapshot.recent.map((entry) => entry.slug).sort(), [PLAN, "doc-1"].sort(), `${label}: A's documents alone`);
  if (keys.includes("stats")) assert.equal(snapshot.stats.documents, 2, `${label}: A's two documents counted`);
  if (keys.includes("activity")) assert.ok(Array.isArray(snapshot.activity), `${label}: an activity`);
  const table = keys.includes("tables");
  if (table) {
    assert.deepEqual(Object.keys(snapshot.tables ?? {}), [`${PLAN}#q4`], `${label}: the table its block asked for: ${JSON.stringify(snapshot.tables)}`);
    assert.deepEqual(snapshot.tables[`${PLAN}#q4`].rows.map((row) => row.values["任务"]), ["写周报", "开会", "复盘"]);
    assert.equal(snapshot.tables[`${PLAN}#q4`].total, 3);
  } else assert.equal(snapshot.tables, undefined, `${label}: no table asked for yet`);
  const json = JSON.stringify(snapshot);
  assert.ok(!json.includes("folder"), `${label}: no answer names a folder: ${json}`);
  assert.ok(!FILE_ID.test(json), `${label}: nothing of a file id's shape in the snapshot: ${json}`);
  assert.ok(!/fp-/.test(json), `${label}: no fp- in the snapshot`);
  for (const words of ["B 的秘密待办", "家里", "家.html"]) assert.ok(!text.includes(words), `${label}: nothing of B (${words})`);
  for (const words of ["笔记/随手.md", "随手.md"]) assert.ok(!json.includes(words), `${label}: no path of the folder's (${words})`);
  const leaked = (await idsKept()).filter((id) => text.includes(id));
  assert.deepEqual(leaked, [], `${label}: no file id, no folder's id`);
  assert.ok(!/fp-[a-z2-7]{26}/.test(text), `${label}: no folder's id in the file`);
}

let service = null;
const added = [];
try {
  // ---------- the snapshot itself (folderSnapshot): the user's words kept as written, whatever they look like ----------
  {
    const { OWN_NAME, folderSnapshot, ownName, withOwnName } = await import("../../src/server/folder-snapshot.mjs");
    const { textFacts } = await import("../../src/workbench/index.mjs");
    const OWN = `${"a".repeat(25)}q`; // the folder's documents' file ids, and its id
    const NOTE = `${"b".repeat(25)}e`;
    const FOLDER = `fp-${"c".repeat(25)}q`;
    const LOOKS = "abcdefghijklmnopqrstuvwxya"; // the user's words of a file id's shape (src/core/ids.mjs isFileId)
    const NATIVE = "3e3e3e3e-0000-4000-8000-0000000000aa";
    const page = (todos) => `<main class="doc-page" data-doc-id="${NATIVE}"><header class="doc-header"><h1 class="doc-title">计划</h1></header>\n<ul class="doc-todo">${todos.map((todo) => `<li>${todo}</li>`).join("")}</ul>\n<div class="doc-table-wrap" data-doc-chart-source="q4"><table><thead><tr><th>任务</th><th>folder</th><th>编号</th></tr></thead>\n<tbody><tr><td>写周报</td><td>工作</td><td>${LOOKS}</td></tr><tr><td>开会</td><td>家</td><td>x1</td></tr></tbody></table></div></main>`;
    const made = async (ownTodos, asked) => {
      const texts = new Map([[OWN, page(ownTodos)], [NOTE, '<main><ul class="doc-todo"><li>买菜</li></ul></main>']]);
      const factsOf = async (id) => ({ slug: id, folder: FOLDER, title: id === OWN ? "计划" : LOOKS, icon: null, created: 1, edited: id === OWN ? 2 : 1, ...textFacts(texts.get(id), texts.get(id)) });
      return folderSnapshot({ own: { id: OWN, name: NATIVE }, docs: [{ id: OWN, path: "计划.html" }, { id: NOTE, path: "笔记.md" }], factsOf, textOf: async (id) => ({ source: texts.get(id), text: texts.get(id) }), asked, folder: FOLDER });
    };
    const words = [LOOKS, `fp-${LOOKS.slice(0, 25)}q`, "普通的事"];
    const every = await made(words, { tables: [`${OWN}#q4`], kinds: null });
    assert.deepEqual(Object.keys(every).sort(), [...EVERY, "tables"].sort(), "none seen queried: every kind");
    assert.deepEqual(every.todos.map((todo) => [todo.text, todo.slug]), [...words.map((text) => [text, NATIVE]), ["买菜", "doc-1"]], `the to-dos as written: ${JSON.stringify(every.todos)}`);
    assert.ok(every.todos.every((todo) => !("folder" in todo)), "no answer names a folder");
    assert.deepEqual(every.recent.map((entry) => [entry.title, entry.slug]), [["计划", NATIVE], [LOOKS, "doc-1"]], "a title of a file id's shape kept");
    assert.equal(every.document.slug, NATIVE);
    const table = every.tables[`${NATIVE}#q4`];
    assert.deepEqual(table?.columns, ["任务", "folder", "编号"], "a column named folder kept");
    assert.deepEqual(table.rows.map((row) => row.values), [{ 任务: "写周报", folder: "工作", 编号: LOOKS }, { 任务: "开会", folder: "家", 编号: "x1" }], "its cells as written");
    assert.deepEqual(table.rows.map((row) => row.words), [{ 任务: "写周报", folder: "工作", 编号: LOOKS }, { 任务: "开会", folder: "家", 编号: "x1" }]);
    const json = JSON.stringify(every);
    for (const id of [OWN, NOTE, FOLDER.slice(3)]) assert.ok(!json.includes(id), `none of the folder's ids (${id})`);
    // The kinds its blocks were seen to query alone, a table among them where asked.
    assert.deepEqual(Object.keys(await made(words, { tables: [], kinds: ["todos"] })), ["todos"], "todos alone");
    assert.deepEqual(Object.keys(await made(words, { tables: [`${OWN}#q4`], kinds: ["todos", "table", "document"] })).sort(), ["document", "tables", "todos"]);
    // One of the folder's own ids, each known, in what it would embed: nothing embedded (the caller says so).
    for (const [leak, label] of [[OWN, "its own file id"], [NOTE, "another document's"], [FOLDER.slice(3), "the folder's id"]]) {
      await assert.rejects(made([leak, "普通的事"], { tables: [], kinds: null }), (error) => error.reason === "leak", label);
    }
    // What its offline file's main says it is (the kit's ownDocument()): its data-doc-id, its Native ID, or "doc"; given the
    // copy where the main has none.
    const head = (meta, main) => `<!DOCTYPE html>\n<html>\n<head>\n<meta name="gallery:format" content="1">\n${meta}<title>t</title>\n</head>\n<body>\n${main}\n<p>x</p></main>\n</body>\n</html>\n`;
    assert.equal(ownName(head("", `<main class="doc-page" data-doc-id="${NATIVE}">`)), NATIVE);
    assert.equal(ownName(head(`<meta name="gallery:id" content="${NATIVE}">\n`, '<main class="doc-page">')), NATIVE);
    assert.equal(ownName(head("", '<main class="doc-page">')), OWN_NAME);
    assert.equal(OWN_NAME, "doc");
    assert.match(withOwnName(head("", '<main class="doc-page">'), "doc"), /<main class="doc-page" data-doc-id="doc">/);
    assert.match(withOwnName(head("", '<main class="doc-page" data-doc-id="">'), "doc"), /<main class="doc-page" data-doc-id="doc">/);
    const named = head("", `<main class="doc-page" data-doc-id="${NATIVE}">`);
    assert.equal(withOwnName(named, "doc"), named, "a main of its own id untouched");
  }

  // The user's blocks are the asset folder's components/ (shared/component-catalog.mjs).
  await workBlock(globalPlaces().components);
  forgetCatalog();
  const A = path.join(temporary, "工作");
  const B = path.join(temporary, "家");
  const plan = path.join(A, "计划.html");
  await write(plan, doc("季度计划", PLAN, `  <ul class="doc-todo"><li>写周报</li><li data-checked="true">开会</li></ul>\n  ${TABLE}\n  <div data-doc-component="local/work"></div>`));
  await write(path.join(A, "笔记", "随手.md"), "# 随手\n\n- [ ] 买菜\n");
  await write(path.join(B, "家.html"), doc("家里", HOME, '  <ul class="doc-todo"><li>B 的秘密待办</li></ul>\n  <div data-doc-component="local/work"></div>'));
  const [addedA, addedB] = [await addFolder(A), await addFolder(B)];
  assert.ok(addedA.added && addedB.added, JSON.stringify([addedA, addedB]));
  added.push(A, B);
  const before = { A: await entries(A), B: await entries(B) };
  const out = path.join(temporary, "导出");

  // ---------- gallery export with no server: a runtime of the folder made by the command ----------
  await galleryExport(plan, path.join(out, "command.html"));
  // None of its blocks seen querying yet (no page of it opened): every kind, as 0.4.3's export embeds.
  await checkPlan(await fs.readFile(path.join(out, "command.html"), "utf8"), "the command", { keys: EVERY });

  // ---------- the server's: the workbench's 导出 and the command while it runs ----------
  const { startProductionServer } = await import("../../src/server/production.mjs");
  const ports = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "");
  service = await startProductionServer({ port: ports ? Number(ports[1]) + 41 : 0, web: null, signals: false, log: { log() {}, warn() {}, error: console.error } });
  const origin = `http://127.0.0.1:${service.port}`;
  const base = projectBase(addedA.id);
  const info = await fetch(`${origin}/__gallery/workspace/info`).then((response) => response.json());
  const post = (route, body, token = info.token) => fetch(`${origin}${base}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
  const located = await post("/__gallery/folder/locate", { path: "计划.html" }).then((response) => response.json());
  const planId = located.doc?.id;
  assert.ok(planId && /^[a-z2-7]{26}$/.test(planId), `its file id: ${JSON.stringify(located)}`);
  // Its block asks for its table on the page: the query is a read alone, keeping nothing whatever it names (Astra's security
  // review of 2026-12-12: a GET wrote what a later export embeds); the page says what its blocks asked afterwards (the editor's
  // cards-asked.mjs: POST workspace/asked, checked as any write), kept for its export with the kind it queried.
  const asked = path.join(data, "folders", addedA.id.replace(/^fp-/, ""), "cards-asked", `${planId}.json`);
  const query = await fetch(`${origin}${base}/__gallery/workspace/query?kind=table&options=${encodeURIComponent(JSON.stringify({ slug: planId, key: "q4" }))}&doc=${planId}`).then((response) => response.json());
  assert.equal(query.ok, true, JSON.stringify(query));
  assert.equal(query.data.rows.length, 3);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(nodeFs.existsSync(asked), false, "a GET of the query keeps nothing, &doc= or not");
  const tableAsk = { doc: planId, kind: "table", table: `${planId}#q4` };
  const askedRoute = `${origin}${base}/__gallery/workspace/asked`;
  assert.equal((await post("/__gallery/workspace/asked", tableAsk, "x".repeat(64))).status, 403, "another token: refused");
  assert.equal((await fetch(askedRoute, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(tableAsk) })).status, 403, "no Origin: refused");
  assert.equal((await fetch(askedRoute, { method: "POST", headers: { Origin: "http://evil.example", "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(tableAsk) })).status, 403, "another site's Origin: refused");
  assert.equal((await fetch(askedRoute, { headers: { "X-Gallery-Token": info.token } })).status, 405, "a GET of it: refused");
  assert.equal(nodeFs.existsSync(asked), false, "nothing kept by a refused word");
  const told = await post("/__gallery/workspace/asked", tableAsk).then((response) => response.json());
  assert.equal(told.ok, true, JSON.stringify(told));
  assert.deepEqual(JSON.parse(await fs.readFile(asked, "utf8")), { tables: [`${planId}#q4`], kinds: ["table"] }, "the table asked for and its kind kept in the folder's data, never the folder");
  // Each kind it queries kept too (its own document's, its to-dos); of no document of the folder's, of a kind or a table of no
  // shape, refused and nothing kept.
  for (const kind of ["todos", "document"]) assert.equal((await post("/__gallery/workspace/asked", { doc: planId, kind })).status, 200, kind);
  assert.equal((await post("/__gallery/workspace/asked", { doc: "a".repeat(26), kind: "recent" })).status, 404, "no document of the folder's");
  assert.equal((await post("/__gallery/workspace/asked", { doc: planId, kind: "nothing" })).status, 400, "a kind it does not know");
  for (const table of ["x", "x#", "#q4", "x#y#z", "X Y#q4", 7]) assert.equal((await post("/__gallery/workspace/asked", { doc: planId, kind: "table", table })).status, 400, `a table of no shape: ${table}`);
  assert.equal((await post("/__gallery/workspace/asked", { doc: planId, kind: "recent", table: `${planId}#q4` })).status, 400, "a table with another kind");
  await fetch(`${origin}${base}/__gallery/workspace/query?kind=stats&options=%7B%7D&doc=${planId}`);
  await fetch(`${origin}${base}/__gallery/workspace/query?kind=recent&options=%7B%7D`);
  const keptNow = async () => JSON.parse(await fs.readFile(asked, "utf8"));
  assert.deepEqual(await fs.readdir(path.dirname(asked)), [`${planId}.json`], "kept for that document alone");
  assert.deepEqual(await keptNow(), { tables: [`${planId}#q4`], kinds: ["todos", "table", "document"] }, "the kinds in their order");
  // What it embeds from now on: those kinds alone (no recent, stats, activity: the privacy of the folder's other documents).
  const SEEN = ["todos", "document", "tables"];
  // The workbench's 导出.
  const exported = await post("/__gallery/transfer/export", { slug: planId, options: { format: "html", content: "everything", subpages: false, folders: false, paper: "A4", scale: 1 } });
  const exportedText = Buffer.from(await exported.arrayBuffer()).toString("utf8");
  assert.equal(exported.status, 200, exportedText.slice(0, 300));
  await checkPlan(exportedText, "the workbench's 导出", { keys: SEEN });
  // What the command asks the server for: the token's alone, a Gallery document of the folder's alone.
  const said = await post("/__gallery/folder/export-snapshot", { slug: planId }).then((response) => response.json());
  assert.equal(said.ok, true, JSON.stringify(said));
  assert.deepEqual(said.snapshot.document.slug, PLAN);
  assert.equal((await post("/__gallery/folder/export-snapshot", { slug: planId }, "x".repeat(32))).status, 403, "no token, no snapshot");
  assert.equal((await post("/__gallery/folder/export-snapshot", { slug: "a".repeat(26) })).status, 404, "no such document");
  const noteId = (await post("/__gallery/folder/locate", { path: "笔记/随手.md" }).then((response) => response.json())).doc?.id;
  assert.ok(noteId);
  assert.equal((await post("/__gallery/folder/export-snapshot", { slug: noteId })).status, 404, "a Markdown document has no offline file of a Gallery document's");
  // The command while the server runs: the server's runtime answers (its registry, its documents).
  const { mountFile } = await import("../../src/server/file-mount.mjs");
  const mounted = await mountFile(plan);
  assert.equal(mounted.served?.docId, planId, "the command finds the server and asks it");
  await mounted.close();
  await galleryExport(plan, path.join(out, "served.html"));
  await checkPlan(await fs.readFile(path.join(out, "served.html"), "utf8"), "the command while the server runs", { keys: SEEN });
  await service.close();
  service = null;

  // ---------- the server gone: the command's own runtime reads the table asked for, as kept ----------
  await galleryExport(plan, path.join(out, "after.html"));
  await checkPlan(await fs.readFile(path.join(out, "after.html"), "utf8"), "the command after the server", { keys: SEEN });
  // A document that holds one of the folder's ids in its own words (here its own file id): exported, its cards' facts not
  // embedded, said in a line.
  const planText = await fs.readFile(plan, "utf8");
  await fs.writeFile(plan, planText.replace("<li>写周报</li>", `<li>写周报</li><li>${planId}</li>`));
  const leakSaid = await galleryExport(plan, path.join(out, "leak.html"), {}, { hint: true });
  assert.ok(leakSaid.includes("只属于这台电脑的编号"), leakSaid);
  const leakText = await fs.readFile(path.join(out, "leak.html"), "utf8");
  assert.equal(snapshotOf(leakText), null, "no snapshot embedded");
  assert.ok(leakText.includes("季度计划"), "the file made");
  await fs.writeFile(plan, planText);

  // ---------- a file opened by itself: itself alone ----------
  const alone = path.join(temporary, "别处", "单独.html");
  await write(alone, doc("单独", ALONE, '  <ul class="doc-todo"><li>单独的事</li></ul>\n  <div data-doc-component="local/work"></div>'));
  await galleryExport(alone, path.join(out, "alone.html"));
  const aloneText = await fs.readFile(path.join(out, "alone.html"), "utf8");
  const aloneSnapshot = snapshotOf(aloneText);
  assert.deepEqual(aloneSnapshot?.todos?.map((todo) => [todo.text, todo.slug]), [["单独的事", ALONE]], JSON.stringify(aloneSnapshot));
  assert.equal(aloneSnapshot.document.slug, ALONE);
  assert.equal(aloneSnapshot.stats.documents, 1);
  for (const words of ["写周报", "买菜", "B 的秘密待办"]) assert.ok(!aloneText.includes(words), `nothing of a folder's (${words})`);
  assert.deepEqual((await idsKept()).filter((id) => aloneText.includes(id)), [], "no file id");

  // ---------- a document whose blocks read nothing of the documents embeds nothing ----------
// (Of no id of its own: its main left as written.)
  const noId = (title, body) => `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<title>${title}</title>\n</head>\n<body>\n<main class="doc-page">\n  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>\n${body}\n</main>\n</body>\n</html>\n`;
  const plain = path.join(A, "普通.html");
  await write(plain, noId("普通", '  <ul class="doc-todo"><li>普通的事</li></ul>'));
  await galleryExport(plain, path.join(out, "plain.html"));
  const plainText = await fs.readFile(path.join(out, "plain.html"), "utf8");
  assert.equal(snapshotOf(plainText), null, "no block reads them: no snapshot");
  assert.ok(!/<main\b[^>]*data-doc-id/.test(plainText), `its main as written: ${/<main\b[^>]*>/.exec(plainText)?.[0]}`);
  await fs.rm(plain);

  // ---------- a document of no id of its own (no Native ID, its main no data-doc-id) whose block reads them ----------
  // Its offline file's main named "doc" (what the kit's ownDocument() reads there), its own facts by that name; the file itself
  // untouched.
  const drafted = path.join(A, "手写.html");
  await write(drafted, noId("手写", '  <ul class="doc-todo"><li>手写的事</li></ul>\n  <div data-doc-component="local/work"></div>'));
  const draftedBefore = await fs.readFile(drafted, "utf8");
  await galleryExport(drafted, path.join(out, "drafted.html"));
  const draftedText = await fs.readFile(path.join(out, "drafted.html"), "utf8");
  assert.match(/<main\b[^>]*>/.exec(draftedText)?.[0] ?? "", /data-doc-id="doc"/, "its offline file's main named doc");
  const draftedSnapshot = snapshotOf(draftedText);
  assert.equal(draftedSnapshot?.document?.slug, "doc", `its own document by that name: ${JSON.stringify(draftedSnapshot?.document)}`);
  assert.equal(draftedSnapshot.document.title, "手写");
  assert.deepEqual(draftedSnapshot.todos.filter((todo) => todo.text === "手写的事").map((todo) => [todo.slug, todo.ref.slug]), [["doc", "doc"]]);
  assert.ok(draftedSnapshot.todos.filter((todo) => todo.text !== "手写的事").every((todo) => /^doc-\d+$/.test(todo.slug)), JSON.stringify(draftedSnapshot.todos));
  assert.deepEqual((await idsKept()).filter((id) => draftedText.includes(id)), [], "no file id");
  assert.equal(await fs.readFile(drafted, "utf8"), draftedBefore, "the file itself untouched");
  await fs.rm(drafted);

  // ---------- nothing written into the user's folders ----------
  assert.deepEqual(await entries(A), before.A, "nothing of Gallery's in folder A");
  assert.deepEqual(await entries(B), before.B, "nor in B");
  console.log("folder-export-cards: ok");
} finally {
  await service?.close().catch(() => {});
  // The folders forgotten: the tests' data folder is every unit file's in one run (tests/unit/run.mjs).
  for (const root of added) await forgetFolder(root).catch(() => {});
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
