import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { keepVersionIn, listVersionsIn } from "../../src/editor/history.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { readCollections, changeCollections } from "../../src/server/collections.mjs";
import { dataDirectory } from "../../src/shared/gallery-paths.mjs";
import { inLanguage, told } from "../../src/shared/i18n/index.mjs";
import { convertInWorker } from "../../src/transfer/convert/documents.mjs";

// 转换为 › in a folder (MF-18a; docs/folders.md "Converting"): the lifecycle's convert and unconvert (src/server/document-lifecycle.mjs)
// on a folder's runtime, as its routes drive them: the new file beside the original (its name numbered when taken), the original
// into the system's bin (the tests' folder bin) with its record missing, its favorites and collection references following, the new
// file's history begun with it; a lossy one asked first (nothing done) and done when confirmed with the version asked about; a file
// shown read only refused; the bin's refusal and an Agent's write meanwhile undoing the new file (the new file taken away only
// while it is what the conversion wrote: another program's save of it kept, said, Astra's review's High 1); and the 撤销, only
// while the converted file is as it was made.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-convert-folder-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (target) => fs.access(target).then(() => true, () => false);
const quiet = { warn() {}, info() {} };
const files = sharedFileRegistry();
const states = (await import("../../src/server/document-states.mjs")).createDocumentStates();
// The worker's job run in this process (the conversion's `run`).
const here = (type, payload) => convertInWorker(payload);
const gallery = (title, body) => `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="11111111-2222-4333-8444-555555555555">
<title>${title}</title>
</head>
<body>
<main class="doc-page" data-doc-id="11111111-2222-4333-8444-555555555555">
<header class="doc-header"><h1 class="doc-title">${title}</h1></header>
${body}
</main>
</body>
</html>
`;
const chinese = (losses) => inLanguage("zh", () => losses.map(told));

async function folder(name, contents, lifecycle) {
  const root = path.join(temporary, name);
  for (const [relative, text] of Object.entries(contents)) await write(path.join(root, ...relative.split("/")), text);
  const id = `fp-${newFolderId()}`;
  const runtime = createFolderRuntime({ id, root, state: path.join(temporary, `${name}-state`), watch: false, logger: quiet, lifecycle });
  await runtime.ready;
  const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  return { root, id, runtime, side: () => runtime.side(), idAt, read: (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8"), at: (relative) => path.join(root, ...relative.split("/")) };
}

const opened = [];
try {
  const lifecycle = createDocumentLifecycle({ files, states, logger: quiet, convertRun: here });
  assert.equal(lifecycle.trash.kind, "folder", "the tests' bin: GALLERY_SYSTEM_TRASH, never the system's own");

  // ---------- lossless: a plain text as Markdown, its bytes as they are; its references following; undone ----------
  {
    const a = await folder("one", { "日记.txt": "第一段\n\n第二段\n", "冲突.md": "# 冲突\n", "冲突.txt": "x\n", "冲突 2.txt": "y\n" }, lifecycle);
    opened.push(a);
    const diary = a.idAt("日记.txt");
    await write(path.join(dataDirectory(), "favorites.json"), JSON.stringify({ version: 1, workspaces: { "ws-000000": ["~fp-other/aaaaaaaaaaaaaaaaaaaaaaaaaa", `~${a.id}/${diary}`] } }));
    await changeCollections((value) => {
      value.list.push({ id: "c-0000000001", title: "合集", items: [{ file: diary, children: [] }] });
    });
    const done = await lifecycle.convert(a.side(), { fileId: diary, to: "markdown" });
    assert.equal(done.ok, true, JSON.stringify(done));
    assert.ok(!done.ask, "lossless: no question");
    assert.deepEqual([done.made.relative, done.made.format, done.from.relative, done.lossless], ["日记.md", "markdown", "日记.txt", true]);
    assert.equal(await a.read("日记.md"), "第一段\n\n第二段\n", "its bytes as they are");
    assert.ok(!(await exists(a.at("日记.txt"))), "the original gone from the folder");
    assert.ok((await fs.readdir(process.env.GALLERY_SYSTEM_TRASH, { recursive: true })).some((name) => name.endsWith("日记.txt")), "into the bin");
    assert.deepEqual([files.get(diary).state, Boolean(files.get(diary).recycled)], ["missing", true], "its record missing, recycled: put back by its inode");
    assert.equal(files.get(done.made.id).relativePath, "日记.md", "the new file's record");
    assert.ok(a.runtime.knows(done.made.id) && !a.runtime.knows(diary), "the column lists the new file, not the original");
    const favorites = JSON.parse(await fs.readFile(path.join(dataDirectory(), "favorites.json"), "utf8")).workspaces["ws-000000"];
    assert.deepEqual(favorites, ["~fp-other/aaaaaaaaaaaaaaaaaaaaaaaaaa", `~${a.id}/${done.made.id}`], "a favorite follows, in its place");
    assert.equal(readCollections().list[0].items[0].file, done.made.id, "a collection's reference follows");
    const history = await listVersionsIn(states.for(done.made.id).history, { text: true });
    assert.deepEqual(history.map((each) => [each.kind, each.by, each.text]), [["convert", "reader", "第一段\n\n第二段\n"]], "its history begins with what it was made as");
    // Numbered where its name is taken.
    const numbered = await lifecycle.convert(a.side(), { fileId: a.idAt("冲突.md"), to: "text" });
    assert.equal(numbered.made?.relative, "冲突 3.txt", JSON.stringify(numbered));
    // Undone: the original back by its id, the converted file gone, what named it naming the original again.
    const back = await lifecycle.unconvert(a.side(), { undo: done.undo });
    assert.equal(back.ok, true, JSON.stringify(back));
    assert.equal(await a.read("日记.txt"), "第一段\n\n第二段\n");
    assert.ok(!(await exists(a.at("日记.md"))), "the converted file gone");
    assert.deepEqual([files.get(diary).state, files.get(diary).relativePath], ["present", "日记.txt"], "the original's own record, its id the same");
    assert.ok(!files.get(done.made.id), "the converted file's record forgotten");
    assert.ok(a.runtime.knows(diary) && !a.runtime.knows(done.made.id));
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dataDirectory(), "favorites.json"), "utf8")).workspaces["ws-000000"][1], `~${a.id}/${diary}`, "the favorite back");
    assert.equal(readCollections().list[0].items[0].file, diary, "the collection's reference back");
    assert.equal((await lifecycle.unconvert(a.side(), { undo: done.undo })).status, 404, "once");
  }

  // ---------- lossy: asked first; confirmed by the version asked about ----------
  {
    const b = await folder("two", { "富.html": gallery("富", "<h2>一行<br>二行</h2>\n<aside class=\"doc-callout\"><p>提示</p></aside>"), "笔记.md": "# 笔记\n\n正文\n" }, lifecycle);
    opened.push(b);
    const rich = b.idAt("富.html");
    const before = await b.read("富.html");
    const asked = await lifecycle.convert(b.side(), { fileId: rich, to: "markdown" });
    assert.deepEqual([asked.ok, asked.ask], [true, "lossy"], JSON.stringify(asked));
    assert.deepEqual(chinese(asked.losses), ["换行 1 处（Markdown 里写不出来：会和下一行连成一行，或分成两段）"], "the callout none (0.5.2: `[!callout]`)");
    assert.ok(!(await exists(b.at("富.md"))) && (await b.read("富.html")) === before, "asked: nothing done");
    assert.equal((await lifecycle.convert(b.side(), { fileId: rich, to: "markdown", confirm: "0".repeat(64) })).ask, "lossy", "another version: asked again");
    // Changed since it was asked about: asked again, never converted as it was.
    await fs.writeFile(b.at("富.html"), before.replace("提示", "改过的提示"));
    assert.equal((await lifecycle.convert(b.side(), { fileId: rich, to: "markdown", confirm: asked.version })).ask, "lossy", "a file changed since: asked again");
    const again = await lifecycle.convert(b.side(), { fileId: rich, to: "markdown" });
    const done = await lifecycle.convert(b.side(), { fileId: rich, to: "markdown", confirm: again.version });
    assert.equal(done.ok && !done.ask, true, JSON.stringify(done));
    assert.ok((await b.read("富.md")).startsWith("# 富\n"), "converted");
    assert.equal(done.lossless, false);
    // Markdown into a Gallery document: a Gallery document's record, a Native ID of its own.
    const note = await lifecycle.convert(b.side(), { fileId: b.idAt("笔记.md"), to: "gallery-html" });
    assert.equal(note.ok, true, JSON.stringify(note));
    assert.equal(files.get(note.made.id).format, "gallery-html");
    assert.match(await b.read("笔记.html"), /<meta name="gallery:id" content="[0-9a-f-]{36}">/);
    // A note left on a file stays with it: said, and asked about.
    const plain = b.idAt("富.md");
    await write(states.for(plain).annotations, JSON.stringify({ v: 1, items: [{ id: "n1", text: "看看", anchor: { kind: "blocks", blocks: [], quote: "" } }, { id: "n2", text: "好了", done: true, anchor: { kind: "blocks", blocks: [], quote: "" } }] }));
    const noted = await lifecycle.convert(b.side(), { fileId: plain, to: "text" });
    assert.deepEqual([noted.ask, chinese(noted.losses)], ["lossy", ["批注 1 条（留在原文件上）"]], JSON.stringify(noted));
    // Since W6 a note has `status` and never `done`: 未处理 is counted, 已完成 is not (one of before kept as review, 待你确认, is 已完成 since 2026-12-16).
    const stated = ["open", "open", "review", "resolved", "resolved"].map((status, at) => ({ id: `s${at}`, text: "看看", status, anchor: { kind: "blocks", blocks: [], quote: "" } }));
    await write(states.for(plain).annotations, JSON.stringify({ v: 1, items: stated }));
    const counted = await lifecycle.convert(b.side(), { fileId: plain, to: "text" });
    assert.deepEqual([counted.ask, chinese(counted.losses)], ["lossy", ["批注 2 条（留在原文件上）"]], JSON.stringify(counted));
  }

  // ---------- refused: what Gallery shows read only, what converts into nothing ----------
  {
    const big = `${"一行字。\n".repeat(200_000)}`;
    const c = await folder("three", { "大.txt": big, "坏.txt": Buffer.from([0x61, 0xff, 0xfe, 0x62]), "长.txt": `${"x".repeat(1_000_001)}\n`, "零.txt": "a\u0000b\n", "表.csv": "a,b\n1,2\n" }, lifecycle);
    opened.push(c);
    for (const [name, reason] of [["大.txt", "这个文件超过 2 MB，转换要把整个文件读进来，所以不能转换"], ["坏.txt", "这个文件不是 UTF-8 编码，只能看、不能改，所以不能转换"], ["长.txt", "这个文件只能看、不能改，所以不能转换"], ["零.txt", "这个文件只能看、不能改，所以不能转换"]]) {
      const refused = await lifecycle.convert(c.side(), { fileId: c.idAt(name), to: "markdown" });
      assert.deepEqual([refused.ok, refused.reason, refused.message], [false, "locked", reason], `${name}: ${JSON.stringify(refused)}`);
    }
    assert.equal((await lifecycle.convert(c.side(), { fileId: c.idAt("表.csv"), to: "markdown" })).reason, "format", "a CSV converts into a workbook or a JSONL (MF-18b), never out of its group");
    assert.equal((await lifecycle.convert(c.side(), { fileId: c.idAt("长.txt"), to: "text" })).reason, "format", "into itself: nothing");
    assert.deepEqual((await fs.readdir(c.root)).sort(), ["坏.txt", "大.txt", "表.csv", "长.txt", "零.txt"].sort(), "nothing written");
  }

  // ---------- the bin's refusal: the new file undone, the original where it was ----------
  {
    const held = { kind: "folder", available: async () => ({ ok: true }), put: async () => ({ ok: false, reason: "shell" }), restore: async () => ({ ok: false, reason: "gone" }) };
    const noBin = { ...held, put: async () => ({ ok: false, reason: "network" }) };
    // A bin that throws (a freedesktop bin whose info file is not written, say): a refusal too, never two files and an error.
    const throwing = { ...held, put: async () => { throw Object.assign(new Error("EACCES: info not written"), { code: "EACCES" }); } };
    const bins = [[held, "held", "原文件没能移到系统回收站（可能正被别的程序占用），所以没有转换"], [noBin, "none", "原文件进不了系统回收站（它在网络位置或移动盘上，或者这台电脑设置了删除时不进回收站），所以没有转换"], [throwing, "throws", "原文件没能移到系统回收站（可能正被别的程序占用），所以没有转换"]];
    for (const [trash, label, words] of bins) {
      const own = createDocumentLifecycle({ files, states, logger: quiet, trash, convertRun: here });
      const d = await folder(`four-${label}`, { "便签.txt": "一句话\n" }, own);
      opened.push(d);
      const note = d.idAt("便签.txt");
      const refused = await own.convert(d.side(), { fileId: note, to: "gallery-html" });
      assert.deepEqual([refused.ok, refused.reason, refused.message], [false, "undone", words], JSON.stringify(refused));
      assert.deepEqual(await fs.readdir(d.root), ["便签.txt"], "the new file taken away: never two files");
      assert.ok(!files.at(files.get(note).folderId, "便签.html"), "its record forgotten");
      assert.deepEqual([files.get(note).state, await d.read("便签.txt")], ["present", "一句话\n"], "the original as it was");
    }
  }

  // ---------- an Agent's write while it converts: undone ----------
  {
    let target = null;
    const meanwhile = async (type, payload) => {
      await fs.appendFile(target, "<p>Agent 写的</p>\n");
      return convertInWorker(payload);
    };
    const own = createDocumentLifecycle({ files, states, logger: quiet, convertRun: meanwhile });
    const e = await folder("five", { "报告.html": gallery("报告", "<p>正文</p>") }, own);
    opened.push(e);
    target = e.at("报告.html");
    const refused = await own.convert(e.side(), { fileId: e.idAt("报告.html"), to: "markdown" });
    assert.deepEqual([refused.reason, refused.message], ["undone", "文件刚被改过（例如 Agent 正在写入），没有转换：请再试一次"], JSON.stringify(refused));
    assert.deepEqual(await fs.readdir(e.root), ["报告.html"], "nothing converted, nothing left");
    assert.ok((await e.read("报告.html")).includes("Agent 写的"), "the Agent's write kept");
  }

  // ---------- 撤销 only while the converted file is as it was made ----------
  {
    const f = await folder("six", { "甲.md": "# 甲\n", "乙.md": "# 乙\n" }, lifecycle);
    opened.push(f);
    const one = await lifecycle.convert(f.side(), { fileId: f.idAt("甲.md"), to: "text" });
    await fs.appendFile(f.at("甲.txt"), "后来写的\n");
    const changed = await lifecycle.unconvert(f.side(), { undo: one.undo });
    assert.deepEqual([changed.ok, changed.reason, changed.message], [false, "changed", "转换之后这个文件又改过了，没有撤销，免得丢掉这些修改（原文件还在系统回收站里，可以从那里还原）"]);
    assert.equal(await f.read("甲.txt"), "# 甲\n后来写的\n", "its words kept");
    assert.ok(!(await exists(f.at("甲.md"))), "the original left in the bin");
    const two = await lifecycle.convert(f.side(), { fileId: f.idAt("乙.md"), to: "text" });
    await fs.rm(f.at("乙.txt"));
    assert.equal((await lifecycle.unconvert(f.side(), { undo: two.undo })).reason, "gone");
    assert.equal((await lifecycle.unconvert(f.side(), { undo: "nothing" })).status, 404);
    // Written while the original comes back (the bin's restore takes a while): the original back, the converted file kept
    // with what was written (left "changed"), never taken away with it.
    let during = null;
    const writing = { ...lifecycle.trash, restore: async (handle, to) => {
      if (during) await fs.appendFile(during, "Agent 写的\n");
      return lifecycle.trash.restore(handle, to);
    } };
    const own = createDocumentLifecycle({ files, states, logger: quiet, trash: writing, convertRun: here });
    const g = await folder("six-during", { "丙.md": "# 丙\n" }, own);
    opened.push(g);
    const three = await own.convert(g.side(), { fileId: g.idAt("丙.md"), to: "text" });
    during = g.at("丙.txt");
    const back = await own.unconvert(g.side(), { undo: three.undo });
    assert.deepEqual([back.ok, back.left], [true, "changed"], JSON.stringify(back));
    assert.equal(await g.read("丙.md"), "# 丙\n", "the original back");
    assert.equal(await g.read("丙.txt"), "# 丙\nAgent 写的\n", "what was written kept");
  }
  // ---------- Astra's review of 2026-12-12, High 1: the rollback takes away only what the conversion wrote ----------
  // Another program saves the new file while the bin is asked (an editor that opened it at once), then the bin refuses: the
  // save kept where it is, said; one that renames a file of its own over it: kept too (its identity another); its name
  // taken while it is set aside: kept beside it under a free name, said. And the 撤销: a write right after its last read kept.
  {
    const saving = (how) => ({ kind: "folder", available: async () => ({ ok: true }), restore: async () => ({ ok: false, reason: "gone" }), put: async (original) => {
      await how(original.replace(/\.txt$/, ".md"));
      return { ok: false, reason: "shell" };
    } });
    const inPlace = createDocumentLifecycle({ files, states, logger: quiet, trash: saving((made) => fs.writeFile(made, "外部程序已经保存的新稿\n")), convertRun: here });
    const h = await folder("seven-in-place", { "稿.txt": "原稿\n" }, inPlace);
    opened.push(h);
    const one = await inPlace.convert(h.side(), { fileId: h.idAt("稿.txt"), to: "markdown" });
    assert.deepEqual([one.ok, one.reason, one.message?.message ?? one.message, one.kept], [false, "left", "没有转换。转换出的「稿.md」在这期间被别的程序改过，留着没有删", "稿.md"], JSON.stringify(one));
    assert.deepEqual([await h.read("稿.md"), await h.read("稿.txt")], ["外部程序已经保存的新稿\n", "原稿\n"], "the other program's save kept, the original where it was");
    assert.deepEqual((await fs.readdir(h.root)).sort(), ["稿.md", "稿.txt"], "nothing hidden left beside them");
    const renaming = createDocumentLifecycle({ files, states, logger: quiet, trash: saving(async (made) => {
      await fs.writeFile(`${made}.saving`, "原稿\n"); // the same bytes, another file: its identity is not the conversion's
      await fs.rename(`${made}.saving`, made);
    }), convertRun: here });
    const k = await folder("seven-renamed", { "稿.txt": "原稿\n" }, renaming);
    opened.push(k);
    const two = await renaming.convert(k.side(), { fileId: k.idAt("稿.txt"), to: "markdown" });
    assert.deepEqual([two.reason, two.kept, await k.read("稿.md")], ["left", "稿.md", "原稿\n"], JSON.stringify(two));
    // Its name taken while it is set aside (a program writing a file of its own at the name): kept beside it, said where.
    const read = fs.readFile;
    const m = await folder("seven-taken", { "稿.txt": "原稿\n" }, inPlace);
    opened.push(m);
    fs.readFile = async function (file, ...rest) {
      if (String(file).endsWith(".discard")) await fs.writeFile(m.at("稿.md"), "又一个程序写的\n");
      return read.call(fs, file, ...rest);
    };
    let three;
    try {
      three = await inPlace.convert(m.side(), { fileId: m.idAt("稿.txt"), to: "markdown" });
    } finally {
      fs.readFile = read;
    }
    assert.deepEqual([three.reason, three.message?.message ?? three.message, three.kept], ["left", "没有转换。转换出的「稿.md」在这期间被别的程序改过，原来的名字又被占用了，它留在了「稿 2.md」", "稿 2.md"], JSON.stringify(three));
    assert.deepEqual([await m.read("稿.md"), await m.read("稿 2.md"), await m.read("稿.txt")], ["又一个程序写的\n", "外部程序已经保存的新稿\n", "原稿\n"], "both saves kept");
    assert.ok(m.idAt("稿 2.md"), "its record where it is");
    // 撤销: written right after its last read (the bin's restore done), before it is set aside: kept, left "changed".
    const n = await folder("seven-undo", { "丁.md": "# 丁\n" }, lifecycle);
    opened.push(n);
    const four = await lifecycle.convert(n.side(), { fileId: n.idAt("丁.md"), to: "text" });
    let reads = 0;
    fs.readFile = async function (file, ...rest) {
      const bytes = await read.call(fs, file, ...rest);
      if (path.resolve(String(file)) === path.resolve(n.at("丁.txt")) && ++reads === 2) await fs.writeFile(n.at("丁.txt"), "# 丁\nAgent 刚写的\n");
      return bytes;
    };
    let back;
    try {
      back = await lifecycle.unconvert(n.side(), { undo: four.undo });
    } finally {
      fs.readFile = read;
    }
    assert.deepEqual([back.ok, back.left], [true, "changed"], JSON.stringify(back));
    assert.deepEqual([await n.read("丁.md"), await n.read("丁.txt")], ["# 丁\n", "# 丁\nAgent 刚写的\n"], "the original back, the write kept");
  }
  // ---------- S3-11 of the 2026-12-13 cross-check: the pictures are part of the conversion, and the end checks ----------
  // A Markdown file whose conversion leaves a picture to put into assets/ (a picture of the web the import downloaded): a write
  // of it that fails (assets/ a file, the disk full halfway), a file of that name holding other bytes, the new file taken away
  // or the original written while the pictures are written: nothing converted (the original where it was, never in the bin,
  // the pictures this wrote taken away again); the same bytes there already: used. The original gone before the bin, or the
  // bin's answer unclear with the original no longer in its place: the new file kept (it may be all there is of those words).
  {
    const picture = Buffer.from("PNG-picture-bytes");
    const pictureFile = path.join(temporary, "web-picture.png");
    await write(pictureFile, picture);
    const page = gallery("稿", '<figure class="doc-figure"><img src="assets/pic.png" alt=""></figure>');
    const withPicture = async () => ({ text: page, counts: [], copies: [{ from: pictureFile, name: "pic.png" }] });
    const own = createDocumentLifecycle({ files, states, logger: quiet, convertRun: withPicture });
    const original = "# 稿\n\n![](https://example.com/pic.png)\n";
    const wordsOf = (message) => (typeof message === "string" ? message : inLanguage("zh", () => told(message)));
    const nothingDone = async (f, refused, reason, words, label) => {
      assert.deepEqual([refused.ok, refused.reason, wordsOf(refused.message)], [false, reason, words], `${label}: ${JSON.stringify(refused)}`);
      assert.ok(!(await exists(f.at("稿.html"))), `${label}: the new file taken away`);
      assert.ok(!f.idAt("稿.html"), `${label}: its record forgotten`);
      assert.equal(files.get(f.idAt("稿.md"))?.state, "present", `${label}: the original's record present`);
    };
    const writeFile = fs.writeFile;
    const during = (what) => {
      let done = false;
      fs.writeFile = async function (file, ...rest) {
        if (!done && /[\\/]assets[\\/]/.test(String(file))) {
          done = true;
          await what(String(file), ...rest);
        }
        return writeFile.call(fs, file, ...rest);
      };
    };
    const run = async (f) => {
      try {
        return await own.convert(f.side(), { fileId: f.idAt("稿.md"), to: "gallery-html" });
      } finally {
        fs.writeFile = writeFile;
      }
    };
    // assets/ a file: the picture cannot be written.
    const a = await folder("eleven-blocked", { "稿.md": original, assets: "not a folder\n" }, own);
    opened.push(a);
    await nothingDone(a, await run(a), "undone", "没有转换：转换出的文档要用的图片「pic.png」没能写进 assets 文件夹", "assets/ a file");
    assert.deepEqual([await a.read("稿.md"), await a.read("assets")], [original, "not a folder\n"], "the original and assets/ as they were");
    // The disk full halfway: nothing left at the picture's name, nor a part of it.
    const b = await folder("eleven-full", { "稿.md": original }, own);
    opened.push(b);
    fs.writeFile = async function (file, data, ...rest) {
      if (/[\\/]assets[\\/]/.test(String(file))) {
        await writeFile.call(fs, file, Buffer.from(data).subarray(0, 3), ...rest);
        throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
      }
      return writeFile.call(fs, file, data, ...rest);
    };
    await nothingDone(b, await run(b), "undone", "没有转换：转换出的文档要用的图片「pic.png」没能写进 assets 文件夹", "the disk full");
    assert.deepEqual(await fs.readdir(path.join(b.root, "assets")).catch(() => []), [], "no picture, no part of one");
    // A file of that name holding other bytes: never taken for the picture, never written over.
    const c = await folder("eleven-other", { "稿.md": original, "assets/pic.png": "another picture" }, own);
    opened.push(c);
    await nothingDone(c, await run(c), "undone", "没有转换：assets 文件夹里已经有一个叫「pic.png」的文件，和转换出的文档要用的图片不一样", "another picture of that name");
    assert.equal(await c.read("assets/pic.png"), "another picture", "the file there as it was");
    // The same bytes there already: used, kept.
    const d = await folder("eleven-same", { "稿.md": original, "assets/pic.png": picture }, own);
    opened.push(d);
    const same = await run(d);
    assert.equal(same.ok, true, JSON.stringify(same));
    assert.deepEqual([await d.read("稿.html"), (await fs.readFile(d.at("assets/pic.png"))).equals(picture), await exists(d.at("稿.md"))], [page, true, false], "converted, the picture there");
    // The new file taken away while the pictures are written: nothing converted, the picture this wrote taken away too.
    const e = await folder("eleven-gone", { "稿.md": original }, own);
    opened.push(e);
    during(() => fs.rm(e.at("稿.html")));
    await nothingDone(e, await run(e), "undone", "没有转换：转换出的「稿.html」在这期间被移走或删掉了", "the new file gone");
    assert.deepEqual([await e.read("稿.md"), await fs.readdir(path.join(e.root, "assets")).catch(() => [])], [original, []], "the original where it was, no picture left");
    // The original written while the pictures are written: nothing converted, the write kept, the picture taken away.
    const g = await folder("eleven-written", { "稿.md": original }, own);
    opened.push(g);
    during(() => fs.appendFile(g.at("稿.md"), "Agent 写的\n"));
    await nothingDone(g, await run(g), "undone", "文件刚被改过（例如 Agent 正在写入），没有转换：请再试一次", "the original written");
    assert.deepEqual([await g.read("稿.md"), await fs.readdir(path.join(g.root, "assets")).catch(() => [])], [`${original}Agent 写的\n`, []], "the write kept, no picture left");
    // The import's copy of a picture that cannot be read back from its scratch (the review of convert-safety): nothing converted
    // (no new file, no assets/), never a document that names a picture it never wrote, the original where it was.
    const unreadable = createDocumentLifecycle({ files, states, logger: quiet, convertRun: async () => ({ text: page, counts: [], copies: [{ from: path.join(temporary, "no-such-picture.png"), name: "pic.png" }] }) });
    const u = await folder("eleven-unreadable-copy", { "稿.md": original }, unreadable);
    opened.push(u);
    const failed = await unreadable.convert(u.side(), { fileId: u.idAt("稿.md"), to: "gallery-html" });
    await nothingDone(u, failed, "convert", "没能转换这个文件", "a copy not read back");
    assert.equal(failed.status, 500, JSON.stringify(failed));
    assert.deepEqual([await u.read("稿.md"), await exists(path.join(u.root, "assets"))], [original, false], "the original where it was, no assets/");
    // The original deleted by another program right before the bin: the new file kept, said.
    const deleting = { ...lifecycle.trash, put: async (target) => {
      await fs.rm(target);
      return lifecycle.trash.put(target);
    } };
    const gone = createDocumentLifecycle({ files, states, logger: quiet, trash: deleting, convertRun: here });
    const h = await folder("eleven-original-gone", { "稿.txt": "唯一的一份\n" }, gone);
    opened.push(h);
    const left = await gone.convert(h.side(), { fileId: h.idAt("稿.txt"), to: "markdown" });
    assert.deepEqual([left.ok, left.reason, wordsOf(left.message), left.kept], [false, "left", "原文件在转换的时候不见了（可能被别的程序移走或删掉了），转换出的「稿.md」留着没有删", "稿.md"], JSON.stringify(left));
    assert.equal(await h.read("稿.md"), "唯一的一份\n", "the words kept in the new file");
    // The bin's answer unclear (an error after it may have taken the file) and the original no longer in its place: kept, said.
    const binned = path.join(temporary, "eleven-unclear-bin");
    await fs.mkdir(binned, { recursive: true });
    const unclear = { ...lifecycle.trash, put: async (target) => {
      await fs.rename(target, path.join(binned, path.basename(target)));
      return { ok: false, reason: "put", message: "E_FAIL" };
    } };
    const halfway = createDocumentLifecycle({ files, states, logger: quiet, trash: unclear, convertRun: here });
    const k = await folder("eleven-unclear", { "稿.txt": "也许在回收站里\n" }, halfway);
    opened.push(k);
    const kept = await halfway.convert(k.side(), { fileId: k.idAt("稿.txt"), to: "markdown" });
    assert.deepEqual([kept.ok, kept.reason, wordsOf(kept.message), kept.kept], [false, "left", "系统回收站没有说清楚原文件进去了没有，原文件已经不在原处（可能在系统回收站里），转换出的「稿.md」留着没有删", "稿.md"], JSON.stringify(kept));
    assert.equal(await k.read("稿.md"), "也许在回收站里\n", "the words kept in the new file");
  }
  // ---------- a rename that converts (convert's name; the user's 2026-12-16; docs/folders.md "A rename that converts") ----------
  {
    const r = await folder("renamed", { "会议纪要.md": "# 会议纪要\n\n一段。\n", "已有.txt": "x\n", "周报.html": gallery("周报", "<h2>一行<br>二行</h2>"), "草稿.txt": "第一段\n" }, lifecycle);
    opened.push(r);
    const note = r.idAt("会议纪要.md");
    // The name typed, its stem and its extension (in its case), never the original's stem with the target's own.
    const done = await lifecycle.convert(r.side(), { fileId: note, to: "text", name: "纪要 定稿.TXT" });
    assert.equal(done.ok && !done.ask, true, JSON.stringify(done));
    assert.deepEqual([done.made.relative, done.made.format, done.from.relative], ["纪要 定稿.TXT", "text", "会议纪要.md"]);
    assert.equal(await r.read("纪要 定稿.TXT"), "# 会议纪要\n\n一段。\n", "its bytes as they were");
    assert.ok(!(await exists(r.at("会议纪要.md"))), "the original in the bin");
    const history = await listVersionsIn(states.for(done.made.id).history, { text: true });
    assert.deepEqual(history.map((each) => each.kind), ["convert"], "one version: the conversion, no rename besides it");
    // Undone in one step: the original back by its own name and id, the renamed and converted file gone.
    const back = await lifecycle.unconvert(r.side(), { undo: done.undo });
    assert.equal(back.ok, true, JSON.stringify(back));
    assert.ok((await exists(r.at("会议纪要.md"))) && !(await exists(r.at("纪要 定稿.TXT"))), "undone: 会议纪要.md back, 纪要 定稿.TXT gone");
    assert.deepEqual([files.get(note).state, files.get(note).relativePath], ["present", "会议纪要.md"], "its id the same");
    // A name taken: refused before anything, never numbered, never written over.
    const taken = await lifecycle.convert(r.side(), { fileId: note, to: "text", name: "已有.txt" });
    assert.deepEqual([taken.ok, taken.status, taken.reason], [false, 409, "taken"], JSON.stringify(taken));
    assert.ok((await r.read("已有.txt")) === "x\n" && (await exists(r.at("会议纪要.md"))) && !(await exists(r.at("已有 2.txt"))), "taken: nothing changed");
    // A name whose extension is not the target's, or no name a file can have: refused.
    assert.deepEqual(await lifecycle.convert(r.side(), { fileId: note, to: "text", name: "纪要.csv" }).then((each) => [each.status, each.reason]), [400, "name"], "an extension of another format's");
    assert.equal((await lifecycle.convert(r.side(), { fileId: note, to: "text", name: "a/b.txt" })).reason, "name", "a path");
    assert.equal((await lifecycle.convert(r.side(), { fileId: note, to: "text", name: "  " })).reason, "name", "nothing typed");
    // Into a Gallery document by .htm: its name as typed; the title its stem.
    const draft = r.idAt("草稿.txt");
    const htm = await lifecycle.convert(r.side(), { fileId: draft, to: "gallery-html", name: "草稿 v2.htm" });
    assert.equal(htm.ok && !htm.ask, true, JSON.stringify(htm));
    assert.equal(htm.made.relative, "草稿 v2.htm");
    assert.match(await r.read("草稿 v2.htm"), /<title>草稿 v2<\/title>/, "titled by the name typed");
    // Lossy: asked with the name, nothing done; confirmed with the name: the file of that name.
    const weekly = r.idAt("周报.html");
    const asked = await lifecycle.convert(r.side(), { fileId: weekly, to: "markdown", name: "周报 2026.md" });
    assert.deepEqual([asked.ok, asked.ask], [true, "lossy"], JSON.stringify(asked));
    assert.ok(!(await exists(r.at("周报 2026.md"))) && (await exists(r.at("周报.html"))), "asked: nothing done");
    const confirmed = await lifecycle.convert(r.side(), { fileId: weekly, to: "markdown", confirm: asked.version, name: "周报 2026.md" });
    assert.equal(confirmed.ok && !confirmed.ask, true, JSON.stringify(confirmed));
    assert.equal(confirmed.made.relative, "周报 2026.md");
    assert.ok((await r.read("周报 2026.md")).startsWith("# 周报\n"), "its title line the document's own, not the file's name");
    assert.ok(!(await exists(r.at("周报.html"))), "the original in the bin");
  }

  // ---------- a rename that converts, as a rename (the tree-menus review of 2026-12-16): its links asked about, its icon and look
  // carried, its history said, a target's own spellings alone ----------
  {
    const r = await folder("renamed-more", { "甲.md": "# 甲\n\n一段。\n", "乙.md": "# 乙\n\n见 [甲](甲.md)。\n", "丁.md": "# 丁\n", "行.jsonl": "{\"名字\":\"甲\",\"数量\":1}\n" }, lifecycle);
    opened.push(r);
    const first = r.idAt("甲.md");
    // Links to it: asked first, as a rename asks (before the lossy question), nothing done.
    const asked = await lifecycle.convert(r.side(), { fileId: first, to: "text", name: "丙.txt" });
    assert.deepEqual([asked.ok, asked.ask, asked.count, asked.names], [true, true, 1, ["乙.md"]], JSON.stringify(asked));
    assert.ok((await exists(r.at("甲.md"))) && !(await exists(r.at("丙.txt"))), "asked: nothing done");
    // 一并更新: converted, the link written to the new name; its 撤销 writes it back.
    await write(states.for(first).meta, JSON.stringify({ version: 1, icon: "🚀", look: { font: "serif" } }));
    await keepVersionIn(states.for(first).history, "# 甲\n\n一段。\n", { by: "reader", kind: "write" });
    const updated = await lifecycle.convert(r.side(), { fileId: first, to: "text", name: "丙.txt", links: "update" });
    assert.equal(updated.ok && !updated.ask, true, JSON.stringify(updated));
    assert.deepEqual([updated.made.relative, updated.updated, updated.missed, updated.versions], ["丙.txt", 1, [], 1], JSON.stringify(updated));
    assert.equal(await r.read("乙.md"), "# 乙\n\n见 [甲](丙.txt)。\n", "the link written to the new name");
    // Its icon and its look carried to the new file (the runtime's converted hook), the original's kept.
    const carried = JSON.parse(await fs.readFile(states.for(updated.made.id).meta, "utf8"));
    assert.deepEqual([carried.icon, carried.look?.font], ["🚀", "serif"], JSON.stringify(carried));
    assert.equal(JSON.parse(await fs.readFile(states.for(first).meta, "utf8")).icon, "🚀", "the original's kept (its 撤销's)");
    const back = await lifecycle.unconvert(r.side(), { undo: updated.undo });
    assert.equal(back.ok, true, JSON.stringify(back));
    assert.equal(await r.read("乙.md"), "# 乙\n\n见 [甲](甲.md)。\n", "撤销: the link written back");
    assert.ok((await exists(r.at("甲.md"))) && !(await exists(r.at("丙.txt"))), "撤销: 甲.md back");
    // 只改名: converted, the link left (its 撤销 writes nothing).
    const kept = await lifecycle.convert(r.side(), { fileId: first, to: "text", name: "丙.txt", links: "keep" });
    assert.deepEqual([kept.ok, kept.made?.relative, kept.updated], [true, "丙.txt", 0], JSON.stringify(kept));
    assert.equal(await r.read("乙.md"), "# 乙\n\n见 [甲](甲.md)。\n", "keep: the link as it was");
    assert.equal((await lifecycle.unconvert(r.side(), { undo: kept.undo })).ok, true);
    assert.equal(await r.read("乙.md"), "# 乙\n\n见 [甲](甲.md)。\n", "keep's 撤销: the link as it was");
    // 转换为 › (no name) asks nothing of links, as before, and says no versions.
    const plain = await lifecycle.convert(r.side(), { fileId: first, to: "text" });
    assert.deepEqual([plain.ok, plain.ask, plain.made?.relative, plain.versions], [true, undefined, "甲.txt", undefined], JSON.stringify(plain));
    assert.equal(JSON.parse(await fs.readFile(states.for(plain.made.id).meta, "utf8")).icon, "🚀", "转换为 › carries the icon too");
    assert.equal((await lifecycle.unconvert(r.side(), { undo: plain.undo })).ok, true);
    // Its own icon into a Gallery document (whose icon is its header's): among the losses.
    const fourth = r.idAt("丁.md");
    await write(states.for(fourth).meta, JSON.stringify({ version: 1, icon: "📌" }));
    const lossy = await lifecycle.convert(r.side(), { fileId: fourth, to: "gallery-html", name: "丁.html" });
    assert.deepEqual([lossy.ok, lossy.ask], [true, "lossy"], JSON.stringify(lossy));
    assert.ok(chinese(lossy.losses).includes("页面图标"), JSON.stringify(chinese(lossy.losses)));
    // A target's own spellings alone: a CSV is named .csv (its converter writes commas), never .tsv.
    assert.deepEqual(await lifecycle.convert(r.side(), { fileId: r.idAt("行.jsonl"), to: "csv", name: "行.tsv" }).then((each) => [each.status, each.reason]), [400, "name"], "a JSONL into a .tsv: refused");
    assert.ok(await exists(r.at("行.jsonl")), "nothing done");
  }

  // ---------- the routes: /__gallery/folder/convert and unconvert; the column's order and its read-only rows ----------
  {
    const TOKEN = "c".repeat(32);
    const root = path.join(temporary, "routes");
    await write(path.join(root, "甲.md"), "# 甲\n");
    await write(path.join(root, "乙.md"), "# 乙\n");
    await write(path.join(root, "丙.txt"), "丙\n");
    await write(path.join(root, "巨.txt"), "字".repeat(700_000));
    // Lossy since the conversion on the Markdown page's view (T5's L4): a footnote's label defined twice (the second renamed).
    await write(path.join(root, "丁.md"), "# 丁\n\n正文[^a]。\n\n[^a]: 一\n\n[^a]: 二\n");
    const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, "routes-state"), watch: false, token: TOKEN, logger: quiet, lifecycle });
    await runtime.ready;
    opened.push({ runtime });
    const http = await import("node:http");
    const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const origin = `http://127.0.0.1:${server.address().port}`;
      const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
      const level = () => fetch(`${origin}/__gallery/folder/tree?dir=`).then((response) => response.json());
      const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
      const [a, b, c] = [idAt("甲.md"), idAt("乙.md"), idAt("丙.txt")];
      assert.equal((await post("/__gallery/folder/order", { dir: "", docs: [c, a, b] })).status, 200);
      const listed = await level();
      assert.deepEqual(listed.documents.filter((doc) => doc.large).map((doc) => doc.name), ["巨.txt"], "a text file past 2 MB: listed read only (its menu with no 转换为)");
      const done = await post("/__gallery/folder/convert", { slug: a, to: "text" });
      assert.equal(done.status, 200, JSON.stringify(done.body));
      assert.deepEqual([done.body.doc.name, done.body.doc.format, done.body.from, done.body.lossless, typeof done.body.undo], ["甲.txt", "text", a, true, "string"]);
      const made = done.body.doc.id;
      assert.deepEqual((await level()).documents.map((doc) => doc.id).slice(0, 3), [c, made, b], "the new file where the original was in the reader's order");
      // A plain paragraph into a Gallery document: lossless, done with no question.
      const plain = await post("/__gallery/folder/convert", { slug: c, to: "gallery-html" });
      assert.deepEqual([plain.status, plain.body.ask, plain.body.doc?.name, plain.body.doc?.format], [200, undefined, "丙.html", "gallery-html"], JSON.stringify(plain.body));
      // Lossy: asked, its words said (said()'s, the page's language), nothing done.
      const asked = await post("/__gallery/folder/convert", { slug: idAt("丁.md"), to: "gallery-html" });
      assert.deepEqual([asked.status, asked.body.ask, typeof asked.body.version], [200, "lossy", "string"], JSON.stringify(asked.body));
      assert.ok(asked.body.losses.length >= 1 && asked.body.losses.every((each) => typeof each.message === "string" && typeof each.text === "string" && Array.isArray(each.values)), JSON.stringify(asked.body.losses));
      assert.ok(!(await fs.access(path.join(root, "丁.html")).then(() => true, () => false)), "asked: nothing written");
      // A rename that converts: the name passed along (the workbench's rename box, renamePlan).
      const named = await post("/__gallery/folder/convert", { slug: b, to: "text", name: "乙 定稿.txt" });
      assert.deepEqual([named.status, named.body.doc?.name, named.body.doc?.format], [200, "乙 定稿.txt", "text"], JSON.stringify(named.body));
      const namedTaken = await post("/__gallery/folder/convert", { slug: idAt("乙 定稿.txt"), to: "markdown", name: "丁.md" });
      assert.deepEqual([namedTaken.status, namedTaken.body.reason], [409, "taken"], JSON.stringify(namedTaken.body));
      assert.equal((await post("/__gallery/folder/unconvert", { undo: named.body.undo })).status, 200, "undone");
      const refused = await post("/__gallery/folder/convert", { slug: idAt("巨.txt"), to: "markdown" });
      assert.deepEqual([refused.status, refused.body.reason], [409, "locked"], JSON.stringify(refused.body));
      assert.equal((await post("/__gallery/folder/convert", { slug: "nothing", to: "markdown" })).status, 404);
      // Undone: the original back where it was in the order.
      const back = await post("/__gallery/folder/unconvert", { undo: done.body.undo });
      assert.equal(back.status, 200, JSON.stringify(back.body));
      assert.deepEqual([back.body.doc.id, back.body.doc.name, back.body.from], [a, "甲.md", made]);
      assert.deepEqual((await level()).documents.map((doc) => doc.id).slice(0, 2), [idAt("丙.html"), a], "the original back in its place");
      assert.equal((await post("/__gallery/folder/unconvert", { undo: done.body.undo })).status, 404, "once");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
  console.log("folder-convert: ok");
} finally {
  for (const each of opened) await each.runtime.close().catch(() => {});
  await files.flush().catch(() => {});
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
