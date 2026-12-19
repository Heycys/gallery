import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SKIPPED } from "../../src/server/folder-scan.mjs";
import { DISK_PICTURES, absoluteAddress, awayReason, diskPictures, noteOf, pictureBytes, pictureCopy, pictureSource } from "../../src/transfer/disk-pictures.mjs";
import { awayPictures, convertForImport, importIntoDirectory, missingPictures } from "../../src/transfer/folder-import.mjs";
import { markdownImport } from "../../src/transfer/convert/markdown-import.mjs";
import { importFiles, importMarkdown } from "../../src/transfer/import.mjs";
import { uploadStore } from "../../src/transfer/uploads.mjs";
import { runJob } from "../../src/transfer/jobs.mjs";
import { IMPORT_LIMIT, setPathOf } from "../../src/shared/import-types.mjs";
import { PASSED_FOLDERS, chosenFolderFiles, droppedFiles, folderImportSet, passedName, pictureName } from "../../src/shared/dropped-files.mjs";

// The pictures of a Markdown or HTML file brought in with it (import-pictures, the user's 2026-12-17: 导入 .md 带相对路径图片; docs/folders.md
// "Importing", "Pictures of the disk"; docs/workbench.md "Import and export").
//   - A file of the disk (gallery import, the desktop app's 导入 by its path: src/transfer/disk-pictures.mjs): its pictures read from its
//     folder and the folders in it alone: one up a folder (`..`, %-escaped, a backslash), through a junction or a link out, a full path
//     (a drive's, a UNC path, file:), a secret's folder, a text named x.png, one over the limits refused and said why; the file and its
//     pictures never written; each picture copied once into the import's scratch folder as it is read, that copy written.
//   - Uploads of a folder (dropped, 选择文件夹: names with paths, setPathOf): each page's pictures by their paths, two of one name in two
//     folders never taken for each other, a page's own folder its "/" (markdownImport's setPictures, importFiles' context); files chosen
//     alone by their names, as before.
//   - An HTML file of the disk finds the pictures beside it as a Markdown file does.
//   - The workbench's reader of a dropped folder (src/shared/dropped-files.mjs): entries read through (a batch at a time), dot names and
//     the folders the column passes over left out (never the folder dropped or chosen itself, whatever its name), which files go up
//     (pages, and the pictures a page names).
//   - A picture not brought in (import-pictures' check, 2026-12-17): in every import an empty picture block in its place (one in a
//     paragraph's words left out), never a picture pointing at nothing nor one taken out unsaid (an HTML file uploaded alone said too);
//     said with its reason, one out of the folder apart (`away`: outside, a full path) from one not there.
//   - A file of the disk with the pictures dropped with it (`given`: the desktop app's 导入 by its path, the review's): one its folder
//     does not give (../pics/a.png, a Mac's /Users/… path) found among them by its name; the file itself by its real path.
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-import-pictures-")));
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
};
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
// Two other pictures (another byte at the end of each: a PNG of other bytes, as a picture of another name in another folder would be).
const RED = Buffer.concat([PNG, Buffer.from([1])]);
const BLUE = Buffer.concat([PNG, Buffer.from([2])]);
const keptAs = (bytes) => `image-${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.png`;
const statOf = async (file) => {
  const stat = await fs.stat(file);
  return [stat.size, stat.mtimeMs];
};

// ---------- the boundary (diskPictures) ----------
const root = path.join(temporary, "disk");
const folder = path.join(root, "文档");
const doc = await write(path.join(folder, "说明.md"), "x");
await write(path.join(folder, "a.png"), PNG);
await write(path.join(folder, "子", "b.png"), PNG);
await write(path.join(folder, "子 目录", "c d.png"), PNG);
await write(path.join(folder, ".attachments", "e.png"), PNG);
await write(path.join(folder, ".git", "x.png"), PNG);
await write(path.join(folder, "fake.png"), "<html>not a picture</html>");
await write(path.join(folder, "words.txt"), "words");
await write(path.join(root, "out.png"), PNG);
await write(path.join(root, "外", "c.png"), PNG);
let junction = false;
try {
  await fs.symlink(path.join(root, "外"), path.join(folder, "链"), "junction");
  junction = true;
} catch {} // no junctions here: that part is skipped
let link = false;
try {
  await fs.symlink(path.join(root, "out.png"), path.join(folder, "link.png"), "file");
  link = true;
} catch {} // a symbolic link to a file needs a right Windows gives few: skipped where there is none
const find = diskPictures(doc);
const ok = (address, target) => {
  const found = find(address);
  assert.ok(!found.refused, `${address}: ${JSON.stringify(found)}`);
  assert.equal(found.target, target, address);
  return found;
};
const refused = (address, reason) => assert.equal(find(address).refused, reason, `${address}: ${JSON.stringify(find(address))}`);
ok("a.png", "a.png");
ok("./a.png", "a.png");
ok("/a.png", "a.png"); // a leading "/" from the file's folder (as the import always read one)
ok("a.png?v=2#top", "a.png");
ok("子/b.png", "子/b.png");
ok("子\\b.png", "子/b.png");
ok("%E5%AD%90/b.png", "子/b.png");
ok("子%2Fb.png", "子/b.png");
ok("子 目录/c%20d.png", "子 目录/c d.png");
ok("子/../a.png", "a.png");
ok(".attachments/e.png", ".attachments/e.png"); // a hidden folder of pictures (an Obsidian vault's) is no secret
assert.equal(ok("a.png", "a.png").file, path.join(folder, "a.png"), "its real path");
for (const address of ["../out.png", "子/../../out.png", "%2E%2E/out.png", "..%2Fout.png", "..\\out.png", "..%5Cout.png", "../外/c.png"]) refused(address, "outside");
for (const address of [path.join(root, "out.png"), "C:/Windows/win.ini.png", "c:\\x.png", "\\\\server\\share\\x.png", `file:///${path.join(root, "out.png").replace(/\\/g, "/")}`]) refused(address, "absolute");
for (const address of [".git/x.png", "a.png::$DATA", "a.png.", "con.png", "nul/x.png", "//host/x.png", "没有.png", "%00.png"]) refused(address, "missing");
refused("子", "type"); // a folder: no picture by its name
refused("fake.png", "type"); // its bytes say it is none
refused("words.txt", "type");
refused("说明.md", "type");
if (junction) refused("链/c.png", "outside"); // a junction whose real path leaves the folder
if (link) refused("link.png", "outside"); // a symbolic link whose real path does
assert.equal(absoluteAddress("D:\\a.png") && absoluteAddress("file:x") && !absoluteAddress("a.png") && !absoluteAddress("/a.png"), true);
// Limits: each picture's bytes, how many, all of them together; one named twice counted once.
assert.deepEqual(DISK_PICTURES, { each: IMPORT_LIMIT, total: IMPORT_LIMIT, most: 1000 }, "the import's own limits");
assert.equal(diskPictures(doc, { limits: { each: PNG.length - 1, total: 1e9, most: 10 } })("a.png").refused, "size");
const one = diskPictures(doc, { limits: { each: 1e9, total: 1e9, most: 1 } });
assert.ok(one("a.png").file && one("./a.png").file, "the same picture twice: one");
assert.equal(one("子/b.png").refused, "many");
const two = diskPictures(doc, { limits: { each: 1e9, total: PNG.length * 2 - 1, most: 10 } });
assert.ok(two("a.png").file);
assert.equal(two("子/b.png").refused, "many", "past the total");
assert.ok(pictureBytes(PNG) && !pictureBytes(Buffer.from("hello")) && pictureBytes(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")));
for (const reason of ["outside", "absolute", "type", "size", "many", "missing"]) {
  assert.ok(noteOf("p.png", reason).includes("p.png") && noteOf("p.png", reason).endsWith("留成空的图片块"), reason);
  assert.ok(noteOf("p.png", reason, { kept: true }).endsWith("照原样留着") && noteOf("p.png", reason, { dropped: true }).endsWith("没有带进来"), reason);
}
assert.ok(awayReason("outside") && awayReason("absolute") && !awayReason("missing") && !awayReason("type"), "away: out of the folder, a full path");
// The file by its real path: one reached through a junction to its folder finds the pictures where it really is (a picture of that
// folder's own, never one "out of" the junction's).
if (junction) {
  const real = await write(path.join(root, "外", "note.md"), "![](c.png)\n");
  assert.ok(!diskPictures(path.join(folder, "链", "note.md"))("c.png").refused, "a file through a junction: its pictures where it really is");
  assert.ok(diskPictures(real)("c.png").file);
}
assert.equal(diskPictures(path.join(folder, "没有.md"))("a.png").refused, "missing", "a file not there: none read");
// pictureCopy: hashed and copied once as it is read; past its limit, no copy left.
const scratchCopies = await fs.mkdtemp(path.join(temporary, "copies-"));
const copied = await pictureCopy(path.join(folder, "a.png"), { scratch: scratchCopies });
assert.equal(copied.hash, createHash("sha256").update(PNG).digest("hex"));
assert.deepEqual(await fs.readFile(copied.file), PNG);
assert.ok(copied.file.startsWith(scratchCopies));
await assert.rejects(pictureCopy(path.join(folder, "a.png"), { scratch: scratchCopies, limit: 10 }));
assert.equal((await fs.readdir(scratchCopies)).length, 1, "a copy past its limit taken away");
// The file read is the file checked (its volume and file id): another put at its path after the check is refused, nothing copied.
const swap = path.join(temporary, "swap");
await fs.mkdir(swap);
await fs.writeFile(path.join(swap, "doc.md"), "![p](p.png)\n");
await fs.writeFile(path.join(swap, "p.png"), PNG);
const checked = diskPictures(path.join(swap, "doc.md"))("p.png");
assert.ok(checked.file && checked.id && typeof checked.id.ino === "string", JSON.stringify(Object.keys(checked)));
assert.ok((await pictureCopy(checked.file, { scratch: scratchCopies, same: checked.id })).file, "the file checked: read");
assert.deepEqual(pictureSource(checked).read(), PNG);
await fs.writeFile(path.join(swap, "q.png"), Buffer.concat([PNG, Buffer.from([9])]));
await fs.rename(path.join(swap, "q.png"), path.join(swap, "p.png"));
const copiesBefore = (await fs.readdir(scratchCopies)).length;
await assert.rejects(pictureCopy(checked.file, { scratch: scratchCopies, same: checked.id }), /changed after it was checked/);
assert.throws(() => pictureSource(checked).read(), /changed after it was checked/);
await assert.rejects(pictureSource(checked).file(scratchCopies), /changed after it was checked/);
assert.equal((await fs.readdir(scratchCopies)).length, copiesBefore, "another file at its path: nothing copied");

// ---------- a Markdown file of the disk (gallery import, the desktop app's 导入 by its path) ----------
const project = path.join(temporary, "project");
const notes = await write(path.join(project, "notes", "周报.md"), [
  "# 周报", "", "![同级](a.png)", "", "![子目录](img/b.png)", "", "![根](/a.png)", "", "![上一级](../up.png)", "",
  "![完整路径](" + path.join(project, "up.png").replace(/\\/g, "/") + ")", "", "![假的](fake.png)", "", `<img src="img/b.png">`, "",
  ...(junction ? ["![链](链/c.png)", ""] : []), "![网上](https://example.com/x.png)", "",
].join("\n"));
await write(path.join(project, "notes", "a.png"), RED);
await write(path.join(project, "notes", "img", "b.png"), BLUE);
await write(path.join(project, "notes", "fake.png"), "not a picture");
await write(path.join(project, "up.png"), PNG);
if (junction) await fs.symlink(path.join(root, "外"), path.join(project, "notes", "链"), "junction");
const before = await Promise.all([notes, path.join(project, "notes", "a.png"), path.join(project, "notes", "img", "b.png")].map(statOf));
const scratch = await fs.mkdtemp(path.join(temporary, "scratch-"));
const { pages: [page] } = await convertForImport({ file: notes, scratch });
const shown = [...page.text.matchAll(/<img[^>]*src="([^"]+)"/g)].map((match) => match[1]);
assert.deepEqual(shown.filter((src) => src.startsWith("assets/")).sort(), [keptAs(RED), keptAs(RED), keptAs(BLUE), keptAs(BLUE)].map((name) => `assets/${name}`).sort(), `the pictures in its folder and its subfolder: ${shown}`);
assert.deepEqual(page.files.map((each) => each.name).sort(), [keptAs(RED), keptAs(BLUE)].sort(), "each once");
for (const each of page.files) assert.ok(each.from.startsWith(scratch), `written from the copy made as it was read: ${each.from}`);
const said = Object.fromEntries(page.notes.filter((note) => note.kind === "picture-missing").map((note) => [note.name, note.text]));
assert.match(said["../up.png"], /不在文件所在的文件夹里/, JSON.stringify(said));
assert.match(said[path.join(project, "up.png").replace(/\\/g, "/")] ?? "", /完整路径/, JSON.stringify(said));
assert.match(said["fake.png"], /不是图片/);
if (junction) assert.match(said["链/c.png"], /不在文件所在的文件夹里/, "a junction out of it");
assert.ok(!shown.includes("../up.png") && !shown.includes("fake.png") && shown.includes("https://example.com/x.png"), "those not brought in no picture pointing at nothing; one of the web as written");
assert.equal((page.text.match(/<figure class="doc-image"><\/figure>/g) ?? []).length, junction ? 3 : 2, `…an empty picture block each (up a folder, not a picture${junction ? ", a junction out" : ""}): ${page.text.slice(page.text.indexOf("<main"))}`);
assert.deepEqual(Object.fromEntries(page.notes.filter((note) => note.kind === "picture-missing").map((note) => [note.name, note.reason])), { "../up.png": "outside", [path.join(project, "up.png").replace(/\\/g, "/")]: "absolute", "fake.png": "type", ...(junction ? { "链/c.png": "outside" } : {}) }, "each said with its reason");
assert.match(said[path.join(project, "up.png").replace(/\\/g, "/")], /照原样留着$/, "a full path the page keeps as its Markdown: as written");
assert.match(said["../up.png"], /留成空的图片块$/);
assert.deepEqual(awayPictures([page]).sort(), ["../up.png", path.join(project, "up.png").replace(/\\/g, "/"), ...(junction ? ["链/c.png"] : [])].sort(), "away: those out of the folder, not the one that is no picture");
assert.deepEqual(await Promise.all([notes, path.join(project, "notes", "a.png"), path.join(project, "notes", "img", "b.png")].map(statOf)), before, "the file and its pictures untouched");
// Written into a folder of the disk: the pictures in assets/ beside it, the one up a folder never copied.
const into = path.join(temporary, "into");
await fs.mkdir(into);
await importIntoDirectory(into, { file: notes, language: "zh" });
assert.deepEqual((await fs.readdir(path.join(into, "assets"))).sort(), [keptAs(RED), keptAs(BLUE)].sort());
// Past its time (the old reading: import.mjs importMarkdown, diskContext): held to the folder too.
const old = await runJob("markdownFile", { file: notes, scratch });
const oldNames = (old.files ?? []).map((each) => each.name).sort();
assert.deepEqual(oldNames, [keptAs(RED), keptAs(BLUE)].sort(), `the old reading's pictures: ${oldNames}`);
assert.ok(old.notes.some((note) => note.kind === "picture-missing" && note.name === "../up.png" && /不在文件所在的文件夹里/.test(note.text)), JSON.stringify(old.notes));

// ---------- an HTML file of the disk: its pictures beside it too ----------
const site = path.join(temporary, "site");
const html = await write(path.join(site, "page.html"), `<!doctype html><html><head><title>页面</title></head><body><h1>页面</h1><p>文字</p><img src="img/b.png" alt="b"><img src="../up.png" alt="up"></body></html>`);
await write(path.join(site, "img", "b.png"), BLUE);
await write(path.join(temporary, "up.png"), RED);
const webScratch = await fs.mkdtemp(path.join(temporary, "scratch-"));
const { pages: [webPage] } = await convertForImport({ file: html, scratch: webScratch });
assert.deepEqual((webPage.files ?? []).map((each) => each.name), [keptAs(BLUE)], `an HTML file's picture beside it (${JSON.stringify(webPage.files)})`);
assert.ok(webPage.notes.some((note) => note.kind === "picture-missing" && note.name === "../up.png" && note.reason === "outside" && /不在文件所在的文件夹里/.test(note.text)), JSON.stringify(webPage.notes));
assert.ok(webPage.nodes.some((node) => node.type === "image" && node.src === ""), `…an empty picture block in its place (${JSON.stringify(webPage.nodes.map((node) => node.type))})`);
const webInto = path.join(temporary, "web-into");
await fs.mkdir(webInto);
const madeWeb = await importIntoDirectory(webInto, { file: html, language: "zh" });
assert.deepEqual(await fs.readdir(path.join(webInto, "assets")), [keptAs(BLUE)], "written beside the document");
assert.ok((await fs.readFile(madeWeb.made[0].file, "utf8")).includes(`assets/${keptAs(BLUE)}`));

// ---------- uploads by their paths in a folder (dropped, 选择文件夹) ----------
assert.equal(setPathOf("资料/img/点.png"), "资料/img/点.png");
assert.equal(setPathOf("资料\\img\\点.png"), "资料/img/点.png");
assert.equal(setPathOf("./a/./b.png"), "a/b.png");
assert.equal(setPathOf("../../etc/x.png"), "x.png", "a path out of the set: its name alone");
assert.equal(setPathOf("点.png"), "点.png");
const held = path.join(temporary, "held");
let at = 0;
const upload = async (name, data) => ({ file: await write(path.join(held, String(at++)), data), name });
// One Markdown file of a folder: its picture by its path, not the other of that name; its folder's "/" and "../" within the set.
{
  const set = [
    await upload("单篇/单.md", "# 单\n\n![图](pics/x.png)\n\n![根](/pics/x.png)\n\n![上](../单篇/pics/x.png)\n\n![出去](../../x.png)\n"),
    await upload("单篇/pics/x.png", BLUE),
    await upload("单篇/other/x.png", RED),
  ];
  const page = await runJob("markdownImport", { file: set[0].file, name: set[0].name, pictures: set.slice(1) });
  assert.deepEqual(page.files.map((each) => each.name), [keptAs(BLUE)], "pics/x.png by its path, not other/x.png");
  assert.deepEqual(page.used, ["单篇/pics/x.png"]);
  assert.ok(page.notes.some((note) => note.name === "../../x.png" && note.reason === "outside"), "up out of the folder chosen: said as outside it");
  const loose = await runJob("markdownImport", { file: set[0].file, name: set[0].name, pictures: [] });
  assert.ok(loose.notes.some((note) => note.name === "pics/x.png" && note.reason === "missing"), "a file of a folder with none of its pictures: not there");
}
// Files chosen alone (no paths): by their names, as before.
{
  const set = [await upload("单.md", "# 单\n\n![图](img/dot.png)\n"), await upload("dot.png", BLUE)];
  const page = await runJob("markdownImport", { file: set[0].file, name: set[0].name, pictures: set.slice(1) });
  assert.deepEqual(page.files.map((each) => each.name), [keptAs(BLUE)], "a file chosen alone by its name");
}
// Two Markdown files of a folder (importFiles): each its own picture of the same name, the pages top ones.
{
  const set = [
    await upload("资料/甲.md", "# 甲\n\n![点](img/点.png)\n"),
    await upload("资料/img/点.png", RED),
    await upload("资料/乙/乙.md", "# 乙\n\n![点](img/点.png)\n\n![外面](../../外面.png)\n"),
    await upload("资料/乙/img/点.png", BLUE),
  ];
  const { pages, skipped } = await runJob("import", { uploads: set, scratch: await fs.mkdtemp(path.join(temporary, "scratch-")) });
  const byTitle = Object.fromEntries(pages.map((each) => [each.title, each]));
  assert.deepEqual(Object.keys(byTitle).sort(), ["乙", "甲"]);
  assert.deepEqual(byTitle["甲"].files.map((each) => each.name), [keptAs(RED)], "甲: its own 点.png");
  assert.deepEqual(byTitle["乙"].files.map((each) => each.name), [keptAs(BLUE)], "乙: its own");
  assert.ok(byTitle["乙"].notes.some((note) => note.kind === "picture-missing" && note.name === "../../外面.png" && note.reason === "outside"), "up out of the folder dropped: outside");
  assert.deepEqual(awayPictures(pages), ["../../外面.png"]);
  assert.ok(byTitle["乙"].nodes.some((node) => node.type === "image" && node.src === ""), "…an empty picture block in its place");
  assert.deepEqual(skipped, []);
}
// A picture not brought in, every import alike: an HTML file uploaded alone (its pictures beside it and up a folder: neither can come)
// says both and holds an empty picture block for each (they were taken out unsaid before); one in a paragraph's words left out, said.
{
  const set = [await upload("页面.html", `<!doctype html><html><head><title>页面</title></head><body><h1>页面</h1><p>正文</p><img src="img/a.png"><p><img src="../out.png" alt="外"></p></body></html>`)];
  const { pages: [web] } = await importFiles(set, await fs.mkdtemp(path.join(temporary, "scratch-")));
  assert.deepEqual(missingPictures([web]), ["img/a.png", "../out.png"], `an HTML file alone: its pictures said (${JSON.stringify(web.notes)})`);
  assert.equal(web.nodes.filter((node) => node.type === "image" && node.src === "").length, 2, `…an empty picture block each (${JSON.stringify(web.nodes.map((node) => node.type))})`);
  const words = [await upload("段落.md", "# 段落\n\n前面 ![没了](none.png) 后面。\n\n![单独](alone.png)\n"), await upload("另一个.md", "# 另\n")];
  const { pages } = await importFiles(words, await fs.mkdtemp(path.join(temporary, "scratch-")));
  const paragraph = pages.find((each) => each.title === "段落");
  assert.deepEqual(paragraph.nodes.map((node) => node.type), ["paragraph", "image"], `one in the words left out, the words one paragraph; one alone an empty block (${JSON.stringify(paragraph.nodes.map((node) => node.type))})`);
  assert.deepEqual(paragraph.notes.filter((note) => note.kind === "picture-missing").map((note) => note.text), ["找不到图片 none.png：没有带进来", "找不到图片 alone.png：留成空的图片块"]);
  // The Markdown page's reading (one Markdown file): the same.
  const one = await upload("单个.md", "# 单个\n\n前面 ![没了](none.png) 后面。\n\n![单独](alone.png)\n");
  const page = await markdownImport({ file: one.file, name: one.name, pictures: [] });
  assert.equal((page.text.match(/<figure class="doc-image"><\/figure>/g) ?? []).length, 1, "the Markdown page's: one alone an empty block");
  assert.ok(/<p>前面 后面。<\/p>/.test(page.text) && !/src="(?:none|alone)\.png"/.test(page.text), `…one in the words left out (${page.text.slice(page.text.indexOf("<main"))})`);
}
// A file of the disk with the pictures dropped with it (`given`: the desktop app's 导入 by its path): those its folder does not give
// (up out of it, a Mac's full path read from its folder) found among them by their names; the folder's own first.
{
  const base = path.join(temporary, "given");
  const doc = await write(path.join(base, "project", "notes", "doc.md"), "# d\n\n![](../pics/a.png)\n\n![](/Users/me/Pictures/b.png)\n\n![](here.png)\n");
  const a = await write(path.join(base, "project", "pics", "a.png"), RED);
  const b = await write(path.join(base, "elsewhere", "b.png"), BLUE);
  await write(path.join(base, "project", "notes", "here.png"), PNG);
  const otherHere = await write(path.join(base, "elsewhere", "here.png"), Buffer.concat([PNG, Buffer.from([5])]));
  const scratchOf = () => fs.mkdtemp(path.join(temporary, "scratch-"));
  const alone = await markdownImport({ file: doc, scratch: await scratchOf() });
  assert.deepEqual(alone.files.map((each) => each.name), [keptAs(PNG)], "by its path alone: the picture beside it");
  assert.deepEqual(alone.notes.map((note) => [note.name, note.reason]), [["../pics/a.png", "outside"], ["/Users/me/Pictures/b.png", "missing"]]);
  const given = [{ file: a, name: "a.png" }, { file: b, name: "b.png" }, { file: otherHere, name: "here.png" }];
  const withGiven = await markdownImport({ file: doc, scratch: await scratchOf(), given });
  assert.deepEqual(withGiven.files.map((each) => each.name).sort(), [keptAs(PNG), keptAs(RED), keptAs(BLUE)].sort(), "with those dropped with it: all three, here.png the folder's own");
  assert.deepEqual(withGiven.notes, [], "nothing said");
  // The old reading (past its time) and an HTML file of the disk the same.
  const old = await importMarkdown(doc, await scratchOf(), { given });
  assert.deepEqual((old.files ?? []).map((each) => each.name).sort(), [keptAs(PNG), keptAs(RED), keptAs(BLUE)].sort(), "the old reading: the same");
  const web = await write(path.join(base, "project", "notes", "page.html"), `<!doctype html><html><head><title>p</title></head><body><h1>p</h1><img src="../pics/a.png"><img src="here.png"></body></html>`);
  const webGiven = await importMarkdown(web, await scratchOf(), { given });
  assert.deepEqual((webGiven.files ?? []).map((each) => each.name).sort(), [keptAs(PNG), keptAs(RED)].sort(), "an HTML file of the disk: the same");
  // Through the import (convertForImport): the uploads' ids, taken once.
  const uploads = uploadStore();
  const id = "u-abcdefabcdefabcd";
  uploads.set(id, { file: await write(path.join(base, "up-a"), RED), name: "a.png", at: Date.now() });
  const { pages: [made] } = await convertForImport({ file: doc, given: [id], scratch: await scratchOf() });
  assert.ok(made.files.some((each) => each.name === keptAs(RED)), "convertForImport: the upload given found by its name");
  assert.equal(await convertForImport({ file: doc, given: [id], scratch: await scratchOf() }), null, "a given upload gone: none (410)");
}

// ---------- the workbench's reader of a dropped folder ----------
assert.deepEqual([...PASSED_FOLDERS].sort(), [...SKIPPED].sort(), "the folders passed over: the column's");
assert.ok(passedName(".git", true) && passedName(".DS_Store") && passedName("node_modules", true) && passedName("Node_Modules", true) && !passedName("node_modules") && !passedName("img", true));
assert.ok(pictureName("a.PNG") && pictureName("x.svg") && !pictureName("x.md"));
// Fake entries (FileSystemEntry's shape): a folder's entries a batch at a time.
const fileOf = (name, text) => ({ name, size: Buffer.byteLength(text), text: async () => text });
const fileEntry = (name, text = "") => ({ isFile: true, isDirectory: false, name, file: (done) => done(fileOf(name, text)) });
const folderEntry = (name, children, batch = 2) => ({
  isFile: false, isDirectory: true, name,
  createReader() {
    let next = 0;
    return { readEntries(done) { const part = children.slice(next, next + batch); next += part.length; setTimeout(() => done(part)); } };
  },
});
const dropped = await droppedFiles([
  folderEntry("资料", [
    fileEntry("甲.md", "# 甲\n\n![点](img/点.png)\n"),
    folderEntry("img", [fileEntry("点.png", "p")]),
    folderEntry("乙", [fileEntry("乙.md", "![点](img/%E7%82%B9.png)"), folderEntry("img", [fileEntry("点.png", "p")])]),
    fileEntry("没人用.png", "p"),
    fileEntry(".DS_Store", "x"),
    folderEntry(".隐藏", [fileEntry("藏.md", "# 藏")]),
    folderEntry("node_modules", [fileEntry("包.md", "# 包")]),
    fileEntry("脚本.js", "x"),
  ]),
  fileEntry("另一个.md", "# 另"),
  null,
]);
assert.deepEqual(dropped.files.map((each) => each.path), ["资料/甲.md", "资料/img/点.png", "资料/乙/乙.md", "资料/乙/img/点.png", "资料/没人用.png", "资料/脚本.js", "另一个.md"], "read through, batch by batch; dot names and node_modules left out");
assert.equal(dropped.folder, true);
assert.equal(dropped.over, false);
const capped = await droppedFiles([folderEntry("多", Array.from({ length: 30 }, (_, n) => fileEntry(`${n}.md`)), 7)], { most: 10 });
assert.equal(capped.over, true);
assert.equal(capped.files.length, 9, "no more entries read than the most");
const chosenSet = await folderImportSet(dropped.files);
assert.deepEqual(chosenSet.chosen.map((each) => each.path), ["资料/甲.md", "资料/乙/乙.md", "另一个.md", "资料/img/点.png", "资料/乙/img/点.png"], "the pages and the pictures they name (as written or %-escaped); not the picture none names, nor the script");
assert.equal(chosenSet.pages, 3);
assert.equal(chosenSet.left, 1);
assert.equal((await folderImportSet(dropped.files, { textMost: 3 })).chosen.length, 6, "a page too long to look through: every picture goes");
assert.deepEqual((await folderImportSet(dropped.files, { most: 2 })).over, 3, "past the most files of one import: said");
// The folder dropped or chosen itself is read whatever its name (out, dist, .notes…): the names passed over are for what is in it.
for (const name of ["out", "build", "dist", "vendor", "target", "coverage", "_site", ".notes", "node_modules"]) {
  const got = await droppedFiles([folderEntry(name, [fileEntry("a.md", "# a"), folderEntry("dist", [fileEntry("b.md", "# b")])])]);
  assert.deepEqual(got.files.map((each) => each.path), [`${name}/a.md`], `a folder called ${name} dropped: read (a dist in it passed over)`);
}
assert.deepEqual((await droppedFiles([fileEntry(".notes.md", "# n")])).files.map((each) => each.path), [".notes.md"], "a file dropped itself: read, whatever its name");
assert.deepEqual(chosenFolderFiles([{ name: "a.md", webkitRelativePath: "dist/a.md" }, { name: "b.md", webkitRelativePath: "dist/out/b.md" }]).map((each) => each.path), ["dist/a.md"], "a folder called dist chosen: read (an out in it passed over)");
const chosen = chosenFolderFiles([
  { name: "a.md", webkitRelativePath: "资料/a.md" },
  { name: "x.png", webkitRelativePath: "资料/img/x.png" },
  { name: "b.md", webkitRelativePath: "资料/.git/b.md" },
  { name: "c.md", webkitRelativePath: "资料/node_modules/c.md" },
  { name: ".hidden.md", webkitRelativePath: "资料/.hidden.md" },
  { name: "dist", webkitRelativePath: "资料/dist" }, // a file named as a passed folder is a file
]);
assert.deepEqual(chosen.map((each) => each.path), ["资料/a.md", "资料/img/x.png", "资料/dist"]);

console.log("import pictures: every picture not brought in an empty picture block (one in a paragraph's words left out), said with its reason, away apart; an HTML file alone said too; the pictures dropped with a file of the disk found by their names; a dropped or chosen folder read whatever its own name; a file of the disk's pictures read from its folder and the folders in it alone (up a folder, %-escaped, a backslash, a junction or a link out, a full path, a secret's folder, a text named .png, past each picture's, the total's and the count's limits refused and said why; the file and its pictures untouched; each copied once as read, that copy written, another file put at its path since the check refused; the old reading held the same; an HTML file of the disk the same); uploads of a folder by their paths (one Markdown file's and several files' pictures of one name in two folders each its own, out of the set not found; files chosen alone by their names); the dropped folder's reader (batches, dot names and the column's passed folders out, the entries capped; the pages and the pictures they name sent).");
