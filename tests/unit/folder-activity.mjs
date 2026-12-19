import { galleryText, openFolder, openPage, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { createActivity, dayAfter, dayOf, mergedDays, sharedActivity } from "../../src/workbench/activity.mjs";
import { fileVersion } from "../../src/shared/todos.mjs";
import { createIndex } from "../../src/workbench/index.mjs";

// The 编辑热力图 of the folders' documents (5a-D; docs/workbench.md "The workspace's facts", docs/folders.md "The runtime"):
//   1. the record's parts for it (src/workbench/activity.mjs): know (a document's words seen, nothing counted; another text
//      than seen taken as seen, no writer known), seen, days of some documents alone, the shared record of a data folder (one
//      a process), days of two records summed;
//   2. a folder's runtime: a Gallery document's commit counted as the reader's, of the
//      words it changed (not all of the document's: its page served first), a Markdown document written by another program as
//      the Agent's; the cards' "activity" and "document" (editedBy) answered from it; the record in <data>/activity.json; an
//      index across the folders (the home's) reads the same record; a folder's export embeds its own folder's days alone
//      (another folder's edit left out: 5a-D's review);
//   3. a document written while no server ran (5a-D's review): its page served after the start takes what it holds as seen, so
//      the reader's next commit counts the words typed alone, never the Agent's meanwhile; 写作偏好's runtime (recordEdits
//      false) records nothing;
//   4. (5a-I) a page served again before the announcement of an Agent's write takes nothing as seen (servedOnce: the write
//      counted); a document the engine knows and the record never saw (served by a runtime that records nothing) counted from
//      the engine's last take, never all its words; a command's writes (gallery set through the route, `agent`) the Agent's, in its
//      versions (改了标题, 改了描述或版式) and on the record; with no server (the light mount's ask) the same, what the file
//      held as the command came taken as seen first, and gallery history's list taking an Agent's write as a version at once;
//   5. (the 5a-I review's R2) records of one file written at once, as two commands with no server do (a record each, its own
//      process's): every one's edits kept (under the file's lock, what each changed added to what the file holds then; each
//      wrote its whole record over the others' before), a document's seen the later file time's, a writer known kept, and a
//      record reading what the others wrote once it has written;
//   6. (5a-R) a command's request with no server (the light mount's ask) counts the text its own last write left, as that write
//      left it (the mount's written hook: under the file's lock in a command), never the file read again after the request:
//      another process's write landing while gallery history's list runs is no edit of the list's (gallery set and gallery
//      history of one document at once counted the set's write twice: ./cli-history-takes.mjs, 12 of 11 now and then), and
//      gallery set's words are its own where another write lands after its own before its request ends;
//   7. (5a-R2) a record's file there that cannot be read now (EBUSY: an antivirus holding it) is never written over: a write
//      writes nothing, its changes kept for the next one, which adds them to what the file holds then (another process's
//      edits, every day before, kept); a load that cannot read it starts from none of it (catchUp takes nothing), is read
//      again `retry` ms on with its changes added, and close() writes nothing (its changes lost, the file kept); a file that
//      reads as no record is set aside beside it (activity.json.unread-<time>, the latest one kept) before a record is
//      written there.

const DATA = process.env.GALLERY_DATA_DIR;
const today = dayOf(new Date());

// ---------- 1. the record's parts ----------
{
  const scratch = path.join(DATA, "activity-parts");
  const record = createActivity({ file: path.join(scratch, "activity.json"), wait: 10 });
  await record.load();
  assert.equal(record.know("doc", { hash: "h1", words: 1000, mtime: 1 }), true, "seen: nothing counted");
  assert.equal(record.know("doc", { hash: "h1", words: 1000, mtime: 2 }), false, "the text seen: kept as it was");
  assert.equal(record.days(1)[0].edits, 0);
  assert.equal(record.record("doc", { hash: "h2", words: 1003, mtime: 2, by: "reader" }), true);
  assert.deepEqual(record.days(1)[0].reader, { edits: 1, words: 3 }, "the words it changed, from those seen");
  assert.equal(record.writer("doc"), "reader");
  assert.equal(record.know("doc", { hash: "h3", words: 1300, mtime: 3 }), true, "another text than seen (written while no server ran): taken as seen");
  assert.equal(record.writer("doc"), null, "no writer known of it");
  assert.deepEqual(record.days(1)[0].reader, { edits: 1, words: 3 }, "nothing counted of it");
  assert.equal(record.know("doc", { hash: "h3", words: 1300, mtime: 4 }), false, "the same text: kept");
  assert.deepEqual(record.seen("doc"), { mtime: 3, hash: "h3", words: 1300 });
  assert.equal(record.seen("none"), null);
  assert.equal(record.record("other", { hash: "o1", words: 10, mtime: 5, by: "agent" }), true);
  assert.deepEqual([record.days(1, { only: new Set(["other"]) })[0].reader, record.days(1, { only: new Set(["other"]) })[0].agent], [{ edits: 0, words: 0 }, { edits: 1, words: 10 }], "one document's days alone");
  assert.equal(record.days(1)[0].edits, 2, "every document's");
  await record.close();
  assert.equal(sharedActivity({ data: scratch }), sharedActivity({ data: scratch }), "one record a data folder in a process");
  assert.notEqual(sharedActivity({ data: scratch }), sharedActivity({ data: path.join(scratch, "other") }));
  const zero = { edits: 0, words: 0 };
  const day = (date, reader, agent) => ({ date, edits: reader.edits + agent.edits, words: reader.words + agent.words, reader, agent });
  assert.deepEqual(mergedDays([[day("2026-12-07", { edits: 1, words: 2 }, zero), day("2026-12-08", zero, zero)], [day("2026-12-08", zero, { edits: 2, words: -4 })]]), [day("2026-12-07", { edits: 1, words: 2 }, zero), day("2026-12-08", zero, { edits: 2, words: -4 })], "summed by day, from the earliest");
}

// ---------- 2. a folder's runtime ----------
const folder = await openFolder({
  files: {
    "周报.html": await galleryText("周报", { body: "<p>第一段有好几个字。</p>\n<p>第二段也有字。</p>" }),
    "笔记.md": "# 笔记\n\n原来的一段。\n",
  },
});
const activityOf = async (at) => {
  const { status, body } = await at.get(`/__gallery/workspace/query?kind=activity&options=${encodeURIComponent(JSON.stringify({ days: 1 }))}`);
  assert.equal(status, 200, JSON.stringify(body));
  return body.data.find((entry) => entry.date === today);
};
try {
  const reportId = folder.idOf("周报.html");
  const noteId = folder.idOf("笔记.md");
  assert.ok(reportId && noteId);
  assert.deepEqual(await activityOf(folder), { date: today, edits: 0, words: 0, reader: { edits: 0, words: 0 }, agent: { edits: 0, words: 0 } }, "nothing yet");

  // The reader's commit of a Gallery document: one edit of the reader's, of the words typed (its page served first: seen).
  const page = await openPage(folder, reportId);
  page.type("第一段", "改");
  const receipt = await page.commit();
  assert.equal(receipt.status, 200, JSON.stringify(receipt));
  assert.match(await folder.file("周报.html"), /第一段改有好几个字/);
  await folder.runtime.noticed(["周报.html"]); // its write as the watcher hears it (watch false): the announcement counts it
  await until(async () => (await activityOf(folder)).reader.edits === 1);
  const counted = await activityOf(folder);
  assert.ok(counted.reader.words >= 1 && counted.reader.words <= 2, `the words typed, not the document's (${counted.reader.words})`);
  assert.equal(counted.agent.edits, 0);
  const document = await folder.get(`/__gallery/workspace/query?kind=document&options=${encodeURIComponent(JSON.stringify({ slug: reportId }))}`);
  assert.equal(document.body.data.editedBy, "reader", JSON.stringify(document.body));

  // Another program's write of a Markdown document opened before: the Agent's.
  await folder.page(noteId);
  await folder.write("笔记.md", "# 笔记\n\n原来的一段。\n\nAgent 加的一段。\n");
  await until(async () => (await activityOf(folder)).agent.edits === 1);
  const both = await activityOf(folder);
  assert.equal(both.reader.edits, 1, "the reader's as it was");
  assert.ok(both.agent.words > 0 && both.agent.words < 20, `the words added (${both.agent.words})`);
  const note = await folder.get(`/__gallery/workspace/query?kind=document&options=${encodeURIComponent(JSON.stringify({ slug: noteId }))}`);
  assert.equal(note.body.data.editedBy, "agent");

  // The same text told again is no edit.
  await folder.runtime.noticed(["笔记.md"]);
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal((await activityOf(folder)).edits, 2, "nothing more");

  // An index across the folders (the app host's: app-routes.mjs) reads the same record by default.
  const home = createIndex({ root: null, read: async () => null, across: true });
  const [status, answer] = await home.query("activity", { days: 1 });
  assert.equal(status, 200);
  assert.deepEqual(answer.data.at(-1), both, "the home's heatmap has the folders' edits");

  // Another folder's edit: on the home's heatmap and the page's cards, never in this folder's export (its own documents' alone).
  const other = await openFolder({ files: { "别处.md": "# 别处\n\n一段。\n" } });
  try {
    await other.page(other.idOf("别处.md"));
    await other.write("别处.md", "# 别处\n\n一段。\n\n另一个文件夹里 Agent 加的一段。\n");
    await until(async () => (await activityOf(folder)).agent.edits === 2);
    const exported = await folder.post("/__gallery/folder/export-snapshot", { slug: reportId });
    assert.equal(exported.status, 200, JSON.stringify(exported.body));
    const days = exported.body.snapshot?.activity ?? exported.body.activity;
    assert.ok(Array.isArray(days), JSON.stringify(exported.body).slice(0, 300));
    assert.deepEqual(days.find((entry) => entry.date === today), both, "the export: this folder's documents' days alone");
    assert.ok(!JSON.stringify(exported.body).includes(other.idOf("别处.md")), "no file id of the other folder");
  } finally {
    await other.close();
  }
} finally {
  await folder.close();
}

// ---------- 3. written while no server ran; 写作偏好's runtime ----------
{
  const reportId = folder.idOf("周报.html");
  const record = sharedActivity({ data: DATA });
  await record.flush();
  const before = record.days(1).at(-1);
  // While no server runs, an Agent adds 300 characters.
  const file = path.join(folder.root, "周报.html");
  const text = await fs.readFile(file, "utf8");
  await fs.writeFile(file, text.replace("<p>第二段也有字。</p>", `<p>第二段也有字。</p>\n<p>${"新".repeat(300)}</p>`));
  const again = await openFolder({ root: folder.root, id: folder.id });
  try {
    assert.equal(again.idOf("周报.html"), reportId, "the same document");
    const page = await openPage(again, reportId); // its page served: what it holds now taken as seen
    page.type("第二段", "也");
    assert.equal((await page.commit()).status, 200);
    await again.runtime.noticed(["周报.html"]);
    await until(() => record.days(1).at(-1).reader.edits === before.reader.edits + 1);
    const after = record.days(1).at(-1);
    assert.ok(after.reader.words - before.reader.words >= 1 && after.reader.words - before.reader.words <= 2, `the word typed alone, not the Agent's 300 (${after.reader.words - before.reader.words})`);
    assert.equal(after.agent.edits, before.agent.edits, "nothing counted of the write while no server ran");
  } finally {
    await again.close();
  }
  const preferences = await openFolder({ files: { "写作.md": "# 写作\n\n一条偏好。\n" }, recordEdits: false });
  try {
    const docId = preferences.idOf("写作.md");
    await preferences.page(docId);
    await preferences.write("写作.md", "# 写作\n\n一条偏好。\n\n又一条。\n");
    await new Promise((resolve) => setTimeout(resolve, 400));
    await record.flush();
    assert.equal(record.seen(docId), null, "写作偏好's runtime: nothing recorded");
  } finally {
    await preferences.close();
  }
}
const kept = JSON.parse(await fs.readFile(path.join(DATA, "activity.json"), "utf8"));
for (const docId of [folder.idOf("周报.html"), folder.idOf("笔记.md")]) assert.ok(Object.keys(kept.days[today]).includes(docId), "kept in the data folder, by file id");
assert.equal(Object.keys(kept.days[today]).length, 3, "the two of this folder and the other folder's one");

// ---------- 4. (5a-I) served again, never seen, a command's writes ----------
{
  const record = sharedActivity({ data: DATA });
  const now = () => record.days(1).at(-1) ?? { reader: { edits: 0, words: 0 }, agent: { edits: 0, words: 0 } };
  const long = Array.from({ length: 30 }, (_, at) => `第${at + 1}段，二十来个字的一段正文，放在这里撑起篇幅。`);

  // A page served again after an Agent's write the announcement has not told yet: seen once a runtime (servedOnce), so the
  // write is still counted, the Agent's, of the words it added.
  const served = await openFolder({ files: { "甲.md": "# 甲\n\n原来的一段。\n" } });
  try {
    const docId = served.idOf("甲.md");
    await served.page(docId);
    const before = now();
    await fs.appendFile(path.join(served.root, "甲.md"), "\nAgent 加的一句话。\n"); // the watcher not told yet (watch false)
    await served.page(docId); // its page served again before the announcement
    await served.runtime.noticed(["甲.md"]);
    await until(() => now().agent.edits === before.agent.edits + 1);
    const words = now().agent.words - before.agent.words;
    assert.ok(words > 0 && words < 15, `the Agent's write counted, of its words (${words})`);
  } finally {
    await served.close();
  }

  // A document its engine knows (its page served by a runtime that records nothing) that the record never saw: an Agent's one
  // line counted from the engine's last take, not all of the document's words (5a-D's review: 1690 words for two lines).
  const files = { "长文.html": await galleryText("长文", { body: long.map((line) => `<p>${line}</p>`).join("\n") }), "笔记.md": `# 笔记\n\n${long.join("\n\n")}\n` };
  const off = await openFolder({ files, recordEdits: false });
  const ids = { html: off.idOf("长文.html"), md: off.idOf("笔记.md") };
  try {
    await off.page(ids.html);
    await off.page(ids.md);
  } finally {
    await off.close();
  }
  assert.equal(record.seen(ids.html), null, "never seen by the record");
  const on = await openFolder({ root: off.root, id: off.id });
  try {
    const before = now();
    const html = path.join(on.root, "长文.html");
    await fs.writeFile(html, (await fs.readFile(html, "utf8")).replace("<p>第1段", "<p>Agent 加的一句。</p>\n<p>第1段"));
    await fs.appendFile(path.join(on.root, "笔记.md"), "\nAgent 加的一句。\n");
    await on.runtime.noticed(["长文.html", "笔记.md"]);
    await until(() => now().agent.edits === before.agent.edits + 2);
    const words = now().agent.words - before.agent.words;
    assert.ok(words > 0 && words <= 20, `the two lines' words alone, not the documents' (${words})`);
  } finally {
    await on.close();
  }

  // gallery set through the route (`agent`, as the command sends it): the Agent's, in its versions and on the record.
  const commands = await openFolder({ files: { "计划.html": await galleryText("计划", { body: "<p>第一段有好几个字。</p>" }), "别的.html": await galleryText("别的", { body: "<p>一段。</p>" }) } });
  try {
    const docId = commands.idOf("计划.html");
    await commands.page(docId);
    const before = now();
    const set = await commands.post("/__gallery/folder/set", { slug: docId, title: "新计划", description: "一句描述", agent: true });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    await commands.runtime.noticed(["计划.html"]);
    await until(() => now().agent.edits > before.agent.edits);
    assert.equal(now().reader.edits, before.reader.edits, "none of the reader's");
    const { body: listed } = await commands.post("/__gallery/edit/history", { slug: docId, action: "versions" });
    assert.deepEqual(listed.versions.slice(0, 2).map(({ by, kind }) => [by, kind]), [["agent", "info"], ["agent", "rename"]], "its versions the Agent's: 改了描述或版式, 改了标题");
    const { body: document } = await commands.get(`/__gallery/workspace/query?kind=document&options=${encodeURIComponent(JSON.stringify({ slug: docId }))}`);
    assert.equal(document.data.editedBy, "agent");

    // With no server (the light mount's runtime, ask): what an Agent wrote while none ran is taken as seen, the set counted
    // alone; gallery history's list takes a write no version holds as one at once (the Agent's), never at the next set.
    const other = commands.idOf("别的.html");
    await commands.runtime.ask("/__gallery/folder/locate", { path: "别的.html" }); // a Gallery document for sure, as the command's light mount finds it
    const file = path.join(commands.root, "别的.html");
    await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("<p>一段。</p>", `<p>一段。</p>\n<p>${"写".repeat(200)}</p>`));
    const [, versions] = await commands.runtime.ask("/__gallery/edit/history", { slug: other, action: "versions" });
    assert.equal(versions.versions[0].current, true, "what the file holds now is a version");
    const flat = now();
    const [status, answer] = await commands.runtime.ask("/__gallery/folder/set", { slug: other, title: "别的标题", agent: true });
    assert.equal(status, 200, JSON.stringify(answer));
    assert.equal(now().agent.edits, flat.agent.edits + 1, "the set recorded with no announcement");
    assert.ok(Math.abs(now().agent.words - flat.agent.words) < 10, `the set's words alone, never the 200 written while no server ran (${now().agent.words - flat.agent.words})`);
    const [, after] = await commands.runtime.ask("/__gallery/edit/history", { slug: other, action: "versions" });
    assert.deepEqual([after.versions[0].by, after.versions[0].kind], ["agent", "rename"]);
  } finally {
    await commands.close();
  }
}

// ---------- 5. (the 5a-I review's R2) records of one file written at once ----------
{
  const file = path.join(DATA, "activity-race", "activity.json");
  const records = Array.from({ length: 8 }, () => createActivity({ file, wait: 60_000 }));
  await Promise.all(records.map((record) => record.load()));
  records.forEach((record, nth) => record.record(`doc${nth}`, { hash: `h${nth}`, words: 10 + nth, mtime: 100 + nth, by: nth % 2 ? "reader" : "agent" }));
  await Promise.all(records.map((record) => record.flush()));
  // (Written at once with no lock, two writes of one process in the same millisecond shared writeAtomic's temporary file.)
  const read = async () => {
    const written = await fs.readFile(file, "utf8");
    try {
      return JSON.parse(written);
    } catch {
      return assert.fail(`the file reads as one record: ${written.slice(0, 200)}`);
    }
  };
  const first = await read();
  assert.deepEqual(Object.keys(first.days[today] ?? {}).sort(), records.map((_, nth) => `doc${nth}`), "each record's edit kept, none written over");
  assert.ok(records.every((_, nth) => first.days[today][`doc${nth}`][nth % 2 ? "reader" : "agent"][0] === 1), JSON.stringify(first.days[today]));
  assert.equal(Object.keys(first.seen).length, 8, "and what each saw");
  // Again, three edits each of one document, written at once: 24 of it.
  for (const [nth, record] of records.entries()) for (const step of [1, 2, 3]) record.record("shared", { hash: `s${nth}-${step}`, words: 0, mtime: 1000 + nth * 10 + step, by: "agent" });
  await Promise.all(records.map((record) => record.flush()));
  const second = await read();
  assert.equal(second.days[today].shared.agent[0], 24, `every edit of each counted (${second.days[today].shared.agent[0]})`);
  assert.equal(second.seen.shared.hash, "s7-3", "the document as the latest file time saw it");
  // A record that writes after another reads what that one wrote; a text both saw keeps the writer one knew.
  const [early, late] = [createActivity({ file, wait: 60_000 }), createActivity({ file, wait: 60_000 })];
  await Promise.all([early.load(), late.load()]);
  early.record("pair", { hash: "p1", words: 5, mtime: 5000, by: "reader" });
  await early.flush();
  late.know("pair", { hash: "p1", words: 5, mtime: 5001 });
  late.record("other", { hash: "o1", words: 7, mtime: 5002, by: "agent" });
  await late.flush();
  const third = await read();
  assert.deepEqual([third.seen.pair.hash, third.seen.pair.by, third.days[today].pair.reader[0], third.days[today].other.agent[0]], ["p1", "reader", 1, 1], JSON.stringify(third.seen.pair));
  assert.equal(late.writer("pair"), "reader", "the later record reads the earlier one's write");
  // An edit counted while a write waits (here for the folder made), no file there yet: counted once. (What changed was taken
  // as flush() was called: the record written whole, there being no file, had the edit, and the next write added it again.)
  const lone = path.join(DATA, "activity-wait", "activity.json");
  const waiting = createActivity({ file: lone, wait: 60_000 });
  await waiting.load();
  waiting.record("a", { hash: "a1", words: 3, mtime: 1, by: "reader" });
  const writes = waiting.flush();
  waiting.record("b", { hash: "b1", words: 4, mtime: 2, by: "reader" });
  await writes;
  await waiting.flush();
  const once = JSON.parse(await fs.readFile(lone, "utf8"));
  assert.deepEqual([once.days[today].a?.reader, once.days[today].b?.reader], [[1, 3], [1, 4]], `an edit counted while the write waited counted once (${JSON.stringify(once.days[today])})`);
  // A document's file time gone back (a copy kept with its time) with another text: what this process saw of it written, so
  // that the next start counts nothing. (The later file time's kept, the one seen before: counted again at every start.)
  const back = createActivity({ file: lone, wait: 60_000 });
  const facts = async (slug) => (slug === "a" ? { hash: "a0", words: 2, edited: 0 } : null);
  assert.equal(await back.catchUp([{ slug: "a", mtime: 0 }, { slug: "b", mtime: 2 }], facts), 1, "written while none ran, its file's time before the one seen");
  await back.flush();
  assert.deepEqual([JSON.parse(await fs.readFile(lone, "utf8")).seen.a?.hash], ["a0"], "its text as it was seen last");
  const next = createActivity({ file: lone, wait: 60_000 });
  assert.equal(await next.catchUp([{ slug: "a", mtime: 0 }, { slug: "b", mtime: 2 }], facts), 0, "nothing written since: nothing counted");
  // The app host's index (src/server/app-routes.mjs): the folders' record of <data>/activity.json alone (no record of its own),
  // each edit counted once.
  const shared = sharedActivity({ data: DATA });
  await shared.load();
  const host = createIndex({ root: null, read: async () => null, folders: shared, across: true });
  const [, asked] = await host.query("activity", { days: 1 });
  assert.ok(shared.days(1)[0].edits > 0 && asked.data[0].edits === shared.days(1)[0].edits, `the app host's index counts the record once (${asked.data[0].edits} of ${shared.days(1)[0].edits})`);
  assert.equal(late.days(1)[0].edits, third.days[today] && Object.values(third.days[today]).reduce((sum, counts) => sum + (counts.reader?.[0] ?? 0) + (counts.agent?.[0] ?? 0), 0), "and its counts");
}

// ---------- 6. (5a-R) a command's request counts its own write alone ----------
{
  const record = sharedActivity({ data: DATA });
  const now = () => record.days(1).at(-1) ?? { reader: { edits: 0, words: 0 }, agent: { edits: 0, words: 0 } };
  // Another program's write as the runtime tells the workbench its tree (a set's last step before it answers): armed once. The
  // runtime on a command's DocumentService (offline: each task under its file's cross-process lock, the written hook waited for).
  let landing = null;
  const { offlineDocumentService } = await import("../../src/server/document-service.mjs");
  const at = await openFolder({ files: { "计划.html": await galleryText("计划", { body: "<p>一段。</p>" }) }, documents: offlineDocumentService({ data: DATA }), onTree: () => { const write = landing; landing = null; write?.(); } });
  try {
    const docId = at.idOf("计划.html");
    const file = path.join(at.root, "计划.html");
    const written = `<p>${"写".repeat(200)}</p>`;
    const added = (text) => text.replace("<p>一段。</p>", `<p>一段。</p>\n${written}`);
    const writtenIn = (text) => text.split(written).length - 1;
    await at.runtime.ask("/__gallery/folder/locate", { path: "计划.html" });
    await at.runtime.ask("/__gallery/edit/history", { slug: docId, action: "versions" }); // what it holds seen

    // Another command's write landing while gallery history's list runs (as it lists the versions kept): no edit of the list's.
    const listing = fs.readdir;
    let landed = false;
    fs.readdir = async function (dir, ...rest) {
      if (!landed && String(dir).includes(docId)) {
        landed = true;
        await fs.writeFile(file, added(await fs.readFile(file, "utf8")));
      }
      return listing.call(this, dir, ...rest);
    };
    const flat = now();
    try {
      const [status, answer] = await at.runtime.ask("/__gallery/edit/history", { slug: docId, action: "versions" });
      assert.equal(status, 200, JSON.stringify(answer));
    } finally {
      fs.readdir = listing;
    }
    assert.ok(landed, "written while the list ran");
    assert.equal(now().agent.edits, flat.agent.edits, "a list that wrote nothing counts nothing, whatever another process wrote meanwhile");

    // gallery set, another program's write landing after the set's own before its request ends: counted once, of its own words
    // (never the 200 of the other's, which the file read again after the request held).
    let left = null;
    landing = () => {
      left = readFileSync(file, "utf8");
      writeFileSync(file, added(left));
    };
    const before = now();
    const [status, answer] = await at.runtime.ask("/__gallery/folder/set", { slug: docId, title: "计划二", agent: true });
    assert.equal(status, 200, JSON.stringify(answer));
    assert.equal(landing, null, "written after the set's own write");
    assert.equal(now().agent.edits, before.agent.edits + 1, "the set counted once");
    assert.ok(Math.abs(now().agent.words - before.agent.words) < 10, `the set's own words alone (${now().agent.words - before.agent.words})`);
    assert.deepEqual([left.includes("计划二"), writtenIn(left), writtenIn(await fs.readFile(file, "utf8"))], [true, 1, 2], "the set's own text, the other's after it");
    assert.equal(record.seen(docId)?.hash, fileVersion(left), "seen as the set left it");
  } finally {
    await at.close();
  }
}

// ---------- 7. (5a-R2) a record's file that cannot be read now, or reads as no record ----------
{
  const folder = path.join(DATA, "activity-unread");
  const file = path.join(folder, "activity.json");
  await fs.mkdir(folder, { recursive: true });
  const reading = fs.readFile;
  // The record's file held (as an antivirus holds one on Windows): its reads refused EBUSY, every other file read as ever.
  const held = () => {
    fs.readFile = async function (target, ...rest) {
      if (path.resolve(String(target)) === path.resolve(file)) throw Object.assign(new Error(`EBUSY: resource busy or locked, open '${target}'`), { code: "EBUSY" });
      return reading.call(this, target, ...rest);
    };
  };
  const free = () => {
    fs.readFile = reading;
  };
  const onFile = async () => JSON.parse(await reading(file, "utf8"));
  const edits = (kept, slug, by = "agent") => kept.days[today]?.[slug]?.[by]?.[0] ?? 0;
  const lastWeek = dayAfter(today, -7);
  try {
    // Days of before, and a record of this process that read them.
    await fs.writeFile(file, `${JSON.stringify({ version: 1, since: lastWeek, days: { [lastWeek]: { old: { reader: [4, 40] } } }, seen: {} })}\n`);
    const mine = createActivity({ file, wait: 60_000 });
    await mine.load();
    // Another process's edit written since.
    const other = createActivity({ file, wait: 60_000 });
    await other.load();
    other.record("theirs", { hash: "t1", words: 3, mtime: 10, by: "agent" });
    await other.flush();
    // This process's write while the file is held: nothing written, the other's edit and the days before kept.
    mine.record("mine", { hash: "m1", words: 5, mtime: 20, by: "reader" });
    held();
    try {
      await mine.flush();
    } finally {
      free();
    }
    let kept = await onFile();
    assert.deepEqual([kept.since, kept.days[lastWeek]?.old?.reader, edits(kept, "theirs"), edits(kept, "mine", "reader")], [lastWeek, [4, 40], 1, 0], `a file held is never written over: ${JSON.stringify(kept)}`);
    // The next write, the file free: this process's edit added to what the file holds.
    await mine.flush();
    kept = await onFile();
    assert.deepEqual([kept.since, kept.days[lastWeek]?.old?.reader, edits(kept, "theirs"), edits(kept, "mine", "reader")], [lastWeek, [4, 40], 1, 1], `the edit kept for the next write: ${JSON.stringify(kept)}`);

    // A load that cannot read the file: no record of none to write over it; catchUp takes nothing; read again `retry` ms on.
    const late = createActivity({ file, wait: 60_000, retry: 0 });
    held();
    try {
      await late.load();
      assert.equal(await late.catchUp([{ slug: "old", mtime: 1 }], async () => ({ hash: "o1", words: 9, edited: 1 })), 0, "nothing caught up of a record not read");
      assert.equal(late.seen("old"), null, "nothing taken as seen");
      late.record("later", { hash: "l1", words: 2, mtime: 30, by: "agent" });
      await late.flush();
    } finally {
      free();
    }
    kept = await onFile();
    assert.deepEqual([kept.since, kept.days[lastWeek]?.old?.reader, edits(kept, "theirs"), edits(kept, "later")], [lastWeek, [4, 40], 1, 0], `a record whose load could not read the file never writes over it: ${JSON.stringify(kept)}`);
    await late.load(); // read again: the file's record, with what this process changed
    assert.deepEqual([late.since, late.days(8)[0].reader.edits, late.writer("theirs"), late.days(1)[0].agent.edits], [lastWeek, 4, "agent", 2], "the file's record read again, the edit counted meanwhile added");
    await late.flush();
    kept = await onFile();
    assert.deepEqual([kept.days[lastWeek]?.old?.reader, edits(kept, "theirs"), edits(kept, "mine", "reader"), edits(kept, "later")], [[4, 40], 1, 1, 1], `each edit once: ${JSON.stringify(kept)}`);

    // close() while the file is held: nothing written (its edit lost), the file as it was.
    const closing = createActivity({ file, wait: 60_000 });
    await closing.load();
    closing.record("lost", { hash: "x1", words: 1, mtime: 40, by: "agent" });
    const before = await reading(file, "utf8");
    held();
    try {
      await closing.close();
    } finally {
      free();
    }
    assert.equal(await reading(file, "utf8"), before, "close() writes nothing over a file held");

    // A file that reads as no record: set aside beside it, then a record that starts today written; the latest set aside kept.
    const asides = async () => (await fs.readdir(folder)).filter((name) => name.startsWith("activity.json.unread-")).sort();
    for (const [nth, broken] of ["{ half", "{ \"version\": 99 }"].entries()) {
      await fs.writeFile(file, broken);
      const fresh = createActivity({ file, wait: 60_000 });
      await fresh.load();
      fresh.record(`after-${nth}`, { hash: `a${nth}`, words: 2, mtime: 50 + nth, by: "agent" });
      await fresh.flush();
      kept = await onFile();
      assert.deepEqual([kept.since, edits(kept, `after-${nth}`)], [today, 1], `written again, from today: ${JSON.stringify(kept)}`);
      const aside = await asides();
      assert.equal(aside.length, 1, `the latest set aside kept alone: ${aside}`);
      assert.equal(await reading(path.join(folder, aside[0]), "utf8"), broken, "the one that did not read, as it was");
      await new Promise((resolve) => setTimeout(resolve, 5)); // another millisecond for the next one's name
    }
  } finally {
    free();
  }
}

console.log("Checked the 编辑热力图 of the folders' documents: the record's know (another text taken as seen), seen, days of some documents, its shared record and summed days; a Gallery document's commit counted as the reader's (the words typed), a Markdown one written by another program as the Agent's, editedBy, nothing for the same text again, <data>/activity.json, the home's index reading it, a folder's export its own days alone; a document written while no server ran, its next commit the reader's word alone; 写作偏好's runtime recording nothing; a page served again before an announcement taking nothing as seen; a document the record never saw counted from the engine's last take; gallery set's writes the Agent's (versions, record), with no server too, and history's list taking an Agent's write as a version; records of one file written at once each keeping the others' edits (the file's lock); a command's request counting the text its own last write left, never another process's write landing meanwhile (5a-R); a record's file that cannot be read now never written over, one that reads as no record set aside (5a-R2).");
