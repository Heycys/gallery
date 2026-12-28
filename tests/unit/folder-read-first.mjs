import { TOKEN } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

// A folder no read has reached yet, renamed, moved or deleted (docs/folders.md "A folder never read"):
//   1. asked for while the folder's first read is on its way, everything but what is asked for held back: its own folders read at once,
//      then the question (whose links lead into it, how many), said to be not whole; the links from inside it to outside right after a
//      move; the rest of the folder read behind it, every document with the id it had. (An ordinary folder is read whole by then: 5.)
//   2. what does not read in it is named, its other documents moved all the same.
//   3. moved into another column: its links, its ids; a delete's plan counts what links into it.
//   4. a document renamed by another program while Gallery was not running, its new folder not read yet when the first read was cut
//      short: the same id once it is read, nothing made twice; a refresh asked for meanwhile alike.
//   5. a first read that is done soon enough (HURRY_AFTER) is waited for: every link written, nothing said.
//   6. a folder with nothing in it, a row only while the folder is read, renamed and moved by the reader: it stays in the column; one of
//      pictures alone, no row there, is none under its new name either.
//   7. moved by another program before Gallery ran, or renamed by one while the folder is first read, its old folder read last and something
//      asked for in between: no other document is made of the file at its new name, and it is the same one once that folder is read.
//   8. the read done while the rename is: what it read meanwhile was in no question and is written by none, and the answer says so.
//   9. a level read before another program's rename in it, and taken in only after the news of that rename: what it says of the old name
//      is not so any more, and the file is the same document under its new one.
//  10. a folder of so many files that its JSON files have a record only once used (docs/folders.md "Files used"), its first read cut short: that
//      holds for the files read after it too; one used before, renamed while Gallery was not running into a folder read before its old one, is
//      the same one once the rest is read; the folder's watch, let go while it is read, is taken up again then, not before.

const { createFolderRuntime } = await import("../../src/server/folder-runtime.mjs");
const { createDocumentLifecycle } = await import("../../src/server/document-lifecycle.mjs");
const { createDocumentStates } = await import("../../src/server/document-states.mjs");
const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
const { readLevel } = await import("../../src/server/folder-scan.mjs");
const { newFolderId } = await import("../../src/core/ids.mjs");
const DATA = process.env.GALLERY_DATA_DIR;
const quiet = { warn() {}, info() {}, error() {}, log() {} };
const files = sharedFileRegistry();
const lifecycle = createDocumentLifecycle({ files, states: createDocumentStates(), logger: quiet });
const put = async (root, contents) => {
  for (const [relative, text] of Object.entries(contents)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  }
};
async function until(look, ms = 20_000) {
  for (const end = Date.now() + ms; ;) {
    const found = await look();
    if (found) return found;
    assert.ok(Date.now() < end, `not in ${ms} ms: ${look}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}
const open = [];
// A runtime of `root`; the background's reads but the root's wait for `gate` (a promise), those asked for do not; `fails(dir)`: a code.
// `late(dir)`: a promise, the level read at once and given only after it.
async function runtimeOf(root, { id = `fp-${newFolderId()}`, gate = null, holds = () => true, fails = () => null, late = () => null, hurryAfter = 60, ...more } = {}) {
  const asked = [];
  const read = async (folder, dir, rules, options = {}) => {
    const code = fails(dir);
    if (code) return { files: [], dirs: [], extra: 0, gitignored: 0, error: code === "EACCES" ? "denied" : "io", code };
    if (options.user) asked.push(dir);
    const given = late(dir);
    if (given) {
      const level = await readLevel(folder, dir, rules, options);
      await given;
      return level;
    }
    if (!options.user && gate && dir !== "" && holds(dir)) await Promise.race([gate, new Promise((resolve) => options.signal?.addEventListener("abort", resolve, { once: true }))]);
    return readLevel(folder, dir, rules, options);
  };
  const runtime = createFolderRuntime({ id, root, state: path.join(DATA, "folders", id.slice(3)), data: DATA, watch: false, token: TOKEN, logger: quiet, read, lifecycle, hurryAfter, ...more });
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = error ? 500 : 404; response.end(String(error?.stack ?? "")); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const answer = async (response) => ({ status: response.status, body: await response.json().catch(() => null) });
  const folder = {
    id, root, runtime, asked,
    get: (route, query = {}) => fetch(`${origin}/__gallery/folder/${route}?${new URLSearchParams(query)}`).then(answer),
    post: (route, body) => fetch(`${origin}/__gallery/folder/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(answer),
    ids: () => Object.fromEntries(runtime.store().list().map((doc) => [doc.path, doc.id])),
    text: (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8"),
    async close() { server.close(); server.closeAllConnections?.(); await runtime.close(); },
  };
  open.push(folder);
  return folder;
}
const holder = () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  return { gate, release };
};
const project = {
  "外.md": "[里](项目/深/更深/里.md)\n",
  "项目/说明.md": "[外](../外.md)\n",
  "项目/深/更深/里.md": "[外](../../../外.md) [说明](../../说明.md)\n",
  "别处/空.md": "# 空\n",
  "别处/也说到.md": "[外](../外.md)\n",
  "远/一/二/三.md": "# 三\n",
  "远/四.md": "[里](../项目/深/更深/里.md)\n",
};
const missing = (folder) => files.records(folder.runtime.side().folderId).filter((record) => record.state !== "present").map((record) => record.relativePath);

try {
  // ---------- 1: renamed, then moved, the rest of the folder still held ----------
  {
    const root = path.join(DATA, "read-first");
    await put(root, project);
    const before = await runtimeOf(root);
    await before.runtime.ready;
    const ids = before.ids();
    await before.close();
    // What Gallery knows of it from before, and nothing of it (a folder just added): the same answers.
    for (const known of [true, false]) {
      const { gate, release } = holder();
      if (!known) await fs.rename(root, `${root}-2`);
      const at = known ? root : `${root}-2`;
      const folder = await runtimeOf(at, { gate, ...(known ? { id: before.id } : {}) });
      await until(async () => (await folder.get("tree", { dir: "" })).body?.folders?.some((each) => each.path === "项目") || (await folder.get("level", { dir: "" })).body?.rows?.length);
      const asked = await folder.post("rename", { dir: "项目", name: "项目二" });
      assert.equal(asked.body.ask, true, `${JSON.stringify(asked.body)}: asked while the rest of the folder is not read`);
      assert.ok(asked.body.names.includes("外.md"), JSON.stringify(asked.body.names));
      assert.deepEqual([asked.body.partial, asked.body.reading], [true, true], "and said to be not whole");
      assert.ok(folder.asked.includes("项目/深/更深") && !folder.asked.includes("远"), `its own folders read, ahead of the others: ${folder.asked}`);
      const done = await folder.post("rename", { dir: "项目", name: "项目二", links: "update" });
      assert.equal(done.body.renamed, true, JSON.stringify(done.body));
      assert.equal(await folder.text("外.md"), "[里](项目二/深/更深/里.md)\n");
      const moved = await folder.post("move", { dir: "项目二", to: "别处", links: "update" });
      assert.equal(moved.body.moved, true, JSON.stringify(moved.body));
      assert.equal(await folder.text("别处/项目二/深/更深/里.md"), "[外](../../../../外.md) [说明](../../说明.md)\n", "the links from inside it to outside are right, those within it as they were");
      assert.equal(await folder.text("别处/项目二/说明.md"), "[外](../../外.md)\n");
      assert.ok(folder.asked.includes("别处") && !folder.asked.includes("远"), "the level it goes into read first too");
      assert.equal(await folder.text("远/四.md"), known ? "[里](../别处/项目二/深/更深/里.md)\n" : "[里](../项目/深/更深/里.md)\n", "a note Gallery knows from before is written though its folder is not read yet; one it never saw is not, and the answers said so");
      assert.equal(folder.runtime.progress?.().state ?? "running", "running", "the rest is still being read");
      release();
      await until(() => {
        if (folder.runtime.side().unread() !== null) return false;
        assert.ok(folder.ids()["远/一/二/三.md"], "said to be read whole only once all of it is taken in");
        return true;
      });
      const now = folder.ids();
      assert.equal(Object.keys(now).length, Object.keys(project).length, `each document once: ${Object.keys(now)}`);
      if (known) for (const [was, id] of Object.entries(ids)) assert.equal(now[was.replace(/^项目\//, "别处/项目二/")], id, `${was}: the id it had`);
      assert.deepEqual(missing(folder), [], "nothing taken for gone");
      const again = await folder.post("rename", { dir: "别处/项目二", name: "项目" });
      assert.deepEqual([again.body.ask, "partial" in again.body], [true, false], "read: whole");
      await folder.close();
      if (known) { await fs.rm(root, { recursive: true, force: true }); await put(root, project); }
    }
  }
  // ---------- 2: what does not read in it ----------
  {
    const root = path.join(DATA, "read-first-denied");
    await put(root, project);
    const { gate, release } = holder();
    const folder = await runtimeOf(root, { gate, fails: (dir) => (/深\/更深$/.test(dir) ? "EACCES" : null) });
    await until(async () => (await folder.get("level", { dir: "" })).body?.rows?.length);
    for (const dir of ["../read-first", "../../x", "/x", "项目/../..", "没有/这个"]) {
      const reads = folder.asked.length;
      const refused = await folder.post("rename", { dir, name: "别的" });
      assert.ok(refused.status >= 400 && refused.status < 500, `${dir}: ${refused.status} ${JSON.stringify(refused.body)}`);
      assert.deepEqual(folder.asked.slice(reads).filter((each) => each.includes("..") || each.startsWith("/") || each.startsWith("没有")), [], `${dir}: nothing read by it`);
    }
    const planned = await folder.post("batch-plan", { op: "trash", items: [{ dir: "项目" }] });
    assert.deepEqual(planned.body.impact.links.unread, ["项目/深/更深"], JSON.stringify(planned.body.impact));
    const done = await folder.post("rename", { dir: "项目", name: "项目二", links: "update" });
    assert.equal(done.body.renamed, true, JSON.stringify(done.body));
    assert.deepEqual([done.body.unread, done.body.unreadCount], [["项目/深/更深"], 1], "named");
    release();
    await folder.close();
  }
  // ---------- 3: into another column, and a delete's plan ----------
  {
    const [one, two] = ["read-first-from", "read-first-to"].map((name) => path.join(DATA, name));
    await put(one, project);
    await put(two, { "这里/甲.md": "# 甲\n", "很多/乙.md": "# 乙\n" });
    const holds = [holder(), holder()];
    const from = await runtimeOf(one, { gate: holds[0].gate });
    const to = await runtimeOf(two, { gate: holds[1].gate });
    await until(async () => (await from.get("level", { dir: "" })).body?.rows?.length && (await to.get("level", { dir: "" })).body?.rows?.length);
    const deleting = await from.post("batch-plan", { op: "trash", items: [{ dir: "项目" }] });
    assert.ok(deleting.body.impact.links.count >= 1 && deleting.body.impact.links.names.includes("外.md"), JSON.stringify(deleting.body.impact));
    assert.equal(deleting.body.impact.links.reading, true);
    await Promise.all([from.runtime.hurry(), to.runtime.hurry()]);
    const id = from.ids()["项目/深/更深/里.md"];
    const asked = await lifecycle.moveAcross(from.runtime.side(), to.runtime.side(), { dir: "项目", to: "这里" });
    assert.deepEqual([asked.ask, asked.partial, asked.reading], [true, true, true], JSON.stringify(asked));
    const done = await lifecycle.moveAcross(from.runtime.side(), to.runtime.side(), { dir: "项目", to: "这里", links: "update" });
    assert.equal(done.moved, true, JSON.stringify(done));
    assert.equal(to.ids()["这里/项目/深/更深/里.md"], id, "its id gone with it");
    assert.match(await to.text("这里/项目/深/更深/里.md"), /\[外\]\(\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/read-first-from\/外\.md\)/, "its link to outside leads back to the folder it left");
    for (const hold of holds) hold.release();
    await until(() => from.runtime.side().unread() === null && to.runtime.side().unread() === null);
    assert.equal(to.ids()["这里/项目/深/更深/里.md"], id);
    assert.equal(Object.keys(from.ids()).some((each) => each.startsWith("项目/")), false);
    await from.close();
    await to.close();
  }
  // ---------- 4: renamed while Gallery was not running, the first read cut short between its two folders ----------
  for (const refreshed of [false, true]) {
    const root = path.join(DATA, `read-first-away-${refreshed}`);
    await put(root, project);
    const before = await runtimeOf(root);
    await before.runtime.ready;
    const ids = before.ids();
    await before.close();
    await fs.rename(path.join(root, "别处", "空.md"), path.join(root, "远", "一", "二", "空了.md"));
    const { gate, release } = holder();
    const folder = await runtimeOf(root, { id: before.id, gate, holds: (dir) => dir.startsWith("远") });
    await until(async () => (await folder.get("level", { dir: "" })).body?.rows?.length);
    assert.equal((await folder.post("rename", { dir: "项目", name: "项目二", links: "update" })).body.renamed, true);
    assert.equal(folder.ids()["远/一/二/空了.md"], undefined, "not read yet");
    assert.equal(folder.ids()["远/四.md"], ids["远/四.md"], "one under a folder not read is not given up");
    const again = refreshed ? folder.runtime.refresh() : null;
    release();
    await again;
    await until(() => folder.ids()["远/一/二/空了.md"]);
    await until(() => folder.runtime.side().unread() === null);
    assert.equal(folder.ids()["远/一/二/空了.md"], ids["别处/空.md"], "the id it had");
    assert.equal(folder.ids()["远/四.md"], ids["远/四.md"]);
    assert.equal(folder.ids()["项目二/深/更深/里.md"], ids["项目/深/更深/里.md"]);
    assert.equal(Object.keys(folder.ids()).length, Object.keys(project).length);
    assert.deepEqual(missing(folder), []);
    await folder.close();
  }
  // ---------- 5: a first read done soon enough is waited for, whole ----------
  {
    const root = path.join(DATA, "read-first-soon");
    await put(root, project);
    const { gate, release } = holder();
    const folder = await runtimeOf(root, { gate, hurryAfter: 10_000 });
    await until(async () => (await folder.get("level", { dir: "" })).body?.rows?.length);
    const renaming = folder.post("rename", { dir: "项目", name: "项目二", links: "update" });
    setTimeout(release, 300);
    const done = await renaming;
    assert.deepEqual([done.body.renamed, done.body.updated, "partial" in done.body], [true, 2, false], JSON.stringify(done.body));
    assert.equal(await folder.text("远/四.md"), "[里](../项目二/深/更深/里.md)\n", "every link to it written");
    await folder.close();
    // gallery move's `wait`: the read cut short is waited for some seconds more, so that every link is written; the sidebar's is not kept.
    for (const wait of [false, true]) {
      const slow = holder();
      const waiting = await runtimeOf(root, { gate: slow.gate, holds: (dir) => dir.startsWith("远") });
      await until(async () => (await waiting.get("level", { dir: "" })).body?.rows?.length);
      setTimeout(slow.release, wait ? 700 : 3000);
      const name = wait ? "项目四" : "项目三";
      const answer = (await waiting.post("move", { dir: wait ? "项目三" : "项目二", to: "", name, make: true, links: "update", ...(wait ? { wait: true } : {}) })).body;
      assert.deepEqual([answer.renamed, Boolean(answer.partial), Boolean(answer.reading)], [true, !wait, !wait], JSON.stringify(answer));
      slow.release();
      await until(() => waiting.runtime.side().unread() === null);
      if (!wait) await fs.writeFile(path.join(root, "远", "四.md"), `[里](../${name}/深/更深/里.md)\n`);
      else assert.equal(await waiting.text("远/四.md"), "[里](../项目四/深/更深/里.md)\n", "the one read meanwhile too");
      await waiting.close();
    }
    await fs.rename(path.join(root, "项目四"), path.join(root, "项目二"));
    await put(root, { "外.md": "[里](项目二/深/更深/里.md)\n", "远/四.md": "[里](../项目二/深/更深/里.md)\n" });
    // Asked past the route, which waits for the read by itself (the runtime's answer): it waits too, the server's turns going on (it
    // went round without one while levels were held and nothing took them in: a frozen server).
    const held = holder();
    const again = await runtimeOf(root, { gate: held.gate, holds: (dir) => dir.startsWith("远"), hurryAfter: 10_000 });
    await until(async () => (await again.get("level", { dir: "" })).body?.rows?.length);
    const planning = again.runtime.answer("/__gallery/folder/batch-plan", { op: "trash", items: [{ dir: "项目二" }] });
    let turns = 0;
    const ticking = setInterval(() => { turns++; }, 10);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.ok(turns >= 5, `the server goes on meanwhile: ${turns} turns`);
    held.release();
    assert.equal((await planning)[1].impact.links.count, 2);
    clearInterval(ticking);
    await again.close();
  }
  // ---------- 6: an empty folder's row, renamed ----------
  {
    const root = path.join(DATA, "read-first-empty");
    await put(root, project);
    for (const name of ["空的", "也空", "没动", "照片"]) await fs.mkdir(path.join(root, name));
    await fs.writeFile(path.join(root, "照片", "一.png"), "x");
    const { gate, release } = holder();
    const folder = await runtimeOf(root, { gate });
    const names = async (dir = "") => ((await folder.get("tree", { dir })).body?.folders ?? []).map((each) => each.path ?? each.name);
    await until(async () => (await names()).includes("空的"));
    assert.equal((await folder.post("rename", { dir: "空的", name: "空了" })).body.renamed, true);
    const batch = await folder.post("batch-plan", { op: "move", to: "别处", items: [{ dir: "也空" }] });
    assert.equal((await folder.post("batch-run", { batch: batch.body.batch })).body.ok, true);
    release();
    await until(() => folder.runtime.side().unread() === null);
    await until(async () => { await folder.get("tree", { dir: "" }); return !(await names()).includes("空的"); });
    assert.ok((await names()).includes("空了"), `still a row, by its new name: ${await names()}`);
    assert.ok((await names("别处")).some((each) => each.endsWith("也空")), `and one moved: ${await names("别处")}`);
    await folder.close();
    // Opened again: the empty ones known to be empty from before, the pictures' folder no row; the lifecycle's rename (全部文件's).
    const later = await runtimeOf(root, { id: folder.id });
    await later.runtime.ready;
    const rows = async () => ((await later.get("tree", { dir: "" })).body?.folders ?? []).map((each) => each.path ?? each.name);
    assert.ok((await rows()).includes("空了"), `kept: ${await rows()}`);
    assert.equal((await rows()).includes("照片"), false, `no row: ${await rows()}`);
    assert.equal((await lifecycle.rename(later.runtime.side(), { dir: "照片", name: "相片" })).renamed, true);
    assert.equal((await rows()).includes("相片"), false, `nor by its new name: ${await rows()}`);
    await later.close();
  }
  // ---------- 7: its old folder read last, something asked for before that ----------
  for (const when of ["before", "meanwhile"]) for (const act of ["rename", "batch-plan", "news"]) {
    const root = path.join(DATA, `read-first-last-${when}-${act}`);
    await put(root, { "k.md": "# k\n", "a-new/n.md": "# n\n", "z-old/plan.md": "# plan\n", "z-old/sub/s.md": "# s\n", "z-old/stays.md": "# stays\n" });
    const before = await runtimeOf(root);
    await before.runtime.ready;
    const ids = before.ids();
    await before.close();
    const moved = when === "before" ? { "z-old/plan.md": "a-new/plan.md", "z-old/sub/s.md": "a-new/sub/s.md" } : { "z-old/plan.md": "a-new/plan.md" };
    const away = async () => {
      await fs.rename(path.join(root, "z-old", "plan.md"), path.join(root, "a-new", "plan.md"));
      if (when === "before") await fs.rename(path.join(root, "z-old", "sub"), path.join(root, "a-new", "sub"));
    };
    if (when === "before") await away();
    const { gate, release } = holder();
    const folder = await runtimeOf(root, { id: before.id, gate, holds: (dir) => dir.startsWith("z-old") });
    await until(async () => (await folder.get("level", { dir: "a-new" })).body?.rows?.length);
    const why = `${when}, ${act}`;
    const asked = async () => {
      if (act === "rename") assert.equal((await folder.post("rename", { slug: ids["k.md"], name: "k2", links: "keep" })).body.renamed, true, why);
      else if (act === "batch-plan") assert.equal((await folder.post("batch-plan", { op: "trash", items: [{ doc: ids["k.md"] }] })).body.ok, true, why);
      else {
        await folder.runtime.hurry();
        await folder.runtime.noticed(["k.md"]);
      }
    };
    await asked();
    if (when === "meanwhile") {
      await away();
      await folder.runtime.noticed(["a-new/plan.md"]);
      await folder.runtime.noticed(["a-new", "k.md"]);
    }
    const known = Object.values(ids);
    for (const [relative, id] of Object.entries(folder.ids())) assert.ok(known.includes(id), `${why}: ${relative} is not said to be another document while z-old is not read`);
    release();
    await until(() => folder.runtime.side().unread() === null);
    await folder.runtime.refresh();
    const now = folder.ids();
    for (const [was, is] of Object.entries(moved)) assert.equal(now[is], ids[was], `${why}: ${is} is the document that was ${was}`);
    assert.equal(now["z-old/stays.md"], ids["z-old/stays.md"]);
    assert.deepEqual([Object.keys(now).length, missing(folder)], [5, []], why);
    await folder.close();
  }
  // ---------- 8: the read done in the middle of the act ----------
  for (const act of ["rename", "move", "batch", "folder"]) {
    const root = path.join(DATA, `read-first-ends-${act}`);
    await put(root, { "k/k.md": "# k\n", "to/e.md": "# e\n", "z/notes.md": "[k](../k/k.md)\n" });
    const { gate, release } = holder();
    const folder = await runtimeOf(root, { gate, holds: (dir) => dir === "z" });
    await until(async () => (await folder.get("level", { dir: "k" })).body?.rows?.length && (await folder.get("level", { dir: "to" })).body?.rows?.length);
    await folder.runtime.hurry();
    assert.equal(folder.runtime.side().unread(), "reading");
    const slug = folder.ids()["k/k.md"];
    const plan = act === "batch" ? (await folder.post("batch-plan", { op: "move", to: "to", items: [{ doc: slug }] })).body : null;
    const own = { link: fs.link, rename: fs.rename };
    const slowly = (call) => async (from, ...rest) => {
      if (String(from).startsWith(path.join(root, "k"))) {
        Object.assign(fs, own);
        release();
        await until(() => folder.runtime.side().unread() === null);
      }
      return call(from, ...rest);
    };
    Object.assign(fs, { link: slowly(own.link), rename: slowly(own.rename) });
    let done;
    try {
      done = (await folder.post(...(act === "rename" ? ["rename", { slug, name: "k2" }] : act === "move" ? ["move", { slug, to: "to" }] : act === "batch" ? ["batch-run", { batch: plan.batch }] : ["rename", { dir: "k", name: "k2" }]))).body;
    } finally {
      Object.assign(fs, own);
    }
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.equal(folder.runtime.side().unread(), null, `${act}: read whole by the time it is answered`);
    assert.equal(await folder.text("z/notes.md"), "[k](../k/k.md)\n", "not read when the links were looked for");
    assert.deepEqual([done.partial, done.reading], [true, true], `${act}: said: ${JSON.stringify(done)}`);
    await folder.close();
  }
  // ---------- 9: a level read before a rename in it, taken in after the news of it ----------
  for (const what of ["file", "folder"]) for (const last of [true, false]) {
    const root = path.join(DATA, `read-first-late-${what}-${last}`);
    await put(root, { "k.md": "# k\n", "x/old.md": "# old\n", "x/in/deep.md": "# deep\n", "x/stays.md": "# stays\n", "y/y.md": "# y\n" });
    const before = await runtimeOf(root);
    await before.runtime.ready;
    const ids = before.ids();
    await before.close();
    const [stale, other] = [holder(), holder()];
    const [level, from, to] = what === "file" ? ["x", "x/old.md", "x/new.md"] : ["x/in", "x/in", "x/on"];
    const held = [];
    const folder = await runtimeOf(root, { id: before.id, late: (dir) => { if (dir === level) held.push(dir); return dir === level ? stale.gate : dir === "y" && !last ? other.gate : null; } });
    await until(() => held.length);
    await new Promise((resolve) => setTimeout(resolve, 50)); // (its names read)
    await folder.runtime.hurry();
    await fs.rename(path.join(root, ...from.split("/")), path.join(root, ...to.split("/")));
    await folder.runtime.noticed([from, to]);
    stale.release();
    if (!last) {
      await until(async () => folder.runtime.store().list().some((doc) => doc.path.startsWith(`${what === "file" ? "x/stays" : "x/"}`)));
      await new Promise((resolve) => setTimeout(resolve, 100));
      other.release();
    }
    await until(() => folder.runtime.side().unread() === null);
    await folder.runtime.noticed([]);
    await folder.runtime.refresh();
    const [was, is] = what === "file" ? [from, to] : ["x/in/deep.md", "x/on/deep.md"];
    const now = folder.ids();
    assert.deepEqual(now, { ...Object.fromEntries(Object.entries(ids).filter(([relative]) => relative !== was)), [is]: ids[was] }, `${what}: ${JSON.stringify(now)}`);
    assert.deepEqual(missing(folder), []);
    await folder.close();
  }
  // ---------- 10: files with a record only once used, the rest read behind ----------
  {
    const root = path.join(DATA, "read-first-light");
    await put(root, { "a.md": "# a\n", ...Object.fromEntries(["b", "y", "z"].flatMap((dir) => [1, 2, 3].map((n) => [`${dir}/${n}.json`, `{"${dir}": ${n}}\n`]))), "z/used.json": "{}\n", "z/n.md": "# n\n" });
    const light = { over: 4, under: 2 };
    const before = await runtimeOf(root, { light });
    await before.runtime.ready;
    assert.equal((await before.post("locate", { path: "z/used.json" })).status, 200);
    const ids = before.ids();
    assert.deepEqual(Object.keys(ids).sort(), ["a.md", "z/n.md", "z/used.json"], "a record for those used alone");
    await before.close();
    await fs.rename(path.join(root, "z", "used.json"), path.join(root, "b", "moved.json"));
    for (const known of [true, false]) {
      const { gate, release } = holder();
      let heard = 0; // how many times the folder was listened to; each time, the reads of its folders are told of
      const watchOf = (at, options, tell) => {
        heard++;
        const timer = setInterval(() => tell("change", "b"), 5);
        return { close: () => clearInterval(timer), on: () => {} };
      };
      const told = []; // what the pages with cards are told
      const folder = await runtimeOf(root, { id: known ? before.id : undefined, gate, holds: (dir) => dir !== "b", light, library: { told: (kinds) => told.push(...kinds) }, watch: true, watching: { platform: "win32", watch: watchOf, ownMost: 10 } });
      await folder.runtime.hurry();
      assert.equal(folder.runtime.side().unread(), "reading");
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.equal(heard, 1, "the watch stays let go while the rest is read");
      const [early, most] = [known ? 2 : 1, 2];
      assert.equal((await folder.runtime.everyFacts()).length, early, "the cards: the documents known by now");
      await until(async () => { const was = told.length; await new Promise((resolve) => setTimeout(resolve, 250)); return told.length === was; });
      told.length = 0;
      release();
      await until(() => folder.runtime.side().unread() === null && folder.runtime.store().list().some((doc) => doc.path === "z/n.md"));
      await until(() => heard === 2);
      await folder.runtime.noticed([]);
      const now = folder.ids();
      if (known) assert.deepEqual(now, { "a.md": ids["a.md"], "z/n.md": ids["z/n.md"], "b/moved.json": ids["z/used.json"] }, JSON.stringify(now));
      else assert.deepEqual(Object.keys(now).sort(), ["a.md", "z/n.md"], "nothing used: the notes alone");
      assert.deepEqual(missing(folder), []);
      assert.equal(folder.runtime.store().list({ light: true }).length, 12);
      assert.equal((await folder.runtime.everyFacts()).length, most);
      if (!known) await until(() => told.includes("recent")); // the note read behind: the cards that asked before it are told
      await folder.close();
    }
  }
  console.log("folder-read-first: a folder no read reached is read before it is renamed, moved or deleted, the rest behind it: ok");
} finally {
  for (const folder of open) await folder.close().catch(() => {});
}
