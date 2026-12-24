import { galleryText, openFolder, openPage, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import nodeFs from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// Documents whose file went, where to not known yet (0.5.4; docs/folders.md "Bursts"): a large folder renamed by another program and still
// read, a change the watch told no name of. Until it is known, nothing is said of them; then each is the document it was.
//   1. another folder is put at the old name meanwhile (a new site unpacked where the old one was): the documents go with their files;
//   2. Gallery renames another folder to the old name meanwhile;
//   3. renamed away and back, and three times on: each is its own, and nothing goes on reading;
//   4. a page open on one: told nothing meanwhile, its save waits and is written where the file is; a file really gone: its page told then;
//   5. moved by a copy and a delete with no name told (git, a sync client): told by their content, opened or not at that moment;
//   6. a folder whose name's case alone changed, one of the two names told, or a file in it alone;
//   7. a file deleted with no name told: no row at once, its record until the whole folder was looked over;
//   8. a folder that goes while it is read, nobody telling its name again: no row of it is left.
//   9. Gallery's own delete of a folder that holds one renamed away and still read: refused till it is known, no document goes with it;
//  10. a document opened while another file stands at its place: never that file, whose words stay its own; its save goes where its file is;
//  11. a text's edit meanwhile: asked for again later ("busy"), never told that the file is gone;
//  12. an open document saved by a new file renamed over it, in a batch that a large folder comes in: the document's all the while.

const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
const { readLevel } = await import("../../src/server/folder-scan.mjs");
const registry = await sharedFileRegistry(process.env.GALLERY_DATA_DIR);
const COUNT = 40; // (in more folders than a batch reads: 6)
let held = null; // the background's reads wait for it
let reads = 0;
const read = async (...given) => {
  await held?.promise;
  reads++;
  return readLevel(...given);
};
const hold = () => { held = Promise.withResolvers(); };
const go = () => {
  held?.resolve();
  held = null;
};
const name = (dir, each) => `${dir}/${each % 4}/s-${each}/note-${each}.md`;
const many = (...dirs) => Object.fromEntries(dirs.flatMap((dir) => Array.from({ length: COUNT }, (_, each) => [name(dir, each), `# ${dir} ${each}\n\nwords ${each}\n`])));
const idsOf = (at, dir) => Array.from({ length: COUNT }, (_, each) => at.idOf(name(dir, each)));
const placeOf = (id) => {
  const record = registry.get(id);
  return record && `${record.state} ${record.relativePath}`;
};
const placed = (ids, dir) => {
  const wrong = ids.map((id, each) => `${each}: ${placeOf(id)}`).filter((said, each) => said !== `${each}: present ${name(dir, each)}`);
  assert.deepEqual(wrong, [], `all in ${dir}`);
};
const target = (at, relative) => path.join(at.root, ...relative.split("/"));
const move = (at, from, to) => fs.rename(target(at, from), target(at, to));
const put = async (at, relative, text) => { // (no word of it to the runtime)
  await fs.mkdir(path.dirname(target(at, relative)), { recursive: true });
  await fs.writeFile(target(at, relative), text);
};
const rows = async (at, dir) => {
  const { body } = await at.get(`/__gallery/folder/level?dir=${encodeURIComponent(dir)}&view=documents`);
  assert.ok(body.rows, `${dir}: ${JSON.stringify(body).slice(0, 200)}`);
  return body.rows.map((row) => row.name);
};
const listen = (at, id) => {
  const news = [];
  const request = http.get(`${at.origin}/__gallery/events?slug=${id}`, (response) => {
    response.setEncoding("utf8");
    response.on("data", (chunk) => news.push(chunk));
    response.on("error", () => {});
  });
  request.on("error", () => {});
  return { reports: () => news.join("").split("\n").filter((line) => line.startsWith("data: report")), close: () => request.destroy() };
};
const withFolder = async (files, work, looks = {}) => {
  const at = await openFolder({ files, read, looks: { quiet: 30, times: 1, most: 2000, near: 100, folders: 6, ...looks } });
  try {
    await work(at);
  } finally {
    go();
    await at.close();
  }
};

// ---------- 1. ----------
for (const together of [true, false]) await withFolder(many("site"), async (at) => {
  const ids = idsOf(at, "site");
  hold();
  await move(at, "site", "site-old");
  if (!together) await at.runtime.noticed(["site", "site-old"]);
  for (const [relative, text] of Object.entries(many("site"))) await put(at, relative, text.replace("words", "theirs"));
  await at.runtime.noticed(together ? ["site", "site-old"] : ["site"]);
  if (!together) assert.deepEqual([...new Set(ids.map((id) => registry.get(id).state))], ["present"]);
  go();
  await until(() => idsOf(at, "site").every(Boolean) && idsOf(at, "site-old").every(Boolean));
  await at.runtime.looked();
  placed(ids, "site-old");
  assert.ok(idsOf(at, "site").every((id) => !ids.includes(id)), "the new folder's files are documents of their own");
});

// ---------- 2. ----------
await withFolder(many("big", "c"), async (at) => {
  const [big, c] = [idsOf(at, "big"), idsOf(at, "c")];
  hold();
  await move(at, "big", "big2");
  await at.runtime.noticed(["big", "big2"]);
  const answer = at.post("/__gallery/folder/rename", { dir: "c", name: "big" });
  await sleep(100);
  go();
  assert.equal((await answer).status, 200);
  await until(() => idsOf(at, "big2").every(Boolean));
  await at.runtime.looked();
  placed(big, "big2");
  placed(c, "big");
});

// ---------- 3. ----------
await withFolder(many("site"), async (at) => {
  const ids = idsOf(at, "site");
  hold();
  await move(at, "site", "site-old");
  await at.runtime.noticed(["site", "site-old"]);
  await move(at, "site-old", "site");
  go(); // (the folders of site-old, asked for one by one, are not there: nobody named it)
  await sleep(300);
  await at.runtime.noticed(["site-old", "site"]);
  await until(() => idsOf(at, "site").every(Boolean));
  await at.runtime.looked();
  placed(ids, "site");
  await sleep(300);
  reads = 0;
  await sleep(500);
  assert.equal(reads, 0, "nothing is read any more");
  assert.equal((await at.get("/__gallery/folder/progress")).body.progress.state, "complete");
  hold();
  let last = "site";
  for (const next of ["b2", "b3", "b4"]) {
    await move(at, last, next);
    await at.runtime.noticed([last, next]);
    last = next;
  }
  go();
  await until(() => idsOf(at, "b4").every(Boolean));
  await at.runtime.looked();
  placed(ids, "b4");
});

// ---------- 4. ----------
await withFolder({ ...many("big"), "a.md": "# a\n" }, async (at) => {
  const ids = idsOf(at, "big");
  const a = at.idOf("a.md");
  const page = await openPage(at, ids[39]);
  await at.page(a);
  const [moved, deleted] = [listen(at, ids[39]), listen(at, a)];
  await sleep(200);
  const before = [moved.reports().length, deleted.reports().length];
  hold();
  await move(at, "big", "big2");
  await fs.rm(target(at, "a.md"));
  await at.runtime.noticed(["big", "big2", "a.md"]);
  page.type("words 39", " typed");
  const saved = page.commit();
  await sleep(400);
  assert.deepEqual([moved.reports().length, deleted.reports().length], before, "nobody is told that a file is gone");
  go();
  const answer = await saved;
  assert.notEqual(answer?.reason, "missing");
  assert.match(await fs.readFile(target(at, name("big2", 39)), "utf8"), /words 39 typed/);
  await at.runtime.looked();
  placed(ids, "big2");
  assert.equal(registry.get(a).state, "missing");
  await until(() => deleted.reports().length > before[1]);
  assert.equal(deleted.reports().at(-1).trim(), "data: report", "its page is told once it is known");
  assert.ok(!moved.reports().slice(before[0]).some((line) => line.trim() === "data: report"));
  moved.close();
  deleted.close();
});

// ---------- 5. ----------
{
  const files = { "guide/x.md": "# x\n" };
  const file = (each) => `n-${each}.${each % 2 ? "md" : "html"}`;
  const long = (each) => `Words of ${each}. `.repeat(120); // (more than 1 KB: a shorter file is told by no content)
  for (let each = 0; each < 10; each++) files[`docs/${file(each)}`] = each % 2 ? `# Note ${each}\n\n${long(each)}\n` : await galleryText(`Doc ${each}`, { body: `<p>${long(each)}</p>` });
  for (const shown of [10, 0]) await withFolder(files, async (at) => {
    const ids = Array.from({ length: 10 }, (_, each) => at.idOf(`docs/${file(each)}`));
    for (const id of ids) await at.page(id); // (each opened before: what it holds is known)
    await at.runtime.refresh();
    const pages = ids.slice(0, shown).map((id) => listen(at, id));
    await sleep(100);
    for (let each = 0; each < 10; each++) await fs.copyFile(target(at, `docs/${file(each)}`), target(at, `guide/${file(each)}`));
    await fs.rm(target(at, "docs"), { recursive: true });
    at.runtime.unnamed();
    await at.runtime.looked();
    assert.deepEqual(ids.map(placeOf), ids.map((_, each) => `present guide/${file(each)}`));
    for (const each of pages) each.close();
  }, { folders: 1000 });
  // Among many of the very same size: those of its name read first (a batch reads 200 at most of the others).
  const same = (each) => `# Note ${String(each).padStart(3, "0")}\n\n${"Words of it. ".repeat(100)}\n`;
  await withFolder(Object.fromEntries(Array.from({ length: 300 }, (_, each) => [`from/m-${each}.md`, same(each)])), async (at) => {
    const ids = Array.from({ length: 300 }, (_, each) => at.idOf(`from/m-${each}.md`));
    const opened = [7, 150, 290, 299];
    for (const each of opened) await at.page(ids[each]);
    await sleep(100);
    await fs.cp(target(at, "from"), target(at, "to"), { recursive: true });
    await fs.rm(target(at, "from"), { recursive: true });
    await at.runtime.noticed(["to", "from"]);
    await at.runtime.looked();
    assert.deepEqual(opened.map((each) => placeOf(ids[each])), opened.map((each) => `present to/m-${each}.md`));
  }, { folders: 1000 });
}

// ---------- 6. ----------
if (process.platform === "win32") {
  for (const told of [["big"], ["Big"], ["big", "Big"]]) await withFolder(many("big"), async (at) => {
    const ids = idsOf(at, "big");
    await move(at, "big", "Big");
    await at.runtime.noticed(told);
    await until(() => ids.every((id) => registry.get(id).relativePath.startsWith("Big/")));
    await at.runtime.looked();
    placed(ids, "Big");
    assert.deepEqual(await rows(at, ""), ["Big"]);
  });
  // (report.html: an old Gallery document's file name.)
  for (const told of [["Work/report.html", "Work", "work"], ["Work/report.html", "work"], ["Work", "work", "Work/report.html"]]) await withFolder({ "Work/report.html": "<!doctype html><title>r</title><p>one</p>\n", "Work/notes.md": "# n\n" }, async (at) => {
    const ids = [at.idOf("Work/notes.md"), at.idOf("Work/report.html")];
    await put(at, "Work/report.html", "<!doctype html><title>r</title><p>two, longer</p>\n");
    await move(at, "Work", "work");
    await at.runtime.noticed(told);
    await at.runtime.looked();
    assert.deepEqual(ids.map(placeOf), ["present work/notes.md", "present work/report.html"]);
    assert.equal(at.runtime.store().list().length, 2);
  }, { folders: 1000 });
}

// ---------- 7. ----------
await withFolder({ "open/beside.md": "# beside\n", "open/shown.md": "# shown\n", "open/third.md": "# third\n", ...many("many") }, async (at) => {
  const id = at.idOf("open/beside.md");
  assert.deepEqual(await rows(at, "open"), ["beside.md", "shown.md", "third.md"]);
  hold();
  await fs.rm(target(at, "open/beside.md"));
  at.runtime.unnamed();
  const end = Date.now() + 3000;
  while ((await rows(at, "open")).length > 2 && Date.now() < end) await sleep(30);
  assert.deepEqual([await rows(at, "open"), registry.get(id).state], [["shown.md", "third.md"], "present"]);
  go();
  await at.runtime.looked();
  assert.equal(registry.get(id).state, "missing");
  // There again before that: its row too.
  const shown = at.idOf("open/shown.md");
  hold();
  await move(at, "open/shown.md", "open/aside.tmp");
  at.runtime.unnamed();
  await sleep(300);
  assert.deepEqual(await rows(at, "open"), ["third.md"]);
  await move(at, "open/aside.tmp", "open/shown.md");
  await at.runtime.noticed(["open/shown.md"]);
  assert.deepEqual([await rows(at, "open"), at.idOf("open/shown.md")], [["shown.md", "third.md"], shown]);
  assert.ok(nodeFs.existsSync(target(at, "open/shown.md")));
});

// ---------- 8. ----------
for (const folders of [1000, 2]) await withFolder({ "a.md": "# a\n" }, async (at) => {
  for (let each = 0; each < 5; each++) await put(at, `come/d-${each}/n.md`, `# ${each}\n`);
  const { readdir } = fs;
  let gone = false;
  fs.readdir = async (dir, ...rest) => {
    if (!gone && path.basename(String(dir)).startsWith("d-")) {
      gone = true;
      await fs.rm(target(at, "come"), { recursive: true });
    }
    return readdir(dir, ...rest);
  };
  try {
    await at.runtime.noticed(["come"]);
    await until(() => gone);
  } finally {
    fs.readdir = readdir;
  }
  const end = Date.now() + 3000;
  while ((await rows(at, "")).length > 1 && Date.now() < end) await sleep(30);
  assert.deepEqual(await rows(at, ""), ["a.md"]);
  await at.runtime.looked();
  assert.equal((await at.get("/__gallery/folder/progress")).body.progress.state, "complete");
}, { folders });

// ---------- 9. ----------
await withFolder({ "parent/keep.md": "# keep\n", "else/e.md": "# e\n", ...many("parent/site") }, async (at) => {
  const ids = idsOf(at, "parent/site");
  hold();
  await move(at, "parent/site", "else/site");
  await at.runtime.noticed(["parent/site", "else/site"]);
  const refused = await at.post("/__gallery/folder/trash", { dir: "parent" });
  assert.deepEqual([refused.status, refused.body.reason], [409, "unsaid"]);
  assert.ok(nodeFs.existsSync(target(at, "parent/keep.md")));
  go();
  await at.runtime.looked();
  placed(ids, "else/site");
  assert.equal((await at.post("/__gallery/folder/trash", { dir: "parent" })).status, 200);
  placed(ids, "else/site");
});

// ---------- 10. ----------
await withFolder(many("site"), async (at) => {
  const ids = idsOf(at, "site");
  const page = await openPage(at, ids[39]);
  hold();
  await move(at, "site", "site-old");
  for (const [relative, text] of Object.entries(many("site"))) await put(at, relative, `${text}\nthe new site's\n`);
  await at.runtime.noticed(["site", "site-old"]);
  assert.ok(!(await (await fetch(`${at.origin}/generated/${ids[39]}.html`)).text()).includes("the new site's"));
  page.type("words 39", " typed");
  const saved = page.commit();
  await sleep(300);
  go();
  await saved;
  await at.runtime.looked();
  placed(ids, "site-old");
  assert.match(await fs.readFile(target(at, name("site-old", 39)), "utf8"), /words 39 typed/);
  assert.doesNotMatch(await fs.readFile(target(at, name("site", 39)), "utf8"), /typed/);
  assert.notEqual(at.idOf(name("site", 39)), ids[39]);
});

// ---------- 11. ----------
await withFolder({ ...many("big"), "big/3/s-39/log.txt": "one\ntwo\n" }, async (at) => {
  const id = at.idOf("big/3/s-39/log.txt");
  hold();
  await move(at, "big", "big2");
  await at.runtime.noticed(["big", "big2"]);
  const answer = await at.post("/__gallery/folder/text-edit", { slug: id, version: "v", request: "r", base: "b", units: [] });
  assert.deepEqual([answer.status, answer.body.reason], [409, "busy"]);
  go();
  await at.runtime.looked();
  assert.equal(placeOf(id), "present big2/3/s-39/log.txt");
});

// ---------- 12. ----------
await withFolder({ "doc.md": "# Doc\n\nwords\n" }, async (at) => {
  const id = at.idOf("doc.md");
  const open = listen(at, id);
  await at.page(id);
  await sleep(200);
  const before = open.reports().length;
  hold();
  for (const [relative, text] of Object.entries(many("come"))) await put(at, relative, text);
  await put(at, "doc.md.tmp", "# Doc\n\nwords and more\n");
  await move(at, "doc.md.tmp", "doc.md");
  await at.runtime.noticed(["come", "doc.md", "doc.md.tmp"]);
  assert.equal(placeOf(id), "present doc.md");
  await until(() => open.reports().length > before);
  assert.notEqual(open.reports().at(-1).trim(), "data: report", "told of its new words, not that it is gone");
  assert.match(await (await fetch(`${at.origin}/generated/${id}.html`)).text(), /words and more/);
  go();
  await at.runtime.looked();
  assert.equal(placeOf(id), "present doc.md");
  open.close();
});

console.log("folder-away.mjs passed");
