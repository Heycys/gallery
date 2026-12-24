import { openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// "Somebody changed something, no names" (0.5.4; docs/folders.md "Bursts"; src/server/folder-look.mjs): what the system's watch says where
// more changed at once than it keeps the names of, and what a watch that failed and was made again stands for.
//   1. createPace: at once or once it is quiet, never two at a time, ten times as long as the last one took between two, no later than told;
//   2. watchFolder: a watch that fails as it runs made again, now or once it can be, and news with no name told;
//   3. a folder where anything changed and no name was told: come, gone, written, replaced, renamed, a folder's and an old document's, a
//      .gitignore, a gallery.json: listed as the disk is, each record on its file, the ids kept;
//   4. the page of an open document told, and the level shown, before the whole folder was looked over;
//   5. a look over the folder keeps nothing waiting: a refresh, a file written and told by name meanwhile;
//   6. nothing changed: nothing taken in; the folder itself gone, and there again.

const DATA = process.env.GALLERY_DATA_DIR;
const { createPace } = await import("../../src/server/folder-look.mjs");
const { watchFolder } = await import("../../src/server/folder-watch.mjs");
const { readLevel } = await import("../../src/server/folder-scan.mjs");
const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");

// ---------- 1. ----------
{
  const runs = [];
  let under = 0;
  const pace = createPace({ quiet: 40, times: 4, most: 400, work: async () => {
    assert.equal(++under, 1, "never two at a time");
    const began = performance.now();
    await sleep(30);
    under--;
    runs.push({ began, end: performance.now() });
  } });
  const start = performance.now();
  pace.told();
  await sleep(20);
  pace.told();
  await pace.settled();
  assert.equal(runs.length, 1, "one for those told together");
  assert.ok(runs[0].began - start >= 55, `once it is quiet: ${runs[0].began - start}`);
  // Told all the while: no later than \`most\` after the first of them, and the next as long after.
  runs.length = 0;
  const busy = performance.now();
  while (performance.now() - busy < 1100) {
    pace.told();
    await sleep(8);
  }
  await pace.settled();
  assert.ok(runs.length >= 2 && runs.length <= 4, `now and then while it goes on: ${runs.length}`);
  assert.ok(runs[0].began - busy < 700, `no later than told: ${runs[0].began - busy}`);
  assert.equal(pace.waits, false);
  // The last one's length apart, ten times (here 4).
  runs.length = 0;
  pace.told();
  await until(() => under === 1);
  pace.told(); // while it is on its way: answered by another
  await pace.settled();
  assert.equal(runs.length, 2);
  assert.ok(runs[1].began - runs[0].end >= 4 * 30 - 10, `apart: ${runs[1].began - runs[0].end}`);
  // A look that takes longer than it may be put off: three times as long as it takes, and never one after another without a pause.
  const slow = [];
  const large = createPace({ quiet: 5000, times: 1, most: 40, work: async () => {
    const began = performance.now();
    await sleep(100);
    slow.push({ began, end: performance.now() });
  } });
  large.told();
  await until(() => slow.length === 1);
  const again = performance.now();
  large.told();
  await large.settled();
  assert.ok(slow[1].began - again >= 280, `put off: ${slow[1].began - again}`);
  // Answered by something else before it began.
  runs.length = 0;
  pace.told();
  pace.answered();
  await sleep(150);
  assert.equal(runs.length, 0);
  // What a look found is waited for, and none of its length: the next one is not put off by it.
  const long = [];
  let let_go = null;
  const other = createPace({ quiet: 0, times: 10, most: 10_000, work: async () => {
    long.push(performance.now());
    return long.length === 1 ? { done: new Promise((resolve) => { let_go = resolve; }) } : null;
  } });
  other.told();
  await until(() => let_go);
  other.told();
  await sleep(200);
  assert.equal(long.length, 1, "waited for");
  let_go();
  await until(() => long.length === 2, 1000);
  await other.close();
  other.told();
  await sleep(30);
  assert.equal(long.length, 2, "closed");
  await pace.close();
}

// ---------- 2. ----------
{
  const heard = [];
  const live = [];
  let away = false;
  const watcher = watchFolder(DATA, (relative) => heard.push(relative), {
    platform: "win32", folders: false, every: 20,
    watch: (root, options, listener) => {
      if (away) throw Object.assign(new Error("away"), { code: "ENOENT" });
      const one = Object.assign(new EventEmitter(), { tell: listener, close() { this.closed = true; } });
      live.push(one);
      return one;
    },
  });
  live[0].tell("change", "a.md");
  await sleep(1);
  live[0].emit("error", Object.assign(new Error("gone a moment"), { code: "EPERM" }));
  await sleep(1);
  assert.deepEqual([heard, live.length, live[0].closed], [["a.md", null], 2, true], "made again at once, what was not heard told");
  live[0].tell("change", "late.md");
  live[0].emit("error", new Error("again"));
  live[1].tell("change", "b.md");
  assert.deepEqual([heard, live.length], [["a.md", null, "b.md"], 2], "the old one's last words are none");
  away = true;
  live[1].emit("error", new Error("the folder away"));
  assert.deepEqual([heard.length, watcher.folders], [4, []]);
  await sleep(70);
  assert.equal(heard.length, 4, "nothing told while it cannot be");
  away = false;
  await until(() => live.length === 3 && heard.length === 5);
  assert.deepEqual(heard, ["a.md", null, "b.md", null, null], "there again: told once more");
  live[2].tell("rename", "c.md");
  assert.equal(heard.at(-1), "c.md");
  away = true;
  live[2].emit("error", new Error("again"));
  watcher.close();
  away = false;
  await sleep(50);
  assert.equal(live.length, 3, "closed: never made again");
}

const listing = (at) => at.runtime.store().list().map((doc) => doc.path).sort();
const onDisk = async (root) => {
  const found = [];
  const walk = async (dir) => {
    for (const entry of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
      const relative = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(relative);
      else if (/\.(md|html|csv)$/.test(entry.name)) found.push(relative);
    }
  };
  await walk("");
  return found.sort();
};
const standing = async (at) => {
  const files = await sharedFileRegistry(process.env.GALLERY_DATA_DIR);
  for (const record of files.records(at.id.slice(3))) {
    if (record.state !== "present") continue;
    const stat = await fs.stat(path.join(at.root, ...record.relativePath.split("/")), { bigint: true });
    assert.equal(record.evidence.ino, String(stat.ino), `${record.relativePath} stands on its file`);
    assert.equal(record.evidence.size, Number(stat.size), record.relativePath);
  }
};
const looks = { quiet: 20, times: 1, most: 1000 };

// A watch that fails each time as soon as it began (a share that takes one and keeps none): made again after longer and longer.
{
  let made = 0;
  const heard = [];
  const watcher = watchFolder(DATA, (relative) => heard.push(relative), {
    platform: "win32", folders: false, every: 40,
    watch: () => {
      made++;
      const one = Object.assign(new EventEmitter(), { listening: Promise.resolve(true), close() {} });
      setTimeout(() => one.emit("error", new Error("over")), 1);
      return one;
    },
  });
  await sleep(900);
  assert.ok(made >= 4 && made <= 10, `made ${made} times`);
  assert.ok(heard.length >= 1 && heard.length <= 20 && heard.every((relative) => relative === null), `told ${heard.length} times`);
  watcher.close();
}

// ---------- 3. ----------
{
  const files = { "a.md": "# a\n", "b/c.md": "# c\n", "b/d.md": "# d\n", "b/deep/e.md": "# e\n", "gone/f.md": "# f\n", "gone/in/g.md": "# g\n", "move/h.md": "# h\n", "move/in/i.md": "# i\n", "kept/j.md": "# j\n", "old/plain.md": "# plain\n", "work/k.md": "# k\n", "was/l.md": "# l\n", "was/gallery.json": "{}\n", "t.csv": "a,b\n1,2\n" };
  const at = await openFolder({ files, looks });
  try {
    assert.equal(listing(at).length, 12);
    const ids = Object.fromEntries(listing(at).map((relative) => [relative, at.idOf(relative)]));
    const target = (relative) => path.join(at.root, ...relative.split("/"));
    await fs.writeFile(target("a.md"), "# a written\n"); // written
    await fs.rm(target("b/c.md"));
    await fs.writeFile(target("b/c.md"), "# c, another file at its name\n"); // as git writes one
    await fs.rename(target("b/d.md"), target("b/deep/d moved.md")); // moved
    await fs.rm(target("gone"), { recursive: true });
    await fs.rename(target("move"), target("b/moved")); // a folder moved into another
    await fs.mkdir(target("new/sub"), { recursive: true });
    await fs.writeFile(target("new/sub/m.md"), "# m\n");
    await fs.writeFile(target("work/gallery.json"), "{}\n"); // a workspace's now: none of it listed
    await fs.rm(target("was/gallery.json")); // and one no more
    at.runtime.unnamed();
    await at.runtime.looked();
    assert.deepEqual(listing(at), ["a.md", "b/c.md", "b/deep/d moved.md", "b/deep/e.md", "b/moved/h.md", "b/moved/in/i.md", "kept/j.md", "new/sub/m.md", "old/plain.md", "t.csv", "was/l.md"]);
    for (const [from, to] of [["a.md", "a.md"], ["b/c.md", "b/c.md"], ["b/d.md", "b/deep/d moved.md"], ["move/h.md", "b/moved/h.md"], ["move/in/i.md", "b/moved/in/i.md"], ["kept/j.md", "kept/j.md"]]) assert.equal(at.idOf(to), ids[from], `${to} is the document it was`);
    await standing(at);
    // The rules: a .gitignore come, changed, gone.
    await fs.writeFile(target(".gitignore"), "kept/\n");
    at.runtime.unnamed();
    await at.runtime.looked();
    assert.ok(!listing(at).includes("kept/j.md"));
    await fs.writeFile(target(".gitignore"), "*.csv\n");
    at.runtime.unnamed();
    await at.runtime.looked();
    assert.ok(listing(at).includes("kept/j.md") && !listing(at).includes("t.csv"));
    assert.equal(at.idOf("kept/j.md"), ids["kept/j.md"]);
    await fs.rm(target(".gitignore"));
    at.runtime.unnamed();
    await at.runtime.looked();
    assert.equal(at.idOf("t.csv"), ids["t.csv"]);
  } finally {
    await at.close();
  }
  // A file the column lists not, come in a folder nobody has open: 其他文件.
  const plain = await openFolder({ files: { "a.md": "# a\n", "sub/b.md": "# b\n" }, looks });
  try {
    const extras = async () => (await plain.get("/__gallery/folder/tree?dir=")).body.extras;
    assert.equal(await extras(), "no");
    await fs.writeFile(path.join(plain.root, "sub", "tool.exe"), "x");
    plain.runtime.unnamed();
    await plain.runtime.looked();
    assert.equal(await extras(), "yes");
  } finally {
    await plain.close();
  }
}

// ---------- 4. and 5. ----------
{
  const files = { "open/shown.md": "# shown\n\nBefore.\n", "open/beside.md": "# beside\n" };
  for (let dir = 0; dir < 30; dir++) files[`many/d${dir}/note.md`] = `# note ${dir}\n`;
  let held = null; // the reads of the levels below many/ wait for it
  let waiting = 0;
  const told = [];
  const read = async (root, dir, rules, options) => {
    if (held && dir.startsWith("many/")) {
      waiting++;
      await held.promise;
    }
    return readLevel(root, dir, rules, options);
  };
  const at = await openFolder({ files, looks, read, onTree: (moved, dirs) => told.push(dirs) });
  const id = at.idOf("open/shown.md");
  await at.page(id);
  const news = [];
  const listening = http.get(`${at.origin}/__gallery/events?slug=${id}`, (response) => {
    response.setEncoding("utf8");
    response.on("data", (chunk) => news.push(chunk));
    response.on("error", () => {});
  });
  listening.on("error", () => {});
  try {
    await sleep(200);
    held = Promise.withResolvers();
    news.length = 0;
    const target = (relative) => path.join(at.root, ...relative.split("/"));
    await fs.rm(target("open/shown.md"));
    await fs.writeFile(target("open/shown.md"), "# shown\n\nAfter the storm.\n");
    await fs.writeFile(target("open/come.md"), "# come\n");
    await fs.rm(target("open/beside.md"));
    await fs.writeFile(target("many/d7/late.md"), "# late\n");
    at.runtime.unnamed();
    // (The one deleted: no row of it any more; its record stays until the whole folder was looked over, folder-away.mjs.)
    const level = async () => (await at.get("/__gallery/folder/level?dir=open&view=documents")).body.rows.map((row) => row.name).join(" ");
    for (const end = Date.now() + 5000; (await level()) !== "come.md shown.md" && Date.now() < end; ) await sleep(20);
    assert.equal(await level(), "come.md shown.md");
    await until(() => news.join("").includes("data: "), 5000);
    assert.equal(at.idOf("open/shown.md"), id);
    await until(() => waiting > 0, 3000);
    assert.ok(!listing(at).includes("many/d7/late.md"), "the whole folder still being looked over");
    // (Another file told by its name, and a locate, are answered meanwhile: a look is none of the batches' turn.)
    await fs.writeFile(target("open/named.md"), "# named\n");
    const began = performance.now();
    await at.runtime.noticed(["open/named.md"]);
    assert.ok(at.idOf("open/named.md"));
    assert.ok(performance.now() - began < 1500, "taken in at once");
    held.resolve();
    held = null;
    await at.runtime.looked();
    assert.ok(listing(at).includes("many/d7/late.md"));
    assert.deepEqual(listing(at), await onDisk(at.root));
    await standing(at);
    // A refresh asked for in the middle of a look: it answers it.
    held = Promise.withResolvers();
    waiting = 0;
    at.runtime.unnamed();
    await until(() => waiting > 0, 3000);
    await fs.writeFile(target("many/d9/again.md"), "# again\n");
    const gate = held;
    held = null;
    const refreshed = at.runtime.refresh();
    await Promise.race([refreshed, sleep(5000).then(() => assert.fail("the refresh waits for the look"))]);
    assert.ok(at.idOf("many/d9/again.md"));
    gate.resolve();
    await at.runtime.looked();

    // ---------- 6. ----------
    await sleep(100);
    told.length = 0;
    news.length = 0;
    const changes = at.runtime.store().structure();
    at.runtime.unnamed();
    await at.runtime.looked();
    assert.equal(at.runtime.store().structure(), changes, "nothing changed: no record");
    assert.deepEqual(told.filter((dirs) => dirs === null || dirs?.length), [], "nor the tree");
    const away = `${at.root}-away`;
    listening.destroy();
    await fs.rename(at.root, away);
    at.runtime.unnamed();
    await at.runtime.looked();
    assert.ok(at.idOf("open/shown.md"), "a folder away gives no document up");
    assert.equal((await at.get("/__gallery/folder/tree?dir=")).body.coverage?.state, "partial");
    await fs.rename(away, at.root);
    await fs.writeFile(target("open/back.md"), "# back\n");
    at.runtime.unnamed();
    await at.runtime.looked();
    assert.equal(at.idOf("open/shown.md"), id);
    assert.deepEqual(listing(at), await onDisk(at.root));
  } finally {
    listening.destroy();
    await at.close();
  }
}
console.log("folder-looks.mjs passed");
