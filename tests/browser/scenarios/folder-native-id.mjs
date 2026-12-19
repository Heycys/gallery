import fs from "node:fs/promises";
import path from "node:path";
import { headOf } from "../../../src/formats/gallery-html/index.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// folderGalleryHtmlNoId (5a-K): a Gallery document an Agent wrote with no Native ID at all (its head declares the format, but
// neither <meta name="gallery:id"> nor main's data-doc-id) is a document's page all the same (render/assets.mjs galleryPage):
// the reader's display settings (kit ui.js) load on its edited page and on its frozen ones (演示视图, a version), so each says it
// is ready (data-doc-ready), which the editor and the workbench wait for; opening it writes nothing (the design:
// "正常打开：不写底稿"), and the first words typed give it its Native ID, on both
// (缺 Native ID 的手写原生文档：在第一次真正有效的编辑时补上). Before, its page never said it was ready: the editor stopped at its
// start, and the workbench's frame stayed pending.

const BARE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>没有 id 的文档</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">没有 id 的文档</h1></header>
  <p>第一段，Agent 写的。</p>
  <p>第二段。</p>
</main>
</body>
</html>
`;

export async function folderGalleryHtmlNoId(t, { openHome, workbenchPost }) {
  const root = path.join(t.root, "project");
  await fs.mkdir(root, { recursive: true });
  const at = path.join(root, "bare.html");
  await fs.writeFile(at, BARE);
  const file = () => fs.readFile(at, "utf8");
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const doc = (await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents, folder.id)).find((each) => each.path === "bare.html");
  t.check(doc?.format === "gallery-html", "listed as a Gallery document", JSON.stringify(doc));
  const address = `${new URL(t.home()).origin}/~${folder.id}/generated/${doc.id}.html`;
  const ready = async (url) => {
    await t.page.goto(url, { waitUntil: "load" });
    return t.page.waitForSelector("[data-doc-ready]", { timeout: 10000 }).then(() => true, () => false);
  };

  // 演示视图 (a frozen page, no editor): ready, its reader's display settings loaded; nothing written.
  t.check(await ready(`${address}?present`), "its 演示视图 says it is ready");
  t.check(await t.page.evaluate(() => Boolean(document.querySelector('script[data-doc-kit="ui"]'))), "the reader's display settings on it (kit ui.js)");
  t.check((await file()) === BARE, "showing it wrote nothing");

  // Its page: the editor's, ready and saved; opening wrote nothing, no Native ID given.
  await t.page.goto(address, { waitUntil: "load" });
  await t.ready();
  t.check((await t.state()) === "saved", "the editor's page, ready", await t.state());
  t.check(await t.page.evaluate((id) => document.querySelector("main")?.getAttribute("data-doc-file") === id && !document.querySelector("main").hasAttribute("data-doc-id"), doc.id), "its file id on main, no Native ID");
  t.check((await file()) === BARE, "opening it wrote nothing");

  // The first words typed: written in, its Native ID given then, on the head and on main.
  await t.caret("第一段", { after: "Agent 写的" });
  await t.type("，读者补的");
  await t.settle();
  const typed = await file();
  const id = headOf(typed).nativeId;
  t.check(/^[0-9a-f-]{36}$/.test(id ?? "") && typed.includes(`data-doc-id="${id}"`), "its Native ID given at its first edit, main's id the head's", typed.slice(0, 500));
  t.check(/>第一段，Agent 写的，读者补的。<\/p>/.test(typed), "the words in their paragraph", typed);

  // A version from before it had one (历史版本): ready too.
  const versions = await t.page.evaluate(async ({ folder, doc }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/edit/history`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug: doc, action: "versions" }) });
    return (await response.json()).versions ?? [];
  }, { folder: folder.id, doc: doc.id });
  // (the newest first: the first one kept, before the edit, last; its page by the address the list gives, view)
  const first = versions.at(-1);
  t.check(versions.length >= 2 && typeof first?.view === "string", "its history holds the version before the edit", JSON.stringify(versions.map(({ id, view }) => ({ id, view }))));
  if (typeof first?.view === "string") {
    t.check(await ready(new URL(first.view, address).href), "a version from before it had a Native ID says it is ready", await t.page.evaluate(() => document.documentElement.outerHTML.slice(0, 300)));
    t.check(await t.page.evaluate(() => !document.querySelector("main")?.hasAttribute("data-doc-id")), "(that version: no Native ID)");
  }
}
