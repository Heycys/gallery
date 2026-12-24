import fs from "node:fs/promises";
import path from "node:path";
import { recordsOnDisk } from "../../registry-records.mjs";
import { pageId } from "../../../src/shared/page-links.mjs";
import { locateFiles } from "../folder-locate.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// What stage P2c gives a local folder's Markdown documents (docs/folders.md "The big title", "The icon and the look",
// "New documents", "Pictures pasted"). folderTitle: the big
// title from each of its three sources, a file's name a grey placeholder whose words typed are a `# 标题` put first,
// a front matter's title and an opening heading changed where they stand, each write the title's few characters alone,
// undo and redo writing the file back and forth, the title emptied the file's name again, never a reload or a card.
// folderIcon: 添加图标 above the title, the picker's icon, kept in Gallery's data folder (meta.json) and never in the
// file, the sidebar's row following, Ctrl+Z; the row's icon a picker of its own, the open page following it.
// folderNew: the column's ＋ and a folder row's ＋ make 未命名.md (未命名 2.md…), open it with the caret in its title;
// its first title renames the file once (its id, its tab and its address kept and following), never again.
// folderPictures: a picture pasted or dropped in a plain folder goes to assets/ beside the .md, ![](assets/image-….png);
// in an Obsidian vault to its attachments folder, ![[image-….png]]; undone, its file stays; a web picture the server
// cannot download kept as its web address. folderLook: the top bar's 更多 of a folder's document, 字体与布局 and the
// switches that work on a .md alone (after 历史版本, stage P3b's), its look kept in meta.json and put on the page at once.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const json = async (file) => JSON.parse(await fs.readFile(file, "utf8").catch(() => "{}"));
const SHOTS = process.env.GALLERY_P2C_SHOTS ?? "";
const shot = async (t, name, target = t.page) => { if (SHOTS) await target.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

// A folder of `files` beside the studio's workspace, registered (its state in the studio's data folder).
async function makeFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, file), text);
  const folder = { root, id: null, state: null };
  if (SHOTS) await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  return folder;
}
const docIdIn = (t, folder, relative) => t.page.evaluate(async (id, relative) => {
  const dir = relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "";
  return (await (await fetch(`/~${id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json()).documents?.find((each) => each.path === relative)?.id ?? null;
}, folder.id, relative);
// A document's page opened on its own (the editor started), its file id asked for by its path: right after the folder is added the level's
// answer may still have it by its name alone (docs/folders.md "A level from its names").
async function openOwn(t, folder, relative) {
  const doc = (await locateFiles(new URL(t.home()).port, folder.id, [relative]))[relative];
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  return doc;
}
// The workbench's frame showing the folder's document `doc`, drawn, or null.
async function folderFrame(t, waitFor, folder, doc, timeout = 15000) {
  let found = null;
  const came = await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/~${folder.id}/generated/${doc}.html`) || frame.isDetached()) continue;
      const element = await frame.frameElement().catch(() => null);
      const shown = element && (await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false));
      if (shown && (await frame.evaluate(() => Boolean(document.querySelector("html[data-ge-editing][data-ge-save]"))).catch(() => false))) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return came ? found : null;
}
const docRow = (folder, relative) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${relative}"]`;
const cards = (target) => target.evaluate(() => document.querySelectorAll(".ge-conflict").length);
// The big title's words and what it says in grey.
const titleOf = (target) => target.evaluate(() => {
  const title = document.querySelector("main .doc-header > h1");
  return { words: title?.textContent ?? null, says: title ? getComputedStyle(title, "::before").content : null, placeholder: title?.getAttribute("data-ge-placeholder") ?? null };
});
// The caret at the big title's end.
const intoTitle = (target) => target.evaluate(() => {
  const title = document.querySelector("main .doc-header > h1");
  title.focus();
  const range = document.createRange();
  range.selectNodeContents(title);
  range.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
});

export async function folderTitle(t, context) {
  const folder = await makeFolder(t, context, "titles", {
    "周报.md": "没有标题的笔记，第一段。\n\n第二段。\n",
    "front.md": "---\ntitle: 属性里的标题\ntags: [a, b]\n---\n\n正文。\n",
    "head.md": "# 一级标题\n\n正文第一段。\n",
  });
  const file = (name) => fs.readFile(path.join(folder.root, name), "utf8");

  // A title of the file's name: no words, the name said in grey; words typed there a `# 标题` put first.
  await openOwn(t, folder, "周报.md");
  await t.page.evaluate(() => { window.__notReloaded = true; });
  const empty = await titleOf(t.page);
  t.check(empty.words === "" && empty.placeholder === "周报" && empty.says === '"周报"', "the file's name a grey placeholder, no words", JSON.stringify(empty));
  await shot(t, "1-title-placeholder");
  await intoTitle(t.page);
  await t.type("本周总结");
  await t.settle();
  t.check((await file("周报.md")) === "# 本周总结\n\n没有标题的笔记，第一段。\n\n第二段。\n", "typed: `# 本周总结` put first, nothing else", await file("周报.md"));
  await shot(t, "2-title-typed");
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file("周报.md")) === "没有标题的笔记，第一段。\n\n第二段。\n", "undo: the file as it was", await file("周报.md"));
  t.check((await titleOf(t.page)).placeholder === "周报", "the name said again");
  await t.combo(["Control", "Shift"], "z");
  await t.settle();
  t.check((await file("周报.md")).startsWith("# 本周总结\n\n"), "redo: the heading again", await file("周报.md"));
  // Emptied by the keys: the heading's line goes, the file's name the title again.
  await intoTitle(t.page);
  await t.press("Backspace", 4);
  await t.settle();
  t.check((await file("周报.md")) === "没有标题的笔记，第一段。\n\n第二段。\n", "the title emptied: its line and the blank after it gone", await file("周报.md"));
  t.check((await titleOf(t.page)).placeholder === "周报", "and the name said again");
  t.check(await t.page.evaluate(() => window.__notReloaded === true), "never shown anew");
  t.check(await cards(t.page) === 0, "no card");

  // A front matter's title: its value alone.
  await openOwn(t, folder, "front.md");
  t.check((await titleOf(t.page)).words === "属性里的标题", "the front matter's title");
  await intoTitle(t.page);
  await t.type("（改）");
  await t.settle();
  t.check((await file("front.md")) === "---\ntitle: 属性里的标题（改）\ntags: [a, b]\n---\n\n正文。\n", "its value alone changed", await file("front.md"));

  // An opening heading 1: that line alone.
  await openOwn(t, folder, "head.md");
  await t.page.evaluate(() => { window.__notReloaded = true; });
  t.check((await titleOf(t.page)).words === "一级标题" && !(await t.page.evaluate(() => [...document.querySelectorAll("main > h1")].some((node) => node.textContent.includes("一级标题")))), "the opening heading the title, not shown again below");
  await intoTitle(t.page);
  await t.type("改过");
  await t.settle();
  t.check((await file("head.md")) === "# 一级标题改过\n\n正文第一段。\n", "that line alone", await file("head.md"));
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file("head.md")) === "# 一级标题\n\n正文第一段。\n", "undo", await file("head.md"));
  t.check(await t.page.evaluate(() => window.__notReloaded === true) && await cards(t.page) === 0, "no reload, no card");
}

export async function folderIcon(t, context) {
  const { openHome, waitFor } = context;
  const folder = await makeFolder(t, context, "icons", { "a.md": "# 第一篇\n\n正文。\n", "b.md": "# 第二篇\n\n正文。\n" });
  // A document's own, by its file id (documents/<file id>/meta.json: stage 1b).
  const meta = (docId) => json(path.join(t.root, "data", "documents", docId, "meta.json"));
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "a.md"), { timeout: 10000 });
  const a = await docIdIn(t, folder, "a.md");
  const b = await docIdIn(t, folder, "b.md");
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "a.md"));
  const frame = await folderFrame(t, waitFor, folder, a);
  t.check(Boolean(frame), "a.md opened in the workbench");
  if (!frame) return;
  const before = await fs.readFile(path.join(folder.root, "a.md"), "utf8");

  // 添加图标 above the title under the pointer; its click an emoji there, kept in meta.json, never in the file.
  const title = await (await frame.$("main .doc-header > h1")).boundingBox();
  await t.page.mouse.move(title.x + 40, title.y + 10);
  await t.sleep(300);
  const add = await frame.evaluate(() => { const node = document.querySelector(".ge-add-icon[data-shown]"); return node ? node.getBoundingClientRect().toJSON() : null; });
  t.check(Boolean(add), "添加图标 above the title");
  await shot(t, "3-icon-add");
  if (add) await frame.evaluate(() => document.querySelector(".ge-add-icon").click());
  t.check(await waitFor(t, async () => Boolean((await meta(a)).icon), 8000), "the icon kept in meta.json", JSON.stringify(await meta(a)));
  const icon = (await meta(a)).icon;
  t.check(await frame.evaluate(() => document.querySelector("main .doc-header > .doc-icon")?.getAttribute("data-ge-icon")) === icon, "the page shows it");
  t.check(await fs.readFile(path.join(folder.root, "a.md"), "utf8") === before, "never written into the file");
  t.check(await waitFor(t, () => t.page.evaluate((selector, icon) => decodeURIComponent(document.querySelector(`${selector} .pg-icon img`)?.getAttribute("src") ?? "").includes(icon), docRow(folder, "a.md"), icon), 6000), "the sidebar's row follows");

  // The page's picker: an icon of the 图标 tab; Ctrl+Z puts the emoji back.
  await frame.click("main .doc-header > .doc-icon");
  await frame.waitForSelector(".ge-picker .ge-picker-cell[data-emoji]", { timeout: 10000 });
  await shot(t, "4-icon-picker");
  const picked = await frame.$$eval('.ge-picker .ge-picker-cell[data-emoji]:not([data-emoji^="notion://"])', (cells, icon) => { const cell = cells.filter((each) => each.dataset.emoji !== icon)[7]; cell.click(); return cell.dataset.emoji; }, icon);
  t.check(await waitFor(t, async () => (await meta(a)).icon === picked, 8000), "another one picked: meta.json", JSON.stringify({ picked, meta: await meta(a) }));
  await frame.evaluate(() => { const p = document.querySelector("main p"); p.focus(); });
  await t.combo("Control", "z");
  t.check(await waitFor(t, async () => (await meta(a)).icon === icon, 8000), "Ctrl+Z: the icon before it again", JSON.stringify(await meta(a)));
  t.check(await fs.readFile(path.join(folder.root, "a.md"), "utf8") === before && await cards(frame) === 0, "the file untouched, no card");

  // The sidebar's row icon: the picker; another document's written by the server, the open one's by its page.
  const picker = () => t.page.frames().find((each) => each.url().includes("/__gallery/edit/icon-picker"));
  const pick = async (selector, nth) => {
    await t.page.click(selector);
    if (!(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".icon-picker-frame.open"))), 10000))) return null;
    const inside = picker();
    await inside.waitForSelector(".ge-picker-cell[data-emoji]", { timeout: 10000 });
    const tabs = await inside.evaluate(() => [...document.querySelectorAll(".ge-picker-tab")].map((tab) => tab.textContent));
    const emoji = await inside.$$eval(".ge-picker-cell[data-emoji]", (cells, [nth, not]) => { const cell = cells.filter((each) => !not.includes(each.dataset.emoji))[nth]; cell.click(); return cell.dataset.emoji; }, [nth, [(await meta(a)).icon, (await meta(b)).icon].filter(Boolean)]);
    await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".icon-picker-frame.open")), 5000);
    return { emoji, tabs };
  };
  const other = await pick(`${docRow(folder, "b.md")} .row-icon`, 3);
  t.check(other && JSON.stringify(other.tabs) === '["表情符号","图标"]', "the row's picker: emoji and icons (a picture is the page's 上传)", JSON.stringify(other));
  t.check(await waitFor(t, async () => (await meta(b)).icon === other?.emoji, 8000), "another document's icon: meta.json", JSON.stringify(await meta(a)));
  const mine = await pick(`${docRow(folder, "a.md")} .row-icon`, 5);
  t.check(await waitFor(t, async () => (await meta(a)).icon === mine?.emoji, 8000), "the open one's: by its page, kept", JSON.stringify({ mine, meta: await meta(a) }));
  t.check(await frame.evaluate(() => document.querySelector("main .doc-header > .doc-icon")?.getAttribute("data-ge-icon")) === mine?.emoji, "its page shows it at once");
  t.check(!(await fs.readdir(folder.root)).some((name) => !["a.md", "b.md"].includes(name)), "nothing of Gallery's in the folder");
}

export async function folderNew(t, context) {
  const { openHome, waitFor } = context;
  const folder = await makeFolder(t, context, "fresh", { "a.md": "# A\n\n正文。\n", "sub/b.md": "B.\n" });
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  await t.page.waitForSelector(docRow(folder, "a.md"), { timeout: 10000 });
  await shot(t, "5-new-plus");
  // The ＋ asks the kind (MF-17): its menu opened and 新建 Markdown picked (a Markdown note, as this scenario's titles are).
  const plus = async (selector) => {
    await t.page.hover(selector.replace(/ \.row-act.*$/, ""));
    await t.page.evaluate((selector) => document.querySelector(selector).click(), selector);
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "新建 Markdown").click());
  };
  await plus(`${section} .sec-head .row-act[aria-label="在这个文件夹里新建文档"]`);
  t.check(await waitFor(t, () => exists(path.join(folder.root, "未命名.md")), 8000), "the column's ＋ then 新建 Markdown: 未命名.md in its root, no card asked");
  t.check(await fs.readFile(path.join(folder.root, "未命名.md"), "utf8") === "", "empty");
  const doc = await docIdIn(t, folder, "未命名.md");
  const frame = await folderFrame(t, waitFor, folder, doc);
  t.check(Boolean(frame), "opened at once");
  if (!frame) return;
  t.check(await waitFor(t, () => frame.evaluate(() => document.activeElement === document.querySelector("main .doc-header > h1")), 6000), "the caret in its title");
  const title = await titleOf(frame);
  t.check(title.words === "" && title.placeholder === "未命名", "its title says 未命名 in grey", JSON.stringify(title));
  const recordNow = () => recordsOnDisk(path.join(t.root, "data"), folder.id.slice(3))[doc]; // the FileRegistry's record of it (stage 1b)
  t.check(recordNow()?.placeholder === "未命名.md", "its record: its name 新建's", JSON.stringify(recordNow()));
  await shot(t, "6-new-opened");

  // Its first title, then Enter (the title left): the file renamed once by it, its id, tab and address kept.
  await t.page.keyboard.type("我的: 新笔记");
  await t.sleep(200);
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(folder.root, "我的 新笔记.md")), 8000), "renamed by its title (what a file name cannot hold taken out)");
  // Its rename a hard link, then the old name taken away (src/shared/files.mjs moveNoReplace): both names there a moment
  // (some 140 ms on a busy machine, 2026-12-09), so the old one is waited for.
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "未命名.md"))), 3000), "未命名.md gone");
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "我的 新笔记.md"), "utf8")) === "# 我的: 新笔记", 8000), "its title written (an empty file's ending kept: no final newline, as put.mjs keeps every file's)", await fs.readFile(path.join(folder.root, "我的 新笔记.md"), "utf8").catch(() => ""));
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "我的 新笔记.md")), 8000), "the sidebar's row follows");
  t.check(await t.page.evaluate((selector, entry) => document.querySelector(selector)?.dataset.id === entry && document.querySelector(selector)?.classList.contains("selected"), docRow(folder, "我的 新笔记.md"), `~${folder.id}/${doc}`), "the same document (its id), still the one open");
  t.check(await waitFor(t, async () => (await t.page.evaluate(() => decodeURIComponent(location.hash))) === `#我的-新笔记-${pageId(doc)}`, 6000), "its address follows its title", await t.page.evaluate(() => decodeURIComponent(location.hash)));
  t.check(recordNow() && !recordNow().placeholder, "its name its own from now on");
  await shot(t, "7-new-renamed");
  // Its title changed again: the file keeps its name.
  await frame.evaluate(() => { const title = document.querySelector("main .doc-header > h1"); title.focus(); const range = document.createRange(); range.selectNodeContents(title); range.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(range); });
  await t.page.keyboard.type("（二）");
  await frame.evaluate(() => document.querySelector("main .doc-header > h1").blur());
  await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "我的 新笔记.md"), "utf8").catch(() => "")).includes("（二）"), 8000);
  t.check(await exists(path.join(folder.root, "我的 新笔记.md")) && (await fs.readdir(folder.root)).filter((name) => name.endsWith(".md")).length === 2, "a later title renames nothing");

  // Again: 未命名.md is free again; a title taken gets " 2"; a folder row's ＋ makes one in that folder.
  await plus(`${section} .sec-head .row-act[aria-label="在这个文件夹里新建文档"]`);
  t.check(await waitFor(t, () => exists(path.join(folder.root, "未命名.md")), 8000), "未命名.md again");
  const second = await docIdIn(t, folder, "未命名.md");
  const again = await folderFrame(t, waitFor, folder, second);
  await waitFor(t, () => again.evaluate(() => document.activeElement === document.querySelector("main .doc-header > h1")), 6000);
  await t.page.keyboard.type("我的 新笔记");
  await again.evaluate(() => document.querySelector("main .doc-header > h1").blur());
  t.check(await waitFor(t, () => exists(path.join(folder.root, "我的 新笔记 2.md")), 8000), "a name taken: \" 2\"");
  await t.page.evaluate((section) => document.querySelector(`${section} .row.folder-dir[data-path="sub"]`)?.click(), section);
  await t.page.waitForSelector(`${section} .row.folder-dir[data-path="sub"] .row-act`, { timeout: 5000 });
  await plus(`${section} .row.folder-dir[data-path="sub"] .row-act`);
  t.check(await waitFor(t, () => exists(path.join(folder.root, "sub", "未命名.md")), 8000), "a folder row's ＋: in that folder");
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "sub/未命名.md")), 8000), "its row under that folder");
}

// A picture of `color` as a PNG file, pasted (a ClipboardEvent with the file) or dropped where the caret is in `frame`.
const putPicture = (frame, how, color) => frame.evaluate(async (how, color) => {
  const canvas = document.createElement("canvas");
  canvas.width = 160;
  canvas.height = 80;
  const g = canvas.getContext("2d");
  g.fillStyle = color;
  g.fillRect(0, 0, 160, 80);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  const transfer = new DataTransfer();
  transfer.items.add(new File([blob], "image.png", { type: "image/png" }));
  if (how === "paste") return void document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  const target = [...document.querySelectorAll("main p")].at(-1);
  const box = target.getBoundingClientRect();
  const at = { clientX: box.left + 20, clientY: box.bottom - 4, bubbles: true, cancelable: true, dataTransfer: transfer };
  for (const type of ["dragenter", "dragover", "drop"]) target.dispatchEvent(new DragEvent(type, at));
}, how, color);

export async function folderPictures(t, context) {
  const folder = await makeFolder(t, context, "pictures", { "sub/a.md": "# 截图\n\n第一段。\n\n最后一段。\n" });
  const vault = await makeFolder(t, context, "vault", {
    ".obsidian/app.json": JSON.stringify({ attachmentFolderPath: "attachments" }),
    "daily/today.md": "# 今天\n\n粘贴截图试试。\n",
  });
  const file = (relative) => fs.readFile(path.join(folder.root, relative), "utf8");
  const vaultFile = (relative) => fs.readFile(path.join(vault.root, relative), "utf8");
  // A plain folder: assets/ beside the .md, ![](assets/image-….png).
  await openOwn(t, folder, "sub/a.md");
  await t.caret("第一段", { where: "end" });
  await putPicture(t.page, "paste", "#3b82f6");
  t.check(await context.waitFor(t, async () => /!\[\]\(assets\/image-[0-9a-f]{12}\.png\)/.test(await file("sub/a.md")), 10000), "pasted: ![](assets/image-….png) after the paragraph", await file("sub/a.md"));
  await t.settle();
  const written = await file("sub/a.md");
  const name = /assets\/(image-[0-9a-f]{12}\.png)/.exec(written)?.[1];
  t.check(written === `# 截图\n\n第一段。\n\n![](assets/${name})\n\n最后一段。\n`, "that line alone", written);
  t.check(await exists(path.join(folder.root, "sub", "assets", name)), "the picture beside the .md, in assets/");
  t.check(await t.page.evaluate(() => [...document.querySelectorAll("main figure.doc-image img")].every((img) => img.complete && img.naturalWidth > 0)), "shown through the media route");
  await shot(t, "8-picture-pasted");
  t.check(await cards(t.page) === 0, "no card");
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file("sub/a.md")) === "# 截图\n\n第一段。\n\n最后一段。\n", "undone: the line gone", await file("sub/a.md"));
  t.check(await exists(path.join(folder.root, "sub", "assets", name)), "the picture's file stays (another document may use it)");
  // Dropped in from outside: the same place.
  await putPicture(t.page, "drop", "#10b981");
  t.check(await context.waitFor(t, async () => (await file("sub/a.md")).match(/!\[\]\(assets\/image-/g)?.length === 1, 10000), "dropped: a picture of assets/ too", await file("sub/a.md"));
  await t.settle();
  // A picture of another web page dropped in, which the server cannot download: kept as its web address (no empty picture, no card).
  await t.page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.setData("text/html", '<img src="http://127.0.0.1:9/missing.png">');
    transfer.setData("text/uri-list", "http://127.0.0.1:9/missing.png");
    const target = [...document.querySelectorAll("main p")].at(-1);
    const box = target.getBoundingClientRect();
    const at = { clientX: box.left + 20, clientY: box.bottom - 4, bubbles: true, cancelable: true, dataTransfer: transfer };
    for (const type of ["dragenter", "dragover", "drop"]) target.dispatchEvent(new DragEvent(type, at));
  });
  t.check(await context.waitFor(t, async () => (await file("sub/a.md")).includes("![](http://127.0.0.1:9/missing.png)"), 20000), "a web picture not downloaded: its address", await file("sub/a.md"));
  await t.settle();
  t.check(await cards(t.page) === 0, "no card, no empty picture");
  // (The page asked the browser for that address, as a remote picture is shown: the one error that is no fault.)
  const others = t.takeErrors().filter((error) => !/net::ERR_UNSAFE_PORT/.test(error));
  t.check(others.length === 0, "no other page error", others.join(" | "));

  // An Obsidian vault: its attachments folder, ![[image-….png]] as Obsidian writes it.
  await openOwn(t, vault, "daily/today.md");
  await t.caret("粘贴截图试试", { where: "end" });
  await putPicture(t.page, "paste", "#8b5cf6");
  t.check(await context.waitFor(t, async () => /!\[\[image-[0-9a-f]{12}\.png\]\]/.test(await vaultFile("daily/today.md")), 10000), "an embed of Obsidian's", await vaultFile("daily/today.md"));
  await t.settle();
  const embed = /\[\[(image-[0-9a-f]{12}\.png)\]\]/.exec(await vaultFile("daily/today.md"))?.[1];
  t.check((await vaultFile("daily/today.md")) === `# 今天\n\n粘贴截图试试。\n\n![[${embed}]]\n`, "that line alone", await vaultFile("daily/today.md"));
  t.check(Boolean(embed) && await exists(path.join(vault.root, "attachments", embed)), "in the vault's attachments folder");
  t.check(await t.page.evaluate(() => { const img = document.querySelector("main figure.doc-image img"); return img?.hasAttribute("data-md-wiki") && img.complete && img.naturalWidth > 0; }), "shown as Obsidian finds it");
  t.check(await cards(t.page) === 0, "no card");
  await shot(t, "9-picture-obsidian");

  // A Gallery document's image copied and pasted here (stage P2b left it: no upload route then): its picture copied into
  // the place above (assets/ beside the .md), the paragraph with it, nothing refused.
  const SHOT = Buffer.from("89504e470d0a1a0a0000000d4948445200000002000000020806000000f478d4fa0000001549444154789c63f8ffff3f0303030303030000f80100ffdc0f3a5a0000000049454e44ae426082", "hex");
  await write(path.join(t.dir("sample"), "assets", "image-aaaaaaaaaaaa.png"), SHOT); // beside the studio's sample
  await t.agentEdit(context.pageOf("复制图片", '<p>图前的一段。</p>\n    <figure class="doc-image"><img src="assets/image-aaaaaaaaaaaa.png" alt="样图"><figcaption></figcaption></figure>'));
  await t.open();
  await t.caret("图前的一段");
  for (let press = 0; press < 4 && await t.page.evaluate(() => window.__gallerySelected().length) < 2; press++) await t.combo("Control", "a");
  const copied = await t.page.evaluate(() => {
    const transfer = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }));
    return Object.fromEntries([...transfer.types].map((type) => [type, transfer.getData(type)]));
  });
  t.check(Boolean(copied["application/x-gallery-blocks"]), "copied as the page's own blocks", Object.keys(copied).join());
  await openOwn(t, folder, "sub/a.md");
  await t.caret("第一段", { where: "end" });
  await t.page.evaluate((types) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(types)) transfer.setData(type, value);
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, copied);
  t.check(await context.waitFor(t, async () => /图前的一段。\n\n!\[样图\]\(assets\/image-[0-9a-f]{12}\.png\)/.test(await file("sub/a.md")), 10000), "its paragraph and its picture in the .md", await file("sub/a.md"));
  await t.settle();
  const carried = /!\[样图\]\(assets\/(image-[0-9a-f]{12}\.png)\)/.exec(await file("sub/a.md"))?.[1];
  t.check(Boolean(carried) && (await fs.readFile(path.join(folder.root, "sub", "assets", carried))).equals(SHOT), "the picture's file copied beside the .md");
  t.check(await cards(t.page) === 0, "nothing refused");
  const after = t.takeErrors().filter((error) => !/net::ERR_UNSAFE_PORT/.test(error)); // the remote picture asked again as the page opened anew
  t.check(after.length === 0, "no other page error", after.join(" | "));
}

export async function folderLook(t, context) {
  const { openHome, waitFor } = context;
  const folder = await makeFolder(t, context, "looks", { "a.md": "# 字体\n\n正文第一段，看看字体。\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n" });
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "a.md"), { timeout: 10000 });
  const a = await docIdIn(t, folder, "a.md");
  const before = await fs.readFile(path.join(folder.root, "a.md"), "utf8");
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "a.md"));
  const frame = await folderFrame(t, waitFor, folder, a);
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  await t.page.click('.topbar .icon-btn[aria-label="操作"]');
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((node) => node.textContent.trim()));
  t.check(JSON.stringify(labels) === JSON.stringify(["复制页面内容", "复制底稿路径", "演示视图", "历史版本", "在文件夹中显示", "在外部编辑器中打开", "切换为源码视图", "导出", "转换为", "字体与布局", "目录", "全宽", "宽表格"]), "Markdown commands followed by the layout and its switches", JSON.stringify(labels));
  await t.page.hover('.menu-item[data-key="look"]').catch(() => {});
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.textContent.includes("字体与布局"))?.click());
  await t.page.waitForSelector(".look-menu", { timeout: 5000 });
  await shot(t, "10-look-menu");
  await t.page.evaluate(() => [...document.querySelectorAll(".look-menu button")].find((button) => button.textContent.includes("衬线体"))?.click());
  t.check(await waitFor(t, () => frame.evaluate(() => document.documentElement.getAttribute("data-doc-font") === "serif"), 5000), "the page at once");
  t.check(await waitFor(t, async () => (await json(path.join(t.root, "data", "documents", a, "meta.json"))).look?.font === "serif", 6000), "kept in its meta.json", JSON.stringify(await json(path.join(t.root, "data", "documents", a, "meta.json"))));
  await t.press("Escape");
  await t.press("Escape");
  t.check(await fs.readFile(path.join(folder.root, "a.md"), "utf8") === before, "never in the file");
  // Served again (the workbench opened anew): the look on its page from the start.
  await openHome(t);
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "a.md"));
  const shown = await folderFrame(t, waitFor, folder, a);
  t.check(Boolean(shown) && await shown.evaluate(() => document.documentElement.getAttribute("data-doc-font")) === "serif", "served with its look");
}

// Stage 1d of the unified folders: a local folder's document names a picture by its path from
// the document's folder, ../figures/x.png, which the ResourceResolver (src/core/resources.mjs) resolves in the folder's
// root: shown, while one that leaves the root, by ".." or by a junction to a folder outside, is not, its address answering
// 404 however it is spelled (%2e%2e, a backslash, a drive, UNC).
export async function folderRelativePictures(t, context) {
  // A PNG of one pixel, written as bytes.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
  const outside = path.join(t.root, "outside-1d");
  await fs.rm(outside, { recursive: true, force: true });
  await fs.mkdir(outside, { recursive: true });
  await fs.writeFile(path.join(outside, "key.png"), png);
  await fs.writeFile(path.join(t.root, "outside.png"), png);
  const folder = await makeFolder(t, context, "research-1d", {
    "reports/analysis.md": "# 分析\n\n上一级的图：\n\n![定律](../figures/scaling-law.png)\n\n越界的：![外](../../outside.png)\n\n链出去的：![链](../linked/key.png)\n",
    "README.md": "# 项目\n",
  });
  await fs.mkdir(path.join(folder.root, "figures"), { recursive: true });
  await fs.writeFile(path.join(folder.root, "figures", "scaling-law.png"), png);
  await fs.symlink(outside, path.join(folder.root, "linked"), "junction");
  const doc = await openOwn(t, folder, "reports/analysis.md");
  t.check(Boolean(doc), "the document opened");
  const pictures = await t.page.evaluate(async () => {
    const images = [...document.querySelectorAll("main img")];
    await Promise.all(images.map((img) => (img.complete ? null : new Promise((done) => { img.onload = img.onerror = done; }))));
    return images.map((img) => ({ written: img.getAttribute("data-ge-src"), src: img.getAttribute("src").slice(0, 80), width: img.naturalWidth, broken: img.getAttribute("data-ge-broken") }));
  });
  const named = (written) => pictures.find((one) => one.written === written);
  t.check(named("../figures/scaling-law.png")?.width === 1, "../figures/scaling-law.png shown, through the folder's media route", JSON.stringify(pictures));
  // Not shown: the page's stand-in saying it is not found in its place (md-blocks: editor/page/folder-pictures.mjs).
  const notShown = (one) => one?.broken === "missing" && one.src.startsWith("data:image/svg+xml,");
  t.check(notShown(named("../../outside.png")), "../../outside.png, out of the folder's root: not shown", JSON.stringify(pictures));
  t.check(notShown(named("../linked/key.png")), "../linked/key.png, a junction to a folder outside: not shown", JSON.stringify(pictures));
  const statuses = await t.page.evaluate(async (id, doc) => {
    const ask = async (src) => (await fetch(`/~${id}/__gallery/folder/file/${doc}?src=${encodeURIComponent(src)}`)).status;
    const out = {};
    const back = String.fromCharCode(92); // a backslash
    const asked = ["../figures/scaling-law.png", "..%2Ffigures%2Fscaling-law.png", `..${back}figures${back}scaling-law.png`, "/figures/scaling-law.png", "../../outside.png", "%2e%2e/%2e%2e/outside.png", `..${back}..${back}outside.png`, "../linked/key.png", `C:${back}Windows${back}win.ini`, `${back}${back}server${back}share${back}x.png`, "/../outside.png", "../README.md"];
    for (const src of asked) out[src] = await ask(src);
    return out;
  }, folder.id, doc);
  const back = String.fromCharCode(92);
  const shownOnes = ["../figures/scaling-law.png", "..%2Ffigures%2Fscaling-law.png", `..${back}figures${back}scaling-law.png`, "/figures/scaling-law.png"];
  t.check(shownOnes.every((src) => statuses[src] === 200), "the picture of the folder however its path is written (escapes, a backslash, from the root)", JSON.stringify(statuses));
  t.check(Object.entries(statuses).filter(([src]) => !shownOnes.includes(src)).every(([, status]) => status === 404), "none out of the root, through a junction, by a drive or UNC, nor a file that is no picture", JSON.stringify(statuses));
  t.check(await cards(t.page) === 0, "no card");
  await shot(t, "1d-relative-pictures");
}

// S8 of the Obsidian alignment (ob-picture-size, 2026-12-17; docs/folders.md "Pictures"; the user's word: `![[图.png]]`会变成比md支持的
// 图片还阉割的版本，我建议至少要和md的图片支持的功能一样，例如支持`![[图.png|宽度]]`): a vault's pictures of a size in Obsidian's words
// drawn at it (`![[pic.svg|60]]` 60 wide, `|60x40` a box of 60 × 40, `|说明|200` its alt 说明 200 wide, `![替代|50](pic.svg)` 50,
// `![200x100](pic.svg)` 200 × 100), only opened nothing written; an embed's tools a Markdown picture's (对齐方式, 展开, 更多) and its
// four grips; a corner dragged its line alone `![[pic.svg|N]]`; at the right the file's note `{"picture":2,…}`, read back so,
// centred again the note gone; a Markdown picture's corner dragged `![替代|N](pic.svg)`; one 50 wide no 对齐方式; a double-click
// opening an embed large; no card. Its check (2026-12-17): a corner dragged and Ctrl+Z, the file as it was, `|50` and `|60` too
// (narrower than a drag gives); `|60x40` and `![200x100](pic.svg)` dragged written `|N` (their height gone, never a card),
// a Markdown picture of a height no 对齐方式, drawn stretched (fill) as Obsidian draws one; in a window 520 wide the widths in
// pixels as Obsidian's (`|说明|200` 200, `|60` 60), a drag there written as wide as it is seen; 同步宽度到全局 over pictures of a
// height, each `|N`.
export async function folderEmbedPictures(t, context) {
  const { page } = t;
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><rect width="120" height="80" fill="#d98b4f"/><circle cx="60" cy="40" r="24" fill="#4a90d9"/></svg>';
  const md = "# 相册\n\n![[pic.svg]]\n\n![[pic.svg|60]]\n\n![[pic.svg|60x40]]\n\n![[pic.svg|说明|200]]\n\n![替代|50](pic.svg)\n\n![200x100](pic.svg)\n\n尾段。\n";
  const synced = "![[pic.svg|60x40]]\n\n![200x100](pic.svg)\n\n![[pic.svg|90]]\n";
  const vault = await makeFolder(t, context, "vault-sizes", { ".obsidian/app.json": "{}", "pic.svg": SVG, "相册.md": md, "同步.md": synced });
  const file = () => fs.readFile(path.join(vault.root, "相册.md"), "utf8");
  await openOwn(t, vault, "相册.md");
  await page.waitForFunction(() => [...document.querySelectorAll("main figure.doc-image img")].every((img) => img.naturalWidth > 0), { timeout: 10000, polling: 50 });
  const drawn = () => page.evaluate(() => [...document.querySelectorAll("main figure.doc-image")].map((figure) => {
    const img = figure.querySelector("img");
    const box = img.getBoundingClientRect();
    return { alt: img.alt, w: Math.round(box.width * 10) / 10, h: Math.round(box.height * 10) / 10, wiki: img.hasAttribute("data-md-wiki"), side: figure.className.replace("doc-image", "").trim() };
  }));
  const near = (a, b) => Math.abs(a - b) <= 0.5;
  const sizes = await drawn();
  const want = [["pic.svg", 120, 80], ["pic.svg", 60, 40], ["pic.svg", 60, 40], ["说明", 200, 133.3], ["替代", 50, 33.3], ["200x100", 200, 100]];
  t.check(sizes.length === 6 && want.every(([alt, w, h], index) => sizes[index].alt === alt && near(sizes[index].w, w) && Math.abs(sizes[index].h - h) <= 0.6), "each size drawn as Obsidian reads it", JSON.stringify(sizes));
  await t.settle();
  t.check((await file()) === md, "only opened: nothing written", await file());
  // A height's box filled as Obsidian's <img> (object-fit: fill), never the picture shrunk into it with bands either side.
  const fits = await page.evaluate(() => [...document.querySelectorAll("main figure.doc-image img")].map((img) => getComputedStyle(img).objectFit));
  t.check(fits[2] === "fill" && fits[5] === "fill", "a box of a height: the picture stretched to it", JSON.stringify(fits));

  const rectOf = (index) => page.evaluate((index) => {
    const img = document.querySelectorAll("main figure.doc-image img")[index];
    img.scrollIntoView({ block: "center" });
    return img.getBoundingClientRect().toJSON();
  }, index);
  const select = async (index) => {
    await page.mouse.click(5, 300);
    await t.sleep(150);
    const rect = await rectOf(index);
    await page.mouse.move(rect.left + rect.width / 2, rect.top + rect.height / 2);
    await t.sleep(150);
    await page.mouse.click(rect.left + rect.width / 2, rect.top + rect.height / 2);
    await t.sleep(250);
    return rect;
  };
  const toolsShown = () => page.evaluate(() => [...document.querySelectorAll(".ge-media-bar .ge-media-tool")].filter((tool) => tool.style.display !== "none").map((tool) => tool.getAttribute("aria-label")));
  const drag = async (by) => {
    const grip = await page.evaluate(() => document.querySelector('.ge-image-grip[data-corner="sw"]').getBoundingClientRect().toJSON());
    await page.mouse.move(grip.left + grip.width / 2, grip.top + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.left + grip.width / 2 - by / 2, grip.top + grip.height / 2 + 5, { steps: 4 });
    await page.mouse.move(grip.left + grip.width / 2 - by, grip.top + grip.height / 2 + 10, { steps: 4 });
    await page.mouse.up();
    await t.settle();
  };

  // An embed: a Markdown picture's tools and grips; a corner dragged, its line alone, its width in whole pixels.
  await select(0);
  t.check(JSON.stringify(await toolsShown()) === JSON.stringify(["对齐方式", "展开", "更多"]) && (await page.$$(".ge-image-grip")).length === 4, "an embed: 对齐方式, 展开, 更多 and four grips", JSON.stringify(await toolsShown()));
  await drag(40);
  let text = await file();
  const width = Number(/^!\[\[pic\.svg\|(\d+)\]\]$/m.exec(text)?.[1]);
  t.check(width > 150 && width < 712 && text === md.replace("![[pic.svg]]\n", `![[pic.svg|${width}]]\n`), "a corner dragged: ![[pic.svg|N]], that line alone", text);
  const after = (await drawn())[0];
  t.check(Math.abs(after.w - width) <= 1, "drawn at the width written", JSON.stringify({ after, width }));

  // At the right: the file's note says it (Obsidian has no words for a side), read back so; centred again, the note gone.
  await select(1);
  await page.evaluate(() => document.querySelector('.ge-media-tool[aria-label="对齐方式"]').click());
  await t.sleep(250);
  await page.evaluate(() => document.querySelector('.ge-image-align [data-side="right"]').click());
  await t.settle();
  const sided = `${text}\n<!-- gallery\n{"picture":2,"src":"pic.svg","side":"right"}\n-->\n`;
  t.check((await file()) === sided, "at the right: the note at the file's end, nothing else", await file());
  await openOwn(t, vault, "相册.md");
  t.check((await drawn())[1].side === "doc-image--right", "read back at the right", JSON.stringify((await drawn())[1]));
  await select(1);
  await page.evaluate(() => document.querySelector('.ge-media-tool[aria-label="对齐方式"]').click());
  await t.sleep(250);
  await page.evaluate(() => document.querySelector('.ge-image-align [data-side="center"]').click());
  await t.settle();
  t.check((await file()) === text, "centred again: the note gone", await file());

  // A Markdown picture of Obsidian's width: 50 wide no side (its HTML would be an icon's); a corner dragged ![替代|N](pic.svg).
  await select(4);
  t.check(JSON.stringify(await toolsShown()) === JSON.stringify(["标题", "展开", "更多"]) && (await page.$$(".ge-image-grip")).length === 4, "50 wide: no 对齐方式 (its 标题 a figure's, 052-md-image), four grips", JSON.stringify(await toolsShown()));
  await drag(60);
  const before = text;
  text = await file();
  const alt = Number(/^!\[替代\|(\d+)\]\(pic\.svg\)$/m.exec(text)?.[1]);
  t.check(alt > 71 && text === before.replace("![替代|50](pic.svg)", `![替代|${alt}](pic.svg)`), "a corner dragged: ![替代|N](pic.svg), that line alone", text);

  // Undone (the check of 2026-12-17): `|50`, narrower than a drag gives, the file as it was, no card.
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file()) === before && await cards(page) === 0, "undone: ![替代|50](pic.svg) again, no card", await file());
  text = before;
  // `|60` dragged and undone the same.
  await select(1);
  await drag(40);
  const wider = await file();
  const sixty = Number(/!\[\[pic\.svg\|(\d+)\]\]\n\n!\[\[pic\.svg\|60x40\]\]/.exec(wider)?.[1]);
  t.check(sixty > 60 && wider === text.replace("![[pic.svg|60]]\n", `![[pic.svg|${sixty}]]\n`), "|60 dragged: |N", wider);
  await t.combo("Control", "z");
  await t.settle();
  t.check((await file()) === text && await cards(page) === 0, "|60 dragged and undone: the file as it was, no card", await file());

  // A height in its words (`|60x40`, `![200x100](p)`): a corner dragged, its width alone written, the height gone, saved.
  await select(2);
  await drag(40);
  let now = await file();
  const shaped = Number(/!\[\[pic\.svg\|(\d+)\]\]\n\n!\[\[pic\.svg\|说明\|200\]\]/.exec(now)?.[1]);
  t.check(shaped > 60 && now === text.replace("![[pic.svg|60x40]]", `![[pic.svg|${shaped}]]`) && await cards(page) === 0, "|60x40 dragged: ![[pic.svg|N]], no card", now);
  const box = (await drawn())[2];
  t.check(Math.abs(box.w - shaped) <= 1 && Math.abs(box.h - (shaped * 80) / 120) <= 1, "drawn at its width, its picture's own shape", JSON.stringify({ box, shaped }));
  text = now;
  await select(5);
  t.check(JSON.stringify(await toolsShown()) === JSON.stringify(["展开", "更多"]), "a Markdown picture of a height: no 对齐方式 and no 标题 (the HTML of a side or a figure says no height)", JSON.stringify(await toolsShown()));
  await drag(40);
  now = await file();
  const tall = Number(/^!\[200x100\|(\d+)\]\(pic\.svg\)$/m.exec(now)?.[1]);
  t.check(tall > 200 && now === text.replace("![200x100](pic.svg)", `![200x100|${tall}](pic.svg)`) && await cards(page) === 0, "![200x100](pic.svg) dragged: ![200x100|N](pic.svg), no card", now);
  text = now;

  // Opened large by a double-click.
  const rect = await rectOf(3);
  await page.mouse.click(rect.left + rect.width / 2, rect.top + rect.height / 2, { count: 2 });
  await t.sleep(400);
  t.check(Boolean(await page.$(".ge-image-viewer")), "an embed opened large by a double-click");
  await page.keyboard.press("Escape");
  await t.settle();
  t.check((await file()) === text, "the viewer: nothing written", await file());

  // A window 520 wide: each width Obsidian's pixels (its column wider than them), a drag there written as wide as it is seen.
  await page.setViewport({ width: 520, height: 900 });
  await t.sleep(400);
  const narrow = await drawn();
  t.check(near(narrow[1].w, 60) && near(narrow[3].w, 200) && near(narrow[2].w, shaped), "520 wide: |60 60, |说明|200 200, |N N", JSON.stringify(narrow));
  await select(3);
  await drag(20);
  now = await file();
  const seen = (await drawn())[3].w;
  const said = Number(/^!\[\[pic\.svg\|说明\|(\d+)\]\]$/m.exec(now)?.[1]);
  t.check(said > 200 && Math.abs(said - seen) <= 1 && now === text.replace("![[pic.svg|说明|200]]", `![[pic.svg|说明|${said}]]`), "520 wide, a corner dragged: written as wide as it is seen", JSON.stringify({ said, seen, now }));
  text = now;
  await page.setViewport({ width: 1280, height: 900 });
  await t.sleep(300);
  t.check(await cards(page) === 0, "no card");

  // 同步宽度到全局 over pictures of a height: each its width alone, saved.
  await openOwn(t, vault, "同步.md");
  await page.waitForFunction(() => [...document.querySelectorAll("main figure.doc-image img")].every((img) => img.naturalWidth > 0), { timeout: 10000, polling: 50 });
  await select(2);
  await page.evaluate(() => document.querySelector('.ge-media-bar .ge-media-tool[aria-label="更多"]').click());
  await t.sleep(300);
  await page.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.getClientRects().length > 0 && row.textContent.startsWith("同步宽度到全局")).click());
  await t.settle();
  const syncedNow = await fs.readFile(path.join(vault.root, "同步.md"), "utf8");
  t.check(syncedNow === "![[pic.svg|90]]\n\n![200x100|90](pic.svg)\n\n![[pic.svg|90]]\n" && await cards(page) === 0, "同步宽度到全局: |60x40 and ![200x100] each |90, no card", syncedNow);
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}
