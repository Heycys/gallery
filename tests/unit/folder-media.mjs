import { openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// The pictures, PDFs, sounds and videos a folder's column lists (0.5.5; docs/folders.md "Which formats show"):
//   1. which of them are attachments (src/server/folder-scan.mjs attachmentsApart);
//   2. 文档 lists the others after each level's documents, as file rows by their names; a folder of attachments alone is no row; a kind
//      unticked is neither listed nor found by quick open; the settings' and the vault's place for attachments left out; none has a record;
//   3. news of them, and a folder whose files are only looked over (the watcher silent) opening none of them;
//   4. what 添加文件夹… and gallery folder add count of them.

const { attachmentsApart, previewFolder } = await import("../../src/server/folder-scan.mjs");
const { lookOver } = await import("../../src/server/folder-look.mjs");
const DATA = process.env.GALLERY_DATA_DIR;
const closers = [];

try {
  // ---------- 1. ----------
  {
    const listed = (place, ...paths) => paths.filter((each) => !attachmentsApart(place)(each));
    const names = ["a.png", "x/a.png", "assets/a.png", "x/Assets/y/a.png", "周报.assets/a.png", "page_files/a.png", "my assets/a.png", "assets.png"];
    assert.deepEqual(listed("", ...names), ["a.png", "x/a.png", "my assets/a.png", "assets.png"], "assets, Typora's, a saved page's: on any level, any case");
    for (const place of [undefined, null, "/", "./", "."]) assert.deepEqual(listed(place, "a.png", "x/a.png"), ["a.png", "x/a.png"], `${place}: beside the notes, nothing told apart`);
    assert.deepEqual(listed("附件", "附件/a.png", "附件/b/a.png", "x/附件/a.png", "附件二/a.png"), ["x/附件/a.png", "附件二/a.png"], "a folder from the root");
    assert.deepEqual(listed("./图/存", "图/存/a.png", "x/图/存/a.png", "x/图/a.png"), ["x/图/a.png"], "a folder beside each note");
    assert.deepEqual(listed("Files\\Pics/", "files/pics/a.png", "files/a.png"), ["files/a.png"]);
  }

  // ---------- 2. ----------
  const files = {
    "a.md": "# a\n\n![](assets/in.png)\n",
    "z.png": "p", "B.pdf": "p", "song.mp3": "p", "clip.mp4": "p", "pack.zip": "p",
    "assets/in.png": "p",
    "照片/1.jpg": "p", "照片/2.JPG": "p",
    "稿子/b.md": "# b\n", "稿子/图/c.png": "p", "稿子/b.assets/d.png": "p",
    "只有附件/assets/e.png": "p",
    "node_modules/m/f.png": "p", ".cache/g.png": "p",
  };
  const at = await openFolder({ files });
  closers.push(at);
  const level = async (dir = "") => (await at.get(`/__gallery/folder/level?view=documents&dir=${encodeURIComponent(dir)}&start=0&limit=200`)).body;
  const rows = async (dir = "") => (await level(dir)).rows?.map((row) => `${row.kind}:${row.name}`) ?? null;
  const named = async (words) => (await at.runtime.names(words, { previews: true })).results.map((file) => file.path);
  const set = async (change) => assert.equal((await at.post("/__gallery/folder/settings", change)).status, 200);
  assert.deepEqual(await rows(), ["dir:稿子", "dir:照片", "doc:a.md", "file:B.pdf", "file:clip.mp4", "file:song.mp3", "file:z.png"], "after the documents; no zip, no folder of attachments");
  assert.deepEqual(await rows("照片"), ["file:1.jpg", "file:2.JPG"]);
  assert.deepEqual(await rows("稿子"), ["dir:图", "doc:b.md"]);
  assert.deepEqual(at.runtime.store().list().map((doc) => doc.path).sort(), ["a.md", "稿子/b.md"], "none of them has a record");
  assert.deepEqual((await at.get("/__gallery/folder/first?dir=")).body.doc?.name, "a.md");
  assert.deepEqual(await named("song"), ["song.mp3"]);

  await set({ hidden: ["image", "audio"] });
  assert.deepEqual(await rows(), ["dir:稿子", "doc:a.md", "file:B.pdf", "file:clip.mp4"], "unticked: none of them, nor a folder of them alone");
  assert.deepEqual([await named("song"), await named("clip")], [[], ["clip.mp4"]], "nor quick open's");
  assert.equal((await level()).extras, "yes", "其他文件 leads to them");
  await set({ hidden: [] });

  await set({ attachments: "./图" });
  assert.deepEqual(await rows("稿子"), ["doc:b.md"], "the settings' place for attachments");
  await set({ attachments: "" });
  assert.deepEqual(await rows("稿子"), ["dir:图", "doc:b.md"]);
  await fs.mkdir(path.join(at.root, ".obsidian"));
  await fs.writeFile(path.join(at.root, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "照片" }));
  assert.equal((await at.post("/__gallery/folder/refresh", {})).status, 200);
  assert.ok(!(await rows()).includes("dir:照片"), "the vault's place, read again by a refresh");

  // One of the folder's own formats says the extension: its chip's, not 图片's.
  await set({ formats: [{ id: "f-png00001", name: "图片", extensions: [".png"] }], hidden: ["image"] });
  assert.ok((await rows()).includes("file:z.png"), "a format of the folder's own made before 0.5.5 goes on as it was");
  await set({ formats: [], hidden: [] });

  // ---------- 3. ----------
  await at.write("稿子/新.webp", "p");
  assert.deepEqual(await rows("稿子"), ["dir:图", "doc:b.md", "file:新.webp"]);
  await fs.rm(path.join(at.root, "稿子", "新.webp"));
  await at.runtime.noticed(["稿子/新.webp"]);
  assert.deepEqual(await rows("稿子"), ["dir:图", "doc:b.md"]);
  {
    const looked = [];
    let left = true;
    const run = {
      running: () => left, heldCount: () => (left ? 1 : 0), settled: async () => {}, unresolvedMap: () => new Map(),
      drain: () => { left = false; return { extra: 0, dirs: [], files: [["a.md", "markdown"]], custom: [["z.png", "image"], ["x.py", "f-python01"]] }; },
    };
    const own = { files: () => ["a.md", "z.png", "x.py"], lists: () => true, bare: (relative) => relative === "z.png", dirs: new Set(), state: () => null, evidence: () => null, seen: () => true };
    const found = await lookOver({ run, own, statOf: async (relative) => { looked.push(relative); return {}; }, breath: { due: () => false, taken: async () => {} } });
    assert.deepEqual([looked.sort(), [...found.paths]], [["a.md", "x.py"], []], "a picture listed by its name alone is looked at by its name alone");
  }

  // A folder of pictures alone is put in the reader's order as any folder of the column.
  await at.write("甲/一.png", "p");
  await at.write("乙/二.md", "b\n");
  assert.equal((await at.post("/__gallery/folder/refresh", {})).status, 200);
  const dirsNow = async () => (await rows()).filter((row) => row.startsWith("dir:"));
  const before = await dirsNow();
  assert.ok(before.includes("dir:甲") && before.includes("dir:乙"), JSON.stringify(before));
  const turned = ["甲", "乙", ...before.map((row) => row.slice(4)).filter((dir) => dir !== "甲" && dir !== "乙")];
  assert.equal((await at.post("/__gallery/folder/order", { dir: "", folders: turned })).status, 200);
  assert.deepEqual(await dirsNow(), turned.map((dir) => `dir:${dir}`), "a folder of pictures stands where the reader put it");
  const moved = await at.post("/__gallery/folder/order", { dir: "", move: ["dir:甲"], after: "dir:乙" });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.deepEqual((await dirsNow()).slice(0, 2), ["dir:乙", "dir:甲"], "and is dragged as any other");

  // ---------- 4. ----------
  {
    const root = path.join(DATA, "media-count");
    const write = async (relative) => {
      await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
      await fs.writeFile(path.join(root, relative), "x");
    };
    for (const relative of ["图/1.png", "图/2.png", "2024/3.pdf", "assets/4.png", "b.assets/5.png", "a.zip"]) await write(relative);
    let seen = await previewFolder(root);
    assert.deepEqual([seen.documents, seen.media, seen.folders], [0, { image: 2, pdf: 1 }, 2], "no document: in how many folders they are");
    for (const relative of ["表/一.xlsx", "表/二.xlsm", "表/三.csv"]) await write(relative);
    seen = await previewFolder(root);
    assert.deepEqual([seen.documents, seen.data, seen.media, seen.folders], [3, 3, { image: 2, pdf: 1 }, 1], "workbooks are tables; the folders are the documents'");
    await fs.mkdir(path.join(root, ".obsidian"));
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "图" }));
    assert.deepEqual((await previewFolder(root)).media, { pdf: 1 }, "none of the vault's attachments");
  }
} finally {
  for (const at of closers) await at.close().catch(() => {});
}
console.log("folder-media: ok");
