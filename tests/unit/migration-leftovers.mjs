import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { internalWorkspace } from "../../src/shared/gallery-paths.mjs";
import { addFolder, folderStateDirectory } from "../../src/shared/folders.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { createFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { LEFTOVERS_STATE, readLeftovers } from "../../src/server/folder-leftovers.mjs";
import { makePlan } from "../../src/migrations/index.mjs";
import { runMigration } from "../../src/migrations/run.mjs";
import { LEFTOVERS_FILE, inventory, leftoversIn, readLeftoverList } from "../../src/migrations/leftovers.mjs";
import { readMigration, workFolder, writeMigration } from "../../src/migrations/store.mjs";
import { writeOldWorkspace, writeOldDocuments } from "../fixtures/migration/old-workspace.mjs";

// What a migration left where it was (排查记录 3.1, 03 §1; docs/folders.md "What the migration left"): the list written as an old
// workspace is migrated (<data>/migrations/<id>/leftovers.json: its exports, a document's old folder's files, its tools' folder;
// never a file the migration made, the root's own files, a dot name or a dependency's folder), offered while each file is still the one listed (a file written since, a file new to the place: none); a migration of
// before the list made again from its record by the files' birth times; a local folder's old documents never offered (their
// folders are the project's). Then the folder's side: its column offers them (GET folder/leftovers), 收起来 folds them away
// where it lists (the tree, its folders and counts, the search, "@"), never where a file is read (its facts say why), a file new
// to exports/ listed all the same; 不用 and 撤销; gallery folder list the same. Each case in folders of its own.

const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR"].map((name) => [name, process.env[name]]));
const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-leftovers-"));
const quiet = { log() {}, warn() {}, info() {}, error() {} };
const TOKEN = "e".repeat(32);
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let cases = 0;
async function scene() {
  const root = path.join(base, `c${++cases}`);
  const data = path.join(root, "data");
  const assets = path.join(root, "assets");
  await fs.mkdir(data, { recursive: true });
  process.env.GALLERY_DATA_DIR = data;
  process.env.GALLERY_ASSETS_DIR = assets;
  process.env.GALLERY_DEFAULT_WORKSPACE = path.join(root, "default");
  const states = createDocumentStates({ data });
  const files = createFileRegistry({ data, states, logger: quiet });
  await files.load();
  return { root, data, assets, states, files, internal: internalWorkspace(), close: () => files.close().catch(() => {}) };
}
// An old workspace with what 0.4.3 never showed: its exports, its tools, a document's materials; and the root's own README.
async function oldWithLeftovers(ws) {
  await writeOldWorkspace(ws);
  await write(path.join(ws, "exports", "季度经营报告.html"), "<!doctype html><title>导出</title><p>旧导出</p>\n");
  await write(path.join(ws, "exports", "周会纪要.md"), "# 周会纪要（导出）\n");
  await write(path.join(ws, "tools", "readme.md"), "# 工具\n");
  await write(path.join(ws, "tools", "config.json"), "{}\n");
  await write(path.join(ws, "tools", "node_modules", "x", "README.md"), "# 依赖\n");
  await write(path.join(ws, "tools", ".cache", "a.md"), "# 点开头\n");
  await write(path.join(ws, "weekly", "materials", "source.json"), "[1, 2]\n");
  await write(path.join(ws, "weekly", "materials", "raw.lake"), "lake\n");
  await write(path.join(ws, "README.md"), "# 我自己的说明\n");
}
async function migrate(ctx, ws) {
  const plan = await makePlan({ paths: [ws] });
  assert.ok(plan.id && !plan.blocked?.length, `planned: ${JSON.stringify(plan.blocked ?? null)}`);
  const done = await runMigration(plan.id, { data: ctx.data, files: ctx.files, states: ctx.states, internal: ctx.internal });
  assert.equal(done.status, "done", JSON.stringify(done.reason));
  return done;
}

try {
  // ---------- 1. the list written as an old workspace is migrated ----------
  let one;
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "旧工作区");
    await oldWithLeftovers(ws);
    const done = await migrate(ctx, ws);
    const list = await readLeftoverList(ctx.data, done.id);
    assert.ok(list, `${LEFTOVERS_FILE} written in the migration's work folder`);
    const listed = list.sources[0].files.map((each) => each.path);
    assert.deepEqual(listed, ["exports/周会纪要.md", "exports/季度经营报告.html", "preferences.md", "report/notes.txt", "tools/config.json", "tools/readme.md", "weekly/materials/raw.lake", "weekly/materials/source.json"].sort(), "exports, tools, a document's materials, the user's file of its folder, the workspace's own 写作偏好; never the root's README, a dot name, node_modules");
    assert.ok(list.sources[0].files.every((each) => Number.isInteger(each.size) && Number.isInteger(each.modified)), "each with its size and time");
    assert.deepEqual(done.result.leftovers, [{ root: done.sources[0].root, count: 8 }], "the record says how many");
    // Nothing the migration made: the documents' new files, the subpages' folder, the pictures moved.
    for (const made of ["季度经营报告.html", "季度经营报告/三季度数据附录.html", "周会纪要.html"]) {
      assert.ok(await fs.stat(path.join(ws, made)).then(() => true, () => false), `${made} there`);
      assert.ok(!listed.includes(made));
    }
    assert.ok(!listed.some((each) => each.startsWith("assets/")), "the attachments' folder never");
    one = { ctx, ws, done };
  }

  // ---------- 2. offered while each file is the one listed; a file new to the place never ----------
  {
    const { ctx, ws, done } = one;
    let offer = await leftoversIn({ data: ctx.data, root: ws });
    assert.deepEqual(offer.migrations, [done.id]);
    assert.equal(offer.files.length, 8);
    await write(path.join(ws, "exports", "新导出.md"), "# 迁移以后才有的\n");
    await write(path.join(ws, "tools", "readme.md"), "# 工具\n\n迁移以后改过。\n");
    offer = await leftoversIn({ data: ctx.data, root: ws });
    assert.ok(!offer.files.includes("exports/新导出.md"), "a file new to exports/ is no old one");
    assert.ok(!offer.files.includes("tools/readme.md"), "one written since is in use");
    assert.equal(offer.files.length, 7);
    // A folder above the old workspace: its paths from that folder's root.
    const above = await leftoversIn({ data: ctx.data, root: path.dirname(ws) });
    assert.ok(above.files.includes(`${path.basename(ws)}/exports/周会纪要.md`), "relative to the folder that holds it");
    // An unrelated folder: none.
    assert.deepEqual((await leftoversIn({ data: ctx.data, root: path.join(ctx.root, "elsewhere") })).files, []);
  }

  // ---------- 3. a migration of before the list: made again from its record, by the files' birth times ----------
  {
    const ctx = await scene();
    const ws = path.join(ctx.root, "旧工作区");
    await oldWithLeftovers(ws);
    const done = await migrate(ctx, ws);
    await fs.rm(path.join(workFolder(ctx.data, done.id), LEFTOVERS_FILE));
    const record = await readMigration(ctx.data, done.id);
    delete record.result.leftovers;
    await writeMigration(ctx.data, record);
    await sleep(2600); // past the slack the plan's time is given (FAT's two seconds)
    await write(path.join(ws, "exports", "新导出.md"), "# 迁移以后才有的\n");
    await write(path.join(ws, "新文件夹", "笔记.md"), "# 迁移以后建的文件夹\n");
    const offer = await leftoversIn({ data: ctx.data, root: ws });
    assert.deepEqual(offer.files, ["exports/周会纪要.md", "exports/季度经营报告.html", "preferences.md", "report/notes.txt", "tools/config.json", "tools/readme.md", "weekly/materials/raw.lake", "weekly/materials/source.json"].sort(), "the record's and the walk's, born before the plan; nothing made since");
    // No time to go by: nothing of the walk.
    const { files } = await inventory(record.sources[0], { before: null });
    assert.deepEqual(files, [], "a record with no time offers nothing it cannot tell");
    await ctx.close();
  }

  // ---------- 4. a local folder's old documents: never offered (the project's own files) ----------
  {
    const ctx = await scene();
    const folder = path.join(ctx.root, "项目");
    await writeOldDocuments(folder, [["周报", "第 48 周周报"]]);
    await write(path.join(folder, "周报", "materials", "data.csv"), "a,b\n1,2\n");
    await write(path.join(folder, "tools", "build.md"), "# 构建\n");
    const done = await migrate(ctx, folder);
    assert.equal(done.sources[0].kind, "folder");
    assert.equal(await readLeftoverList(ctx.data, done.id), null, "no list for a folder that was no workspace");
    assert.deepEqual((await leftoversIn({ data: ctx.data, root: folder })).files, []);
    await ctx.close();
  }

  // ---------- 5. the folder's side: offered, folded away where it lists, never where it reads ----------
  {
    const { ctx, ws } = one;
    // Registered (the migration did, or here), so that gallery folder list knows it.
    const { id } = await addFolder(ws);
    const state = folderStateDirectory(id);
    await ctx.close();
    const runtime = createFolderRuntime({ id, root: ws, state, data: ctx.data, watch: false, token: TOKEN, logger: quiet });
    const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    try {
      await runtime.ready;
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const origin = `http://127.0.0.1:${server.address().port}`;
      const get = async (route) => (await fetch(`${origin}${route}`)).json();
      const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json().catch(() => null) }));
      const level = async (dir = "") => {
        const answer = await get(`/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`);
        return [...answer.folders.map((folder) => `${folder.name}/`), ...answer.documents.map((doc) => doc.name)].sort();
      };
      const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
      // Offered: the column's rows they are (the .lake none: no format the column lists), by their first folder.
      const offered = await get("/__gallery/folder/leftovers");
      assert.equal(offered.state, null);
      assert.equal(offered.count, 6, JSON.stringify(offered));
      assert.deepEqual(offered.dirs, [{ dir: "exports/", count: 2 }, { dir: "preferences.md", count: 1 }, { dir: "report/", count: 1 }, { dir: "tools/", count: 1 }, { dir: "weekly/", count: 1 }], "by their first folder (a root file by its name), the most first");
      const cliCount = () => {
        const listed = spawnSync(process.execPath, [path.resolve("src/cli/bin.mjs"), "folder", "list", "--json"], { encoding: "utf8", env: { ...process.env, GALLERY_NO_BROWSER: "1" } });
        assert.equal(listed.status, 0, listed.stderr);
        return JSON.parse(listed.stdout).folders.find((each) => each.id === id)?.documents ?? null;
      };
      const countBefore = cliCount();
      assert.ok(countBefore >= 8, `gallery folder list counts them: ${countBefore}`);
      const settingsBefore = await get("/__gallery/folder/settings");
      assert.deepEqual(settingsBefore.leftovers, { state: null, count: 6 });
      const before = await level();
      assert.ok(["exports/", "tools/", "report/", "weekly/"].every((each) => before.includes(each)), `listed before: ${before}`);
      // 收起来.
      const folded = await post("/__gallery/folder/settings", { leftovers: "hidden" });
      assert.equal(folded.status, 200, JSON.stringify(folded.body));
      assert.deepEqual(folded.body.leftovers, { state: "hidden", count: 6 });
      assert.equal(readLeftovers(state).state, "hidden");
      const after = await level();
      assert.ok(!after.includes("report/") && !after.includes("weekly/") && !after.includes("preferences.md"), `folded away: ${after}`);
      assert.deepEqual(await level("tools"), ["readme.md"], "tools/ holds the file written since alone");
      assert.ok(after.includes("exports/") && after.includes("季度经营报告.html") && after.includes("周会纪要.html") && after.includes("README.md"), `the documents and the README still: ${after}`);
      assert.deepEqual(await level("exports"), ["新导出.md"], "exports/ lists the file new to it alone");
      // Never where a file is read: its record kept, its facts saying why, its page served.
      const hiddenId = idOf("exports/周会纪要.md");
      assert.ok(hiddenId, "its record kept");
      const facts = await get(`/__gallery/folder/doc?id=${hiddenId}`);
      assert.equal(facts.doc?.unlisted, "leftover", JSON.stringify(facts));
      assert.equal((await fetch(`${origin}/generated/${hiddenId}.html`)).status, 200, "its page opens");
      // The search and "@" leave it out; a formal document still found.
      const found = (await runtime.search("周会纪要", { wait: 5000 })).results.map((result) => result.doc.path);
      assert.ok(!found.includes("exports/周会纪要.md"), `the search leaves it out: ${found}`);
      assert.ok(!runtime.shows(hiddenId), "\"@\" leaves it out");
      // gallery folder list: the same.
      assert.equal(cliCount(), countBefore - 6, "gallery folder list leaves them out too");
      // 不用 (shown): listed again, not offered again; the settings' switch still there.
      const shown = await post("/__gallery/folder/settings", { leftovers: "shown" });
      assert.deepEqual(shown.body.leftovers, { state: "shown", count: 6 });
      assert.ok((await level()).includes("report/"), "listed again");
      // 撤销 (null): not said yet, offered again.
      const undone = await post("/__gallery/folder/settings", { leftovers: null });
      assert.equal(undone.status, 200);
      assert.equal(await fs.stat(path.join(state, LEFTOVERS_STATE)).then(() => true, () => false), false, "its file gone");
      assert.equal((await get("/__gallery/folder/leftovers")).state, null);
      // Refused: no such state.
      assert.equal((await post("/__gallery/folder/settings", { leftovers: "gone" })).status, 400);
      // Folded again, then a file of the list modified: still folded (the list kept as the reader was offered it).
      await post("/__gallery/folder/settings", { leftovers: "hidden" });
      assert.ok(!(await level()).includes("report/"));
    } finally {
      server.close();
      await runtime.close?.();
    }
    // Nothing offered, nothing kept: a folder no migration touched answers no leftovers in its settings.
    const plainRoot = path.join(ctx.root, "普通文件夹");
    await write(path.join(plainRoot, "笔记.md"), "# 笔记\n");
    const plainId = "fp-plainbbbbbbbbbbbbbbbbbbbbb";
    const plain = createFolderRuntime({ id: plainId, root: plainRoot, state: path.join(ctx.data, "folders", plainId.slice(3)), data: ctx.data, watch: false, token: TOKEN, logger: quiet });
    const plainServer = http.createServer((request, response) => plain.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error)); }));
    try {
      await plain.ready;
      await new Promise((resolve) => plainServer.listen(0, "127.0.0.1", resolve));
      const origin = `http://127.0.0.1:${plainServer.address().port}`;
      const settings = await (await fetch(`${origin}/__gallery/folder/settings`)).json();
      assert.equal(settings.leftovers, undefined, "no switch for a folder no migration left anything in");
      assert.deepEqual(await (await fetch(`${origin}/__gallery/folder/leftovers`)).json(), { ok: true, state: null, count: 0, dirs: [], migrations: [] });
    } finally {
      plainServer.close();
      await plain.close?.();
    }
  }

  console.log("migration-leftovers: ok");
} finally {
  for (const [name, value] of Object.entries(kept)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await fs.rm(base, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
