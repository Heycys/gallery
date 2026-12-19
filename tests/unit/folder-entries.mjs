import { openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// A4 of the workbench plan (docs/folders.md "All files"): 「全部文件」, a folder's real folders and files one level at a time
// (./src/server/folder-entries.mjs, the runtime's GET /__gallery/folder/entries, /folder/entry, /folder/entry-file).
//   1. listEntries: folders first, each list by name as the column sorts (2 before 10, Chinese after); every name with its
//      extension, empty folders, dot folders; .git, .hg, .svn and the dependencies' folders (node_modules…) `dim`, a level below
//      one dim too; at most MOST_ENTRIES rows a level, the rest said by `cut`, a folder of more than READ_MOST names read that far;
//      a link (a symbolic link, a junction) listed as a file `link: true`, never followed, a level reached through one 404; a
//      path with "..", a backslash, an absolute one 400.
//   2. the runtime's route: a registered file's row its id and the column's facts (an explicit one's `unlisted` too), an old
//      Gallery document's folder its document's row, a folder the column lists `listed`; nothing registered by a listing (the
//      store's records the same before and after); a level the disk lacks 404.
//   3. a file's facts (/folder/entry): size, time, kind, the format its name says, `image` for a picture, a link's `to`; a picture
//      sent by /folder/entry-file as a media route sends one (a sandbox, nosniff), another site's request refused. A preview's file
//      (src/shared/format-rows.mjs PREVIEWS: docs/folders.md "Previews") its `preview` facts: its kind, media type, stamp (the ETag its
//      bytes are sent with), whether its first bytes look like it, a picture's size from its header and `large` past its limits (a
//      50000 × 50000 PNG of a hundred bytes), never sniffed as text (an ASCII PDF has no `text`); nothing registered by them.
//   4. the news: a settled batch tells the levels listed it changed (`onEntries`), the root's as "", a dot folder's news the
//      watcher leaves out by name told through `passed`, a dim level's never, nothing told of a level nobody listed; the levels
//      remembered let go when the runtime closes; createFolderEntries' own watches (Linux's way) of a level below a dot name, at
//      most MOST_OWN, none after close.

const { listEntries, createFolderEntries, dimOf, MOST_ENTRIES } = await import("../../src/server/folder-entries.mjs");
const { officeOf } = await import("../../src/shared/format-rows.mjs");
const { watchFolder } = await import("../../src/server/folder-watch.mjs");

const settle = (ms = 200) => new Promise((resolve) => setTimeout(resolve, ms));
const put = async (root, files) => {
  for (const [relative, text] of Object.entries(files)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (text === null) await fs.mkdir(file, { recursive: true });
    else await fs.writeFile(file, text);
  }
};
const DATA = process.env.GALLERY_DATA_DIR;
const closers = [];
try {
  // ---------- 1. listEntries ----------
  {
    const root = path.join(DATA, "entries-list");
    await put(root, {
      "10-b.md": "# b\n", "2-a.md": "# a\n", "中文.md": "# 中\n", "B.txt": "b\n", "a.png": "png", "LICENSE": "MIT\n",
      "空文件夹": null, ".github/workflows/ci.yml": "on: push\n", ".claude/plan.md": "# plan\n", ".git/config": "[core]\n",
      "node_modules/pkg/index.js": "x\n", "dist/out.js": "x\n", "src/app.ts": "x\n",
    });
    const read = await listEntries(root, "");
    assert.equal(read.ok, true);
    assert.deepEqual(read.folders.map((folder) => folder.name), [".claude", ".git", ".github", "dist", "node_modules", "src", "空文件夹"], "folders first, by name, Chinese last, dot folders and empty ones listed");
    assert.deepEqual(read.files.map((file) => file.name), ["2-a.md", "10-b.md", "a.png", "B.txt", "LICENSE", "中文.md"], "files by name: 2 before 10, case alike, Chinese last");
    const dims = Object.fromEntries(read.folders.map((folder) => [folder.name, folder.dim ?? null]));
    assert.deepEqual(dims, { ".claude": null, ".git": "vcs", ".github": null, dist: "dependency", node_modules: "dependency", src: null, "空文件夹": null }, "a version store's and a dependency's folders dim, a dot folder not");
    assert.equal(read.cut, 0);
    const inGit = await listEntries(root, ".git");
    assert.equal(inGit.dim, "vcs", "a level of .git dim");
    assert.deepEqual(inGit.files.map((file) => file.path), [".git/config"]);
    const deep = await listEntries(root, "node_modules/pkg");
    assert.equal(deep.dim, "dependency", "a level below a dim one dim too");
    assert.equal(dimOf("a/.git/objects"), "vcs");
    assert.equal(dimOf(".github/workflows"), null);
    assert.equal(dimOf(".hg"), "vcs");
    assert.equal(dimOf("a/.svn/x"), "vcs");
    assert.equal(dimOf(".claude/agents"), null, "a dot folder as any");
    assert.deepEqual((await listEntries(root, "空文件夹")).folders, [], "an empty folder: an empty level");
    for (const bad of ["../x", "a/../b", "/abs", "a\\b", "./a", "a//b"]) assert.equal((await listEntries(root, bad)).status, 400, `${bad}: refused`);
    assert.equal((await listEntries(root, "none")).status, 404, "none there");
    assert.equal((await listEntries(root, "B.txt")).status, 404, "a file is no level");

    // The cap: folders first, then files, at most `most` rows, the rest counted.
    const many = path.join(DATA, "entries-many");
    await fs.mkdir(many, { recursive: true });
    for (let at = 0; at < 30; at++) await fs.writeFile(path.join(many, `f${at}.txt`), "");
    for (let at = 0; at < 5; at++) await fs.mkdir(path.join(many, `d${at}`));
    const capped = await listEntries(many, "", { most: 10 });
    assert.equal(capped.folders.length, 5, "every folder kept first");
    assert.deepEqual(capped.files.map((file) => file.name), ["f0.txt", "f1.txt", "f2.txt", "f3.txt", "f4.txt"], "the files by name up to the cap");
    assert.equal(capped.cut, 25, "the rest counted");
    const readCut = await listEntries(many, "", { readMost: 12 });
    assert.ok(readCut.cut >= 1 && readCut.folders.length + readCut.files.length === 12, "read that far, said cut");
    assert.ok(MOST_ENTRIES === 5000);

    // A link: listed as a file, never followed; a level through it 404.
    const outside = path.join(DATA, "entries-outside");
    await put(outside, { "secret.md": "# 外面\n" });
    await fs.symlink(outside, path.join(root, "linked"), "junction");
    const linked = await listEntries(root, "");
    assert.deepEqual(linked.files.find((file) => file.name === "linked"), { name: "linked", path: "linked", link: true }, "a junction listed as a link");
    assert.ok(!linked.folders.some((folder) => folder.name === "linked"), "never a folder row");
    assert.equal((await listEntries(root, "linked")).status, 404, "a level through a junction: none");
  }

  // ---------- 2. the runtime's route ----------
  const told = [];
  const at = await openFolder({
    files: {
      "README.md": "# r\n", "papers/a.md": "# a\n", "papers/b.bin": "\u0000\u0001", "papers/pic.png": "not really a png",
      ".claude/plan.md": "# plan\n", "old/doc.html": "<!doctype html><html><head><title>旧</title></head><body><main class=\"doc-page\"><h1>旧</h1></main></body></html>",
      "old/doc.json": "{}", "src/app.ts": "export {}\n", "node_modules/pkg/README.md": "# pkg\n",
    },
    onEntries: (dirs) => told.push(dirs),
  });
  closers.push(at);
  await fs.mkdir(path.join(at.root, "empty"));
  const records = () => at.runtime.store().list({ explicit: true }).map((doc) => doc.path).sort().join(",");
  const before = records();
  const top = await at.get("/__gallery/folder/entries?dir=");
  assert.equal(top.status, 200);
  assert.deepEqual(top.body.folders.map((folder) => [folder.name, Boolean(folder.listed), folder.dim ?? null]), [[".claude", false, null], ["empty", false, null], ["node_modules", false, "dependency"], ["papers", true, null], ["src", false, null]], "folders, the column's said listed; an old document's folder none of them");
  const readme = top.body.files.find((file) => file.name === "README.md");
  assert.equal(readme.doc?.id, at.idOf("README.md"), "a registered file: its id");
  assert.equal(readme.doc.format, "markdown");
  const old = top.body.files.find((file) => file.name === "old");
  assert.equal(old?.doc?.format, "gallery-legacy", "an old Gallery document's folder: its document's row");
  const notes = await at.get("/__gallery/folder/entries?dir=papers");
  assert.deepEqual(notes.body.files.map((file) => [file.name, Boolean(file.doc), file.format ?? file.doc?.format ?? null]), [["a.md", true, "markdown"], ["b.bin", false, null], ["pic.png", false, null]]);
  const src = await at.get("/__gallery/folder/entries?dir=src");
  assert.deepEqual(src.body.files, [{ name: "app.ts", path: "src/app.ts", format: "code" }], "a code file not registered: the format its name says");
  assert.equal(records(), before, "nothing registered by a listing");
  assert.equal((await at.get("/__gallery/folder/entries?dir=none")).status, 404);
  assert.equal((await at.get("/__gallery/folder/entries?dir=..")).status, 400);
  // An explicit one (A3): its row says why the column does not list it.
  const located = await at.post("/__gallery/folder/locate", { path: ".claude/plan.md" });
  assert.equal(located.status, 200);
  const claude = await at.get("/__gallery/folder/entries?dir=.claude");
  assert.deepEqual(claude.body.files.map((file) => [file.name, file.doc?.id, file.doc?.unlisted]), [["plan.md", located.body.doc.id, "dot"]], "an explicit one: its id and why it is not listed");

  // ---------- 3. a file's facts, a picture ----------
  const facts = await at.get("/__gallery/folder/entry?path=papers/b.bin");
  assert.equal(facts.status, 200);
  assert.equal(facts.body.kind, "file");
  assert.equal(facts.body.size, 2);
  assert.ok(Number.isFinite(facts.body.mtime));
  assert.equal(facts.body.format, undefined, "no format its name says");
  assert.equal(facts.body.text, undefined, "not text: a zero byte");
  await at.write("papers/words", "plain words\n");
  assert.equal((await at.get("/__gallery/folder/entry?path=papers/words")).body.text, true, "a file of no format that reads as text: text");
  assert.equal((await at.get("/__gallery/folder/entry?path=README.md")).body.text, undefined, "one of a format: never sniffed");
  // An old Excel file (.xls, .xlt, .xlsb: format-rows.mjs officeOf) by its name: its `office`, never sniffed as text (these hold plain words, as a
  // workbook saved as a page or as tab-separated text does: no text page of them), no format, no preview, nothing registered by asking; a
  // workbook of today (.xlsx, .xlsm) is a format's file (its row), no office.
  assert.deepEqual(["a.xls", "A.XLT", "b.xlsb", "dir/c.XlSb", "d.xlsx", "e.xlsm", "xls", ".xls", "f.xls.txt", "g.csv", ""].map((name) => officeOf(name)), ["xls", "xls", "xlsb", "xlsb", null, null, null, null, null, null, null], "the names that say an old Excel file");
  const beforeOffice = records();
  for (const [name, office] of [["旧表.xls", "xls"], ["模板.XLT", "xls"], ["二进制.xlsb", "xlsb"]]) {
    await at.write(`papers/${name}`, "name\ttotal\n甲\t1\n");
    const old = await at.get(`/__gallery/folder/entry?path=papers/${encodeURIComponent(name)}`);
    assert.equal(old.status, 200, name);
    assert.deepEqual([old.body.office, old.body.text, old.body.format, old.body.preview, old.body.doc], [office, undefined, undefined, undefined, undefined], `${name}: office ${office}, not text, no format, no row: ${JSON.stringify(old.body)}`);
  }
  assert.equal(records(), beforeOffice, "nothing registered by an old Excel file's facts");
  await at.write("papers/new.xlsx", "not a workbook, but named one");
  await until(() => records().includes("papers/new.xlsx"), 5000); // a format's file: the scan takes it in
  const book = (await at.get("/__gallery/folder/entry?path=papers/new.xlsx")).body;
  assert.deepEqual([book.format, book.office, book.text], ["xlsx", undefined, undefined], "a .xlsx: its format's file, no office, never sniffed");
  assert.equal(facts.body.image, undefined);
  const pic = await at.get("/__gallery/folder/entry?path=papers/pic.png");
  assert.equal(pic.body.image, true, "a picture: shown");
  const readmeFacts = await at.get("/__gallery/folder/entry?path=README.md");
  assert.equal(readmeFacts.body.doc?.id, at.idOf("README.md"), "a registered file's facts: its row");
  assert.equal((await at.get("/__gallery/folder/entry?path=none.txt")).status, 404);
  assert.equal((await at.get("/__gallery/folder/entry?path=../x")).status, 400);
  const sent = await fetch(`${at.origin}/__gallery/folder/entry-file?path=papers/pic.png`);
  assert.equal(sent.status, 200);
  assert.equal(sent.headers.get("content-type"), "image/png");
  assert.equal(sent.headers.get("content-security-policy"), "sandbox");
  assert.equal(sent.headers.get("x-content-type-options"), "nosniff");
  assert.equal(await sent.text(), "not really a png");
  assert.equal((await fetch(`${at.origin}/__gallery/folder/entry-file?path=papers/pic.png`, { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403, "another site's page: refused");
  assert.equal((await fetch(`${at.origin}/__gallery/folder/entry-file?path=papers/b.bin`)).status, 404, "no picture: none");
  assert.equal((await fetch(`${at.origin}/__gallery/folder/entry-file?path=README.md`)).status, 404, "no picture: none");
  // A preview's facts: its kind, type, stamp, whether it looks like one, a picture's size from its header alone.
  const beforePreviews = records();
  const png = (width, height) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from("IHDR"), Buffer.from([width >>> 24, (width >>> 16) & 255, (width >>> 8) & 255, width & 255, height >>> 24, (height >>> 16) & 255, (height >>> 8) & 255, height & 255, 8, 6, 0, 0, 0, 0, 0, 0, 0])]);
  await fs.writeFile(path.join(at.root, "papers", "shot.png"), png(1920, 1080));
  await fs.writeFile(path.join(at.root, "papers", "bomb.png"), png(50000, 50000));
  await fs.writeFile(path.join(at.root, "papers", "plain.pdf"), "%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
  await fs.writeFile(path.join(at.root, "papers", "page.png"), "<!doctype html><html><body>not a picture</body></html>");
  await fs.writeFile(path.join(at.root, "papers", "clip.mp4"), Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from("ftypisom"), Buffer.alloc(4), Buffer.from("isom")]));
  await fs.writeFile(path.join(at.root, "papers", "icon.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16"><script>alert(1)</script></svg>');
  const shot = (await at.get("/__gallery/folder/entry?path=papers/shot.png")).body;
  assert.equal(shot.preview.kind, "image");
  assert.deepEqual([shot.preview.type, shot.preview.looks, shot.preview.width, shot.preview.height, shot.preview.format, shot.preview.large], ["image/png", true, 1920, 1080, "png", undefined], JSON.stringify(shot));
  assert.match(shot.preview.stamp, /^[0-9a-f]{12}$/, "a stamp");
  assert.equal((await fetch(`${at.origin}/__gallery/folder/entry-file?path=papers/shot.png`)).headers.get("etag"), `"${shot.preview.stamp}"`, "its stamp is the ETag its bytes are sent with");
  assert.equal(shot.text, undefined, "never sniffed");
  // Every preview's kind sent by entry-file (src/server/file-preview.mjs: the media plan's P2), pinned by its stamp, a range of it 206.
  assert.equal((await fetch(`${at.origin}/__gallery/folder/entry-file?path=papers/shot.png&v=${shot.preview.stamp}`)).status, 200, "v= its stamp: its bytes");
  assert.equal((await fetch(`${at.origin}/__gallery/folder/entry-file?path=papers/shot.png&v=000000000000`)).status, 412, "v= another stamp: 412");
  const clipPart = await fetch(`${at.origin}/__gallery/folder/entry-file?path=papers/clip.mp4`, { headers: { Range: "bytes=4-11" } });
  assert.deepEqual([clipPart.status, clipPart.headers.get("content-type"), clipPart.headers.get("content-range"), await clipPart.text()], [206, "video/mp4", "bytes 4-11/20", "ftypisom"], "a video: a range of it");
  const plainSent = await fetch(`${at.origin}/__gallery/folder/entry-file?path=papers/plain.pdf`);
  assert.deepEqual([plainSent.status, plainSent.headers.get("content-type"), plainSent.headers.get("content-disposition"), plainSent.headers.get("content-security-policy")], [200, "application/pdf", "inline", null], "a PDF: as the browser's own reader shows one");
  assert.equal((await fetch(`${at.origin}/__gallery/folder/entry-file?path=papers/bomb.png`)).status, 413, "a bomb: never sent to be decoded");
  assert.equal((await fetch(`${at.origin}/__gallery/folder/entry-file?path=papers/shot.png`, { headers: { "Sec-Fetch-Dest": "document" } })).status, 403, "a picture at the top of a tab: refused");
  const bomb = (await at.get("/__gallery/folder/entry?path=papers/bomb.png")).body.preview;
  assert.deepEqual([bomb.width, bomb.height, bomb.large], [50000, 50000, "pixels"], "a bomb: its size from its header, said too large, nothing decoded");
  const plainPdf = (await at.get("/__gallery/folder/entry?path=papers/plain.pdf")).body;
  assert.equal(plainPdf.text, undefined, "an ASCII PDF is no text (it was: folder/locate opened it as a text file)");
  assert.deepEqual([plainPdf.preview.kind, plainPdf.preview.type, plainPdf.preview.looks, plainPdf.preview.width], ["pdf", "application/pdf", true, undefined]);
  assert.equal((await at.get("/__gallery/folder/entry?path=papers/page.png")).body.preview.looks, false, "a .png holding a page's HTML: not a picture");
  assert.equal(pic.body.preview.looks, false, "nor one holding words");
  assert.deepEqual((await at.get("/__gallery/folder/entry?path=papers/clip.mp4")).body.preview, { kind: "video", type: "video/mp4", stamp: (await at.get("/__gallery/folder/entry?path=papers/clip.mp4")).body.preview.stamp, looks: true }, "a video: its kind, type, stamp and signature");
  const icon = (await at.get("/__gallery/folder/entry?path=papers/icon.svg")).body;
  assert.deepEqual([icon.text, icon.preview.looks, icon.preview.width, icon.preview.height, icon.image], [undefined, true, 24, 16, true], "an SVG: a picture of its viewBox, never text");
  assert.equal(facts.body.preview, undefined, "a file of no kind: no preview");
  assert.equal(readmeFacts.body.preview, undefined, "a format's file: none");
  assert.equal(records(), beforePreviews, "nothing registered by a preview's facts");
  // A link: its facts (where it leads), never its picture.
  const outside = path.join(DATA, "entries-outside-2");
  await put(outside, { "x.png": "png" });
  await fs.symlink(outside, path.join(at.root, "out"), "junction");
  const out = await at.get("/__gallery/folder/entry?path=out");
  assert.equal(out.body.kind, "link");
  assert.ok(out.body.to, "where it leads");
  assert.equal((await at.get("/__gallery/folder/entry?path=out/x.png")).status, 404, "a file through a link: none");
  assert.equal((await fetch(`${at.origin}/__gallery/folder/entry-file?path=out/x.png`)).status, 404, "its picture: none");

  // ---------- 4. the news ----------
  told.length = 0;
  await at.write("papers/c.md", "# c\n"); // the watcher's batch (watch false: noticed)
  await until(() => told.some((dirs) => dirs?.includes("papers")), 3000);
  assert.ok(told.every((dirs) => dirs === null || !dirs.includes("src/x")), "nothing else");
  told.length = 0;
  await at.write("fresh.txt", "x\n");
  await until(() => told.some((dirs) => dirs?.includes("")), 3000);
  told.length = 0;
  await at.write("unlisted-dir/x.txt", "x\n"); // a level nobody listed
  await settle(400);
  assert.ok(!told.some((dirs) => dirs?.includes("unlisted-dir")), "a level nobody listed: never told");
  await at.runtime.refresh();
  await until(() => told.includes(null), 3000);
  await at.close();
  closers.length = 0;

  // createFolderEntries by itself: passed news, dim levels, own watches.
  {
    const root = path.join(DATA, "entries-news");
    await put(root, { ".claude/plan.md": "# p\n", ".git/HEAD": "ref\n", "a.md": "# a\n" });
    const heard = [];
    const entries = createFolderEntries({ root, tell: (dirs) => heard.push(dirs), quiet: 30, own: true, mostOwn: 2 });
    await entries.list("");
    await entries.list(".claude");
    await entries.list(".git");
    assert.deepEqual(entries.viewed.sort(), ["", ".claude"], "a dim level not remembered");
    assert.equal(entries.ownWatches, 1, "a level below a dot name watched by itself");
    entries.passed(".claude/new.md");
    entries.passed(".git/index");
    await settle(120);
    assert.deepEqual(heard, [[".claude"]], "a dot folder's news told, a version store's not");
    heard.length = 0;
    await fs.writeFile(path.join(root, ".claude", "other.md"), "# o\n");
    await until(() => heard.some((dirs) => dirs?.includes(".claude")), 3000);
    await put(root, { ".a/x": "", ".b/x": "", ".c/x": "" });
    await entries.list(".a");
    await entries.list(".b");
    await entries.list(".c");
    assert.equal(entries.ownWatches, 2, "at most mostOwn");
    entries.close();
    assert.equal(entries.ownWatches, 0, "none after close");
    assert.deepEqual(entries.viewed, []);
  }
  // The watcher: what it leaves out by name told to `passed` alone.
  {
    const root = path.join(DATA, "entries-watch");
    await put(root, { ".claude/plan.md": "# p\n", "a.md": "# a\n" });
    const changed = [];
    const passed = [];
    const watcher = watchFolder(root, (relative) => changed.push(relative), { passed: (relative) => passed.push(relative) });
    await settle(150);
    await fs.writeFile(path.join(root, ".claude", "plan.md"), "# p2\n");
    await fs.writeFile(path.join(root, "a.md"), "# a2\n");
    await until(() => passed.includes(".claude/plan.md") && changed.includes("a.md"), 5000);
    assert.ok(!changed.some((relative) => relative?.startsWith(".claude")), "left out of changed");
    watcher.close();
  }
  console.log("folder-entries: ok");
} finally {
  for (const close of closers) await close.close().catch(() => {});
}
