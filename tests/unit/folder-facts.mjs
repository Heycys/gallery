import { galleryText, openFolder, openPage } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createDocumentLibrary } from "../../src/server/document-library.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { FACTS_VERSION, NOTED_MOST, createFolderFacts } from "../../src/server/folder-facts.mjs";
import { fileVersion } from "../../src/shared/todos.mjs";
import { FOLDER_READ_LIMIT } from "../../src/shared/folders.mjs";
import { firstOf } from "../../src/shared/in-slices.mjs";
import { latestFirst, textFacts } from "../../src/workbench/index.mjs";

// The facts of a local folder's documents as the cards read them (src/server/folder-facts.mjs; docs/workbench.md "The workspace's facts"):
// what is read for each question (最近编辑 no document's text but its own few), what is told of a change to pages that asked only some of it,
// what is kept of them across starts (cache/facts/, thrown away when it does not read or another Gallery counted), and the three answers
// against a slow, plain reckoning over random changes, Gallery closed and started among them, its cache broken now and then.

const DATA = process.env.GALLERY_DATA_DIR;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const quiet = { warn() {}, info() {}, error() {} };
// A small random number maker (mulberry32): the same run for the same seed (GALLERY_FACTS_SEED, GALLERY_FACTS_STEPS: a longer one by hand).
const randomOf = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// ---------- the first few of many (src/shared/in-slices.mjs) ----------
{
  const random = randomOf(7);
  for (let round = 0; round < 60; round++) {
    const list = Array.from({ length: Math.floor(random() * 90) }, (_, at) => ({ slug: `d${Math.floor(random() * 1e6)}-${at}`, edited: Math.floor(random() * 12) }));
    const before = [...list];
    for (const most of [1, 3, 10, 200]) assert.deepEqual(await firstOf(list, most, latestFirst), [...list].sort(latestFirst).slice(0, most), "as sorting them all gives them");
    assert.deepEqual(list, before, "the list left as it is");
  }
  assert.deepEqual(await firstOf([1, 2], 0, (a, b) => a - b), []);
}

// ---------- what is read for each question, on files with a runtime's deps made up ----------
{
  const root = path.join(DATA, "facts-made-up");
  await fs.mkdir(root, { recursive: true });
  const reads = [];
  const heard = [];
  const names = new Map(); // id -> its file's name
  const changes = [];
  const forgets = { at: 0 }; // the changes before it are kept no more
  const put = async (id, text, edited) => {
    if (!names.has(id)) changes.push(id);
    names.set(id, `${id}.md`);
    await fs.writeFile(path.join(root, `${id}.md`), text);
    if (edited) await fs.utimes(path.join(root, `${id}.md`), edited / 1000, edited / 1000);
  };
  const state = { closed: false, known: Promise.resolve(false), ready: Promise.resolve(), app: "1.0.0", view: "zh-CN", full: false, icons: new Map(), opened: new Set(), writes: 0 };
  const cached = path.join(DATA, "facts-made-up.jsonl");
  const start = () => createFolderFacts({
    project: "fp-made-up", root, known: state.known, ready: state.ready, closed: () => state.closed, logger: quiet,
    ids: () => [...names.keys()],
    placeOf: (id) => (names.has(id) ? { file: path.join(root, names.get(id)), format: "markdown", unsure: false } : null),
    sure: async () => true,
    async read(id) {
      reads.push(id);
      const source = await fs.readFile(path.join(root, names.get(id)), "utf8");
      const todos = [...source.matchAll(/^todo (.*)$/gm)].map((each) => `<li${source.includes("ids") ? ' data-block-id="b1"' : ""}>${each[1]}</li>`).join("");
      return source.startsWith("bad") ? null : { source, text: `<main><p>${source}</p><ul class="doc-todo">${todos}</ul></main>` };
    },
    headOf: async () => null, nameOf: (id) => names.get(id)?.slice(0, -3) ?? null, iconOf: async (id) => state.icons.get(id) ?? null, createdOf: () => 1000,
    opened: async () => state.opened,
    marks: () => changes.length,
    since: (at) => (at < forgets.at ? null : new Set(changes.slice(at))),
    cache: {
      file: () => cached, app: state.app, view: () => state.view,
      async write(file, bytes) {
        if (state.full) throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
        state.writes += 1;
        await fs.writeFile(file, bytes);
      },
    },
    tell: (kinds) => heard.push(...kinds),
  });
  let facts = start();
  const told = async () => {
    await pause(260);
    return heard.splice(0).sort();
  };
  const EVERY = ["document", "recent", "stats", "table", "todos"];
  const DAY = 86_400_000;
  const now = Date.now();
  for (let at = 0; at < 40; at++) await put(`n${String(at).padStart(2, "0")}`, `words ${at}`, now - at * DAY);
  await put("n02", "bad", now - 2 * DAY); // does not read
  await put("n03", `${"x".repeat(FOLDER_READ_LIMIT)}y`, now - 3 * DAY); // past what a card reads
  assert.deepEqual((await facts.recent(4)).map((each) => each.slug), ["n00", "n01", "n04", "n05"], "by when their files were written, those that give nothing passed over");
  assert.ok(reads.length <= 9 && !reads.includes("n20") && !reads.includes("n03"), `no other document's text read: ${reads}`);
  reads.length = 0;
  await facts.recent(4);
  const readable = () => [...names.keys()].filter((id) => id !== "n02"); // (news of one that does not read is told each time: an answer may have had it)
  facts.note(readable());
  assert.deepEqual([await told(), reads.filter((id) => id !== "n02")], [[], []], "asked again, or news of all of them with none written: none read again");

  // A page has 最近编辑 alone: a document it did not read written again; another card reads it before it is told.
  await put("n20", "words written again");
  assert.equal((await facts.recent(4))[0].slug, "n20", "written a moment ago, nothing told of it yet: it is the first");
  facts.note(["n20"]);
  assert.deepEqual(await told(), EVERY, "the pages that asked before told");
  await put("n21", "words written again too");
  await facts.of("n21");
  facts.note(["n21"]);
  assert.ok((await told()).includes("recent"), "read by another card between its write and its telling: 最近编辑 told all the same");
  facts.note(["n21"]);
  assert.deepEqual(await told(), [], "news of it with nothing changed: nothing told");

  // Every document's: those read already not again.
  reads.length = 0;
  assert.equal((await facts.all()).length, 38);
  assert.equal(new Set(reads).size, reads.length);
  assert.ok(!reads.includes("n00") && !reads.includes("n20") && reads.includes("n30"));
  await put("n30", "one more word than before");
  facts.note(["n30"]);
  assert.deepEqual(await told(), ["document", "recent", "stats", "table"], "what changed of it alone");

  // News of every document with none written (Windows', as a file is read after an hour): each looked at, none read, nothing told.
  reads.length = 0;
  facts.note(readable());
  await facts.all();
  assert.deepEqual([(await told()), reads.splice(0).filter((id) => id !== "n02")], [[], []]);
  // One written again with its size and its time put back: its ctime says it.
  {
    const { mtimeMs } = await fs.stat(path.join(root, "n31.md"));
    await fs.writeFile(path.join(root, "n31.md"), "wordz 31");
    await fs.utimes(path.join(root, "n31.md"), mtimeMs / 1000, mtimeMs / 1000);
    facts.note(["n31"]);
    assert.deepEqual([await told(), reads.splice(0)], [["table"], ["n31"]]);
  }

  // One come, one gone: told, and no other read for it.
  reads.length = 0;
  await put("n50", "come");
  facts.note(facts.changed());
  assert.deepEqual([await told(), reads.splice(0)], [EVERY, ["n50"]]);
  names.delete("n50");
  changes.push("n50");
  facts.note(facts.changed());
  assert.deepEqual([await told(), reads.splice(0)], [EVERY, []]);
  // Very many at once, and more than the notes go back: all told, none read for it.
  for (let at = 0; at <= NOTED_MOST; at++) await put(`m${at}`, "many");
  facts.note(facts.changed());
  assert.deepEqual([await told(), reads.splice(0)], [EVERY, []]);
  assert.equal((await facts.all()).length, 38 + NOTED_MOST + 1);
  await put("n51", "come");
  forgets.at = changes.length;
  reads.length = 0;
  facts.note(facts.changed());
  assert.deepEqual([await told(), reads.splice(0)], [EVERY, []]);
  assert.equal((await facts.recent(1))[0].slug, "n51");

  // Its drive away: none of its files, and no failure.
  await fs.rename(root, `${root}-away`);
  assert.deepEqual([await facts.recent(5), await facts.all()], [[], []]);
  await fs.rename(`${root}-away`, root);
  assert.equal((await facts.all()).length, 38 + NOTED_MOST + 2);

  // ---------- kept across starts ----------
  const restart = async (meanwhile = () => {}) => {
    state.closed = true;
    await facts.close();
    await meanwhile();
    state.closed = false;
    reads.length = 0;
    facts = start();
  };
  const plain = (list) => [...list].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  await put("n32", "words\ntodo one\ntodo two");
  await put("n33", "ids\ntodo three");
  await put("n34", "ids\ntodo four");
  const before = plain(await facts.all());
  await restart();
  assert.deepEqual(plain(await facts.all()), before, "the same after a start");
  assert.deepEqual(reads.splice(0), ["n02"], "with no text read but the one's that does not read");
  // Written, gone and come while it was closed; an icon and a name changed, which no file's time says; one opened, whose blocks' ids are its state's.
  await restart(async () => {
    await put("n10", "written while it was closed");
    names.delete("n11");
    await put("n60", "come while it was closed");
    state.icons.set("n12", "📌");
    state.opened = new Set(["n12", "n34", "n35"]);
    await fs.rename(path.join(root, "n13.md"), path.join(root, "renamed.md"));
    names.set("n13", "renamed.md");
  });
  {
    const now = new Map((await facts.all()).map((each) => [each.slug, each]));
    assert.deepEqual(reads.splice(0).sort(), ["n02", "n10", "n13", "n34", "n60"], "only what the file kept does not say");
    assert.deepEqual([now.get("n10").words, now.has("n11"), now.get("n12").icon, now.get("n13").title, now.get("n60").words], [5, false, "📌", "renamed", 5]);
    // What the run before kept is no word to the pages of now: a change is told against what they were answered.
    await put("n14", "written after the start");
    facts.note(["n14"]);
    assert.deepEqual(await told(), ["document", "recent", "stats", "table"]);
  }
  await restart(async () => {});
  await facts.recent(1);
  await put("n15", "written after the start, asked by its time alone");
  await facts.all();
  facts.note(["n15"]);
  assert.deepEqual(await told(), EVERY, "a page that went by its time alone before it was written is told");
  // Written again with as many characters, its time alone says it: while it was closed, and before the news of it comes.
  await restart(() => put("n19", "wordy 19"));
  await facts.all();
  assert.ok(reads.splice(0).includes("n19"));
  await put("n19", "wordz 19");
  const { hash } = (await facts.all()).find((each) => each.slug === "n19");
  assert.equal(hash, fileVersion("wordz 19"));
  assert.ok(reads.splice(0).includes("n19"));
  // Written over with its size and its time put back, while it was closed: its ctime says it.
  await restart(async () => {
    const file = path.join(root, "n20.md");
    const { mtimeMs } = await fs.stat(file);
    await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("words", "wordy"));
    await fs.utimes(file, mtimeMs / 1000, mtimeMs / 1000);
  });
  await facts.all();
  assert.ok(reads.includes("n20") && !reads.includes("n21"));
  // Another file with its size and its time put in its place: read.
  await restart(async () => {
    const file = path.join(root, "n16.md");
    const { mtimeMs } = await fs.stat(file);
    const text = await fs.readFile(file, "utf8");
    await fs.writeFile(`${file}.new`, text.replace("words", "todos"));
    await fs.utimes(`${file}.new`, mtimeMs / 1000, mtimeMs / 1000);
    await fs.rename(`${file}.new`, file);
  });
  await facts.all();
  assert.ok(reads.includes("n16") && !reads.includes("n17"));
  // One that does not read, of another version, or of other rules: each document read again, the answers the same, nothing thrown.
  const right = plain(await facts.all());
  const whole = await (async () => { await facts.close(); return fs.readFile(cached, "utf8"); })();
  const lines = whole.split("\n");
  assert.equal(JSON.parse(lines[0]).v, FACTS_VERSION);
  const spoilt = {
    empty: "", cut: whole.slice(0, whole.length >> 1), "without its end": lines.slice(0, -2).join("\n") + "\n", "a line gone": lines.filter((_, at) => at !== 5).join("\n"),
    "a line of nothing": lines.with(5, "{]").join("\n"), "a line of something else": lines.with(5, '["n00","many"]').join("\n"), "no text": "\u0000".repeat(5000),
    "another version": whole.replace(`"v":${FACTS_VERSION}`, `"v":${FACTS_VERSION + 1}`), "another Gallery's": whole.replace('"app":"1.0.0"', '"app":"0.9.0"'), "other rules": whole.replace('"view":"zh-CN"', '"view":"en"'),
  };
  for (const [what, words] of Object.entries(spoilt)) {
    assert.notEqual(words, whole, what);
    await restart(() => fs.writeFile(cached, words));
    assert.deepEqual(plain(await facts.all()), right, what);
    assert.ok(reads.length >= right.length, `${what}: each read again`);
  }
  // Written as every document was read; one document written again alone writes nothing until the end.
  await restart(() => fs.rm(cached, { force: true }));
  state.writes = 0;
  await facts.all();
  await facts.save();
  assert.equal(state.writes, 1);
  await put("n17", "typed in");
  await facts.all();
  await pause(50);
  assert.equal(state.writes, 1);
  // One document's asked alone (a command's): nothing written, what was kept left as it was.
  await restart();
  const kept = await fs.readFile(cached, "utf8");
  await put("n18", "typed in too");
  assert.equal((await facts.of("n18")).words, 3);
  await restart();
  assert.equal(await fs.readFile(cached, "utf8"), kept);
  // The disk full: the answers all the same; written once there is room.
  await restart(async () => {
    state.full = true;
    await fs.rm(cached, { force: true });
  });
  assert.equal((await facts.all()).length, right.length);
  await facts.save();
  assert.equal(await fs.readFile(cached).catch(() => null), null);
  state.full = false;
  await restart();
  await facts.all();
  assert.deepEqual(reads, ["n02", "n34"]);

  // ---------- asked before the folder is read whole ----------
  heard.length = 0;
  const hold = (known) => {
    state.known = Promise.resolve(known);
    const held = {};
    state.ready = new Promise((resolve, reject) => Object.assign(held, { read: resolve, fail: reject }));
    state.ready.catch(() => {});
    return held;
  };
  const settledYet = async (promise) => {
    let done = false;
    promise.then(() => (done = true), () => (done = true));
    await pause(120);
    return done;
  };
  // One read by a run before this: answered by what the registry has of it, and every kind told once it is read whole.
  let held = hold(true);
  await restart();
  const early = await facts.all();
  assert.equal(early.length, right.length, "answered before the folder is read");
  assert.equal((await facts.recent(3)).length, 3);
  await put("n61", "come while it was closed, found by the read");
  held.read();
  assert.deepEqual([...new Set(await told())], EVERY, "told as the read ends");
  assert.equal((await facts.all()).length, right.length + 1);
  await pause(200);
  assert.deepEqual(heard, [], "once");
  // Never read yet: waited for, as nothing is known of it; nobody told of an answer that was given of the whole.
  held = hold(false);
  await restart();
  let asking = facts.all();
  assert.equal(await settledYet(asking), false, "a folder just added is read first");
  held.read();
  assert.equal((await asking).length, right.length + 1);
  await pause(200);
  assert.deepEqual(heard, []);
  // Known, and the words of many not kept: the time the read of the folder takes is left to it, the recent ones answered.
  held = hold(true);
  await restart(() => fs.rm(cached, { force: true }));
  asking = facts.all();
  assert.equal((await facts.recent(3)).length, 3);
  assert.equal(await settledYet(asking), false);
  assert.ok(reads.length < 10, `${reads.length} read before the folder is`);
  held.read();
  assert.equal((await asking).length, right.length + 1);
  assert.deepEqual([...new Set(await told())], EVERY);
  // Two asks of the same documents while they are read: each read once.
  await restart(() => fs.rm(cached, { force: true }));
  await Promise.all([facts.all(), facts.all(), facts.recent(50)]);
  assert.equal(new Set(reads.filter((id) => id !== "n02")).size, reads.filter((id) => id !== "n02").length, "each read once");
  // Its read failed (its drive gone as it began): what the registry has is answered all the same, before and after.
  held = hold(true);
  await restart();
  assert.equal((await facts.all()).length, right.length + 1);
  held.fail(new Error("not read"));
  assert.deepEqual([...new Set(await told())], EVERY);
  assert.equal((await facts.all()).length, right.length + 1);
  await facts.close();
}

// ---------- what counted: another count of the same text is another version of what is kept ----------
{
  const at = await openFolder({
    files: {
      "一.md": "---\ntitle: 属性\n---\n\n# 标题\n\n一段字，and **some** `code` [link](https://example.com/a)。[[双链|名字]] ==高亮== #标签\n\n- [ ] 要做的\n- [x] 做完的\n  - [ ] 里面的\n\n1. 一\n2. 二\n\n> [!note] 提示\n> 里面的字\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 二 |\n\n```js\nconst a = 1;\n```\n\n$$\nx^2\n$$\n\n## 又一节\n\n- [ ] 要做的\n\n<div>写的 HTML</div>\n\n脚注[^1]\n\n[^1]: 注\n",
      "二.html": await galleryText("标题", { nativeId: "3e3e3e3e-0000-4000-8000-00000000000b", body: '<h2>一节</h2>\n<p>一段字，and <strong>some</strong> \\(x^2\\) words。</p>\n<ul class="doc-todo"><li>要做的</li><li data-checked="true">做完的<ul class="doc-todo"><li>里面的</li></ul></li></ul>\n<div class="doc-callout"><p>提示里的字</p></div>' }),
    },
  });
  const counted = (await at.runtime.everyFacts()).sort((a, b) => (a.title < b.title ? -1 : 1)).map(({ title, icon, words, todos }) => [title, icon, words, todos.map(({ text, done, path: under, nth }) => [text, done, under, nth])]);
  await at.close();
  const COUNTED = { version: 2, says: "01a3948976cdbe65" };
  assert.deepEqual({ version: FACTS_VERSION, says: fileVersion(JSON.stringify(counted)) }, COUNTED, `the same text is counted otherwise than by version ${COUNTED.version}: raise FACTS_VERSION (src/server/folder-facts.mjs) and write what it says here, or what was kept before keeps its old numbers (${JSON.stringify(counted)})`);
}

// ---------- a document's icon is its header's: a highlight block's or a flowchart node's, written the same way, is that block's ----------
{
  const icon = (value) => `<div class="doc-icon">${value}</div>`;
  const panel = `<aside class="doc-panel">${icon("📌")}<p>一句话</p></aside>\n<ol class="doc-flow"><li>${icon("🚀")}<p>一步</p></li></ol>`;
  const withIcon = (text) => text.replace(/(?=<h1\b)/, icon("📘"));
  const at = await openFolder({
    files: {
      "没有.html": await galleryText("没有", { nativeId: "3e3e3e3e-0000-4000-8000-00000000000c", body: panel }),
      "有.html": withIcon(await galleryText("有", { nativeId: "3e3e3e3e-0000-4000-8000-00000000000d", body: panel })),
    },
  });
  const icons = Object.fromEntries((await at.runtime.everyFacts()).map(({ title, icon: own }) => [title, own ?? null]));
  await at.close();
  assert.deepEqual(icons, { 没有: null, 有: "📘" });
}

// ---------- the answers against a plain reckoning, over random changes ----------
{
  const seed = Number(process.env.GALLERY_FACTS_SEED ?? 5);
  const steps = Number(process.env.GALLERY_FACTS_STEPS ?? 45);
  const random = randomOf(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const heard = new Set();
  let at = null;
  let library = null;
  const open = async (options) => {
    const files = sharedFileRegistry();
    library = createDocumentLibrary({ folderIds: () => (at ? [at.id] : []), runtimeOf: async () => at?.runtime ?? null, rootOf: () => null, files, logger: quiet });
    library.listen((kinds) => kinds.forEach((kind) => heard.add(kind)));
    at = await openFolder({ ...options, library });
  };
  const words = ["买菜", "写周报", "开会", "alpha beta", "读书 笔记", "复盘", "hello"];
  const markdown = () => `# ${pick(words)}\n\n${Array.from({ length: Math.floor(random() * 5) }, () => pick([`${pick(words)} ${pick(words)}。`, `- [ ] ${pick(words)}`, `- [x] ${pick(words)}`, `## ${pick(words)}`])).join("\n\n")}\n`;
  const gallery = () => galleryText(pick(words), { body: `<p>${pick(words)}</p>\n<ul class="doc-todo"><li>${pick(words)}</li><li data-checked="true">${pick(words)}</li></ul>` });
  await open({ files: { "一.md": "# 一\n\n- [ ] 买菜\n- [ ] 买菜\n- [x] 开会\n", "子/二.md": "二二二\n", "文档.html": await gallery(), "网页.html": "<!DOCTYPE html><title>网页</title><p>不是文档</p>\n" } });

  // The answers with nothing kept of anything: each document the folder lists, its file looked at, its text as a reader that is no page has
  // it, its name, its icon from its own file; sorted whole, summed whole (what the index did of 0.5.3).
  async function plainly() {
    const all = [];
    for (const doc of await at.runtime.referable()) {
      const file = path.join(at.root, doc.path);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat || stat.size > FOLDER_READ_LIMIT) continue;
      const markdown = doc.format === "markdown";
      if (!markdown && at.runtime.formatOf(doc.id) !== "gallery-html") await at.runtime.documentFacts(doc.id); // (not opened yet, no card asked: its record says so from now on)
      const engine = markdown ? at.runtime.edits() : at.runtime.galleryEdits();
      const report = await engine.peekTaken(doc.id);
      const own = JSON.parse(await fs.readFile(path.join(DATA, "documents", doc.id, "meta.json"), "utf8").catch(() => "{}"));
      const title = /<h1[^>]*class="doc-title"[^>]*>([^<]*)</.exec(report.source)?.[1];
      const icon = /<div[^>]*class="doc-icon"[^>]*>([^<]+)</.exec(report.source)?.[1] ?? null;
      const name = path.basename(doc.path).replace(/\.(md|html)$/, "");
      all.push({ slug: doc.id, title: (!markdown && title) || name, icon: markdown ? own.icon ?? null : icon, edited: Math.round(stat.mtimeMs), ...textFacts(report.source, report.text) });
    }
    all.sort((a, b) => b.edited - a.edited || a.slug.localeCompare(b.slug));
    const monday = new Date();
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const todos = all.flatMap((entry) => entry.todos.map((todo) => ({
      ref: { slug: entry.slug, block: todo.block, text: todo.text, path: todo.path, nth: todo.nth, version: entry.hash }, text: todo.text, done: todo.done, slug: entry.slug, title: entry.title, icon: entry.icon, path: todo.path, folder: at.id,
    })));
    return {
      recent: all.slice(0, 5).map(({ slug, title, icon, edited }) => ({ slug, title, icon, edited: new Date(edited).toISOString(), folder: at.id })),
      stats: { documents: all.length, todos: { done: todos.filter((todo) => todo.done).length, total: todos.length }, words: all.reduce((sum, entry) => sum + entry.words, 0), editedThisWeek: all.filter((entry) => entry.edited >= monday.getTime()).length },
      todos,
      open: todos.filter((todo) => !todo.done).slice(0, 3),
    };
  }
  const OPTIONS = { recent: ["recent", { limit: 5 }], stats: ["stats", {}], todos: ["todos", { limit: 1000 }], open: ["todos", { done: false, limit: 3 }] };
  const ask = async (card) => {
    const [kind, options] = OPTIONS[card];
    const { status, body } = await at.get(`/__gallery/workspace/query?kind=${kind}&options=${encodeURIComponent(JSON.stringify(options))}`);
    assert.equal(status, 200, JSON.stringify(body));
    return body.data;
  };
  // What a page holds: each card's answer as it last had it, what it is told of being what makes it ask again. (An answer's order of the
  // to-dos and the version of their refs are no news of theirs, ./workspace-facts.mjs.)
  let page = {};
  const newsOf = (card, data) => JSON.stringify(card === "todos" ? data.map(({ ref: { slug, text, path, nth }, done, title }) => [slug, text, path, nth, done, title]).sort() : data);
  const files = async (ending) => at.runtime.store().list().map((doc) => doc.path).filter((each) => each.endsWith(ending));
  const mayBeUnread = new Set(); // written with nothing said of it (no watcher here)

  const changes = {
    async write() {
      const file = pick(await files(".md"));
      if (!file) return null;
      await fs.writeFile(path.join(at.root, file), markdown());
      return [file];
    },
    async writeGallery() {
      const file = pick((await files(".html")).filter((each) => each !== "网页.html"));
      if (!file) return null;
      await fs.writeFile(path.join(at.root, file), await gallery());
      return [file];
    },
    async make() {
      const file = `${pick(["", "子/", "新/"])}${pick(words)}-${Math.floor(random() * 1000)}${pick([".md", ".md", ".html"])}`;
      await fs.mkdir(path.dirname(path.join(at.root, file)), { recursive: true });
      await fs.writeFile(path.join(at.root, file), file.endsWith(".md") ? markdown() : await gallery());
      return [file];
    },
    async remove() {
      const file = pick(await files(".md"));
      if (!file) return null;
      await fs.rm(path.join(at.root, file));
      return [file];
    },
    async rename() {
      const file = pick(await files(""));
      const to = `${pick(["", "子/"])}改名-${Math.floor(random() * 1000)}${path.extname(file)}`;
      await fs.mkdir(path.dirname(path.join(at.root, to)), { recursive: true });
      await fs.rename(path.join(at.root, file), path.join(at.root, to));
      return [file, to];
    },
    // The same time on several files (a checkout's), whose order is then by their ids.
    async sameTime() {
      const some = (await files("")).slice(0, 4);
      const when = Math.floor(Date.now() / 1000) - Math.floor(random() * 20) * 86_400;
      for (const file of some) await fs.utimes(path.join(at.root, file), when, when);
      return some;
    },
    async tooLarge() {
      const file = pick(await files(".md"));
      if (!file) return null;
      await fs.writeFile(path.join(at.root, file), `# 大\n\n- [ ] 大的\n\n${"x".repeat(FOLDER_READ_LIMIT)}\n`);
      return [file];
    },
    async icon() {
      const doc = pick(at.runtime.store().list().filter((each) => each.format === "markdown" || each.format === "gallery-html"));
      if (!doc) return null;
      assert.equal((await at.post("/__gallery/workspace/icon", { slug: doc.id, icon: pick(["📌", "🗂️", null]) })).status, 200);
      return doc.format === "markdown" ? [] : [doc.path];
    },
    // A to-do checked from a card: by the ref the card holds.
    async check() {
      const item = pick(await ask("todos"));
      if (!item) return null;
      const { body } = await at.post("/__gallery/workspace/todo", { slug: item.slug, items: [{ ref: item.ref, done: !item.done }] });
      assert.ok(body.items?.[0]?.ok ?? body.ok, `a to-do checked by what the card was given: ${JSON.stringify([item, body])}`);
      return [];
    },
    // A document's page opened and typed in (its blocks' ids are kept beside it from then on).
    async type() {
      const doc = pick(at.runtime.store().list().filter((each) => each.format === "markdown"));
      if (!doc || (await fs.stat(path.join(at.root, doc.path)).catch(() => null))?.size > 100_000) return null;
      const open = await openPage(at, doc.id);
      const word = words.find((each) => { try { return Boolean(open.host(each)); } catch { return false; } });
      if (!word) return [];
      try { open.type(word, "啊"); } catch { return []; }
      await open.commit();
      return [doc.path];
    },
  };
  // Told by now, or (a busy machine) a moment later.
  const comes = async (news, kind) => {
    for (let left = 200; !news.has(kind) && !heard.has(kind); left--) {
      if (!left) return false;
      await pause(25);
    }
    return true;
  };
  let restarts = 0;
  let cachesKept = 0;
  for (let step = 0; step < steps; step++) {
    const name = pick(Object.keys(changes));
    const closed = step % 6 === 5; // the change made while Gallery is closed, which is started again after
    if (closed && !["icon", "check", "type"].includes(name)) {
      await at.close();
      await changes[name]();
      const cached = path.join(DATA, "cache", "facts", `${at.id.slice(3)}.jsonl`);
      const kept = await fs.readFile(cached, "utf8").catch(() => null);
      if (kept) cachesKept += 1;
      if (kept && random() < 0.25) await fs.writeFile(cached, pick([kept.slice(0, Math.floor(random() * kept.length)), kept.replace(/\d/, "x"), ""]));
      page = {};
      heard.clear();
      // Now and then the cards ask at once, before the folder is read again: answered by what the registry has, and told once it is read.
      const early = random() < 0.6 && (async (now) => {
        at = now;
        for (const card of Object.keys(OPTIONS)) if (random() < 0.6) page[card] = await ask(card);
      });
      await open({ root: at.root, id: at.id, ...(early ? { early } : {}) });
      if (early) await pause(260);
      restarts += 1;
    } else {
      const touched = await changes[name]();
      if (!touched) continue;
      // Another card asked between the change and its telling, or not; the change told, or only read (no news of it came).
      for (const card of Object.keys(OPTIONS)) if (random() < 0.25) page[card] ??= await ask(card);
      const known = await files("");
      if (touched.length && (random() < 0.8 || touched.some((file) => !known.includes(file)) || name === "rename" || name === "remove")) {
        await at.runtime.noticed([...touched, ...mayBeUnread]);
        mayBeUnread.clear();
      } else for (const file of touched) mayBeUnread.add(file);
      await pause(260);
    }
    const held = page;
    const news = new Set(heard);
    if (!mayBeUnread.size) {
      heard.clear();
      page = {};
    }
    // Now and then only some of the cards are on the page.
    const cards = Object.keys(OPTIONS).filter(() => random() < 0.7);
    const answers = await Promise.all(cards.map(ask));
    const right = await plainly();
    if (!mayBeUnread.size) for (const [card, data] of Object.entries(held)) {
      if (newsOf(card, data) !== newsOf(card, right[card]) && card !== "open") assert.ok(await comes(news, OPTIONS[card][0]), `step ${step} (${name}, seed ${seed}): ${card} changed and its page is told: ${[...news]}\n${newsOf(card, data)}\n${newsOf(card, right[card])}`);
    }
    for (const [index, card] of cards.entries()) {
      assert.deepEqual(answers[index], right[card], `step ${step} (${name}, seed ${seed}): ${card}`);
      page[card] ??= answers[index];
    }
  }
  assert.ok(restarts > 2 && cachesKept > 1);
  await at.close();
}
