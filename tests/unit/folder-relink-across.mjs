import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { moveNoReplace } from "../../src/server/document-writes.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createAcrossBatches } from "../../src/server/folder-batch-across.mjs";
import { beyondRoots, referencesTo, relinkAcross, relinkHtml } from "../../src/server/folder-relink.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { mentionTakes } from "../../src/shared/resource-rules.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// 052-across-links (docs/folders.md "Moved into another folder"): a document moved into another registered folder, its links and
// the links to it written for where each is. First the pure part (folder-relink.mjs relinkAcross): plain folders and vaults both
// ways, the ways an address is written (<…>, %20, escaped whole, a definition, a fragment, ./, a path from the root), wikilinks
// written as Markdown links where they reach no more, what is left as written and counted (a front matter's link, an embed of a note,
// a picture of what moves an old file names, another drive's page a Markdown file names; a reference out of every registered folder),
// a Gallery document's file: URL of another drive; each address written read back to the same file. Then the lifecycle (moveAcross)
// on runtimes of temporary folders: the question (only the other documents asked about), keep and update, an .html not opened yet,
// a write that fails, a plain page, there and back (an attachment there already with the same bytes used as it is, one that differs
// refused, the user's one never taken away by a failure), and a batch across (folder-batch-across.mjs) written once all are across.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-relink-across-")));
const quiet = { warn() {}, info() {}, log() {}, error() {} };
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (target) => fs.access(target).then(() => true, () => false);
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const gallery = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><meta name="gallery:format" content="1"><title>${title}</title></head><body><main class="doc-page"><h1 class="doc-title">${title}</h1>${body}</main></body></html>`;

// ---------- the pure part ----------
{
  const P = path.posix;
  const A = "/r/甲"; // a plain folder
  const B = "/r/乙库"; // a vault
  const roots = [A, B];
  const plain = { wikilinks: false, obsidian: false };
  const vault = { wikilinks: true, obsidian: true };
  // One file moved: `from` its path in `was`'s root, `to` in `now`'s; `also` more moves (absolute -> absolute).
  const movedOf = (pairs) => (file) => pairs.find(([from]) => from === file)?.[1] ?? null;
  const across = (text, { was = A, from, now = B, to = from, read = {}, writes = {}, also = [], format = "markdown", html = true, only = null, found } = {}) => relinkAcross(text, {
    format, was: { root: was, path: from }, now: { root: now, path: to }, roots, html, only, platform: "linux",
    moved: movedOf([[P.join(was, from), P.join(now, to)], ...also]),
    read: { dialect: was === B ? vault : plain, docs: [], exists: () => true, ...read }, write: { dialect: now === B ? vault : plain, docs: [], ...writes },
    ...(found ? { found } : {}),
  });
  // Each address written read back from where the file is now leads to `expected` (absolute), as the new folder reads it.
  const readBack = (text, { root, from, dialect = plain }) => referencesTo(text, { from, dialect, docs: [], exists: () => true, beyond: beyondRoots(root, roots, { platform: "linux" }), html: true })
    .filter((each) => each.target).map((each) => ({ written: each.written, file: P.join(root, ...each.target.split("/")) }));

  // Plain into a vault: what it writes, as it was written.
  {
    const text = [
      "# 项目计划",
      "去看 [结论](笔记/会议记录.md#结论)，跳到本页的 [表格](#表格)。",
      "尖括号 [甲](<笔记/会 议.md>)，转义 [乙](笔记/会%20议.md)，全转义 [丙](%E8%AE%A1%E5%88%92.md)，点 [丁](./计划.md)，根 [戊](/计划.md?x=1#y)。",
      "[定义][d]",
      "",
      "[d]: 笔记/会议记录.md \"标题\"",
      "",
      "外面 [远](../../外/x.md)，图 ![图](assets/p.png)，网页 [网](https://example.com/a.md)。",
      "",
    ].join("\n");
    const out = across(text, { from: "项目计划.md" });
    assert.equal(out.text, [
      "# 项目计划",
      "去看 [结论](../甲/笔记/会议记录.md#结论)，跳到本页的 [表格](#表格)。",
      "尖括号 [甲](<../甲/笔记/会 议.md>)，转义 [乙](../甲/笔记/会%20议.md)，全转义 [丙](../%E7%94%B2/%E8%AE%A1%E5%88%92.md)，点 [丁](../甲/计划.md)，根 [戊](../甲/计划.md?x=1#y)。",
      "[定义][d]",
      "",
      "[d]: ../甲/笔记/会议记录.md \"标题\"",
      "",
      "外面 [远](../../外/x.md)，图 ![图](assets/p.png)，网页 [网](https://example.com/a.md)。",
      "",
    ].join("\n"), out.text);
    assert.deepEqual([out.left, out.wikis, out.away], [{}, 0, 3], "nothing left; three pages of the old folder it leads to");
    // Each written address read back from the new place: the same file as before.
    const before = new Map(readBack(text, { root: A, from: "项目计划.md" }).map((each) => [each.written, each.file]));
    const after = readBack(out.text, { root: B, from: "项目计划.md", dialect: vault });
    for (const change of out.changes) {
      const now = after.find((each) => each.written === change.after);
      assert.ok(now, `read back: ${change.after}`);
      assert.equal(now.file.normalize("NFC"), before.get(change.before).normalize("NFC"), `${change.before} -> ${change.after}`);
    }
    // A page block's address the relative rule takes (mentionTakes): a path across folders is one.
    for (const address of ["../甲/笔记/会议记录.md", "../../乙库/项目计划.md"]) assert.equal(mentionTakes("relative", address), true, address);
  }
  // Out of a vault into a plain folder: each wikilink a Markdown link, an embed of a picture a picture, an embed of a note left.
  {
    const docs = [{ path: "笔记.md" }, { path: "a.md" }, { path: "子/留 下.md" }];
    const named = (name) => (name === "图.png" ? "附件/图.png" : null);
    const text = "[[a]] [[a#标题 一|别名]] [[a#^abc]] [[a#标题]] [[留 下]] [[#自己]] ![[图.png]] ![[图.png|200]] ![[a]]\n\n| x | [[a\\|别]] |\n|---|---|\n";
    const out = across(text, { was: B, from: "笔记.md", now: A, to: "收/笔记.md", read: { docs, named }, also: [[P.join(B, "附件/图.png"), P.join(A, "收/assets/图.png")]] });
    assert.equal(out.text, "[a](../../乙库/a.md) [别名](../../乙库/a.md#标题%20一) [a > ^abc](../../乙库/a.md#^abc) [a > 标题](../../乙库/a.md#标题) [留 下](../../乙库/子/留%20下.md) [自己](#自己) ![](assets/图.png) ![](assets/图.png) ![[a]]\n\n| x | [别](../../乙库/a.md) |\n|---|---|\n", out.text);
    assert.deepEqual([out.left, out.wikis], [{ embeds: 1 }, 7], "an embed of a note left as written, counted");
    // Each Markdown link written read back from the plain folder: the vault's file it named.
    const after = readBack(out.text, { root: A, from: "收/笔记.md" });
    assert.deepEqual([...new Set(after.map((each) => each.file))].sort(), [P.join(A, "收/assets/图.png"), P.join(B, "a.md"), P.join(B, "子/留 下.md")].sort(), "the heading of itself, #自己, is no path");
    // Into another vault: a wikilink to the old folder a Markdown link all the same; one to what is in the vault it goes to stays one.
    const into = across("[[a]] [[x]] [[#自己]]\n", { was: B, from: "笔记.md", now: "/r/丙库", to: "笔记.md", read: { docs: [...docs, { path: "x.md" }] }, writes: { dialect: vault, docs: [{ path: "x.md" }, { path: "笔记.md" }] }, also: [[P.join(B, "x.md"), "/r/丙库/x.md"]] });
    assert.equal(into.text, "[a](../乙库/a.md) [[x]] [[#自己]]\n", "[[x]] went with it; [[#自己]] read by a vault where it goes");
  }
  // Documents that stay: links into what moves written; a picture of what moves, a front matter's link, an embed of a note left, counted.
  {
    const moves = [[P.join(A, "项目计划.md"), P.join(B, "项目计划.md")], [P.join(A, "图.png"), P.join(B, "图.png")]];
    const other = across("[计划](../项目计划.md#结论) ![图](../图.png) <img src=\"../图.png\" srcset=\"../图.png 2x\">\n", { from: "笔记/会议记录.md", now: A, also: moves });
    assert.equal(other.text, "[计划](../../乙库/项目计划.md#结论) ![图](../图.png) <img src=\"../图.png\" srcset=\"../图.png 2x\">\n");
    assert.deepEqual(other.left, { pictures: 3 }, "a picture of what moves: left as written (Gallery shows none out of the folder), counted");
    const fromVault = across("---\nrelated: \"[[项目计划]]\"\n---\n\n见 [[项目计划#结论]]，![[项目计划]]\n", { was: B, from: "x.md", now: B, read: { docs: [{ path: "项目计划.md" }, { path: "x.md" }] }, also: [[P.join(B, "项目计划.md"), P.join(A, "项目计划.md")]] });
    assert.equal(fromVault.text, "---\nrelated: \"[[项目计划]]\"\n---\n\n见 [项目计划 > 结论](../甲/项目计划.md#结论)，![[项目计划]]\n");
    assert.deepEqual([fromVault.left, fromVault.wikis], [{ props: 1, embeds: 1 }, 1]);
    // A Gallery document that stays: its <a> written, its <img> left (counted).
    const page = across(gallery("周报", "<p><a href=\"./项目计划.md#b1\">计划</a> <img src=\"图.png\"></p>"), { format: "gallery-html", from: "周报.html", now: A, also: moves });
    assert.match(page.text, /<a href="\.\.\/乙库\/项目计划\.md#b1">计划<\/a> <img src="图\.png">/);
    assert.deepEqual(page.left, { pictures: 1 });
    // What stays and names what stays: nothing; a reference out of every registered folder: as written; one that leads nowhere already
    // (no file there, nothing moves it): as written.
    assert.equal(across("[x](x.md) [远](../../外/项目计划.md)\n", { from: "a.md", now: A, also: moves }).changes.length, 0);
    assert.equal(across("[没](没有.md)\n", { from: "a.md", to: "a.md", found: () => false }).changes.length, 0, "it leads nowhere already");
    // `only`: a batch's item writes its files as it goes, its pages once all are across.
    const both = "[页](笔记/会议记录.md) ![图](图.png)\n";
    const also = [[P.join(A, "图.png"), P.join(B, "assets/图.png")]];
    assert.equal(across(both, { from: "a.md", also, only: "files" }).text, "[页](笔记/会议记录.md) ![图](assets/图.png)\n");
    assert.equal(across(both, { from: "a.md", also, only: "pages" }).text, "[页](../甲/笔记/会议记录.md) ![图](图.png)\n");
  }
  // Another drive (path.win32): a Markdown file's link left, counted; a Gallery document's written as a file: URL; a UNC path the same.
  {
    const D = "D:\\甲";
    const E = "E:\\乙";
    const W = path.win32;
    const run = (text, { format = "markdown", to = E } = {}) => relinkAcross(text, {
      format, was: { root: D, path: "a.md" }, now: { root: D, path: "a.md" }, roots: [D, to], platform: "win32",
      moved: (file) => (W.relative(W.join(D, "计划.md"), file) === "" ? W.join(to, "计划.md") : null), read: { dialect: plain, docs: [], exists: () => true },
    });
    const markdown = run("[计划](计划.md#结论)\n");
    assert.deepEqual([markdown.changes.length, markdown.left], [0, { drives: 1 }]);
    const html = run(gallery("a", "<p><a href=\"计划.md#b1\">计划</a></p>"), { format: "gallery-html" });
    assert.match(html.text, /<a href="file:\/\/\/E:\/乙\/计划\.md#b1">/, html.text);
    assert.equal(mentionTakes("relative", "file:///E:/乙/计划.md"), true, "a page block of another drive: the relative rule takes it");
    const unc = run("[计划](计划.md)\n", { to: "\\\\server\\share\\乙" });
    assert.deepEqual([unc.changes.length, unc.left], [0, { drives: 1 }], "a UNC path: no relative path reaches it");
  }
  // relinkHtml's own rule unchanged without `across`.
  assert.equal(relinkHtml("<a href=\"a.md\">a</a>", { from: "x.html", to: "子/x.html" }).text, "<a href=\"../a.md\">a</a>");
}

// ---------- the lifecycle: moveAcross on two folders' runtimes ----------
const files = sharedFileRegistry();
const states = createDocumentStates();
// What a move's rename does, where a scenario says (by the name it moves): "fail", or a hook run first.
const faults = new Map();
const lifecycle = createDocumentLifecycle({
  files, states, logger: quiet,
  rename: async (from, to) => {
    const fault = faults.get(path.basename(from));
    if (typeof fault === "function") await fault(from, to);
    if (fault === "fail") throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
    return moveNoReplace(from, to);
  },
});
const runtimes = new Map();
let made = 0;
// A folder of these files under a base of its own (`name` its folder's name: what a relative path across folders says) and its runtime.
async function folder(name, contents, base = path.join(temporary, `base${++made}`)) {
  const root = path.join(base, name);
  await fs.mkdir(root, { recursive: true });
  for (const [relative, text] of Object.entries(contents)) await write(path.join(root, ...relative.split("/")), text);
  const id = `fp-${newFolderId()}`;
  const runtime = createFolderRuntime({ id, root, state: path.join(temporary, `s${++made}`), watch: false, logger: quiet, lifecycle });
  await runtime.ready;
  runtimes.set(id, runtime);
  const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  return {
    root, id, runtime, base, idAt, side: () => runtime.side(),
    doc: (relative) => ({ doc: idAt(relative) }),
    read: (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8"),
    bytes: (relative) => fs.readFile(path.join(root, ...relative.split("/"))),
    there: (relative) => exists(path.join(root, ...relative.split("/"))),
    put: (relative, text) => write(path.join(root, ...relative.split("/")), text),
  };
}
// The user's example (three files of a sample folder of theirs, one moved into a vault): two folders side by side.
const PLAN = "# 项目计划\n\n去看 [另一篇笔记的结论](笔记/会议记录.md#结论)，或者跳到本页的 [表格](#表格)。\n\n![架构图](assets/diagram.png)\n\n## 表格\n";
const MEETING = "# 会议记录\n\n回到 [演示文档](../项目计划.md)。\n\n## 结论\n";
const WEEKLY = gallery("本周进展（图文）", "<p>见 <a href=\"./项目计划.md\">项目计划</a>。</p>");
const pair = async () => {
  const base = path.join(temporary, `pair${++made}`);
  const src = await folder("甲", { "项目计划.md": PLAN, "笔记/会议记录.md": MEETING, "本周进展（图文）.html": WEEKLY, "assets/diagram.png": PNG }, base);
  const dst = await folder("乙库", { ".obsidian/app.json": "{}", "x.md": "# X\n" }, base);
  return { src, dst };
};

try {
  // The question: the other two documents (its own link never asked about), an example of what is written.
  {
    const { src, dst } = await pair();
    const weekly = src.idAt("本周进展（图文）.html");
    assert.equal(src.runtime.store().recordOf(weekly).format, "web-html", "an .html not opened yet: a plain page's record");
    const plan = src.idAt("项目计划.md");
    const ask = await lifecycle.moveAcross(src.side(), dst.side(), { fileId: plan, to: "" });
    assert.deepEqual([ask.ask, ask.broken, ask.count, [...ask.names].sort(), ask.more, ask.pages, ask.left, ask.inbound, ask.outbound], [true, true, 2, ["会议记录.md", "本周进展（图文）.html"].sort(), false, undefined, undefined, 2, 1], JSON.stringify(ask));
    const samples = { "会议记录.md": { before: "../项目计划.md", after: "../../乙库/项目计划.md" }, "本周进展（图文）.html": { before: "./项目计划.md", after: "../乙库/项目计划.md" } };
    assert.deepEqual(ask.sample, { name: ask.sample.name, ...samples[ask.sample.name] }, JSON.stringify(ask.sample));
    assert.ok(await src.there("项目计划.md"), "asked: nothing moved");
    // keep: its own links written, the other two as they were.
    const kept = await lifecycle.moveAcross(src.side(), dst.side(), { fileId: plan, to: "", links: "keep" });
    assert.deepEqual([kept.moved, kept.copied, kept.updated, kept.missed, kept.broken], [true, ["assets/diagram.png"], 0, [], 2], JSON.stringify(kept));
    assert.equal(await dst.read("项目计划.md"), PLAN.replace("(笔记/会议记录.md#结论)", "(../甲/笔记/会议记录.md#结论)"));
    assert.deepEqual([await src.read("笔记/会议记录.md"), await src.read("本周进展（图文）.html")], [MEETING, WEEKLY]);
  }
  // update: the three files as they should be; the .html not opened yet said a Gallery document first, written by its engine.
  {
    const { src, dst } = await pair();
    const weekly = src.idAt("本周进展（图文）.html");
    // Another program writes the meeting notes after the question: its words kept, the link written into them.
    await lifecycle.moveAcross(src.side(), dst.side(), { fileId: src.idAt("项目计划.md"), to: "" });
    await src.put("笔记/会议记录.md", `${MEETING}\n外面加的一行。\n`);
    const done = await lifecycle.moveAcross(src.side(), dst.side(), { fileId: src.idAt("项目计划.md"), to: "", links: "update" });
    assert.deepEqual([done.moved, done.updated, done.missed, done.broken, done.wikis, done.left], [true, 2, [], 0, 0, {}], JSON.stringify(done));
    assert.equal(await dst.read("项目计划.md"), PLAN.replace("(笔记/会议记录.md#结论)", "(../甲/笔记/会议记录.md#结论)"));
    assert.equal(await src.read("笔记/会议记录.md"), `${MEETING.replace("(../项目计划.md)", "(../../乙库/项目计划.md)")}\n外面加的一行。\n`, "another program's words kept");
    assert.equal(src.runtime.store().recordOf(weekly).format, "gallery-html", "said a Gallery document before it was written");
    const html = await src.read("本周进展（图文）.html");
    assert.ok(html.includes('<a href="../乙库/项目计划.md">项目计划</a>'), html);
    // And back where it came from, "update": its picture there still, the same bytes (no refusal), each link where it led.
    const back = await lifecycle.moveAcross(dst.side(), src.side(), { fileId: dst.idAt("项目计划.md"), to: "", links: "update" });
    assert.deepEqual([back.ok, back.moved, back.copied, back.updated], [true, true, [], 2], JSON.stringify(back));
    assert.equal(await src.read("项目计划.md"), PLAN, "its own links as they were, byte for byte");
    assert.equal(await src.read("笔记/会议记录.md"), `${MEETING}\n外面加的一行。\n`);
    assert.ok((await src.read("本周进展（图文）.html")).includes('<a href="项目计划.md">项目计划</a>'));
    assert.ok((await dst.bytes("assets/diagram.png")).equals(PNG), "the copy it took over stays (another document may use it)");
  }
  // Only its own links to write: not asked, moved and written at once.
  {
    const base = path.join(temporary, `own${++made}`);
    const src = await folder("甲", { "a.md": "# A\n\n[B](b.md) [网](https://example.com)\n", "b.md": "# B\n" }, base);
    const dst = await folder("乙", { "x.md": "# X\n" }, base);
    const done = await lifecycle.moveAcross(src.side(), dst.side(), { fileId: src.idAt("a.md"), to: "" });
    assert.deepEqual([done.ask, done.moved, done.updated], [undefined, true, 0], JSON.stringify(done));
    assert.equal(await dst.read("a.md"), "# A\n\n[B](../甲/b.md) [网](https://example.com)\n");
  }
  // A vault's note embedding a picture by its name (`![[图.png]]`, the vault's attachment folder's): copied along; into a folder that
  // reads no wikilink a Markdown picture (the plain folder's own lookup by name finds the copy, which no embed there reads: the
  // review of 052-across-links), into another vault the embed as it was (that vault finds the copy by its name).
  {
    const base = path.join(temporary, `embed${++made}`);
    const note = "# N\n\n![[图.png]]\n";
    const src = await folder("甲库", { ".obsidian/app.json": "{\"attachmentFolderPath\":\"附件\"}", "n.md": note, "m.md": note, "附件/图.png": PNG }, base);
    const plain = await folder("乙", { "x.md": "# X\n" }, base);
    const vault = await folder("丙库", { ".obsidian/app.json": "{}", "x.md": "# X\n" }, base);
    const toPlain = await lifecycle.moveAcross(src.side(), plain.side(), { fileId: src.idAt("n.md"), to: "" });
    assert.deepEqual([toPlain.moved, toPlain.copied], [true, ["assets/图.png"]], JSON.stringify(toPlain));
    assert.equal(await plain.read("n.md"), "# N\n\n![](assets/图.png)\n");
    const toVault = await lifecycle.moveAcross(src.side(), vault.side(), { fileId: src.idAt("m.md"), to: "" });
    assert.deepEqual([toVault.moved, toVault.copied], [true, ["assets/图.png"]], JSON.stringify(toVault));
    assert.equal(await vault.read("m.md"), note);
  }
  // A vault's link read again after the move (an "update" writes it then): the file beside it gone, a vault would read it from its
  // root, where another file of that name is; read as it was before the move, it leads to the one that moved and is written so.
  {
    const base = path.join(temporary, `vault${++made}`);
    const src = await folder("甲库", { ".obsidian/app.json": "{}", "子/a.md": "# A\n", "a.md": "# 根上的 A\n", "子/b.md": "# B\n\n[x](a.md)\n" }, base);
    const dst = await folder("乙", { "x.md": "# X\n" }, base);
    const asked = await lifecycle.moveAcross(src.side(), dst.side(), { fileId: src.idAt("子/a.md"), to: "" });
    assert.deepEqual([asked.ask, asked.count, asked.names], [true, 1, ["b.md"]], JSON.stringify(asked));
    const done = await lifecycle.moveAcross(src.side(), dst.side(), { fileId: src.idAt("子/a.md"), to: "", links: "update" });
    assert.deepEqual([done.moved, done.updated, done.missed], [true, 1, []], JSON.stringify(done));
    assert.equal(await src.read("子/b.md"), "# B\n\n[x](../../乙/a.md)\n", "the one that moved, not the root's a.md");
    // A folder of the vault moved: a wikilink by the name of a document in it (which never says the folder's name) found and written.
    const dir = await folder("丙库", { ".obsidian/app.json": "{}", "项目/计划.md": "# 计划\n", "留.md": "# 留\n\n见 [[计划]]。\n" }, base);
    const asked2 = await lifecycle.moveAcross(dir.side(), dst.side(), { dir: "项目", to: "" });
    assert.deepEqual([asked2.ask, asked2.count, asked2.names, asked2.wikis], [true, 1, ["留.md"], 1], JSON.stringify(asked2));
    const done2 = await lifecycle.moveAcross(dir.side(), dst.side(), { dir: "项目", to: "", links: "update" });
    assert.deepEqual([done2.moved, done2.updated, done2.wikis], [true, 1, 1], JSON.stringify(done2));
    assert.equal(await dir.read("留.md"), "# 留\n\n见 [计划](../乙/项目/计划.md)。\n");
  }
  // A document that could not be written (its write fails): named in `missed`, its file as it was; a plain page never written, named
  // too, counted as left.
  {
    const base = path.join(temporary, `miss${++made}`);
    const page = "<!doctype html><html><head><title>页</title></head><body><a href=\"a.md\">A</a></body></html>\n";
    const src = await folder("甲", { "a.md": "# A\n", "b.md": "# B\n\n[A](a.md)\n", "c.md": "# C\n\n[A](a.md)\n", "页.html": page }, base);
    const dst = await folder("乙", { "x.md": "# X\n" }, base);
    const side = src.side();
    const stuck = src.idAt("c.md");
    const failing = { ...side, rewrite: (docId, change, options) => (docId === stuck ? Promise.resolve({ ok: false }) : side.rewrite(docId, change, options)) };
    const asked = await lifecycle.moveAcross(failing, dst.side(), { fileId: src.idAt("a.md"), to: "" });
    assert.deepEqual([asked.count, asked.pages, asked.left], [3, 1, { pages: 1 }], JSON.stringify(asked));
    const done = await lifecycle.moveAcross(failing, dst.side(), { fileId: src.idAt("a.md"), to: "", links: "update" });
    assert.deepEqual([done.moved, done.updated, [...done.missed].sort(), done.broken, done.left], [true, 1, ["c.md", "页.html"].sort(), 2, { pages: 1 }], JSON.stringify(done));
    assert.deepEqual([await src.read("b.md"), await src.read("c.md"), await src.read("页.html")], ["# B\n\n[A](../乙/a.md)\n", "# C\n\n[A](a.md)\n", page]);
  }
  // There and back: the picture in the old folder another file now (different bytes): refused, as ever; one the user had there with
  // the same bytes used as it is, and never taken away by a move that fails.
  {
    const base = path.join(temporary, `back${++made}`);
    const src = await folder("甲", { "a.md": "# A\n\n![图](assets/p.png)\n", "assets/p.png": PNG }, base);
    const dst = await folder("乙", { "x.md": "# X\n" }, base);
    assert.equal((await lifecycle.moveAcross(src.side(), dst.side(), { fileId: src.idAt("a.md"), to: "" })).moved, true);
    await src.put("assets/p.png", Buffer.concat([PNG, Buffer.from("改")]));
    const clash = await lifecycle.moveAcross(dst.side(), src.side(), { fileId: dst.idAt("a.md"), to: "" });
    assert.deepEqual([clash.ok, clash.reason], [false, "refs"], JSON.stringify(clash));
    assert.match(clash.message.message ?? clash.message, /已经有同名的/);
    await src.put("assets/p.png", PNG);
    faults.set("a.md", "fail");
    const failed = await lifecycle.moveAcross(dst.side(), src.side(), { fileId: dst.idAt("a.md"), to: "" });
    faults.clear();
    assert.deepEqual([failed.ok, failed.reason], [false, "move"], JSON.stringify(failed));
    assert.ok((await src.bytes("assets/p.png")).equals(PNG), "the user's picture, used as it is, still there after the move failed");
    assert.ok(await dst.there("a.md"), "the document where it was");
    const back = await lifecycle.moveAcross(dst.side(), src.side(), { fileId: dst.idAt("a.md"), to: "" });
    assert.deepEqual([back.moved, back.copied], [true, []], JSON.stringify(back));
    assert.equal(await src.read("a.md"), "# A\n\n![图](assets/p.png)\n");
  }

  // ---------- a batch across: written once all are across ----------
  const across = createAcrossBatches({ lifecycle, open: async (id) => runtimes.get(id) ?? null, logger: quiet });
  const planOf = async (from, to, into, items) => (await across.post({ step: "plan", from: from.id, to: to.id, into, items }))[1];
  const runOf = async (batch, more = {}) => (await across.post({ step: "run", batch, ...more }))[1];
  // Two from two subfolders, linking each other and back to the old folder; the one that stays links to one of them.
  {
    const base = path.join(temporary, `batch${++made}`);
    const src = await folder("甲", { "子一/a.md": "# A\n\n[B](../子二/b.md) [回](../留.md)\n", "子二/b.md": "# B\n\n[A](../子一/a.md#x) [回](../留.md)\n", "留.md": "# 留\n\n[A](子一/a.md)\n" }, base);
    const dst = await folder("乙", { "归/x.md": "# X\n" }, base);
    const plan = await planOf(src, dst, "归", [src.doc("子一/a.md"), src.doc("子二/b.md")]);
    assert.deepEqual([plan.ask, plan.impact.links.count, plan.impact.links.names], ["links", 1, ["留.md"]], JSON.stringify(plan.impact.links));
    const asked = await runOf(plan.batch);
    assert.deepEqual([asked.ask, asked.count], ["links", 1]);
    const done = await runOf(plan.batch, { links: "update" });
    assert.deepEqual([done.results.map((each) => each.state), done.updated, done.missed, done.unasked], [["done", "done"], 1, [], undefined], JSON.stringify(done));
    assert.deepEqual([await dst.read("归/a.md"), await dst.read("归/b.md"), await src.read("留.md")], ["# A\n\n[B](b.md) [回](../../甲/留.md)\n", "# B\n\n[A](a.md#x) [回](../../甲/留.md)\n", "# 留\n\n[A](../乙/归/a.md)\n"]);
  }
  // A folder whole: its links inside as they were, its links out written, the links into it written.
  {
    const base = path.join(temporary, `batch${++made}`);
    const src = await folder("甲", { "项目/a.md": "# A\n\n[B](子/b.md) [外](../外.md) [根](/项目/子/b.md)\n", "项目/子/b.md": "# B\n\n[A](../a.md)\n", "外.md": "# 外\n\n[A](项目/a.md) [B](项目/子/b.md)\n" }, base);
    const dst = await folder("乙", { "x.md": "# X\n" }, base);
    const plan = await planOf(src, dst, "", [{ dir: "项目" }]);
    assert.deepEqual([plan.ask, plan.impact.links.count, plan.impact.links.names], ["links", 1, ["外.md"]]);
    const done = await runOf(plan.batch, { links: "update" });
    assert.deepEqual([done.results.map((each) => each.state), done.updated], [["done"], 1], JSON.stringify(done));
    assert.deepEqual([await dst.read("项目/a.md"), await dst.read("项目/子/b.md"), await src.read("外.md")], ["# A\n\n[B](子/b.md) [外](../../甲/外.md) [根](/项目/子/b.md)\n", "# B\n\n[A](../a.md)\n", "# 外\n\n[A](../乙/项目/a.md) [B](../乙/项目/子/b.md)\n"]);
  }
  // One fails half way: the links written for where each is in the end (the one that failed where it stayed).
  {
    const base = path.join(temporary, `batch${++made}`);
    const src = await folder("甲", { "a.md": "# A\n\n[B](b.md) [C](c.md)\n", "b.md": "# B\n\n[A](a.md) [C](c.md)\n", "c.md": "# C\n\n[A](a.md)\n", "留.md": "[A](a.md) [B](b.md)\n" }, base);
    const dst = await folder("乙", { "x.md": "# X\n" }, base);
    const plan = await planOf(src, dst, "", ["a.md", "b.md", "c.md"].map(src.doc));
    faults.set("b.md", "fail");
    const done = await runOf(plan.batch, { links: "update" });
    faults.clear();
    assert.deepEqual([done.results.map((each) => each.state), done.updated, done.missed], [["done", "failed", "done"], 2, []], JSON.stringify(done));
    assert.deepEqual([await dst.read("a.md"), await src.read("b.md"), await dst.read("c.md"), await src.read("留.md")], [
      "# A\n\n[B](../甲/b.md) [C](c.md)\n", "# B\n\n[A](../乙/a.md) [C](../乙/c.md)\n", "# C\n\n[A](a.md)\n", "[A](../乙/a.md) [B](b.md)\n",
    ]);
  }
} finally {
  for (const runtime of runtimes.values()) await runtime.close().catch(() => {});
}

console.log("Checked a document moved into another registered folder (052-across-links): relinkAcross on plain folders and vaults both ways (each written address read back to the same file, wikilinks written as Markdown links where they reach no more, what is left counted, another drive), and moveAcross and a batch across on temporary folders (only the other documents asked about, keep and update, an .html not opened yet said first, a write that fails, a plain page, there and back with the picture there already, a different one refused, the user's never taken away, a batch written once all are across, a folder whole, one that fails half way).");
