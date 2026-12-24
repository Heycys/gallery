// Usage: node tests/probes/registry-upgrade.mjs <the unpacked package of a published older version> <the unpacked new package> [--port 5350] [--keep]
//
// The upgrade across the files' records (0.5.3 or before: files.json; since: files.db, src/server/registry-store.mjs), with the
// two real packages and nothing of this checkout's code but the store that reads the records. By hand, before a release:
//  1. the older one makes a data folder as a person would: two folders in the sidebar and a file opened by itself; annotations on a
//     Gallery document and on a Markdown file; versions of both (the file written outside, a commit's save); favorites; a file
//     renamed and one moved across while its server runs, one renamed while nothing runs;
//  2. the new one's command first (a command may be the first to move the records), then its server, stopped and started again;
//  3. every document asked of both: its id, its versions, its annotations, the favorites, the folders and what they list: the
//     same answers, but the renamed file's path, which the new one follows;
//  4. the older one's commands and server on the moved folder: each refused, nothing written.
// Everything is in a temporary folder with all of Gallery's roots; the processes it starts are ended by their own numbers.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openRegistryStoreSync } from "../../src/server/registry-store.mjs";

const given = process.argv.slice(2).filter((word, index, all) => !word.startsWith("--") && all[index - 1] !== "--port");
if (given.length !== 2) throw new Error("two unpacked packages' folders, please: the older one, the new one (see the top of this file)");
const port = Number(process.argv[process.argv.indexOf("--port") + 1] || 0) || 5350;
const packageAt = (folder) => {
  const at = path.resolve(folder);
  return { bin: path.join(at, "bin", "gallery.mjs"), version: JSON.parse(fs.readFileSync(path.join(at, "package.json"), "utf8")).version };
};
const [older, newer] = given.map(packageAt);
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-upgrade-")));
const at = (...names) => path.join(base, ...names);
const data = at("data");
const env = {
  ...process.env, GALLERY_DATA_DIR: data, GALLERY_ASSETS_DIR: at("assets"), GALLERY_DEFAULT_WORKSPACE: at("home"), GALLERY_CACHE_DIR: at("cache"), CLAUDE_CONFIG_DIR: at("claude"), CODEX_HOME: at("codex"),
  GALLERY_SYSTEM_TRASH: at("bin"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_PACKS: "1", GALLERY_LANGUAGE: "en",
};
const lines = (text, many = 4) => text.trim().split(/\r?\n/).slice(0, many).map((line) => `     ${line.slice(0, 220)}`).join("\n");
function run(which, args, { quiet = false, fails = false } = {}) {
  const done = spawnSync(process.execPath, [which.bin, ...args], { cwd: base, env: { ...env, GALLERY_NO_START: "1" }, encoding: "utf8", timeout: 120_000, windowsHide: true });
  if (!quiet) console.log(`  $ gallery ${args.map((each) => path.basename(each)).join(" ")}  -> ${done.status ?? done.signal}\n${lines(done.stdout + done.stderr)}`);
  if (!fails) assert.equal(done.status, 0, `gallery ${args.join(" ")}: ${done.stdout}${done.stderr}`);
  return done;
}
const json = (which, ...args) => JSON.parse(run(which, [...args, "--json"], { quiet: true }).stdout);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };

const running = new Set();
/** A package's server: { up, said(), ended(), post(route, body), get(route), stop() }, once it answers or has ended. */
async function serve(which) {
  let said = "";
  let code = null;
  const child = spawn(process.execPath, [which.bin, "serve", "--port", String(port)], { cwd: base, env, windowsHide: true });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (said += chunk));
  child.on("exit", (status, signal) => (code = status ?? signal));
  const origin = `http://127.0.0.1:${port}`;
  let info = null;
  for (const until = Date.now() + 90_000; Date.now() < until && code === null && !info;) {
    await pause(300);
    info = await fetch(`${origin}/__gallery/workspace/info`).then((answer) => (answer.ok ? answer.json() : null), () => null);
  }
  const answered = async (route, response) => {
    const text = await response.text();
    assert.ok(response.ok, `${route}: ${response.status} ${text.slice(0, 300)}`);
    return JSON.parse(text);
  };
  const server = {
    up: info !== null, said: () => said, ended: () => code,
    post: async (route, body) => answered(route, await fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) })),
    get: async (route) => answered(route, await fetch(`${origin}${route}`)),
    async stop() {
      const record = readJson(path.join(data, "server.json"));
      for (const pid of new Set([record?.pid, record?.keeper?.pid ?? record?.keeper, child.pid])) if (Number.isInteger(pid) && pid !== process.pid) try { process.kill(pid); } catch {}
      for (let tries = 0; tries < 80 && await fetch(`${origin}/`).then(() => true, () => false); tries++) await pause(100);
      running.delete(server);
    },
    /** As a person closes it (gallery stop): what it was still to write is written. */
    async close(which) {
      run(which, ["stop"]);
      for (let tries = 0; tries < 80 && code === null; tries++) await pause(100);
      running.delete(server);
    },
  };
  running.add(server);
  return server;
}

const files = {
  weekly: at("project", "weekly.md"), report: at("project", "report.html"), renamed: at("project", "docs", "renamed.md"), closed: at("project", "docs", "closed.md"),
  across: at("second", "across.md"), table: at("project", "table.csv"), alone: at("alone.md"),
};
/** What `which` says of each document, by its name here, its path left out: { id, versions, notes }. */
function told(which) {
  const answers = {};
  const records = new Map(allRecords().map(({ id, file }) => [file.toLowerCase(), id]));
  for (const [name, file] of Object.entries(files)) {
    if (name === "closed") continue; // (asked by itself: its path changed)
    const found = { id: records.get(file.toLowerCase()) };
    found.versions = json(which, "history", file).versions;
    if (name !== "table") {
      const { notes, hidden } = json(which, "notes", file);
      Object.assign(found, { notes, hidden });
    }
    answers[name] = found;
  }
  return answers;
}
/** Every record of the data folder, from files.json before and files.db after: [{ id, folder, file }]. */
function allRecords() {
  const roots = new Map(readJson(path.join(data, "folders.json")).folders.map((folder) => [folder.id.replace(/^fp-/, ""), folder.path ?? folder.root]));
  const placed = (folder, records) => Object.entries(records).filter(([, record]) => record.state === "present").map(([id, record]) => ({ id, folder, file: folder ? path.join(roots.get(folder), record.relativePath) : path.resolve(record.path ?? record.relativePath) }));
  if (!fs.existsSync(path.join(data, "files.db"))) {
    const shards = fs.readdirSync(path.join(data, "folders")).map((folder) => [folder, readJson(path.join(data, "folders", folder, "files.json"))?.files ?? {}]);
    return [...shards, [null, readJson(path.join(data, "loose", "files.json"))?.files ?? {}]].flatMap(([folder, records]) => placed(folder, records));
  }
  const store = openRegistryStoreSync({ data, logger: { warn() {}, info() {} } });
  try {
    return store.shards().flatMap((shard) => placed(shard, Object.fromEntries(store.read(shard))));
  } finally {
    store.close();
  }
}
const kept = () => {
  const found = {};
  const walk = (folder) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (/^files\./.test(entry.name)) found[path.relative(data, full)] = entry.isDirectory() ? `a folder: ${fs.readdirSync(full)}` : fs.readFileSync(full).toString("base64");
      if (entry.isDirectory()) walk(full);
    }
  };
  walk(data);
  return found;
};

try {
  for (const name of ["home", "project/docs", "second"]) fs.mkdirSync(at(name), { recursive: true });
  const WEEKLY = "# Weekly\n\nFirst words here.\n\nThe second paragraph has the slow login.\n\n[renamed](docs/before.md)\n";
  fs.writeFileSync(files.weekly, WEEKLY);
  fs.writeFileSync(at("project", "docs", "before.md"), "# Renamed\n\nOf its own, and renamed while Gallery runs.\n");
  fs.writeFileSync(at("project", "docs", "open.md"), "# Closed\n\nOf its own, and renamed while nothing runs.\n");
  fs.writeFileSync(at("project", "across.md"), "# Across\n\nMoved into the other folder.\n");
  fs.writeFileSync(files.table, "name,count\na,1\nb,2\n");
  fs.writeFileSync(files.alone, "# Alone\n\nOpened by itself.\n");

  console.log(`\n== ${older.version} makes the data folder`);
  let server = await serve(older);
  assert.ok(server.up, server.said());
  run(older, ["folder", "add", at("project")]);
  run(older, ["folder", "add", at("second")]);
  run(older, ["new", files.report, "Report"]);
  fs.writeFileSync(files.report, fs.readFileSync(files.report, "utf8").replace(/<\/main>|<\/body>/, (end) => `<p data-block-id="wordsofb">The words an annotation is on.</p>\n${end}`));
  const loose = await server.post("/__gallery/workspace/loose", { path: files.alone });
  assert.equal(loose.ok, true, JSON.stringify(loose));
  const folders = readJson(path.join(data, "folders.json")).folders;
  const projectOf = (root) => { const id = folders.find((folder) => path.resolve(folder.path ?? folder.root).toLowerCase() === root.toLowerCase()).id; return id.startsWith("fp-") ? id : `fp-${id}`; };
  const [project, second] = [projectOf(at("project")), projectOf(at("second"))];
  // Versions: each file's as a command first names it; two written again by another program and taken back, which keeps both.
  const idAt = async (dir, file) => (await server.get(`/~${project}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).documents.find((each) => path.basename(each.path ?? each.relativePath ?? each.name) === file)?.id;
  for (const file of [files.weekly, files.report, files.table, at("project", "docs", "before.md"), at("project", "docs", "open.md"), at("project", "across.md"), files.alone]) run(older, ["read", file], { quiet: true });
  for (const [file, words] of [[files.weekly, `${WEEKLY}\nWritten again.\n`], [files.table, "name,count\na,9\nb,2\n"]]) {
    const [first] = json(older, "history", file).versions;
    fs.writeFileSync(file, words);
    await pause(1500);
    run(older, ["history", file, "--restore", first.short]);
  }
  // Annotations, by the page's own route.
  const weekly = await idAt("", "weekly.md");
  const report = await idAt("", "report.html");
  assert.ok(weekly && report, "both listed");
  const blockWith = (file, words) => {
    const line = fs.readFileSync(file, "utf8").split("\n").findIndex((each) => each.includes(words)) + 1;
    const id = JSON.parse(run(older, ["read", file, "--format", "json"], { quiet: true }).stdout).blocks.find((block) => block.line <= line && line <= block.endLine)?.id;
    assert.ok(id, `a block at line ${line} of ${path.basename(file)}`);
    return id;
  };
  const note = async (slug, id, file, words) => {
    const answer = await server.post(`/~${project}/__gallery/edit/annotations`, { slug, put: { id, text: `Say more of it (${id})`, anchor: { kind: "blocks", blocks: [blockWith(file, words)], quote: words } } });
    assert.equal(answer.ok, true, JSON.stringify(answer));
  };
  await note(weekly, "weekly01", files.weekly, "The second paragraph has the slow login.");
  await note(weekly, "weekly02", files.weekly, "First words here.");
  await note(report, "report01", files.report, "The words an annotation is on.");
  run(older, ["notes", "done", files.weekly, "weekly02"]);
  for (const file of [files.weekly, files.report, at("project", "docs", "before.md")]) run(older, ["favorite", file]);
  // Renamed outside, and moved into the other folder, while its server runs.
  await server.get(`/~${second}/__gallery/folder/tree?dir=`);
  fs.renameSync(at("project", "docs", "before.md"), files.renamed);
  fs.renameSync(at("project", "across.md"), files.across);
  for (let tries = 0; tries < 60; tries++) {
    await pause(500);
    if ((await server.get(`/~${second}/__gallery/folder/tree?dir=`)).documents.length && (await server.get(`/~${project}/__gallery/folder/tree?dir=docs`)).documents.some((each) => JSON.stringify(each).includes("renamed.md"))) break;
  }
  await pause(6000); // (0.5.3 holds a record's evidence five seconds)
  await server.close(older);

  console.log(`\n== what ${older.version} says of each`);
  const before = told(older);
  const closedId = allRecords().find((each) => each.file.endsWith("open.md")).id;
  const listedBefore = json(older, "list");
  const favorites = readJson(path.join(data, "favorites.json"));
  const recordsBefore = allRecords().map(({ id, file }) => `${id} ${file}`).sort();
  for (const [name, each] of Object.entries(before)) {
    console.log(`     ${name}: ${each.id}, ${each.versions.length} versions, ${each.notes?.length ?? 0} annotations`);
    assert.ok(each.id && each.versions.length, name);
  }
  assert.ok(before.weekly.versions.length >= 2 && before.table.versions.length >= 2 && before.weekly.notes.length === 1 && before.weekly.hidden.resolved === 1 && before.report.notes.length === 1, JSON.stringify(before));
  assert.equal(fs.existsSync(path.join(data, "files.db")), false);

  console.log(`\n== ${newer.version} (the new one): a command first`);
  fs.renameSync(at("project", "docs", "open.md"), files.closed); // (while nothing runs)
  run(newer, ["notes", files.weekly]);
  assert.ok(fs.existsSync(path.join(data, "files.db")), "the records moved");
  const moved = allRecords().map(({ id, file }) => `${id} ${file}`).sort();
  assert.deepEqual(moved, recordsBefore, "every record there, at its place");
  assert.deepEqual(told(newer), before, "by its commands, with no server");

  console.log("\n== its server, stopped and started again");
  for (const round of [1, 2]) {
    server = await serve(newer);
    assert.ok(server.up, server.said());
    for (let tries = 0; tries < 60 && !JSON.stringify(await server.get(`/~${project}/__gallery/folder/tree?dir=docs`)).includes("closed.md"); tries++) await pause(500);
    const docs = (await server.get(`/~${project}/__gallery/folder/tree?dir=docs`)).documents;
    assert.equal(docs.find((each) => JSON.stringify(each).includes("closed.md"))?.id, closedId, "renamed while nothing ran: the same document");
    assert.deepEqual(told(newer), before, `through its server (${round})`);
    assert.ok(json(newer, "history", files.closed).versions.length >= 1, "its versions with it");
    assert.deepEqual(readJson(path.join(data, "favorites.json")), favorites, "the favorites");
    const listed = json(newer, "list");
    assert.deepEqual(listed.folders.map((folder) => [folder.id, folder.path, folder.documents.length]), listedBefore.folders.map((folder) => [folder.id, folder.path, folder.documents.length]), "the folders and what they list");
    const page = await fetch(`http://127.0.0.1:${port}/~${project}/generated/${before.weekly.id}.html`);
    assert.equal(page.status, 200, "a document's page");
    await server.close(newer);
  }

  console.log(`\n== ${older.version} on the moved folder`);
  const after = kept();
  const saidBefore = spawnSync(process.execPath, [older.bin, "notes", files.weekly], { cwd: base, env: { ...env, GALLERY_NO_START: "1" }, encoding: "utf8", windowsHide: true });
  assert.notEqual(saidBefore.status, 0, "refused");
  for (const args of [["folder", "list"], ["notes", files.weekly], ["read", files.weekly], ["history", files.weekly]]) run(older, args, { fails: true });
  server = await serve(older);
  await pause(1500);
  console.log(`  its server ${server.up ? "answers" : "does not answer"}, exit ${server.ended()}\n${lines(server.said())}`);
  assert.equal(server.up, false, "its server refused");
  await server.stop();
  const left = kept();
  assert.deepEqual(Object.fromEntries(Object.keys(after).map((name) => [name, left[name]])), after, "nothing of the records written");
  assert.deepEqual(told(newer), before, "and the new one reads them as they were");
  console.log(`\n${older.version} -> ${newer.version}: ok (${recordsBefore.length} records, ${Object.values(before).reduce((sum, each) => sum + each.versions.length, 0)} versions, 3 annotations, ${JSON.stringify(favorites).match(/fp-|slug/g)?.length ?? 0} favorites)`);
} finally {
  for (const server of running) await server.stop();
  if (process.argv.includes("--keep")) console.log(base);
  else fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
