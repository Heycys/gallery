import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { recordsOnDisk } from "../registry-records.mjs";

// The sidebar's 临时文件 (0.5.2, the user's notes 排查记录 §3.2, §3.3 and 03 §1; src/shared/recent-files.mjs, docs/folders.md "Files
// opened by themselves"): the list of the files the user opened in no added folder, apart from their records. First the list's file
// alone (a data folder of its own): made of what is there before it is first written (the files there first, the newest first, cut at
// ten), a file opened put first once, an id no record has dropped, a smaller limit keeping the newest and a larger one bringing nothing
// back, hidden and shown, a file that does not read made again. Then a server: gallery open's POST workspace/loose with `recent` lists a
// file first and an Agent's command's (no `recent`) does not; eleven opened list the last ten, the fifth opened again first and still ten;
// POST workspace/recent-files sets the limit (5: the newest five, nothing forgotten: the records, on the disk too, and the tab's file all there) and
// hides and shows the section (its order and limit as they were), its body checked and its request checked as a save's; a picture's
// grant listed first; three files of one name three rows; a file gone still listed (its row's `there` false); 从侧边栏移除 off the list.

const temporary = removedAtExit(await fsp.mkdtemp(path.join(os.tmpdir(), "gallery-recent-files-")));
const write = async (file, content) => {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, content);
};
const recent = await import("../../src/shared/recent-files.mjs");
const { RECENT_DEFAULT, RECENT_LIMITS, RECENT_MOST, goodLimit, readRecent, openedRecent, openedRecentAll, setRecent, recentFacts, recentFile, seedRecent } = recent;
const looseFold = await import("../../src/workbench/app/features/sidebar/looseFold.ts");

// ---------- the numbers: the workbench's (looseFold.ts, which imports nothing) the list's ----------
assert.equal(RECENT_DEFAULT, 10, "ten by default (排查记录 3.3)");
assert.equal(looseFold.TEMP_DEFAULT, RECENT_DEFAULT, "the workbench's default the list's");
assert.deepEqual([...looseFold.TEMP_LIMITS], [...RECENT_LIMITS], "设置上限数量 offers the limits the list takes");
assert.ok(RECENT_LIMITS.includes(RECENT_DEFAULT) && RECENT_LIMITS.includes(5), "…ten and five among them (the acceptance's)");
assert.ok(RECENT_LIMITS.every(goodLimit) && RECENT_MOST === Math.max(...RECENT_LIMITS));
for (const bad of [0, -1, 51, 2.5, "5", null, undefined, Number.NaN]) assert.equal(goodLimit(bad), false, `${bad}: no limit`);

// ---------- the list's file alone ----------
{
  const data = path.join(temporary, "store");
  const ids = { a: "a".repeat(26), b: "b".repeat(26), c: "c".repeat(26), d: "d".repeat(26) };
  const grant = `pv-${"g".repeat(26)}`;
  const fileA = path.join(temporary, "store-files", "a.html");
  const picture = path.join(temporary, "store-files", "g.png");
  await write(fileA, "<p>a</p>");
  await write(picture, "png");
  // The FileRegistry's records of the files opened by themselves, as it answers them (records(null)).
  const records = [
    { fileId: ids.a, relativePath: fileA, state: "present", evidence: { mtimeMs: 100 } },
    { fileId: ids.b, relativePath: path.join(temporary, "store-files", "gone.html"), state: "missing", evidence: { mtimeMs: 900 } },
    { fileId: ids.c, relativePath: path.join(temporary, "store-files", "trashed.html"), state: "missing", trashed: "x", evidence: { mtimeMs: 800 } },
  ];
  const loose = () => records;
  await write(path.join(data, "previews.json"), JSON.stringify({ version: 1, previews: [{ id: grant, path: picture, name: "g.png", added: 300 }] }));

  // Never written (0.5.1 upgraded): made of what is there, the files there first (the newest first), then those not there; a trashed one never.
  let now = readRecent({ data, loose });
  assert.equal(now.seeded, true, "no file: made of what is there");
  assert.deepEqual(now.recent.map((each) => each.id), [grant, ids.a, ids.b], "there first, the newest first (the grant's time, the file's last change), then the one gone; the trashed one not");
  assert.deepEqual([now.limit, now.hidden], [10, false]);
  assert.equal(existsSync(recentFile(data)), false, "reading writes nothing");
  assert.deepEqual(seedRecent([{ id: "x", at: 1, there: true }, { id: "y", at: 5, there: false }, { id: "z", at: 3, there: true }], 2).map((each) => each.id), ["z", "x"], "cut at the limit: the ones gone first to go");

  // Opened: first, once; the file written.
  await openedRecent(ids.a, { data, loose, at: 1000 });
  now = readRecent({ data, loose });
  assert.equal(now.seeded, false);
  assert.deepEqual(now.recent.map((each) => each.id), [ids.a, grant, ids.b], "a opened: first, not twice");
  assert.equal(now.recent[0].at, 1000);
  const stored = JSON.parse(readFileSync(recentFile(data), "utf8"));
  assert.deepEqual(Object.keys(stored), ["version", "limit", "hidden", "recent"]);
  assert.equal(stored.version, 1);
  // A record made a moment ago (`loose` read before it) is kept by `keep`; one no record has is dropped at the next change.
  await openedRecent(ids.d, { data, loose, at: 1100 });
  assert.deepEqual(JSON.parse(readFileSync(recentFile(data), "utf8")).recent.map((each) => each.id), [ids.d, ids.a, grant, ids.b], "the id just opened kept though no record is read for it yet");
  assert.deepEqual(readRecent({ data, loose }).recent.map((each) => each.id), [ids.a, grant, ids.b], "…not listed while no record has it");
  await openedRecent(grant, { data, loose, at: 1200 });
  assert.deepEqual(JSON.parse(readFileSync(recentFile(data), "utf8")).recent.map((each) => each.id), [grant, ids.a, ids.b], "…and dropped at the next change");
  await openedRecentAll([ids.b, ids.a], { data, loose, at: 1300 });
  assert.deepEqual(readRecent({ data, loose }).recent.map((each) => each.id), [ids.b, ids.a, grant], "several opened together: first, in their order");

  // The limit: a smaller one keeps the newest, a larger one brings nothing back; hidden and shown keep the order and the limit.
  await setRecent({ limit: 2 }, { data, loose });
  assert.deepEqual(readRecent({ data, loose }).recent.map((each) => each.id), [ids.b, ids.a], "limit 2: the newest two");
  await setRecent({ limit: 10 }, { data, loose });
  assert.deepEqual(readRecent({ data, loose }).recent.map((each) => each.id), [ids.b, ids.a], "limit 10 again: the one taken off stays off");
  await setRecent({ hidden: true }, { data, loose });
  now = readRecent({ data, loose });
  assert.deepEqual([now.hidden, now.limit, now.recent.map((each) => each.id)], [true, 10, [ids.b, ids.a]], "hidden: the list as it was");
  assert.deepEqual(recentFacts({ data, loose }), { limit: 10, hidden: true, ids: [`fp-${ids.b}`, `fp-${ids.a}`] }, "the outline's: the sidebar's keys");
  await setRecent({ hidden: false, limit: 7.5 }, { data, loose });
  now = readRecent({ data, loose });
  assert.deepEqual([now.hidden, now.limit], [false, 10], "shown again; a limit that is none not taken");
  assert.throws(() => readRecent({ data }), "the records are always said: none taken for none there would empty the list");

  // A file that does not read, or ids twice: made again from what is there, each id once.
  await write(recentFile(data), "{ not json");
  assert.equal(readRecent({ data, loose }).seeded, true, "a file that does not read: made of what is there");
  await write(recentFile(data), JSON.stringify({ version: 1, limit: 3, hidden: false, recent: [{ id: ids.a, at: 2 }, { id: ids.a, at: 1 }, { id: "../x", at: 3 }, { id: grant }] }));
  now = readRecent({ data, loose });
  assert.deepEqual([now.limit, now.recent.map((each) => [each.id, each.at])], [3, [[ids.a, 2], [grant, 0]]], "each id once, only ids of the list's shape");
}

// ---------- a server ----------
const data = process.env.GALLERY_DATA_DIR;
process.env.GALLERY_NO_BROWSER = "1";
const { startProductionServer } = await import("../../src/server/production.mjs");
const ports = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "");
const quiet = { log() {}, warn() {}, info() {}, error: console.error };
const service = await startProductionServer({ port: ports ? Number(ports[1]) + 43 : 0, web: null, signals: false, log: quiet });
try {
  const origin = `http://127.0.0.1:${service.port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  const post = async (route, body = {}, { token = info.token, from = origin } = {}) => {
    const response = await fetch(`${origin}${route}`, { method: "POST", headers: { Origin: from, "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const outline = async () => (await (await fetch(`${origin}/__gallery/workspace/outline`)).json()).folders;
  const listed = async () => (await outline()).recent.ids;
  const place = path.join(temporary, "outside");
  await fsp.mkdir(place, { recursive: true });
  const files = Array.from({ length: 11 }, (_, index) => path.join(place, `第${index + 1}份.html`));
  const ids = [];
  for (const file of files) {
    const made = await post("/__gallery/workspace/loose", { path: file, create: true, title: path.basename(file), recent: true });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    ids.push(made.body.id);
  }
  // 排查记录 3.3's acceptance: eleven opened, the eleventh to the second listed.
  assert.deepEqual(await listed(), ids.slice(1).reverse(), "eleven opened: the eleventh first, down to the second; ten");
  const folders = await outline();
  assert.equal(folders.recent.limit, 10);
  assert.ok(ids.every((id) => folders.loose[id]), "the first one off the list, its record kept (its tab opens it as before)");
  // The fifth opened again: first, still ten.
  assert.equal((await post("/__gallery/workspace/loose", { path: files[4], recent: true })).body.id, ids[4], "the same file, the same id");
  assert.deepEqual(await listed(), [ids[4], ...ids.slice(1).reverse().filter((id) => id !== ids[4])], "the fifth opened again: first, still ten");
  // An Agent's command on a file (file-mount.mjs asks without `recent`): registered, never listed; the list as it was.
  const before = await listed();
  const agent = await post("/__gallery/workspace/loose", { path: path.join(place, "Agent 写的.html"), create: true, title: "Agent 写的" });
  assert.equal(agent.status, 200, JSON.stringify(agent.body));
  assert.ok((await outline()).loose[agent.body.id], "registered by itself");
  assert.deepEqual(await listed(), before, "…not listed: the user did not open it");

  // The limit to five: the newest five; nothing forgotten.
  const set = await post("/__gallery/workspace/recent-files", { limit: 5 });
  assert.deepEqual([set.status, set.body.limit, set.body.hidden], [200, 5, false], JSON.stringify(set.body));
  assert.deepEqual(await listed(), before.slice(0, 5), "limit 5: the five opened last");
  assert.equal(Object.keys(recordsOnDisk(data)).length, 12, "every record kept (eleven and the Agent's)");
  assert.ok(files.every((file) => existsSync(file)), "every file there");
  // Hidden and shown: the order and the limit as they were.
  assert.equal((await post("/__gallery/workspace/recent-files", { hidden: true })).body.hidden, true);
  let now = await outline();
  assert.deepEqual([now.recent.hidden, now.recent.limit, now.recent.ids], [true, 5, before.slice(0, 5)], "hidden: the list kept");
  assert.equal((await post("/__gallery/workspace/recent-files", { hidden: false })).status, 200);
  now = await outline();
  assert.deepEqual([now.recent.hidden, now.recent.limit, now.recent.ids], [false, 5, before.slice(0, 5)], "shown again: the same order, the same limit");
  // Its body, and its request checked as a save's.
  for (const body of [{}, { limit: 0 }, { limit: 51 }, { limit: "5" }, { limit: 2.5 }, { hidden: "yes" }]) {
    const refused = await post("/__gallery/workspace/recent-files", body);
    assert.deepEqual([refused.status, refused.body.reason], [400, "body"], `${JSON.stringify(body)}: ${JSON.stringify(refused.body)}`);
  }
  assert.equal((await post("/__gallery/workspace/recent-files", { limit: 3 }, { token: "wrong" })).body.reason, "token", "another token");
  assert.equal((await post("/__gallery/workspace/recent-files", { limit: 3 }, { from: "http://evil.example" })).status, 403, "another Origin");
  assert.equal((await outline()).recent.limit, 5, "…nothing changed by them");
  await post("/__gallery/workspace/recent-files", { limit: 10 });

  // A picture looked at by itself: first.
  const picture = path.join(place, "截图.png");
  await write(picture, Buffer.from("89504e470d0a1a0a", "hex"));
  const granted = await post("/__gallery/workspace/preview-open", { path: picture });
  assert.equal(granted.status, 200, JSON.stringify(granted.body));
  assert.equal((await listed())[0], granted.body.id, "a picture opened: first");

  // Three files of one name in three folders (排查记录 3.2): three ids, three rows; one gone stays listed, its file not there.
  const copies = [];
  for (const name of ["one", "two", "three"]) {
    const file = path.join(temporary, "copies", name, "Demo.md");
    await write(file, "# Demo\n");
    copies.push((await post("/__gallery/workspace/loose", { path: file, recent: true })).body.id);
  }
  assert.equal(new Set(copies).size, 3, "three files of one name: three ids");
  assert.deepEqual((await listed()).slice(0, 3), [...copies].reverse(), "…each listed, the last opened first");
  await fsp.rename(path.join(temporary, "copies", "two", "Demo.md"), path.join(temporary, "copies", "two", "Demo.md.removed"));
  now = await outline();
  assert.ok(now.recent.ids.includes(copies[1]), "the one gone still in the list (the sidebar puts it behind 找不到的文件)");
  assert.deepEqual([copies[0], copies[1], copies[2]].map((id) => now.loose[id].there), [true, false, true], "…its row says it is not there, the others are");

  // 从侧边栏移除 (its record forgotten, as before): off the list.
  assert.equal((await post("/__gallery/workspace/loose-forget", { id: copies[2] })).status, 200);
  assert.ok(!(await listed()).includes(copies[2]), "forgotten: not listed");
  assert.ok(existsSync(path.join(temporary, "copies", "three", "Demo.md")), "…the file untouched");
} finally {
  await service.close();
}

console.log("recent-files: all passed");
