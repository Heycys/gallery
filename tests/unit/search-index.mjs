import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { formatById, loadFormat } from "../../src/formats/registry.mjs";
import { createFolderIndex, endWorker } from "../../src/server/folder-index.mjs";
import { BASE_VERSION, hasIndex, openSearchBase } from "../../src/server/search-base.mjs";
import { sqlite } from "../../src/server/sqlite.mjs";
import { findIn, reportLines, tidyQuery } from "../../src/shared/search.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// 搜索文档 answered from the folder's database (0.5.4; docs/folders.md "Search"): SQLite only picks the documents that may hold the words,
// findIn reads each, so every answer is what reading every file with findIn gives. Here, through the index as the server uses it
// (folder-index.mjs, its worker, search-base.mjs):
//   1. thousands of random questions (Chinese of one, two and more characters, halves of English words, punctuation, quotes, emoji and
//      halves of them, rare 汉字, upper and lower case, characters whose lower case is longer, U+0000) of random files, as they are first
//      read, after some changed, went, came and were renamed, and as the next start finds them, each answer compared whole;
//   2. the process ended while it writes: the next one goes on from what was kept, and answers the same;
//   3. a database that is broken, of another version, or no database at all: made again; one that cannot be made: the names, and said;
//   4. the room lowered: which documents have their words kept, that a changed one throws no other out, what comes back and when;
//   5. a full disk: what is written stays, the rest by name, and said; written again once there is room; the next start on a disk nearly full;
//   6. more documents than an answer has: the best, in the folder's order, and said; a panel's question answered with what was found so
//      far, going on, its older one given up;
//   7. a worker that dies over a document: that one by its name alone, the others as ever;
//   8. the worker ended as nobody searches: the next search goes on from what was kept, only what was told meanwhile read;
// 1 and 3 once more with the database made without the index of words, as where SQLite has no FTS5 (Node 22's).
//   9. a long Markdown file read as the server's page of it, one too costly to read by its words as written, no question held by it;
//   10. a folder on a disk that does not answer, any of its files maybe changed (`unsure`): its question answered all the same with what was
//      read, and said (`unlooked`), no question of another folder held, two files of it asked for at once however many questions come; once the
//      disk answers, as it is.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-search-index-")));
const quiet = { warn() {}, info() {} };
const options = (doc) => ({ doc: doc.id, name: doc.path.split("/").pop(), lang: "zh-CN", dialect: {} });
const FORMATS = { md: "markdown", txt: "text", json: "json", csv: "csv", html: "web-html", log: "text", yaml: "yaml" };

// A seeded random (the same run every time; SEED another).
let state = Number(process.env.SEED ?? 20261223);
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const under = (n) => Math.floor(random() * n);
const pick = (list) => list[under(list.length)];

// A folder of files and the store of it the index reads (folder-store.mjs's, no more than the index asks).
function folder(name) {
  const root = path.join(temporary, name);
  const docs = new Map(); // path -> id
  let ids = 0;
  const at = (relative) => path.join(root, ...relative.split("/"));
  return {
    root, docs,
    store: { root, list: () => [...docs].map(([relative, id]) => ({ id, path: relative, format: FORMATS[relative.split(".").pop()] })) },
    async write(relative, text) {
      await fs.mkdir(path.dirname(at(relative)), { recursive: true });
      await fs.writeFile(at(relative), text);
      if (!docs.has(relative)) docs.set(relative, `f-${name}-${++ids}`); // (listed once it is there whole)
      return docs.get(relative);
    },
    async remove(relative) {
      docs.delete(relative);
      await fs.rm(at(relative));
    },
    async rename(from, to) {
      await fs.rename(at(from), at(to));
      docs.set(to, docs.get(from));
      docs.delete(from);
    },
    file: path.join(temporary, "cache", `${name}.db`),
    open(more = {}) {
      return createFolderIndex({ store: this.store, file: this.file, options, logger: quiet, ...more });
    },
  };
}
/** What reading every file gives: each document's title and lines, as its page shows them. */
async function readAll(at) {
  const read = [];
  for (const doc of at.store.list()) {
    const text = await fs.readFile(path.join(at.root, ...doc.path.split("/")), "utf8");
    const view = (await loadFormat(formatById(doc.format))).view(text, { ...options(doc), keep: false });
    const stem = doc.path.split("/").pop().replace(/\.[^.]*$/, "");
    read.push({ doc, stem, title: view.title?.text || stem, lines: reportLines(view.text) });
  }
  return read;
}
const expected = (read, words) => {
  const lower = words.toLowerCase();
  return read.map(({ doc, stem, title, lines }) => ({ doc, title, titled: title.toLowerCase().includes(lower) || stem.toLowerCase().includes(lower), ...findIn(lines, words) })).filter(({ titled, count }) => titled || count);
};
const whole = async (index, words, more = {}) => {
  const answer = await index.search(words, { wait: 60_000, ...more });
  assert.equal(answer.pending, 0, `everything read (${JSON.stringify(words)})`);
  return answer;
};
const names = (answer) => answer.results.map(({ doc }) => doc.path).sort();
const until = async (test, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (await test()) return true;
  return false;
};

// ---------- 1. random files and random words ----------
const WORDS = [
  ..."的一是不了人我在有他这中大来上国个到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事只作当想看文无开手十用主行方又如前所本见经头面公同三已老从动两长知民样现分将外但身些与高意进把法此实回二理美点月明其种声全工己话儿者向情部正名定女问力机给等几很业最间新什打便位因重被走电四第门相次东政海口使教西再平真听世气信北少关并内加化由却代军产入先山五太水万市眼体别处总才场师书比住员九笑性通目华报立马命张活难神数件安表原车白应路期叫死常提感金何更反合放做系计或司利受光王果亲界及今京务制解各任至清物台象记边共风战干接它许八特觉望直服毛林题建南度统色字请交爱让认算论百吃义科怎元社术结六功指思非流每青管夫连远资队跟带花快条院变联言权往展该领传近留红治决周保达办运武半候七必城父强步完革深区即求品士转量空甚众技轻程告江语英基派满式李息写呢识极令黄德收脸钱党倒未持取设始版双历越史商千片容研像找友孩站广改议形委早房音火际则首单据导影失拿网香似斯专石若兵弟谁校读志飞观争究包组造落视济喜离虽坏兴切照",
  "search", "index", "Gallery", "the", "Report", "2026-12-23", "x_y", "C++", "node:sqlite", "don't", "\"quoted\"", "a\"b", "100%", "tr*", "NEAR(", "AND", "OR", "-", "—", "……", "。", "，", "「", "」",
  "😀", "👨‍👩‍👧", "🇨🇳", "𠮷野家", "𠮷", "𪚥", "\u{10ffff}", "İstanbul", "Straße", "ΣΊΣΥΦΟΣ", "ﬀ", "Ǆ", "é", "e\u0301", "\ufffd", "ａＢ", "ไทย", "한국어", "ひらがな", "العربية",
];
const sentence = (most) => Array.from({ length: 1 + under(most) }, () => pick(WORDS) + (random() < 0.3 ? " " : "")).join("");
const escaped = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
function content(kind) {
  const lines = Array.from({ length: under(12) }, () => sentence(14));
  if (kind === "md") return `# ${sentence(4)}\n\n${lines.join("\n\n")}\n`;
  if (kind === "json") return JSON.stringify(Object.fromEntries(lines.map((line, n) => [`k${n}`, line])), null, random() < 0.5 ? 2 : 0);
  if (kind === "csv") return `甲,乙\n${lines.map((line) => `"${line.replace(/"/g, '""')}",${under(1000)}`).join("\n")}\n`;
  if (kind === "yaml") return `${lines.map((line, n) => `k${n}: ${JSON.stringify(line)}`).join("\n")}\n`;
  // (A page may write half a character, and characters SQLite keeps none of, by their numbers.)
  if (kind === "html") return `<!doctype html><title>${escaped(sentence(3))}</title><body>${lines.map((line) => `<p>${escaped(line)}${pick(["", "", "&#55357;", "&#56832;半", "&#0;零", "&#65534;", "&#65535;尾"])}</p>`).join("")}</body>`;
  return lines.map((line) => line + pick(["", "", "", "\0", "\0零", "\ufffe", "\uffff"])).join("\n");
}
const kinds = Object.keys(FORMATS);
const one = folder("random");
const name = () => `${pick(["", "", "子/", "子/孙/"])}${pick(["记录", "note", "Report", "数据", "𠮷", "a'b"])}-${under(1e6)}.${pick(kinds)}`;
for (let n = 0; n < 150; n++) await one.write(name(), content(pick(kinds)));
for (const kind of kinds) await one.write(`${kind}/其一.${kind}`, content(kind));

const flip = (text) => [...text].map((each) => (random() < 0.5 ? each.toUpperCase() : each.toLowerCase())).join("");
function question(read) {
  const { lines, title } = pick(read);
  const line = random() < 0.08 ? title : lines.length ? pick(lines) : title;
  const how = random();
  let words;
  if (how < 0.72) { // a piece of a line, cut anywhere, in the middle of an emoji too
    const length = pick([1, 1, 1, 2, 2, 2, 3, 3, 4, 5, 6, 8, 12, 20, 60]);
    const from = under(Math.max(1, line.length - length + 1));
    words = line.slice(from, from + length);
  } else if (how < 0.86) words = pick(WORDS) + (random() < 0.5 ? pick(WORDS) : "");
  else if (how < 0.94) words = Array.from({ length: 1 + under(3) }, () => pick([..."的一是abcxyz\"'*()-_%😀𠮷\u{10ffff}\ufffd\0\ud83d\ude00İß"])).join("");
  else words = line; // the whole line
  if (random() < 0.4) words = flip(words);
  return tidyQuery(words);
}
let asked = 0;
let held = 0;
async function compare(index, times, when) {
  const read = await readAll(one);
  await index.build();
  for (let n = 0; n < times; n++) {
    const words = question(read);
    if (!words) continue;
    const should = expected(read, words);
    const answer = await index.search(words);
    asked += 1;
    if (should.length) held += 1;
    try {
      assert.deepEqual(answer, { results: should, pending: 0 });
    } catch (error) {
      error.message = `${when}: ${JSON.stringify(words)}: ${error.message}`;
      throw error;
    }
  }
}
const PLAIN = { limits: { index: false } };
if (hasIndex()) {
  const index = createFolderIndex({ store: one.store, file: path.join(temporary, "cache", "random-plain.db"), options, logger: quiet, ...PLAIN });
  await compare(index, 300, "without the index");
  await index.close();
  const db = new (sqlite().DatabaseSync)(path.join(temporary, "cache", "random-plain.db"));
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name IN ('word', 'term')").get().n, 0);
  db.close();
}
{
  let index = one.open();
  await compare(index, 900, "as first read");
  // Some changed, some gone, some come, some renamed: told as the runtime tells (touch), the list as it is now.
  for (let round = 0; round < 4; round++) {
    for (let n = 0; n < 12; n++) {
      const relative = pick([...one.docs.keys()]);
      const id = one.docs.get(relative);
      const what = random();
      if (what < 0.5) await one.write(relative, content(relative.split(".").pop()));
      else if (what < 0.65) await one.remove(relative);
      else if (what < 0.8) await one.rename(relative, relative.replace(/([^/]*)$/, `改名${under(1e6)}-$1`));
      else await one.write(name(), content(pick(kinds)));
      index.touch(id);
      if (random() < 0.3) await index.search(pick(WORDS));
    }
    await compare(index, 250, `after changes ${round + 1}`);
  }
  // The next start: nothing read again, the same answers; then files changed while nothing ran.
  await index.close();
  index = one.open();
  await compare(index, 150, "the next start");
  assert.equal(index.reads, 0, "as it was: no file read again");
  await index.close();
  await one.write([...one.docs.keys()][3], content("txt").padEnd(3000, "又"));
  index = one.open();
  await compare(index, 150, "changed while nothing ran");
  assert.equal(index.reads, 1, "the one changed read again");
  await index.close();
  assert.ok(asked >= 2000, `asked ${asked}`);
  assert.ok(held > asked / 2, `most of them of words there are (${held} of ${asked})`);
}

// ---------- 2. the process ended while it writes ----------
{
  const two = folder("ended");
  for (let n = 0; n < 600; n++) await two.write(`t/${n}.txt`, `${sentence(200)} 第${n}篇 `.repeat(12));
  const script = path.join(temporary, "child.mjs");
  await fs.writeFile(script, `
    import { createFolderIndex } from ${JSON.stringify(new URL("../../src/server/folder-index.mjs", import.meta.url).href)};
    const docs = ${JSON.stringify(two.store.list())};
    const index = createFolderIndex({ store: { root: ${JSON.stringify(two.root)}, list: () => docs }, file: ${JSON.stringify(two.file)}, options: (doc) => ({ doc: doc.id, name: "x", lang: "zh-CN", dialect: {} }), logger: console });
    void index.build();
    setInterval(() => { const { read } = index.progress(); if (read > 0) process.stdout.write(read + "\\n"); }, 5);
  `);
  const read = await readAll(two);
  let kept = 0;
  for (const wait of [40, 120, 200, 260]) {
    const run = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((resolve) => run.stdout.once("data", resolve));
    await new Promise((resolve) => setTimeout(resolve, wait));
    run.kill("SIGKILL");
    await new Promise((resolve) => run.once("exit", resolve));
    const db = new (sqlite().DatabaseSync)(two.file);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok", "the file whole after the process was ended");
    kept = db.prepare("SELECT count(*) AS n FROM doc").get().n;
    db.close();
  }
  const index = two.open();
  for (const words of ["第7篇", "的", "search", "篇 "]) assert.deepEqual((await whole(index, words)).results.map(({ doc, count }) => [doc.path, count]).sort(), expected(read, words).map(({ doc, count }) => [doc.path, count]).sort((a, b) => b[1] - a[1]).slice(0, 200).sort(), words);
  assert.equal(index.reads, 600 - kept, "read on from what was kept");
  await index.close();
}

// ---------- 3. a database broken, of another version, not to be made ----------
for (const more of hasIndex() ? [{}, PLAIN] : [{}]) {
  const three = folder(`broken${more === PLAIN ? "-plain" : ""}`);
  await three.write("a.md", "# 甲\n\n草莓在这里。\n");
  await three.write("b.txt", "草莓和樱桃");
  const old = three.file.replace(/\.db$/, ".json");
  await fs.mkdir(path.dirname(three.file), { recursive: true });
  await fs.writeFile(old, JSON.stringify({ version: 3, docs: {} }));
  const good = async (why, reads = 2) => {
    const index = three.open(more);
    assert.deepEqual(names(await whole(index, "草莓")), ["a.md", "b.txt"], why);
    assert.equal(index.reads, reads, `${why}: files read`);
    await index.close();
  };
  await good("made");
  assert.equal(existsSync(old), false, "the JSON of before taken away");
  await good("kept", 0);
  await fs.writeFile(three.file, "no database at all, but a file of some length ".repeat(400));
  await good("not a database");
  // A page of it written over, its first left: found out as it is read, or as it is asked.
  const bytes = await fs.readFile(three.file);
  for (let page = 1; page * 8192 < bytes.length; page++) bytes.fill(0xa5, page * 8192, page * 8192 + 4000);
  await fs.writeFile(three.file, bytes);
  await good("written over");
  const db = new (sqlite().DatabaseSync)(three.file);
  db.exec(`PRAGMA user_version = ${BASE_VERSION + 1}`);
  db.close();
  await good("another version's");
  if (more === PLAIN) { // made by a Node without the index, opened by one with it, and back
    const index = three.open();
    assert.deepEqual([names(await whole(index, "草莓")), index.reads], [["a.md", "b.txt"], 2]);
    await index.close();
    await good("made with the index");
  }
  // Broken while it is open (a disk's fault): the words' index written over under it, the page SQLite holds given up.
  {
    const index = three.open(more);
    await whole(index, "草莓");
    const other = new (sqlite().DatabaseSync)(three.file);
    other.exec("PRAGMA writable_schema = ON; DELETE FROM body; PRAGMA writable_schema = OFF");
    other.close();
    const first = await index.search("草莓", { wait: 5000 });
    assert.ok(first.pending >= 0);
    assert.deepEqual(names(await whole(index, "草莓")), ["a.md", "b.txt"], "words gone from under it: made again");
    await index.close();
  }
  // Where the database should be, a folder with something in it: none can be made.
  const four = folder(`nowhere${more === PLAIN ? "-plain" : ""}`);
  await four.write("草莓.md", "# 甲\n\n正文里的樱桃。\n");
  await four.write("b.txt", "草莓");
  await fs.mkdir(path.join(four.file, "x"), { recursive: true });
  const said = [];
  const index = four.open({ logger: { warn: (text) => said.push(text) }, limits: { again: 0, ...more.limits } });
  const answer = await index.search("草莓", { wait: 5000 });
  assert.deepEqual([names(answer), answer.pending, answer.named], [["草莓.md"], 0, 2], "found by name, and said, and nothing waited for");
  assert.ok(said.length >= 1 && said.every((text) => /not written|broken/.test(text)), said.join("\n"));
  await fs.rm(four.file, { recursive: true });
  assert.deepEqual(names(await whole(index, "草莓")), ["b.txt", "草莓.md"], "once one can be made, all of it");
  await index.close();
}

// ---------- 4. the room ----------
{
  const five = folder("room");
  const text = (length, mark) => `${mark}${"字".repeat(length - 2)}`;
  await five.write("大.json", JSON.stringify(text(3000, "丙一")));
  await five.write("小.json", JSON.stringify(text(1000, "丙二")));
  await five.write("表.csv", `${text(2000, "乙一")}\n`);
  await five.write("文.md", `${text(4000, "甲一")}\n`);
  await five.write("长.md", `${text(5000, "甲二")}\n`);
  let index = five.open({ limits: { room: 13_000 } });
  const kept = async (words = ["甲一", "甲二", "乙一", "丙一", "丙二"]) => {
    const found = [];
    for (const each of words) if ((await whole(index, each)).results.length) found.push(each);
    return found;
  };
  assert.deepEqual(await kept(), ["甲一", "甲二", "乙一", "丙二"], "documents, then tables, then the smaller of what machines write");
  const out = await whole(index, "大");
  assert.deepEqual([names(out), out.room], [["大.json"], 1], "the one left out found by its name, and said");
  assert.equal((await whole(index, "丙二")).room, 1);
  // One that is in changes: it stays, no other leaves, none comes.
  const reads = index.reads;
  index.touch(await five.write("小.json", JSON.stringify(text(1300, "丙二"))));
  assert.deepEqual(await kept(), ["甲一", "甲二", "乙一", "丙二"], "one grew a little past the room: as before");
  assert.equal(index.reads, reads + 1);
  index.touch(await five.write("小.json", JSON.stringify(text(900, "丙二"))));
  assert.deepEqual(await kept(), ["甲一", "甲二", "乙一", "丙二"], "one shrank a little: the one left out stays out");
  // The next start: the same ones, nothing read.
  await index.close();
  index = five.open({ limits: { room: 13_000 } });
  assert.deepEqual(await kept(), ["甲一", "甲二", "乙一", "丙二"], "the next start: the same");
  assert.equal(index.reads, 0);
  // A new document of a better kind: the worst leave for it, and do not come back for it.
  index.touch(await five.write("新.md", `${text(1500, "甲三")}\n`));
  assert.deepEqual(await kept(["甲一", "甲二", "甲三", "乙一", "丙一", "丙二"]), ["甲一", "甲二", "甲三", "乙一"], "a new Markdown file: the JSON leaves");
  assert.equal((await whole(index, "甲三")).room, 2);
  // Room given back: those left out come again.
  await five.remove("长.md");
  assert.deepEqual(await kept(["甲一", "甲二", "甲三", "乙一", "丙一", "丙二"]), ["甲一", "甲三", "乙一", "丙一", "丙二"], "a large one gone: they come back");
  assert.equal((await whole(index, "甲三")).room, undefined);
  await index.close();
}

// ---------- 5. a full disk ----------
{
  const six = folder("full");
  for (let n = 0; n < 60; n++) await six.write(`${n}.txt`, Array.from({ length: 4000 }, () => String.fromCodePoint(0x4e00 + under(20000))).join("") + `草莓${n}`);
  const pages = 60; // of 8 KB
  let index = six.open({ limits: { pages, again: 400 } });
  const answer = await index.search("草莓", { wait: 20_000 });
  assert.equal(answer.pending, 0, "nothing waited for");
  assert.ok(answer.named > 0 && answer.named < 61, `the rest by name, and said (${answer.named})`);
  assert.equal(answer.results.length, 60 - answer.named, "those written found by their words");
  assert.deepEqual(names(await index.search("59")), ["59.txt"], "any found by its name");
  await index.close();
  index = six.open();
  assert.equal((await whole(index, "草莓")).results.length, 60, "with room again: all of them");
  await index.close();
  // The next start on a disk nearly full: what was kept is asked, one come since found by its name.
  await six.write("樱桃.txt", "草莓");
  index = six.open({ limits: { free: 1e18 } });
  const kept = await index.search("草莓", { wait: 5000 });
  assert.deepEqual([kept.results.length, kept.pending, kept.named], [60, 0, 1], "nothing more written, all that was is found");
  assert.deepEqual(names(await index.search("樱桃")), ["樱桃.txt"]);
  await index.close();
}

// ---------- 6. more than an answer has; a panel's questions ----------
{
  const seven = folder("many");
  for (let n = 0; n < 420; n++) await seven.write(`d${n % 7}/${n}${n % 50 === 0 ? "草莓" : ""}.txt`, `草莓 ${"草莓 ".repeat(n % 13)}${"的".repeat(300)}`);
  const read = await readAll(seven);
  const index = seven.open();
  const rank = (a, b) => Number(b.titled) - Number(a.titled) || b.count - a.count;
  const all = expected(read, "草莓");
  const best = [...all].sort(rank).slice(0, 200);
  const answer = await whole(index, "草莓");
  assert.equal(answer.more, true, "more there are, and said");
  assert.deepEqual(answer.results, all.filter((each) => best.includes(each)), "the best 200 by title and by how often, in the folder's order");
  // A panel's, given no time: what was found so far, then, asked again, all of it.
  const slow = seven.open({ file: seven.file.replace(".db", "-2.db"), limits: { look: 0 } });
  await slow.build();
  let looked = await slow.search("草莓", { asker: "p1" });
  assert.equal(looked.looking, true, "still looking, and said");
  assert.ok(looked.results.length >= 9, "those whose name has the words are there at once");
  assert.equal(await until(async () => {
    looked = await slow.search("草莓", { asker: "p1" });
    return !looked.looking;
  }), true, "asked again: it went on");
  assert.deepEqual(looked, answer, "in the end the same answer");
  // Two questions of one panel: the older is given up. Another panel's, and one of nobody's, are answered.
  const [older, newer, other, nobody] = await Promise.all([index.search("的的", { asker: "p1" }), index.search("419", { asker: "p1" }), index.search("418", { asker: "p2" }), index.search("417")]);
  assert.deepEqual([older.results.length <= 200, names(newer), names(other), names(nobody)], [true, ["d6/419.txt"], ["d5/418.txt"], ["d4/417.txt"]]);
  // New files while it is asked again and again: found.
  index.touch(await seven.write("new.txt", "草莓".repeat(500)));
  assert.equal(await until(async () => (await index.search("草莓", { asker: "p3" })).results.some(({ doc }) => doc.path === "new.txt")), true);
  await Promise.all([index.close(), slow.close()]);
}

// ---------- 7. a worker that dies over a document ----------
{
  const eight = folder("heavy");
  await eight.write("a.md", "草莓\n");
  await eight.write("重.md", "樱桃草莓\n");
  // (33,000 page blocks in 1.8 MB: a page whose tree does not fit in the small heap given here.)
  await eight.write("满.html", `<main><p>草莓</p>${`<p><a class="doc-link-mention" href="b.html">1</a></p>`.repeat(33_000)}</main>`);
  await eight.write("z.csv", "草莓,1\n");
  await endWorker();
  process.env.GALLERY_SEARCH_HEAP = "48";
  const said = [];
  const index = eight.open({ logger: { warn: (text) => said.push(text) } });
  let answer = await whole(index, "草莓");
  assert.deepEqual([names(answer), said.length], [["a.md", "z.csv", "重.md"], 1], `the others found: ${said.join("\n")}`);
  assert.match(said[0], /worker ended .*满\.html/, "which one, said in the log");
  assert.deepEqual(names(await whole(index, "满")), ["满.html"], "it by its name");
  await index.close();
  delete process.env.GALLERY_SEARCH_HEAP;
  await endWorker();
}

// ---------- 8. nobody searching for a while: the worker ended, its memory given back; the next search goes on ----------
{
  const nine = folder("idle");
  for (let n = 0; n < 30; n++) await nine.write(`${n}.md`, `草莓${n}\n`);
  const index = nine.open();
  assert.equal((await whole(index, "草莓")).results.length, 30);
  await endWorker();
  // Told of meanwhile: one changed, one come, one gone.
  index.touch(await nine.write("3.md", "樱桃\n"));
  await nine.write("new.md", "樱桃 新\n");
  await nine.remove("4.md");
  const reads = index.reads;
  assert.deepEqual(names(await whole(index, "樱桃")), ["3.md", "new.md"]);
  assert.equal((await whole(index, "草莓")).results.length, 28);
  assert.equal(index.reads, reads + 2, "only those told of read");
  await index.close();
}

// ---------- 9. a long Markdown file, and one that takes the reader too long ----------
{
  const ten = folder("long");
  await ten.write("a.md", "草莓\n");
  // (25,000 items: a page the server still makes, past what the worker's own heap would let one be.)
  await ten.write("长.md", `# 很长的单子\n\n${"- **粗**草莓\n".repeat(25_000)}`);
  let index = ten.open();
  const answer = await whole(index, "粗草莓");
  assert.deepEqual(answer.results, expected(await readAll(ten), "粗草莓"), "a long file read as its page shows it");
  assert.deepEqual(answer.results.map(({ title, count }) => [title, count]), [["很长的单子", 25_000]]);
  await index.close();
  // Emphasis nested twelve thousand deep: past any limit. Its words as they are written; the others asked meanwhile, none held by it.
  await ten.write("深.md", `樱桃 ${"*a **b ".repeat(6000)}${"c** d* ".repeat(6000)}\n`);
  process.env.GALLERY_MARKDOWN_LIMIT = "2500";
  index = ten.open();
  const building = index.build();
  let slowest = 0;
  let during = 0;
  for (let done = false; !done; await new Promise((resolve) => setTimeout(resolve, 20))) {
    const began = performance.now();
    const asked = await index.search("草莓", { asker: "p" });
    slowest = Math.max(slowest, performance.now() - began);
    if (asked.pending) during += 1;
    done = !asked.pending;
  }
  await building;
  assert.ok(during > 3 && slowest < 1500, `asked ${during} times while it was read, the slowest ${Math.round(slowest)} ms`);
  assert.deepEqual(names(await whole(index, "樱桃")), ["深.md"], "found by its words as they are written");
  await index.close();
  delete process.env.GALLERY_MARKDOWN_LIMIT;
}

// ---------- 10. a disk that does not answer ----------
{
  await endWorker(); // (the next worker loads the fixture)
  const preload = ["--import", new URL("../fixtures/held-stat.mjs", import.meta.url).href];
  process.execArgv.push(...preload);
  const [away, here] = [folder("away"), folder("here")];
  for (let n = 0; n < 30; n++) await away.write(`${n}.txt`, `草莓 樱桃 ${n}`);
  await here.write("a.txt", "草莓 樱桃");
  const [far, near] = [away.open({ limits: { check: 1500 } }), here.open()];
  const soon = (question, why) => Promise.race([question, new Promise((resolve, reject) => setTimeout(() => reject(new Error(`not answered: ${why}`)), 20_000).unref())]);
  try {
    assert.equal((await whole(far, "草莓", { unsure: true })).results.length, 30);
    assert.equal((await whole(near, "草莓", { unsure: true })).results.length, 1);
    await away.write("0.txt", "只有荔枝了");
    process.env.HELD_STAT = away.root;
    let over = false;
    const asked = far.search("草莓", { unsure: true, asker: "p" }).finally(() => { over = true; });
    const other = await soon(near.search("草莓", { unsure: true, asker: "p" }), "another folder's");
    assert.deepEqual([names(other), other.unlooked, over], [["a.txt"], undefined, false], "another folder's answered first");
    let answer = await soon(asked, "the folder's own");
    assert.deepEqual([answer.results.length, answer.unlooked], [30, 30], "as they were read, and said");
    // Many questions, a panel's older ones given up, and one of nobody's: no more files asked for at once.
    const many = ["樱桃", "草", "莓", "樱", "桃", "草莓"].map((words) => far.search(words, { unsure: true, asker: "p" }));
    assert.equal((await soon(Promise.all([...many, far.search("草莓 樱桃", { unsure: true })]), "many")).at(-1).unlooked, 30);
    assert.equal(process.env.HELD_STAT_ASKED, "2", "files of it asked for at once");
    // The disk answers again: the one changed is out, then found by what it holds now.
    delete process.env.HELD_STAT;
    assert.equal(await until(async () => {
      answer = await far.search("草莓", { unsure: true, asker: "p", wait: 400 });
      return !answer.unlooked && !answer.pending;
    }), true, "every file looked at, and said no more");
    assert.deepEqual([answer.results.length, names(await whole(far, "荔枝", { unsure: true }))], [29, ["0.txt"]]);
    // Let go of while its files are waited for.
    process.env.HELD_STAT = away.root;
    const last = far.search("草莓", { unsure: true });
    await new Promise((resolve) => setTimeout(resolve, 30));
    await soon(far.close(), "closed");
    await soon(last, "closed meanwhile");
    assert.equal((await soon(near.search("草莓", { unsure: true }), "after")).results.length, 1);
  } finally {
    delete process.env.HELD_STAT;
    await Promise.all([far.close(), near.close()]);
    await endWorker();
    process.execArgv.splice(-preload.length);
  }
}

// ---------- the database apart: a document's words written again, one of no id ----------
{
  const base = openSearchBase(path.join(temporary, "cache", "apart.db"));
  const doc = { path: "a.txt", id: null, format: "text", size: 3, mtime: 1, title: "a", chips: false };
  let known = base.put(doc, ["甲乙丙丁", "x"]);
  assert.deepEqual(base.holding("乙丙"), [known.row]);
  assert.deepEqual(base.put({ ...doc, mtime: 2 }, ["甲乙丙丁", "x"], known), known, "the same words: the same row");
  known = base.put(doc, ["戊己庚"], known);
  const gone = hasIndex() ? [] : [known.row]; // (no index: any document may hold them, findIn says)
  assert.deepEqual([base.holding("乙丙"), base.holding("戊"), base.holding("己庚"), base.holding("庚")], [gone, [known.row], [known.row], [known.row]], "other words: the ones before gone");
  assert.equal(base.find(known.row, "乙丙").count, 0);
  assert.deepEqual(base.holding("戊", { after: known.row }), [], "none written since");
  assert.deepEqual([...base.docs()].map(({ path: relative, id }) => [relative, id]), [["a.txt", null]], "known by its path, no id");
  base.close();
}

console.log(`Checked the search's index: ${asked} random questions (${held} of words there are) answered as reading every file answers them, as first read, after changes and at the next start; the process ended while it writes; a database broken, of another version, not to be made; the room and what stays in it; a full disk; more documents than an answer has and a panel's questions; a worker that dies over a document; one ended as nobody searches; a long Markdown file, and one too costly to read; a disk that does not answer.`);
