import "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openFolder } from "./folder-env.mjs";
import { ORDER_MOST, moveKeys, moveSteps } from "../../src/server/folder-order.mjs";
import { LEVEL_FIND_MOST, LEVEL_KEYS_MOST, LEVEL_PAGE_MOST, createLevelPages, levelAsked } from "../../src/server/folder-level-pages.mjs";
import { byName } from "../../src/server/folder-entries.mjs";

// ④ of the 0.5.2 file tree's plan, the server's half (docs/folders.md "A level by pages"): a level of either view a page at a time
// (GET folder/level: a snapshot of the level's order under its version, pages of one version that make the level whole, a page asked with
// an old version said stale, a pair whose page and folder fall far apart one row), a row found by its key (find, folder/where), a folder's
// first document (folder/first, the workbench's firstIn in one request) and a move by its anchor (POST folder/order { move, before | after |
// at }, its undo, the level's whole order worked out on the server, kept past 5,000, a document of a hidden format kept where it was). The
// old routes as they were (folder/order's lists of 5,000 at most, a batch of 500 at most).
// Two large samples (a level of 6,001 documents; one of 50,001 empty files) are made once and kept for the next run, in node_modules/.cache
// (GALLERY_UNIT_SAMPLES elsewhere: the unit runner gives each test a temporary folder of its own and takes it away), made again where
// they are not whole. Opened read only: what the tests write goes into the data folder (order.json) or into folders of their own.

const SAMPLES = process.env.GALLERY_UNIT_SAMPLES || fileURLToPath(new URL("../../node_modules/.cache/gallery-unit-samples/", import.meta.url));
const keysOf = (rows) => rows.map((row) => row.key);

// A sample folder at `root` holding `files` ({ relative: text }), made unless it holds `count` names at its top already: made beside it
// and renamed into its place (another run making it at once: theirs kept).
async function sample(root, files, count) {
  const there = await fs.readdir(root).catch(() => null);
  if (there?.length === count) return root;
  const making = `${root}.making-${process.pid}`;
  await fs.rm(making, { recursive: true, force: true });
  const entries = Object.entries(files);
  for (let at = 0; at < entries.length; at += 500) {
    await Promise.all(entries.slice(at, at + 500).map(async ([relative, text]) => {
      const file = path.join(making, ...relative.split("/"));
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
    }));
  }
  assert.equal((await fs.readdir(making)).length, count, "the sample made whole");
  if ((await fs.readdir(root).catch(() => null))?.length !== count) {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rename(making, root).catch(() => {});
  }
  await fs.rm(making, { recursive: true, force: true });
  assert.equal((await fs.readdir(root)).length, count, "the sample in its place");
  return root;
}

// Every page of a level, `limit` rows each, all asked with the first page's version: { version, total, rows, answers }.
async function allPages(at, view, dir, { limit = 200, extra = "" } = {}) {
  const route = (start, version) => `/__gallery/folder/level?view=${view}&dir=${encodeURIComponent(dir)}&start=${start}&limit=${limit}${version ? `&version=${encodeURIComponent(version)}` : ""}${extra}`;
  const first = await at.get(route(0));
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const rows = [...first.body.rows];
  const answers = [first.body];
  for (let start = limit; start < first.body.total; start += limit) {
    const page = await at.get(route(start, first.body.version));
    assert.equal(page.status, 200);
    answers.push(page.body);
    rows.push(...page.body.rows);
  }
  return { version: first.body.version, total: first.body.total, rows, answers };
}

// The rows the column draws of a level of folder/tree (tree-rows.mjs: none of a page's subpages' folder, none of an assets/), keys alone.
const drawnKeys = (level) => [
  ...level.folders.filter((folder) => !folder.paired && folder.name.toLowerCase() !== "assets").map((folder) => `dir:${folder.path}`),
  ...level.documents.map((doc) => `doc:${doc.id}`),
];

// ---------- the move by an anchor (folder-order.mjs moveKeys), plain ----------
{
  const now = ["a", "b", "c", "d", "e"];
  assert.deepEqual(moveKeys(now, ["b"], { after: "d" }).list, ["a", "c", "d", "b", "e"], "after its anchor");
  assert.deepEqual(moveKeys(now, ["e", "a"], { before: "c" }).list, ["b", "a", "e", "c", "d"], "landing in the order they show, whatever the order asked");
  assert.deepEqual(moveKeys(now, ["c"], { at: "start" }).list, ["c", "a", "b", "d", "e"]);
  assert.deepEqual(moveKeys(now, ["a", "c"], { at: "end" }).list, ["b", "d", "e", "a", "c"]);
  assert.deepEqual(moveKeys(now, ["b", "d"], { after: "e" }).undo, [{ move: ["b"], before: "c" }, { move: ["d"], before: "e" }], "one undo for each run, before the first that stayed after it");
  assert.deepEqual(moveKeys(now, ["d", "e"], { at: "start" }).undo, [{ move: ["d", "e"], after: "c" }], "the last run after the last that stayed");
  // Random moves, each undone by its undo's moves in turn: the order as it was.
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let trial = 0; trial < 300; trial++) {
    const list = Array.from({ length: 1 + random(12) }, (_, at) => `k${at}`);
    const move = list.filter(() => random(3) === 0);
    if (!move.length) move.push(list[random(list.length)]);
    const stays = list.filter((key) => !move.includes(key));
    const place = !stays.length || random(4) === 0 ? { at: random(2) ? "start" : "end" } : random(2) ? { before: stays[random(stays.length)] } : { after: stays[random(stays.length)] };
    const done = moveKeys(list, move, place);
    assert.deepEqual([...done.list].sort(), [...list].sort(), "nothing lost, nothing twice");
    const landed = done.list.filter((key) => move.includes(key));
    assert.deepEqual(landed, list.filter((key) => move.includes(key)), "in the order they showed");
    const first = done.list.indexOf(landed[0]);
    assert.deepEqual(done.list.slice(first, first + landed.length), landed, "together");
    if (place.before) assert.equal(done.list[first + landed.length], place.before);
    if (place.after) assert.equal(done.list[first - 1], place.after);
    if (place.at === "start") assert.equal(first, 0);
    if (place.at === "end") assert.equal(first + landed.length, list.length);
    let back = done.list;
    for (const step of done.undo) back = moveKeys(back, step.move, step).list;
    assert.deepEqual(back, list, `undone (trial ${trial})`);
    assert.deepEqual(moveSteps(done.list, done.undo).list, list, `undone in one pass (trial ${trial})`);
  }
  // Several steps (moveSteps): in one pass where no key moves twice and no anchor moves, one after another otherwise; either way as
  // moveKeys step after step, and its undo (one move for each run of the keys moved) puts the list back.
  for (let trial = 0; trial < 600; trial++) {
    const list = Array.from({ length: 1 + random(14) }, (_, at) => `k${at}`);
    const steps = Array.from({ length: 1 + random(4) }, () => {
      const move = list.filter(() => random(4) === 0);
      if (!move.length) move.push(list[random(list.length)]);
      const others = list.filter((key) => !move.includes(key));
      const pick = random(5);
      return !others.length || pick === 0 ? { move, at: random(2) ? "start" : "end" } : pick % 2 ? { move, before: others[random(others.length)] } : { move, after: others[random(others.length)] };
    });
    let turn = list;
    for (const step of steps) turn = moveKeys(turn, step.move, step).list;
    const done = moveSteps(list, steps);
    assert.deepEqual(done.list, turn, `as one after another (trial ${trial})`);
    assert.deepEqual(moveSteps(done.list, done.undo).list, list, `undone (trial ${trial})`);
  }
  // The undo of rows far apart on a wide level: one pass, not a level's length each run (1,000 runs on 20,000 keys held the server 5 s).
  const wide = Array.from({ length: 20000 }, (_, at) => `k${at}`);
  const apart = moveSteps(wide, [{ move: wide.filter((_, at) => at % 20 === 1), at: "end" }]);
  assert.equal(apart.undo.length, 1000);
  const timed = performance.now();
  assert.deepEqual(moveSteps(apart.list, apart.undo).list, wide, "a thousand runs put back");
  assert.ok(performance.now() - timed < 500, `in one pass (${Math.round(performance.now() - timed)} ms)`);
}

// ---------- what a request asks (levelAsked) and the snapshots (createLevelPages), plain ----------
{
  const ask = (query) => levelAsked(new URLSearchParams(query));
  assert.deepEqual(ask(""), { ok: true, view: "documents", dir: "", start: 0, limit: 200, keys: false, version: null, find: null });
  assert.deepEqual(ask("view=all&dir=a/b&start=400&limit=50&version=v.1&find=dir:a/b/c"), { ok: true, view: "all", dir: "a/b", start: 400, limit: 50, keys: false, version: "v.1", find: ["dir:a/b/c"] });
  assert.deepEqual(ask("find=dir:a&find=&find=doc:x").find, ["dir:a", "doc:x"], "several: the first that is there (0.5.4)");
  assert.equal(ask(Array.from({ length: LEVEL_FIND_MOST + 1 }, (_, at) => `find=dir:${at}`).join("&")).reason, "find");
  assert.equal(ask("view=tree").reason, "view");
  assert.equal(ask("fields=all").reason, "fields");
  for (const bad of ["start=-1", "start=1.5", "limit=0", `limit=${LEVEL_PAGE_MOST + 1}`, "limit=x"]) assert.equal(ask(bad).reason, "page", bad);
  assert.equal(ask(`fields=keys&limit=${LEVEL_KEYS_MOST}`).limit, LEVEL_KEYS_MOST, "keys alone: many at once");
  assert.equal(ask(`fields=keys&limit=${LEVEL_KEYS_MOST + 1}`).reason, "page");

  const pages = createLevelPages({ most: 2 });
  let builds = 0;
  const build = (rows) => async () => { builds++; await new Promise((resolve) => setTimeout(resolve, 20)); return { ok: true, rows }; };
  const rows = [{ key: "dir:a", path: "a" }, { key: "doc:x", path: "x.md" }, { key: "doc:y", path: "y.md" }];
  const [one, two] = await Promise.all([pages.snapshot("documents", "", "v1", build(rows)), pages.snapshot("documents", "", "v1", build(rows))]);
  assert.equal(builds, 1, "two requests of one version: one build");
  assert.equal(one, two);
  assert.equal(await pages.snapshot("documents", "", "v1", build(rows)), one, "kept");
  assert.notEqual(await pages.snapshot("documents", "", "v2", build(rows)), one, "another version: built again");
  assert.equal(builds, 2);
  assert.deepEqual(pages.slice(one, 1, 5).map((row) => row.key), ["doc:x", "doc:y"]);
  assert.equal(pages.indexOf(one, "key", "doc:y"), 2);
  assert.equal(pages.indexOf(one, "path", "nowhere"), -1);
  await pages.snapshot("all", "", "v1", build(rows));
  await pages.snapshot("all", "b", "v1", build(rows));
  assert.equal(pages.size, 2, "the least recently asked let go");
  const refused = await pages.snapshot("all", "c", "v1", async () => ({ ok: false, status: 404, reason: "dir" }));
  assert.equal(refused.ok, false);
  assert.equal(pages.size, 2, "a refusal never kept");
}

// ---------- 文档: a level of 6,001 documents (a sample kept), paged, found, moved ----------
{
  const files = {};
  for (let at = 1; at <= 5980; at++) files[`n${at}.md`] = `# ${at}\n`;
  for (let at = 1; at <= 10; at++) files[`文档${at}.md`] = `# 文档${at}\n`;
  for (const at of [1, 10, 100, 2500, 5000, 5980]) files[`n${at}.txt`] = `${at}\n`;
  Object.assign(files, { "同名.md": "# 同名\n", "同名.csv": "a,b\n1,2\n", "同名.txt": "同名\n", "同名.html": "<!doctype html><title>同名</title><p>同名</p>\n" });
  // 6,001 documents at the top with 报告.md (5,980 + 10 + 6 + 4 + 1), a page whose subpages' folder 报告/ sorts thousands of rows away.
  files["报告.md"] = "# 报告\n";
  Object.assign(files, { "报告/附录.md": "# 附录\n", "d1/a.md": "# a\n", "d2/a.md": "# a\n", "assets/p.md": "# p\n" });
  const root = await sample(path.join(SAMPLES, "documents-6001-v1"), files, 6001 + 4);
  let at = await openFolder({ root });
  const tree = (await at.get("/__gallery/folder/tree?dir=")).body;
  assert.equal(tree.documents.length, 6001);
  const drawn = drawnKeys(tree);
  assert.equal(drawn.length, 6003, "two folders (报告/ is its page's, assets/ is not drawn) and 6,001 documents");

  // Paged with one version: the whole level, nothing twice, nothing missed, in folder/tree's order, each row as tree() gives it.
  const timed = Date.now();
  const first = await at.get("/__gallery/folder/level?view=documents&dir=&limit=200");
  const firstMs = Date.now() - timed;
  assert.ok(JSON.stringify(first.body).length < 100 * 1024, "a first page under 100 KB");
  const paged = await allPages(at, "documents", "");
  assert.equal(paged.total, 6003);
  assert.ok(paged.answers.every((answer) => !answer.stale && answer.version === paged.version), "one version all along");
  assert.deepEqual(keysOf(paged.rows), drawn, "the pages make the level: folder/tree's rows in its order");
  assert.equal(new Set(keysOf(paged.rows)).size, paged.rows.length, "no row twice");
  const report = tree.documents.find((doc) => doc.name === "报告.md");
  assert.equal(paged.rows.filter((row) => row.key === `doc:${report.id}` || row.key === "dir:报告").length, 1, "a pair far apart (its folder among the folders, its page thousands of rows on) is one row");
  assert.deepEqual(paged.rows.find((row) => row.id === report.id).kids, { dir: "报告", count: 1 }, "the page's row carries its subpages' folder");
  const strip = ({ key, kind, ...rest }) => rest;
  const treeRows = [...tree.folders.filter((folder) => !folder.paired && folder.name !== "assets"), ...tree.documents];
  assert.deepEqual(paged.rows.map(strip), treeRows, "each row as folder/tree gives it");
  const name = (row) => row.name;
  assert.ok(paged.rows.map(name).indexOf("n2.md") < paged.rows.map(name).indexOf("n10.md"), "numbers by their value");
  assert.ok(paged.rows.map(name).indexOf("n5980.md") < paged.rows.map(name).indexOf("同名.csv"), "Chinese after the rest");
  assert.deepEqual(paged.rows.map(name).filter((each) => each.startsWith("同名")), ["同名.csv", "同名.html", "同名.md", "同名.txt"], "one name, four extensions");
  const big = await allPages(at, "documents", "", { limit: LEVEL_PAGE_MOST });
  assert.deepEqual(keysOf(big.rows), drawn, "pages of 1,000: the same");
  const keyed = await allPages(at, "documents", "", { limit: 5000, extra: "&fields=keys" });
  assert.deepEqual(keyed.rows.map((row) => row.key), drawn, "keys alone: the same");
  assert.deepEqual(Object.keys(keyed.rows.find((row) => row.kids)), ["key", "kind", "name", "path", "format", "kids"], "keys alone: what a choice goes by");

  // Found by its key: first, middle, last; folder/where's chain; folder/first.
  for (const index of [0, 2, 3001, 6002]) {
    const found = await at.get(`/__gallery/folder/level?view=documents&dir=&find=${encodeURIComponent(drawn[index])}`);
    assert.deepEqual([found.status, found.body.index, found.body.version], [200, index, paged.version], `found at ${index}`);
  }
  assert.equal((await at.get("/__gallery/folder/level?view=documents&dir=&find=doc:aaaaaaaaaaaaaaaaaaaaaaaaaa")).status, 404);
  const several = (await at.get(`/__gallery/folder/level?view=documents&dir=&find=doc:aaaaaaaaaaaaaaaaaaaaaaaaaa&find=${encodeURIComponent(drawn[4000])}&find=${encodeURIComponent(drawn[3])}`)).body;
  assert.deepEqual([several.index, several.key], [4000, drawn[4000]], "of several, the first that is there, not the first in the level");
  assert.equal((await at.get("/__gallery/folder/level?view=documents&dir=&find=dir:报告")).body.index, drawn.indexOf(`doc:${report.id}`), "a page's subpages' folder found as its page's row");
  const appendix = at.idOf("报告/附录.md");
  const where = (await at.get(`/__gallery/folder/where?view=documents&key=doc:${appendix}`)).body;
  assert.deepEqual(where.levels.map(({ dir, index, key }) => ({ dir, index, key })), [{ dir: "", index: drawn.indexOf(`doc:${report.id}`), key: `doc:${report.id}` }, { dir: "报告", index: 0, key: `doc:${appendix}` }], "the chain: the page, then its subpage");
  assert.equal(where.path, "报告/附录.md");
  const deep = (await at.get(`/__gallery/folder/where?view=documents&key=doc:${at.idOf("d2/a.md")}`)).body;
  assert.deepEqual(deep.levels.map(({ dir, index, key }) => ({ dir, index, key })), [{ dir: "", index: 1, key: "dir:d2" }, { dir: "d2", index: 0, key: `doc:${at.idOf("d2/a.md")}` }]);
  assert.equal((await at.get(`/__gallery/folder/where?view=documents&key=doc:${at.idOf("assets/p.md")}`)).status, 404, "below a folder the column does not draw: none");
  const firstDoc = (await at.get("/__gallery/folder/first?dir=")).body;
  assert.equal(firstDoc.doc.id, tree.documents[0].id, "the first document: the first of the level's");
  assert.equal((await at.get(`/__gallery/folder/first?dir=&skip=${encodeURIComponent(tree.documents[0].path)}`)).body.doc.id, tree.documents[1].id, "one on its way to the bin passed over");

  // The old route as it was: a whole list of more than 5,000 refused; a batch of more than 500 refused.
  assert.equal((await at.post("/__gallery/folder/order", { dir: "", docs: tree.documents.slice(0, ORDER_MOST + 1).map((doc) => doc.id) })).status, 400, "the old lists: 5,000 at most");
  assert.equal((await at.post("/__gallery/folder/batch-plan", { op: "trash", items: tree.documents.slice(0, 501).map((doc) => ({ doc: doc.id })) })).body.reason, "most", "a batch: 500 at most");

  // The 10th document dragged below the 5,000th with the text files hidden (文件夹设置…), undone, done again, the server started again.
  assert.equal((await at.post("/__gallery/folder/settings", { hidden: ["text"] })).status, 200);
  const shownNow = (await allPages(at, "documents", "", { limit: 5000, extra: "&fields=keys" })).rows.map((row) => row.key);
  assert.equal(shownNow.length, 6003 - 7, "seven text files hidden");
  const docKeys = shownNow.filter((key) => key.startsWith("doc:"));
  const [tenth, fivethousandth] = [docKeys[9], docKeys[4999]];
  const pageOne = (await at.get("/__gallery/folder/level?view=documents&dir=")).body;
  const moved = await at.post("/__gallery/folder/order", { dir: "", move: [tenth], after: fivethousandth, version: pageOne.version });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.notEqual(moved.body.version, pageOne.version, "the level's version moved");
  assert.deepEqual(moved.body.undo, { dir: "", move: [tenth], before: docKeys[10] });
  const expected = [...shownNow.filter((key) => !key.startsWith("doc:")), ...moveKeys(docKeys, [tenth], { after: fivethousandth }).list];
  const stale = await at.get(`/__gallery/folder/level?view=documents&dir=&start=200&version=${encodeURIComponent(pageOne.version)}`);
  assert.equal(stale.body.stale, true, "a page of the old version: stale");
  assert.deepEqual(keysOf(stale.body.rows), expected.slice(200, 400), "and the page of now");
  assert.deepEqual((await allPages(at, "documents", "", { limit: 5000, extra: "&fields=keys" })).rows.map((row) => row.key), expected, "moved, the rest where they were (none of the pages read before needed)");
  assert.equal((await at.post("/__gallery/folder/order", moved.body.undo)).status, 200);
  assert.deepEqual((await allPages(at, "documents", "", { limit: 5000, extra: "&fields=keys" })).rows.map((row) => row.key), shownNow, "undone");
  assert.equal((await at.post("/__gallery/folder/order", { dir: "", move: [tenth], after: fivethousandth })).status, 200);
  const orderFile = JSON.parse(await fs.readFile(path.join(process.env.GALLERY_DATA_DIR, "folders", at.id.slice(3), "order.json"), "utf8"));
  assert.equal(orderFile.dirs[""].docs.length, 6001, "every document of the level kept, those hidden and those no page showed");
  const id = at.id;
  await at.close();
  at = await openFolder({ root, id });
  assert.deepEqual((await allPages(at, "documents", "", { limit: 5000, extra: "&fields=keys" })).rows.map((row) => row.key), expected, "started again: the order kept (past 5,000)");
  // Shown again: each text file right after the document it came after, the one after the moved document gone with it.
  assert.equal((await at.post("/__gallery/folder/settings", { hidden: [] })).status, 200);
  const everyRow = (await allPages(at, "documents", "", { limit: 5000, extra: "&fields=keys" })).rows;
  assert.equal(everyRow.length, 6003, "none lost");
  const names = everyRow.map((row) => row.name);
  assert.deepEqual(names.slice(names.indexOf("n5000.md"), names.indexOf("n5000.md") + 4), ["n5000.md", "n5000.txt", "n10.md", "n10.txt"], "a hidden one stays after the one it came after");
  for (const hidden of ["n1.txt", "n100.txt", "n2500.txt", "同名.txt"]) {
    const before = paged.rows.map(name);
    assert.equal(names[names.indexOf(hidden) - 1], before[before.indexOf(hidden) - 1], `${hidden} where it was`);
  }
  await at.close();
  console.log(`  folder-level-pages: 6,001 documents, first page ${firstMs} ms`);
}

// ---------- 全部文件: a level of 50,001 empty files (a sample kept), paged, found ----------
{
  const files = {};
  for (let at = 1; at <= 49991; at++) files[`f${at}.py`] = "";
  for (let at = 1; at <= 10; at++) files[`文件${at}.py`] = "";
  const root = await sample(path.join(SAMPLES, "all-50001-v1"), files, 50001);
  const at = await openFolder({ root });
  const timed = Date.now();
  const first = await at.get("/__gallery/folder/level?view=all&dir=&limit=200");
  const firstMs = Date.now() - timed;
  assert.equal(first.body.total, 50001);
  assert.equal(first.body.cut, 0);
  assert.ok(JSON.stringify(first.body).length < 100 * 1024, "a first page under 100 KB");
  const paged = await allPages(at, "all", "", { limit: LEVEL_PAGE_MOST });
  assert.ok(paged.answers.every((answer) => !answer.stale && answer.version === paged.version), "one version all along");
  const paths = paged.rows.map((row) => row.path);
  const disk = await fs.readdir(root);
  assert.equal(paths.length, disk.length);
  assert.deepEqual(new Set(paths), new Set(disk), "every name of the disk, none twice");
  for (let index = 1; index < paths.length; index++) assert.ok(byName({ name: paths[index - 1] }, { name: paths[index] }) < 0, `in order at ${index}`);
  assert.ok(paged.rows.every((row) => row.kind === "file" && row.key === `file:${row.path}`), "files of no format, each by its path");
  for (const index of [0, 25000, 50000]) {
    const found = await at.get(`/__gallery/folder/level?view=all&dir=&find=${encodeURIComponent(`file:${paths[index]}`)}`);
    assert.equal(found.body.index, index, `found at ${index}`);
  }
  const where = (await at.get(`/__gallery/folder/where?view=all&key=${encodeURIComponent(`file:${paths[49000]}`)}`)).body;
  assert.deepEqual(where.levels.map(({ dir, index }) => ({ dir, index })), [{ dir: "", index: 49000 }]);
  await at.close();
  console.log(`  folder-level-pages: 50,001 files, first page ${firstMs} ms`);
}

// ---------- a level that changes while it is paged; a pair found otherwise; past the names read ----------
{
  const files = { "报告.md": "# 报告\n", "报告/x.md": "# x\n", "b/c/z.md": "# z\n", "a/y.md": "# y\n" };
  for (let at = 1; at <= 600; at++) files[`p${String(at).padStart(3, "0")}.md`] = `# ${at}\n`;
  const at = await openFolder({ files, entries: { wholeMost: 500 } });
  const page = (query) => at.get(`/__gallery/folder/level?view=documents&dir=&${query}`);
  const zero = (await page("start=0")).body;
  await at.write("p005b.md", "# 5b\n");
  const one = (await page(`start=200&version=${encodeURIComponent(zero.version)}`)).body;
  assert.equal(one.stale, true, "a file come since the first page: the next one stale");
  assert.notEqual(one.version, zero.version);
  assert.equal(one.total, zero.total + 1);
  // Its pages of the new version make the level with the file come.
  const now = await allPages(at, "documents", "");
  assert.deepEqual(keysOf(now.rows), drawnKeys((await at.get("/__gallery/folder/tree?dir=")).body));
  // A .git come into the page's subpages' folder (nothing the tree's index sees): the page holding the pair works it out again.
  const report = at.idOf("报告.md");
  const before = (await at.get(`/__gallery/folder/level?view=documents&dir=&find=doc:${report}`)).body;
  await fs.mkdir(path.join(at.root, "报告", ".git"), { recursive: true });
  const pairPage = (await page(`start=${before.index}&limit=1&version=${encodeURIComponent(before.version)}`)).body;
  assert.equal(pairPage.stale, true, "the pair found otherwise: the version moved");
  assert.equal(pairPage.rows[0].kids, undefined, "no longer a page with subpages (a folder holding a .git is a project)");
  assert.ok(keysOf((await allPages(at, "documents", "")).rows).includes("dir:报告"), "its folder a row of its own now, as folder/tree says");
  assert.ok((await at.get("/__gallery/folder/tree?dir=")).body.folders.find((folder) => folder.path === "报告" && !folder.paired));
  // 全部文件 past the names it reads (the tests' 500): cut, said more.
  const cut = (await at.get("/__gallery/folder/level?view=all&dir=")).body;
  assert.deepEqual([cut.total, cut.more, cut.cut >= 1], [500, true, true], "past the names read: cut");
  // A file come: 全部文件's version moves too.
  const all0 = (await at.get("/__gallery/folder/level?view=all&dir=b/c")).body;
  await at.write("b/c/w.png", "png");
  const all1 = (await at.get(`/__gallery/folder/level?view=all&dir=b/c&version=${encodeURIComponent(all0.version)}`)).body;
  assert.equal(all1.stale, true);
  assert.deepEqual(all1.rows.map((row) => row.name), ["w.png", "z.md"]);
  // A file's words written (the review of ④: no name come or gone, yet 全部文件's level heard of it): no row changed, so the pages of
  // before are no stale ones, their version said back as it was (文档's never moved); a name come after it: stale.
  const docs0 = (await page("start=0")).body;
  await at.write("b/c/z.md", "# z again\n\nmore words\n");
  await at.write("p001.md", "# 1 again\n");
  const words = (await at.get(`/__gallery/folder/level?view=all&dir=b/c&version=${encodeURIComponent(all1.version)}`)).body;
  assert.deepEqual([words.stale, words.version, words.rows.map((row) => row.name)], [undefined, all1.version, ["w.png", "z.md"]], "a file's words written: not stale");
  const rootAll = (await at.get("/__gallery/folder/level?view=all&dir=&limit=10")).body;
  await at.write("p002.md", "# 2 again\n");
  assert.equal((await at.get(`/__gallery/folder/level?view=all&dir=&start=10&limit=10&version=${encodeURIComponent(rootAll.version)}`)).body.stale, undefined, "the root's too");
  assert.equal((await page(`start=200&version=${encodeURIComponent(docs0.version)}`)).body.stale, undefined, "文档's: not stale");
  await at.write("b/c/v.png", "png");
  assert.equal((await at.get(`/__gallery/folder/level?view=all&dir=b/c&version=${encodeURIComponent(all1.version)}`)).body.stale, true, "a name come: stale");
  assert.equal((await at.get("/__gallery/folder/level?view=documents&dir=nowhere")).status, 404);
  assert.equal((await at.get("/__gallery/folder/level?view=all&dir=nowhere")).status, 404);
  assert.equal((await at.get("/__gallery/folder/level?view=documents&dir=../x")).status, 400);
  await at.close();
}

// ---------- folder/first as the workbench's firstIn found it, level after level ----------
{
  // The workbench's firstIn (state/folders.ts, before 0.5.2), asking folder/tree a level at a time.
  const firstIn = async (at, dir = "", depth = 0, skip = []) => {
    const level = (await at.get(`/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).body;
    const skipped = (relative) => skip.some((each) => relative === each || relative.startsWith(`${each}/`));
    const doc = level.documents.find((each) => !skipped(each.path));
    if (doc) return doc.id;
    if (depth >= 32) return null;
    for (const folder of level.folders) {
      if (folder.name.toLowerCase() === "assets" || skipped(folder.path)) continue;
      const found = await firstIn(at, folder.path, depth + 1, skip);
      if (found) return found;
    }
    return null;
  };
  const cases = [
    { "b.md": "# b\n", "a/x.md": "# x\n" },
    { "b/c/z.md": "# z\n", "a/y.md": "# y\n", "assets/p.md": "# p\n" },
    { "Assets/p.md": "# p\n", "z/q.md": "# q\n" },
    { "新建.md": "# 新\n", "新建/x.md": "# x\n", "a.png": "png" },
    { "e/f/g/h.md": "# h\n" },
    { "a.png": "png" },
  ];
  for (const files of cases) {
    const at = await openFolder({ files });
    const asked = async (query) => (await at.get(`/__gallery/folder/first?${query}`)).body.doc?.id ?? null;
    assert.equal(await asked("dir="), await firstIn(at), `the same first document: ${Object.keys(files)}`);
    const skip = Object.keys(files)[0].split("/")[0];
    assert.equal(await asked(`dir=&skip=${encodeURIComponent(skip)}`), await firstIn(at, "", 0, [skip]), `with ${skip} on its way to the bin`);
    await at.close();
  }
}

// ---------- the move by an anchor: its refusals, folders, both kinds at once, 新建's anchors, an undo of rows apart ----------
{
  const files = { "d1/a.md": "# a\n", "d2/a.md": "# a\n", "报告.md": "# 报告\n", "报告/x.md": "# x\n" };
  for (const name of ["a", "b", "c", "d", "e"]) files[`${name}.md`] = `# ${name}\n`;
  const at = await openFolder({ files });
  const doc = (name) => `doc:${at.idOf(name)}`;
  const order = (body) => at.post("/__gallery/folder/order", { dir: "", ...body });
  const shown = async () => (await at.get("/__gallery/folder/level?view=documents&dir=&fields=keys&limit=1000")).body.rows.map((row) => row.name);
  assert.deepEqual(await shown(), ["d1", "d2", "a.md", "b.md", "c.md", "d.md", "e.md", "报告.md"]);
  for (const [body, why] of [
    [{ move: [doc("a.md")], before: doc("a.md") }, "an anchor among the moved"],
    [{ move: [doc("a.md"), "dir:d1"], before: doc("c.md") }, "an anchor of one kind, a row of the other"],
    [{ move: [doc("a.md")] }, "no place"],
    [{ move: [doc("a.md")], before: doc("c.md"), at: "end" }, "two places"],
    [{ move: ["dir:d1/x"], at: "end" }, "a folder of another level"],
    [{ move: [], at: "end" }, "nothing moved"],
    [{ move: [doc("a.md")], at: "middle" }, "no such place"],
  ]) assert.equal((await order(body)).body.reason, "order", why);
  assert.equal((await order({ move: ["doc:aaaaaaaaaaaaaaaaaaaaaaaaaa"], before: doc("c.md") })).status, 409, "a row no longer there: stale");
  assert.equal((await order({ move: [doc("a.md")], before: "dir:报告" })).body.reason, "order", "a document's anchor of the other kind");
  assert.equal((await at.post("/__gallery/folder/order", { dir: "nowhere", move: [doc("a.md")], at: "end" })).status, 404);
  // Folders among folders: order.json's folders, the page's subpages' folder kept where it was among them.
  assert.equal((await order({ move: ["dir:d2"], before: "dir:d1" })).status, 200);
  assert.deepEqual(await shown(), ["d2", "d1", "a.md", "b.md", "c.md", "d.md", "e.md", "报告.md"]);
  const state = path.join(process.env.GALLERY_DATA_DIR, "folders", at.id.slice(3), "order.json");
  assert.deepEqual(JSON.parse(await fs.readFile(state, "utf8")).dirs[""].folders, ["d2", "d1", "报告"]);
  // Both kinds to the end at once; undone.
  const both = await order({ move: ["dir:d2", doc("a.md")], at: "end" });
  assert.deepEqual(await shown(), ["d1", "d2", "b.md", "c.md", "d.md", "e.md", "报告.md", "a.md"]);
  assert.equal((await at.post("/__gallery/folder/order", both.body.undo)).status, 200);
  assert.deepEqual(await shown(), ["d2", "d1", "a.md", "b.md", "c.md", "d.md", "e.md", "报告.md"], "both undone");
  // Rows apart moved together; their undo (steps) puts each back.
  const apart = await order({ move: [doc("e.md"), doc("b.md")], after: doc("报告.md") });
  assert.deepEqual(await shown(), ["d2", "d1", "a.md", "c.md", "d.md", "报告.md", "b.md", "e.md"]);
  assert.equal(apart.body.undo.steps.length, 2, "two runs, two steps");
  assert.equal((await at.post("/__gallery/folder/order", apart.body.undo)).status, 200);
  assert.deepEqual(await shown(), ["d2", "d1", "a.md", "b.md", "c.md", "d.md", "e.md", "报告.md"], "each back where it was");
  // 新建 below a.md: a move of another row leaves it below a.md (the order worked out as it shows, then kept as a list).
  const made = await at.post("/__gallery/folder/new", { dir: "", format: "markdown", place: { after: at.idOf("a.md") } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.deepEqual(await shown(), ["d2", "d1", "a.md", "未命名.md", "b.md", "c.md", "d.md", "e.md", "报告.md"]);
  assert.equal((await order({ move: [doc("d.md")], before: doc("a.md") })).status, 200);
  assert.deepEqual(await shown(), ["d2", "d1", "d.md", "a.md", "未命名.md", "b.md", "c.md", "e.md", "报告.md"], "新建's row where it showed");
  // The old lists route as it was: its answer the level whole.
  const old = await at.post("/__gallery/folder/order", { dir: "", folders: ["d1", "d2"] });
  assert.deepEqual([old.status, old.body.folders.map((folder) => folder.name)], [200, ["d1", "d2", "报告"]]);
  await at.close();
}

console.log("folder-level-pages: ok");
