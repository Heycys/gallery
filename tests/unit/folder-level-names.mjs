import { TOKEN, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

// The rows of a level from its names (docs/folders.md "A level from its names"): a local folder just added, or started again, whose
// folders are still being read.
//   1. the discovery's words of a folder and everything below it (left, answer), against a walk of what is really read, at random.
//   2. the names alone (./folder-level-names.mjs), its clock short: the levels answered, held back, settled by the pages' words, by
//      themselves when no page says anything; an open folder kept; what is let go.
//   3. a runtime whose folders below the first level are held: the first level there with every folder and document in it, a level
//      opened at once, a document's row the same row once it is registered, the version the same; the empty folders gone in one
//      change once every one has its answer and the page is at rest, not before; the routes that name a folder know those listed so.
//   4. an ordinary folder answered as it is once it is read; a folder started again shows none it knew to be empty.

const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
const { createDiscovery } = await import("../../src/server/folder-discover.mjs");
const { createLevelNames, LEVEL_MORE, READ_WAIT, ROOT_MORE } = await import("../../src/server/folder-level-names.mjs");
const { readLevel } = await import("../../src/server/folder-scan.mjs");
const { newFolderId } = await import("../../src/core/ids.mjs");
const DATA = process.env.GALLERY_DATA_DIR;
const quiet = { warn() {}, info() {}, error() {} };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const soon = () => new Promise((resolve) => setImmediate(resolve));
const awake = setInterval(() => {}, 1000); // (the modules' own timers hold no process)
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const put = async (root, files) => {
  for (const [relative, text] of Object.entries(files)) {
    const file = path.join(root, ...relative.split("/"));
    if (text === null) await fs.mkdir(file, { recursive: true });
    else {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
    }
  }
};

// A tree in memory read by a discovery: `tree` folder -> { dirs, files }, each read held until `let` lets it.
function treeOf(folders, { failed = new Set() } = {}) {
  const tree = new Map([["", { dirs: [], files: [] }]]);
  const folder = (dir) => {
    if (!tree.has(dir)) {
      tree.set(dir, { dirs: [], files: [] });
      folder(parentOf(dir)).dirs.push(dir);
    }
    return tree.get(dir);
  };
  for (const each of folders) {
    if (/\.\w+$/.test(each)) folder(parentOf(each)).files.push([each, "markdown"]);
    else folder(each);
  }
  const held = new Map();
  const free = new Set();
  const read = (dir) => new Promise((resolve) => {
    const answer = () => resolve(failed.has(dir) ? { files: [], dirs: [], error: "denied", code: "EACCES" } : { files: tree.get(dir).files, dirs: tree.get(dir).dirs, custom: [], extra: 0, gitignored: 0 });
    if (free.has(dir) || free.has("*")) answer();
    else held.set(dir, [...(held.get(dir) ?? []), answer]);
  });
  const allow = async (...dirs) => {
    for (const dir of dirs) {
      free.add(dir);
      for (const [each, answers] of [...held]) if (dir === "*" || each === dir) { held.delete(each); for (const answer of answers) answer(); }
    }
    for (let turn = 0; turn < 6; turn++) await soon();
  };
  return { tree, read, allow, reading: () => [...held.keys()] };
}

const closers = [];
try {
  // ---------- 1. the discovery's words, against a walk ----------
  {
    let seed = 7;
    const random = (most) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % most; };
    for (let round = 0; round < 12; round++) {
      const folders = [];
      for (let at = 0; at < 60; at++) {
        const above = at && random(4) ? folders[random(folders.length)] : "";
        folders.push(above ? `${above}/f${at}` : `f${at}`);
      }
      const failed = new Set(folders.filter(() => random(12) === 0));
      const memory = treeOf(folders, { failed });
      const run = createDiscovery({ root: "memory", rules: null, read: memory.read, reads: 3, retry: [] });
      const readAll = new Set();
      const refused = new Set();
      const check = (when) => {
        const running = run.running();
        const seen = new Set(["", ...[...readAll].flatMap((dir) => memory.tree.get(dir).dirs)]);
        const below = (dir) => [...seen].filter((each) => each === dir || each.startsWith(`${dir}/`));
        for (const dir of seen) {
          if (!dir) continue;
          const left = below(dir).filter((each) => !readAll.has(each));
          const expected = left.some((each) => !refused.has(each)) ? (running ? "pending" : "unsaid") : left.length ? "unsaid" : "read";
          assert.equal(run.answer(dir), expected, `${when}: ${dir}`);
        }
      };
      for (let step = 0; run.running() && step < 400; step++) {
        const now = memory.reading();
        if (now.length) {
          const dir = now[random(now.length)];
          await memory.allow(dir);
          (failed.has(dir) ? refused : readAll).add(dir);
          check(`round ${round} step ${step}`);
          if (random(6) === 0) {
            run.drain();
            check(`round ${round} step ${step}, given out`);
            for (const each of ["", ...readAll]) for (const kid of run.left(each)) assert.ok(run.openAt(kid), `${kid} left in ${each}: not given out whole`);
          }
        } else await soon();
      }
      assert.equal(run.running(), false, "read to the end");
      run.drain();
      for (const kid of run.left("")) assert.equal(run.answer(kid), "unsaid", "what is left is what did not read");
      run.close();
    }
  }

  // ---------- 2. the names alone ----------
  {
    const memory = treeOf(["a/x.md", "b/c/y.md", "empty/one/two", "open/in", "n.md"]);
    const run = createDiscovery({ root: "memory", rules: null, read: memory.read, onLevel: (dir, user, level) => names.read(dir, level) });
    const holding = new Set();
    const told = [];
    let clock = 0;
    const names = createLevelNames({ discovery: () => run, lists: () => true, holds: (dir) => holding.has(dir), tell: (dirs) => told.push(dirs), waits: { root: 40, level: 20, read: 60, settle: 0, alone: 100_000, look: 1 }, now: () => clock });
    closers.push(async () => { names.close(); run.close(); });
    const waited = names.front("");
    assert.equal(await waited, "waiting", "a level not read by READ_WAIT is answered as being read");
    await memory.allow("");
    await until(() => told.length);
    assert.deepEqual(told.splice(0), [[""]], "and told once it is read");
    assert.equal(await names.front(""), "read", "a level read is answered though nothing is known of its folders yet");
    assert.deepEqual(names.folders("").sort(), ["a", "b", "empty", "open"], "every folder of it a row");
    assert.deepEqual(names.files(""), [["n.md", "markdown"]], "its file by its name");
    const stamp = names.stamp("");
    await memory.allow("a", "b");
    assert.equal(names.has("a"), true);
    assert.equal(names.stamp(""), stamp, "a row's answer changes nothing of its level");
    await memory.allow("b/c", "empty", "empty/one", "open", "open/in");
    await sleep(10);
    assert.equal(names.unsettled(""), false, "one folder still to be read: nothing settles");
    assert.deepEqual(told, []);
    await memory.allow("empty/one/two");
    await until(() => names.unsettled(""));
    assert.deepEqual(told.splice(0), [[""]], "every folder's answer known: the pages told that it may settle");
    assert.equal(names.stamp(""), stamp, "nothing of its rows changed by that");
    names.word("p1", "", { rest: false });
    names.word("p2", "", { rest: true, open: ["open"] });
    await sleep(30);
    assert.deepEqual(told, [], "a page at work holds it, whatever another says");
    names.word("p1", "", { rest: true });
    assert.deepEqual(told.splice(0), [[""]], "settled once every page is at rest: told once");
    assert.notEqual(names.stamp(""), stamp, "another version");
    assert.deepEqual(names.folders("").sort(), ["a", "b", "open"], "the empty one gone, the empty one a page has open kept");
    assert.equal(names.unsettled(""), true);
    names.word("p2", "", { rest: true, open: [] });
    assert.deepEqual(told.splice(0), [[""]]);
    assert.deepEqual(names.folders("").sort(), ["a", "b"], "gone once it is closed");
    assert.equal(names.unsettled(""), false);
    // The registry's from here: what was given out let go, the folders it holds its own.
    run.drain();
    for (const dir of ["a", "b", "b/c"]) holding.add(dir);
    names.taken([["b/c/y.md", "markdown"]]);
    assert.deepEqual(names.files("b/c"), [["b/c/y.md", "markdown"]], "a file the registry leaves out for now stays by its name");
    names.taken();
    assert.deepEqual(names.files("b/c"), []);
    assert.equal(names.state().names, 0, "no name kept once the registry has them");
    names.folders("");
    await sleep(10);
    assert.deepEqual(names.state().kept, []);
    assert.equal(names.state().timers, 0, "no timer left");

    // No page says anything: settled by itself after ALONE_AFTER; one that said it was busy and went away holds it no longer.
    const other = treeOf(["e1", "e2", "k/x.md"]);
    const second = createDiscovery({ root: "memory", rules: null, read: other.read, onLevel: (dir, user, level) => alone.read(dir, level) });
    const news = [];
    let time = 0;
    const alone = createLevelNames({ discovery: () => second, lists: () => true, holds: () => false, tell: (dirs) => news.push(dirs), waits: { root: 5, level: 5, settle: 0, alone: 60, look: 1 }, now: () => time });
    closers.push(async () => { alone.close(); second.close(); });
    await other.allow("");
    await alone.front("");
    alone.folders("");
    await other.allow("*");
    await until(() => alone.unsettled(""));
    news.length = 0;
    time = 50;
    alone.word("gone", "", { rest: false, open: ["e1"] });
    time = 100;
    await sleep(90);
    assert.deepEqual(news, [], "a page's word holds it");
    time = 111;
    await until(() => news.length, 2000);
    assert.deepEqual(alone.folders(""), ["k"], "and no longer than that: nothing is held by a page that went away");
    assert.equal(alone.state().timers, 0);

    // A folder moved away or deleted meanwhile: its row at once.
    const third = treeOf(["gone", "stays"]);
    // The first level's wait counts from its read, not from the ask: read a while before the column asks, it has waited already.
    {
      const early = treeOf(["a/x.md", "b"]);
      let clock = 1000;
      const first = createDiscovery({ root: "memory", rules: null, read: early.read, onLevel: (dir, user, level) => soonNames.read(dir, level) });
      const soonNames = createLevelNames({ discovery: () => first, lists: () => true, holds: () => false, tell: () => {}, waits: { root: 5000 }, now: () => clock });
      closers.push(async () => { soonNames.close(); first.close(); });
      await early.allow("");
      clock += 4990; // the folder added and read, the page's request on its way meanwhile
      const started = performance.now();
      assert.equal(await soonNames.front(""), "read");
      assert.ok(performance.now() - started < 2000, `answered in what is left of its wait (${Math.round(performance.now() - started)} ms of 5,000)`);
    }
    const last = createDiscovery({ root: "memory", rules: null, read: third.read });
    const said = [];
    const rows = createLevelNames({ discovery: () => last, lists: () => true, holds: () => false, tell: (dirs) => said.push(dirs), waits: { root: 5 } });
    closers.push(async () => { rows.close(); last.close(); });
    await third.allow("");
    rows.folders("");
    rows.forget("gone");
    last.forget(["gone"]);
    assert.deepEqual([rows.folders(""), said], [["stays"], [[""]]]);
  }
  for (const close of closers.splice(0)) await close();

  // ---------- 3. a runtime whose folders are held ----------
  const runtimeOf = async (root, id, { held = () => null, ...options } = {}) => {
    const told = [];
    const read = async (folder, dir, rules, asked = {}) => {
      const stopped = new Promise((resolve) => asked.signal?.addEventListener("abort", resolve, { once: true }));
      const wait = held(dir, asked.user);
      if (wait) await Promise.race([wait, stopped]);
      return readLevel(folder, dir, rules, asked);
    };
    const runtime = createFolderRuntime({ id, root, state: path.join(DATA, "folders", id.slice(3)), data: DATA, watch: false, token: TOKEN, logger: quiet, onTree: (ids, dirs) => told.push(dirs ?? null), read, ...options });
    const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = error ? 500 : 404; response.end(String(error?.stack ?? "")); }));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const answer = async (response) => ({ status: response.status, body: await response.json().catch(() => null) });
    const at = {
      runtime, told, origin,
      get: (route) => fetch(`${origin}${route}`).then(answer),
      level: async (dir = "", rest = "") => (await at.get(`/__gallery/folder/level?view=documents&dir=${encodeURIComponent(dir)}&start=0&limit=300${rest}`)).body,
      post: (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(answer),
      async close() { server.close(); await runtime.close(); },
    };
    closers.push(() => at.close());
    return at;
  };
  const rowsOf = (level) => level.rows.map((row) => row.key);
  {
    const root = path.join(DATA, "folders-of-tests", "names-held");
    await put(root, { "b.md": "# B\n", "a.md": "# A\n", "memos/one.md": "# 1\n", "deep/er/two.md": "# 2\n", "code/src/x.js": "x\n", "blank": null, "page.md": "# P\n", "page/sub.md": "# S\n", "plain.md": "# Q\n", "plain/pic.bin": "x" });
    let free;
    const gate = new Promise((resolve) => { free = resolve; });
    const opened = new Set([""]);
    const at = await runtimeOf(root, `fp-${newFolderId()}`, { held: (dir, user) => (opened.has(dir) || user ? null : gate), midwayPace: { gap: 0, times: 0 } });
    let started = performance.now();
    const first = await at.level("");
    const took = performance.now() - started;
    // (the reads below are held until `free`: an answer at all is one that did not wait for them; wide, for a busy machine)
    assert.ok(took < ROOT_MORE + READ_WAIT + 4000, `the first level answered as soon as it is read (${took.toFixed(0)} ms)`);
    assert.equal(first.pending, true, "the folder is still being read");
    assert.deepEqual(first.rows.filter((row) => row.kind === "dir").map((row) => row.name), ["blank", "code", "deep", "memos"], "every folder a row, in the column's order (those drawn as their page's subpages under it)");
    assert.deepEqual(first.rows.filter((row) => row.kind === "doc").map((row) => row.name), ["a.md", "b.md", "page.md", "plain.md"], "its documents by name");
    assert.ok(first.rows.every((row) => !("unknown" in row)), "no row says that it is not read yet");
    assert.equal(first.rows.find((row) => row.name === "page.md").kids.dir, "page", "a page's folder of subpages is drawn as the page's");
    assert.equal(first.coverage.direct, undefined, "its own level is read");
    started = performance.now();
    const deep = await at.level("deep");
    assert.ok(performance.now() - started < LEVEL_MORE + READ_WAIT + 4000, "a folder opened answers at once");
    assert.deepEqual(rowsOf(deep), ["dir:deep/er"]);
    const er = await at.level("deep/er");
    assert.deepEqual(er.rows.map((row) => row.name), ["two.md"]);
    // Its documents registered: the same rows in the same places, their keys their documents' now, the version the one asked with.
    await until(async () => (await at.level("")).rows.every((row) => row.kind !== "doc" || row.id), 8000);
    const later = await at.level("", `&version=${first.version}`);
    assert.equal(later.stale, undefined, "the version still names those rows");
    assert.equal(later.version, first.version);
    assert.deepEqual(later.rows.map((row) => row.path), first.rows.map((row) => row.path), "no row moved");
    const a = first.rows.find((row) => row.name === "a.md");
    assert.equal(a.key, "file:a.md", "a file not registered yet goes by its path");
    const aNow = later.rows.find((row) => row.name === "a.md");
    assert.equal(aNow.key, `doc:${aNow.id}`);
    assert.equal((await at.get(`/__gallery/folder/level?view=documents&dir=&find=${encodeURIComponent("file:a.md")}`)).body.index, later.rows.indexOf(aNow), "found by the key it had");
    const where = await at.get(`/__gallery/folder/where?view=documents&key=${encodeURIComponent("file:a.md")}`);
    assert.equal(where.body.levels?.at(-1).index, later.rows.indexOf(aNow), JSON.stringify(where));
    const settings = (await at.get("/__gallery/folder/tree?dir=")).body;
    assert.deepEqual(settings.folders.map((folder) => folder.name).sort(), ["blank", "code", "deep", "memos", "page", "plain"], "folder/tree lists them too");

    // Every folder read: nothing moves until the page is at rest, then the empty ones go in one change.
    at.told.length = 0;
    free();
    await at.runtime.ready;
    await until(async () => (await at.level("")).unsettled === true, 5000);
    const before = await at.level("", `&version=${first.version}`);
    assert.equal(before.stale, undefined, "the version stays while the page has not said it is at rest");
    assert.deepEqual(before.rows.map((row) => row.path), first.rows.map((row) => row.path));
    assert.equal((await at.post("/__gallery/folder/settle", { window: "p", levels: [{ dir: "", rest: false, open: [] }] })).status, 200);
    await sleep(700);
    assert.equal((await at.level("", `&version=${first.version}`)).stale, undefined, "someone at work there: held");
    await at.post("/__gallery/folder/settle", { window: "p", levels: [{ dir: "", rest: true, open: ["blank"] }] });
    await until(async () => (await at.level("", `&version=${first.version}`)).stale === true, 3000);
    const settledLevel = await at.level("");
    assert.deepEqual(settledLevel.rows.map((row) => row.name), ["blank", "deep", "memos", "a.md", "b.md", "page.md", "plain.md"], "the empty ones gone at once, the one that is open kept");
    assert.equal(settledLevel.rows.find((row) => row.name === "plain.md").kids, undefined, "a page whose folder holds nothing listed is a page alone");
    assert.deepEqual((await at.level("blank")).rows, [], "the open one has no rows, and is no error");
    // A folder listed though empty can be named: a document made in it.
    const made = await at.post("/__gallery/folder/new", { dir: "blank", format: "markdown" });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    await at.post("/__gallery/folder/settle", { window: "p", levels: [{ dir: "", rest: true, open: [] }] });
    await sleep(100);
    assert.ok((await at.level("")).rows.some((row) => row.path === "blank"), "it holds one now: it stays");
    assert.equal((await at.level("")).unsettled, undefined);
    assert.equal((await at.post("/__gallery/folder/settle", { window: "p", levels: "no" })).status, 400);
  }
  for (const close of closers.splice(0)) await close();

  // ---------- 4. an ordinary folder; a folder started again ----------
  {
    const root = path.join(DATA, "folders-of-tests", "names-again");
    await put(root, { "a.md": "# A\n", "memos/one.md": "# 1\n", "src/x.js": "x\n", "public/y.bin": "y", "memos/pics/z.bin": "z" });
    const id = `fp-${newFolderId()}`;
    const first = await runtimeOf(root, id);
    const whole = await first.level("");
    assert.deepEqual(whole.rows.map((row) => [row.kind, row.name, Boolean(row.id)]), [["dir", "memos", false], ["doc", "a.md", true]], "a folder read at once is answered as it is once read");
    assert.equal(whole.pending, undefined);
    assert.equal(whole.unsettled, undefined);
    await first.level("memos");
    await until(async () => (await fs.readFile(path.join(DATA, "folders", id.slice(3), "empty.json"), "utf8").catch(() => "")).includes("public"), 6000);
    await first.close();
    closers.length = 0;
    // Started again, its folders slow: what was empty is no row meanwhile; one that holds something now, once that is known.
    await put(root, { "public/new.md": "# N\n" });
    let free;
    const gate = new Promise((resolve) => { free = resolve; });
    const again = await runtimeOf(root, id, { held: (dir) => (dir ? gate : null) });
    const known = await again.level("");
    assert.deepEqual(known.rows.map((row) => row.name), ["memos", "a.md"], "what it knew to be empty is not shown for a moment");
    free();
    await again.runtime.ready;
    assert.deepEqual((await again.level("")).rows.map((row) => row.name), ["memos", "public", "a.md"]);
  }
  console.log("folder-level-names: ok");
} finally {
  clearInterval(awake);
  for (const close of closers) await close().catch(() => {});
}
