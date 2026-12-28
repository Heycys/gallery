import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { linkedFolder, oneByOne, wouldWrite } from "../linked-folder.mjs";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { endMentions } from "../../src/server/mention-index.mjs";
import { marksOf, marksSay, mentionsOf } from "../../src/server/mentions.mjs";
import { sqlite } from "../../src/server/sqlite.mjs";

// Which notes are read for a rename, a move, a delete (docs/folders.md "Which notes are read"): the few whose text may name what moves,
// not the whole folder. Counted by reads, never by time. And that no link is missed by it: what is kept of a text never says no where its text
// says yes (every way of writing a name), and on made-up folders the plan of each of many moves, files changed from outside just before, is
// the plan of reading every note one after another (../linked-folder.mjs oneByOne); so with a database damaged anywhere.

const temporary = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-mentions-")));
const quiet = { warn() {}, info() {}, log() {}, error() {} };
const files = sharedFileRegistry();
const lifecycle = createDocumentLifecycle({ files, states: createDocumentStates(), logger: quiet });
const databases = path.join(process.env.GALLERY_DATA_DIR, "cache", "mentions");
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SETTLED = 3200; // a file written less than three seconds ago is read again each time (its next write might bear the same time)
let state = 20261225;
const random = (below) => {
  state = (Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
  return ((state ^ (state >>> 13)) >>> 0) % below;
};
const any = (list) => list[random(list.length)];
const runtimes = new Set();
let made = 0;
async function opened(root, { id = newFolderId(), from = 0 } = {}) {
  const runtime = createFolderRuntime({ id: `fp-${id}`, root, state: path.join(temporary, `s${id}`), watch: false, logger: quiet, lifecycle, mentionsFrom: from });
  await runtime.ready;
  runtimes.add(runtime);
  return { id, runtime };
}
const closed = async (runtime) => {
  runtimes.delete(runtime);
  await runtime.close();
};
/** The folder as the lifecycle works on it, each text it reads counted (`read()`: how many since the last time, and how many the worker did). */
function counting(runtime) {
  let texts = 0;
  let worker = runtime.mentions?.reads ?? 0;
  const side = runtime.side();
  const read = () => {
    const said = { server: texts, worker: (runtime.mentions?.reads ?? 0) - worker };
    texts = 0;
    worker += said.worker;
    return said;
  };
  return { side: { ...side, textOf: (...args) => { texts++; return side.textOf(...args); } }, read };
}

// ---------- every way a name is written ----------
const bytes = (value) => [...Buffer.from(value)].map((byte) => `%${byte.toString(16).padStart(2, "0")}`).join("");
const spelled = [
  (name) => name,
  (name) => encodeURI(name),
  (name) => encodeURIComponent(name),
  (name) => encodeURI(name).toLowerCase(),
  (name) => bytes(name),
  (name) => bytes(name).toUpperCase(),
  (name) => name.replaceAll(" ", "%20"),
  (name) => [...name].map((each) => (random(2) ? each : encodeURIComponent(each))).join(""),
  (name) => name.normalize("NFD"),
  (name) => name.normalize("NFC"),
  (name) => encodeURI(name.normalize("NFD")),
  (name) => name.toUpperCase(),
  (name) => name.toLowerCase(),
  (name) => name.replace(/[!-/:-@[-`{-~]/g, "\\$&"),
  (name) => bytes(name).replaceAll("%", "\\%"),
  (name) => name.replaceAll("&", "&amp;").replaceAll('"', "&quot;"),
  (name) => [...name].map((each) => `&#${each.codePointAt(0)};`).join(""),
  (name) => [...name].map((each) => `&#x${each.codePointAt(0).toString(16)};`).join(""),
  (name) => [...bytes(name)].map((each) => (each === "%" ? "&#37;" : each)).join(""),
];
const names = ["a", "甲", "é", "x1", "二月", "周报", "a note", "plan b", "会议 纪要", "README", "50% 完成", "甲&乙", "x_y", "Ünïcode Café", "İstanbul", "STRAßE", "ΟΔΟΣ", "𠮷野家", "👩‍💻 笔记", "[草稿] (1)", "it's \"it\"", "a+b=c", "%41", "%E5%91", "\\back", "100%", "ﬁne", "각"];
{
  const plain = ["第一段说的是别的。", "A sentence of other words, 12 of them.", "代码 `x` 和 [别处](别处.md)。", "%zz %e5 \\ &amp; &#0; &#x110000;", ""];
  let yes = 0;
  let no = 0;
  const check = (text, html) => {
    const marks = marksOf(text, { html });
    for (const name of names) {
      const really = mentionsOf([name])(text, { html });
      const said = marksSay([name])(marks);
      if (really) assert.ok(said, `${JSON.stringify(name)} in ${JSON.stringify(text)} (${html ? "HTML" : "Markdown"})`);
      if (really) yes++;
      else if (!said) no++;
      assert.equal(marksSay(["没有的名字", name])(marks) || !said, true, "one of several names is enough");
    }
  };
  for (const html of [false, true]) {
    for (const name of names) for (const spell of spelled) {
      check(spell(name), html);
      check(`${any(plain)}${any(["", " ", "[x](", "[["])}${any(["", "../", "目录/"])}${spell(name)}${any(["", ".md", ".md)", "]]", "#h"])}${any(plain)}`, html);
    }
    // long texts: a field of many sizes
    for (let round = 0; round < 60; round++) check(Array.from({ length: 1 << random(11) }, () => any([...plain, ...names, "·"])).join(any(["", " ", "\n"])) + any(spelled)(any(names)), html);
  }
  // A Markdown file's piece of HTML: its address as a browser reads it, a name with a character reference, an escape, both.
  for (const address of ["R&amp;D/图.png", "R&#38;D/图.png", "R%26D/图.png", "R&#37;26D\\图.png"]) {
    const text = `# 甲\n\n<img src="${address}" width="200"> 乙 \\* 丙\n`;
    assert.ok(mentionsOf(["R&D"])(text) && marksSay(["R&D"])(marksOf(text)), address);
  }
  assert.ok(yes > 5000 && no > 5000, `names there ${yes}, names said not to be there ${no}`);
  assert.equal(marksSay([])(marksOf("text")), false, "no name asked about");
  assert.equal(marksSay(["a"])(new Uint8Array(0)), false, "no text");
}

let compared = 0;
let entries = 0;
/** The plan of `moves` now, and as reading every note gives it. */
async function same(side, moves, own, what) {
  const plan = await wouldWrite(side, await lifecycle.relinkPlan(side, moves, { own }));
  assert.deepEqual(plan, await oneByOne(side, moves, { own }), what);
  compared++;
  entries += plan.length;
  return plan;
}

try {
  // ---------- the few that name it are read, not the folder ----------
  {
    const root = path.join(temporary, `f${++made}`);
    fs.mkdirSync(path.join(root, "项目"), { recursive: true });
    const NOTES = 400;
    for (let n = 0; n < NOTES; n++) fs.writeFileSync(path.join(root, n % 5 ? `笔记 ${n}.md` : `项目/笔记 ${n}.md`), `# 第 ${n} 篇\n\n一段别的话，见 [上一篇](笔记%20${n + 1000}.md)。\n`);
    fs.writeFileSync(path.join(root, "目标 甲.md"), "# 目标\n");
    fs.writeFileSync(path.join(root, "一.md"), "见 [甲](目标%20甲.md)。\n");
    fs.writeFileSync(path.join(root, "项目", "二.md"), "见 [[目标 甲]] 和 [甲](../%E7%9B%AE%E6%A0%87%20%E7%94%B2.md)。\n");
    fs.writeFileSync(path.join(root, "三.md"), "只说到目标 甲，没有链接。\n");
    fs.writeFileSync(path.join(root, "宽字.md"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("见 [三](笔记%203.md)。\n", "utf16le")]));
    await later(SETTLED);
    const { id, runtime } = await opened(root, { from: undefined }); // (from as many documents as in the application)
    const { side, read } = counting(runtime);
    const target = side.store.list().find((doc) => doc.path === "目标 甲.md");
    const total = side.store.list().length;
    const asked = await lifecycle.rename(side, { fileId: target.id, name: "目标 乙.md" });
    assert.equal(asked.ask, true);
    assert.equal(asked.count, 2);
    const first = read();
    assert.ok(first.server <= 6, `the server reads the few that name it: ${first.server} of ${total}`);
    assert.ok(first.worker >= NOTES, `each is read once, off the server's thread: ${first.worker}`);
    const done = await lifecycle.rename(side, { fileId: target.id, name: "目标 乙.md", links: "update" });
    assert.equal(done.updated, 2);
    const second = read();
    assert.ok(second.server <= 12 && second.worker <= 12, `the rename itself: ${JSON.stringify(second)}`);
    assert.equal(fs.readFileSync(path.join(root, "一.md"), "utf8"), "见 [甲](目标%20乙.md)。\n");
    // the references a delete would leave, a folder's rename, several at once: the same
    const back = await lifecycle.referencesOf(side, [target.id], "目标 乙.md");
    assert.equal(back.links, 2);
    const deleted = read();
    assert.ok(deleted.server <= 8 && deleted.worker <= 8, `a delete's count: ${JSON.stringify(deleted)}`);
    const folder = await lifecycle.rename(side, { dir: "项目", name: "工程" });
    assert.equal(folder.ok, true);
    const dir = read();
    // (Its own notes' links from inside are looked at in any case: what moves is read.)
    assert.ok(dir.server <= NOTES / 5 + 30 && dir.worker <= NOTES / 5 + 30, `a folder's: ${JSON.stringify(dir)}`);
    await closed(runtime);
    // the next start: what is kept is asked, no text read again but those not kept yet
    await endMentions();
    const again = await opened(root, { id, from: undefined });
    const counted = counting(again.runtime);
    const [some, other] = ["笔记 1.md", "笔记 2.md"].map((name) => counted.side.store.list().find((doc) => doc.path === name));
    await lifecycle.relinkPlan(counted.side, [some, other].map((doc) => ({ from: doc.path, to: `归档 ${doc.path}` })), {});
    const kept = counted.read();
    // ("笔记 1" is in many a note: the ones that name it are read, none of the others.)
    const naming = fs.readdirSync(root, { recursive: true }).filter((name) => /\.md$/.test(name)).filter((name) => mentionsOf(["笔记 1", "笔记 2"])(fs.readFileSync(path.join(root, name), "utf8"))).length;
    assert.equal(kept.server, naming + 1, `the ones that name it, and the one of no UTF-8, of which nothing is kept: ${JSON.stringify(kept)}`);
    const renamed = await lifecycle.rename(counted.side, { fileId: counted.side.store.list().find((doc) => doc.path === "笔记 3.md").id, name: "笔记 三.md", links: "update" });
    assert.deepEqual([renamed.updated, renamed.missed, renamed.partial], [0, ["宽字.md"], undefined], "that one, whose link Gallery does not write, is named");
    // a folder of few documents has none of it: read as it always was
    await closed(again.runtime);
    const small = await opened(root, { id, from: 10_000 });
    const all = counting(small.runtime);
    await lifecycle.relinkPlan(all.side, [{ from: some.path, to: "归档 1.md" }], {});
    assert.deepEqual(all.read(), { server: total, worker: 0 });
    await closed(small.runtime);
  }

  // ---------- many moves, files changed from outside just before: the plan of reading every note ----------
  for (const [seed, vault] of [[11, false], [12, true]]) {
    const root = path.join(temporary, `f${++made}`);
    await linkedFolder(root, { seed, vault, notes: 90 });
    const odd = names.filter((name) => !/[\\/:*?"<>|]/.test(name));
    for (const name of odd) fs.writeFileSync(path.join(root, any(["", "项目", "笔记/深"]), `${name}.md`), `# ${name}\n`);
    const spell = (to) => {
      const stem = nameOf(to).replace(/\.md$/, "");
      const at = `${any(["", "", "./", "../", "项目/", "笔记/深/"])}${stem}`;
      return any([
        () => `见 [它](${any(spelled)(at).replaceAll(" ", "%20")}.md)。`,
        () => `见 [它](<${any(spelled)(at)}.md>)。`,
        () => `见 [[${any(spelled)(stem)}]]，![[${stem}#节|别名]]。`,
        () => `[r]: ${any(spelled)(at).replaceAll(" ", "%20")}.md`,
        () => `<a href="${any(spelled)(at)}.md">它</a>`,
        () => `只说到 ${stem}。`,
      ])();
    };
    const page = (body) => any([
      () => `---\nup: "[[${body.stem}]]"\n---\n\n${body.text}\n`,
      () => `# 改过\n\n${body.text}\n`,
      () => `\uFEFF${body.text}\r\n`,
    ])();
    const { runtime } = await opened(root);
    const side = runtime.side();
    await later(SETTLED);
    let reads = runtime.mentions.reads;
    let vouched = 0;
    for (let round = 0; round < 80; round++) {
      const docs = side.store.list();
      const moving = any(docs);
      const notes = docs.filter((doc) => doc.format === "markdown" && doc.id !== moving.id && doc.path !== "太大.md");
      // What another program does just before: a link written into a note, a text of the same length with its time put back, one that is no text, a
      // page's, a note gone, a new one.
      for (let times = random(3); times > 0; times--) {
        const doc = any(notes);
        const file = path.join(root, doc.path);
        if (!fs.existsSync(file)) continue;
        const text = page({ stem: nameOf(moving.path).replace(/\.md$/, ""), text: spell(moving.path) });
        await any([
          () => fs.writeFileSync(file, text),
          () => fs.appendFileSync(file, `\n${spell(moving.path)}\n`),
          () => {
            const was = fs.statSync(file);
            const now = Buffer.alloc(was.size, " ");
            Buffer.from(text).copy(now, 0, 0, Math.min(now.length, Buffer.byteLength(text)));
            fs.writeFileSync(file, now);
            fs.utimesSync(file, was.atime, was.mtime);
          },
          () => fs.writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text)])),
          () => {
            const beside = `${file}.tmp`; // (written beside and put in its place, as many editors save)
            fs.writeFileSync(beside, text);
            fs.renameSync(beside, file);
          },
          async () => {
            const fresh = `${any(["", "项目/", "笔记/"])}新 ${round} ${times}.md`;
            fs.writeFileSync(path.join(root, fresh), text);
            await runtime.noticed([fresh]);
          },
          async () => {
            fs.rmSync(file);
            if (random(2)) await runtime.noticed([doc.path]);
          },
        ])();
      }
      const kind = random(6);
      const own = new Set([moving.id]);
      const what = `seed ${seed}, round ${round}: ${moving.path}`;
      if (kind === 0) await same(side, [{ from: moving.path, to: `${moving.path}\u0000gone` }], null, what);
      else if (kind === 1) await same(side, [{ from: moving.path, to: `笔记/深/再深/${nameOf(moving.path)}` }], own, what);
      else if (kind === 2) {
        const dir = any(["项目", "笔记", "笔记/深"]);
        await same(side, [{ from: dir, to: `${dir} 新` }], new Set(docs.filter((doc) => doc.path.startsWith(`${dir}/`)).map((doc) => doc.id)), `${what}: ${dir}`);
      } else if (kind === 3) {
        const several = [...new Set([moving, any(docs), any(docs)])];
        await same(side, several.map((doc) => ({ from: doc.path, to: `归档/${nameOf(doc.path)}` })), new Set(several.map((doc) => doc.id)), what);
      } else await same(side, [{ from: moving.path, to: moving.path.replace(/([^/]+)(\.\w+)$/, `${any(["改了", "é ", "x"])}$1$2`) }], own, what);
      // now and then one is made: the files, their paths and what they say are then others
      if (random(6) === 0 && fs.existsSync(path.join(root, moving.path))) {
        const done = await lifecycle.rename(side, { fileId: moving.id, name: `${any(names.filter((name) => !/[\\/:*?"<>|]/.test(name)))} ${round}${path.extname(moving.path)}`, links: "update" });
        assert.equal(done.ok, true, `${what}: ${JSON.stringify(done)}`);
      }
      if (round % 30 === 29) await later(SETTLED);
      if (random(25) === 0) await endMentions();
      vouched += docs.length - (runtime.mentions.reads - reads);
      reads = runtime.mentions.reads;
    }
    assert.ok(vouched > 1500, `known without being read: ${vouched}`);
    await closed(runtime);
  }
  assert.ok(entries > 200, `links were found: ${entries}`);

  // ---------- what is kept is damaged, of another version, or not there ----------
  {
    const root = path.join(temporary, `f${++made}`);
    fs.mkdirSync(root);
    for (let n = 0; n < 60; n++) fs.writeFileSync(path.join(root, `n${n}.md`), n % 6 ? `别的话 ${n}\n` : `见 [它](%E7%9B%AE%E6%A0%87.md)，第 ${n} 篇。\n`);
    fs.writeFileSync(path.join(root, "目标.md"), "# 目标\n");
    const LINK = "见 [它](%E7%9B%AE%E6%A0%87.md)。\n";
    const whole = new Date(1_760_000_000_000); // a time every program can put back to the very same
    fs.writeFileSync(path.join(root, "同.md"), `${"x".repeat(Buffer.byteLength(LINK) - 1)}\n`);
    fs.utimesSync(path.join(root, "同.md"), whole, whole);
    await later(SETTLED);
    const { id, runtime } = await opened(root);
    const { side, read } = counting(runtime);
    const file = path.join(databases, `${id}.db`);
    const ask = (what) => same(side, [{ from: "目标.md", to: "改了.md" }], null, what);
    assert.equal((await ask("made")).length, 10);
    read();
    assert.equal((await ask("kept")).length, 10);
    assert.equal(read().worker, 11, "the ten that link to it and itself, no other");
    // A link written in, the file's length and its time as they were (the time of its last change of any kind tells it).
    const was = fs.statSync(path.join(root, "同.md"), { bigint: true });
    fs.writeFileSync(path.join(root, "同.md"), LINK);
    fs.utimesSync(path.join(root, "同.md"), whole, whole);
    const is = fs.statSync(path.join(root, "同.md"), { bigint: true });
    assert.deepEqual([is.size, is.mtimeNs, is.ino], [was.size, was.mtimeNs, was.ino]);
    assert.equal((await ask("same size, same time")).length, 11);
    fs.rmSync(path.join(root, "同.md"));
    await runtime.noticed(["同.md"]);
    const sound = fs.readFileSync(file);
    const spoil = {
      "no file": () => fs.rmSync(file),
      "an empty one": () => fs.writeFileSync(file, ""),
      "no database": () => fs.writeFileSync(file, "not a database, whatever its name says".repeat(200)),
      "cut short": () => fs.writeFileSync(file, sound.subarray(0, sound.length >> 1)),
      "a folder in its place": () => { fs.rmSync(file); fs.mkdirSync(file); },
      "its rows' marks emptied": () => {
        const db = new (sqlite().DatabaseSync)(file);
        db.exec("UPDATE mark SET marks = zeroblob(length(marks))");
        db.close();
      },
      "another file's row": () => {
        const db = new (sqlite().DatabaseSync)(file);
        db.exec("UPDATE mark SET marks = (SELECT marks FROM mark WHERE path = 'n1.md'), stamp = (SELECT stamp FROM mark AS own WHERE own.path = mark.path)");
        db.close();
      },
      "of another version": () => {
        const db = new (sqlite().DatabaseSync)(file);
        db.exec("PRAGMA user_version = 99; UPDATE mark SET marks = zeroblob(8)");
        db.close();
      },
      ...Object.fromEntries(Array.from({ length: 24 }, (_, n) => [`bytes changed, ${n}`, () => {
        const spoiled = Buffer.from(sound);
        for (let at = random(spoiled.length), left = 1 + random(400); left > 0 && at < spoiled.length; left--, at++) spoiled[at] = random(256);
        fs.writeFileSync(file, spoiled);
      }])),
    };
    for (const [what, how] of Object.entries(spoil)) {
      await endMentions(); // (nothing of it in memory)
      for (const beside of ["", "-wal", "-shm"]) fs.rmSync(file + beside, { force: true, recursive: true });
      fs.writeFileSync(file, sound);
      how();
      assert.equal((await ask(what)).length, 10, what);
      assert.equal((await ask(`${what}, again`)).length, 10, what);
    }
    fs.rmSync(file, { recursive: true, force: true });
    await closed(runtime);
    await endMentions();
    // Closed, the folder's database is let go (Windows would hold it), and a folder closed asks nothing more.
    assert.equal(await runtime.mentions.wanted(["目标"], [{ path: "目标.md", format: "markdown" }]), null);
  }

  // ---------- made ahead, behind the questions ----------
  {
    const root = path.join(temporary, `f${++made}`);
    fs.mkdirSync(root);
    for (let n = 0; n < 500; n++) fs.writeFileSync(path.join(root, `n${n}.md`), n % 100 ? `别的话 ${n}\n` : "见 [它](目标.md)\n");
    fs.writeFileSync(path.join(root, "目标.md"), "# 目标\n");
    await later(SETTLED);
    const { runtime } = await opened(root);
    const { side, read } = counting(runtime);
    const docs = side.store.list();
    const ahead = runtime.mentions.prepare(docs);
    assert.equal((await same(side, [{ from: "目标.md", to: "改了.md" }], null, "asked meanwhile")).length, 5);
    await ahead;
    read();
    assert.equal((await same(side, [{ from: "目标.md", to: "改了.md" }], null, "asked after")).length, 5);
    const { worker } = read(); // (six name it; what is kept of so short a text may say yes of a few more)
    assert.ok(worker >= 6 && worker <= 40, `read again: ${worker}`);
    const stopped = runtime.mentions.prepare(docs);
    await closed(runtime); // given up, not waited for whole
    await stopped;
    // …and asked for by an open page's 「N 个引用」, once that has gone through the folder: the first question then reads the few.
    const next = await opened(root);
    const server = http.createServer((request, response) => next.runtime.handle(request, response, () => response.end()));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const page = next.runtime.side().store.list().find((doc) => doc.path === "目标.md");
    const counted = counting(next.runtime);
    const file = path.join(databases, `${next.id}.db`);
    const rows = () => {
      try {
        const db = new (sqlite().DatabaseSync)(file, { readOnly: true });
        try {
          return db.prepare("SELECT count(*) AS n FROM mark").get().n;
        } finally {
          db.close();
        }
      } catch {
        return 0;
      }
    };
    for (let tries = 0; tries < 300 && rows() < 501; tries++) {
      const said = await (await fetch(`http://127.0.0.1:${server.address().port}/__gallery/folder/backlinks?doc=${page.id}`, { headers: { "Sec-Fetch-Site": "same-origin" } })).json();
      assert.equal(said.ok, true, JSON.stringify(said));
      await later(50);
    }
    assert.equal(rows(), 501, "made without a question");
    assert.equal((await lifecycle.relinkPlan(counted.side, [{ from: "目标.md", to: "改了.md" }], {})).length, 5);
    assert.ok(counted.read().worker <= 40, "the first question");
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await closed(next.runtime);
  }
  console.log(`mentions: ${compared} plans the same as reading every note, ${entries} documents in them`);
} finally {
  for (const runtime of runtimes) await runtime.close();
  await endMentions();
}
