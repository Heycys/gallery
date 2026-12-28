import fs from "node:fs/promises";
import path from "node:path";
import { hasDraftNote, headOf } from "../../../src/formats/gallery-html/index.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// 2b of the unified folders (docs/folders.md "Gallery HTML", "New documents", "Old Gallery documents",
// "Exporting a Gallery document", "Files opened by themselves"), in the real browser:
// folderMixedSidebar: a folder of Markdown, a Gallery document, a plain page, a CSV and an old Gallery document (doc.html and
//   doc.json): each row's icon by its format (a Gallery document's the page's own, no extension; a plain page a globe), the old
//   one named as its folder with a pale 旧版 and no folder row; it opens read only, a line on top whose button copies the
//   sentence for an Agent, the topbar's 只读; a plain page of 2 MB at most: no 只读 and no switch of an edit mode in its top bar
//   (its words change where they stand); one past 2 MB: 只读, its tip the page's reason.
// folderNewKinds (MF-17): the column's and a folder row's ＋ ask the kind (新建 Gallery 文档 first and in focus as it opens, Enter makes
//   it; 新建 Markdown; 新建其他… ›; a line; 新建文件夹; 导入为 Gallery 文档…: the user's 2026-12-17 order), whatever the folder holds, none kept for next time; Esc makes nothing;
//   the ··· menus and the right click have no 新建 or 导入. folderNewOther (folder-new-menu.mjs): the other kinds, the top buttons.
// folderGalleryHtmlTitled: a new Gallery document's first title renames its file once (no file written over); a later title
//   only its content.
// folderGalleryHtmlMore: a folder's Gallery document's 更多 (复制页面内容, 历史版本, 导出, 字体与布局; no 隔离预览, 在外部编辑器中打开 or 整理格式,
//   which 0.5.0 took out); 导出 of offline HTML and PDF through the folder's transfer route, nothing written.
// folderLooseFile: gallery new and gallery open of an .html in no added folder: opened by itself (the sidebar's 临时文件), its page
//   editable, its references beyond its assets/ refused; its folder added: the same file id, in that folder's column.
// GALLERY_2B_SHOTS=<folder> takes the pictures of the change.

const SHOTS = process.env.GALLERY_2B_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  if (name.endsWith("-light")) { await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]); await t.sleep(300); }
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

const HAND = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>实验分析</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">实验分析</h1></header>
  <p>效果有 <mark>明显</mark> 提升。</p>
  <ul>
    <li><input type="checkbox" checked> 收集数据</li>
    <li><input type="checkbox"> 复核结论</li>
  </ul>
</main>
</body>
</html>
`;

const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const post = (t, folder, route, body) => t.page.evaluate(async ({ folder, route, body }) => {
  const { token } = await (await fetch("/__gallery/workspace/info")).json();
  const response = await fetch(`${folder ? `/~${folder}` : ""}${route}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
  const type = response.headers.get("content-type") ?? "";
  return { status: response.status, type, name: decodeURIComponent(response.headers.get("x-file-name") ?? ""), body: type.includes("json") ? await response.json() : { size: (await response.arrayBuffer()).byteLength } };
}, { folder, route, body });
const tree = (t, folder, dir = "") => t.page.evaluate(async ({ folder, dir }) => (await (await fetch(`/~${folder}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json()), { folder, dir });
const row = (folder, relative) => `.section[data-folder="${folder}"] .row.folder-doc[data-path="${relative}"]`;
const frameOf = async (t, waitFor, doc, ready = "html[data-doc-drawn]") => {
  let found = null;
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/generated/${doc}.html`) || frame.isDetached()) continue;
      if (await frame.evaluate((selector) => Boolean(document.querySelector(selector)), ready).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, 15000);
  return found;
};
const menuLabels = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .mi-label")].map((node) => node.textContent));
// Whether it was there to click.
const clickMenu = (t, label) => t.page.evaluate((label) => {
  const item = [...document.querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label);
  item?.click();
  return Boolean(item);
}, label);

async function mixedFolder(t, context) {
  const root = path.join(t.root, "mixed-2b");
  await write(path.join(root, "README.md"), "# 说明\n\n一段 Markdown。\n");
  await write(path.join(root, "实验分析.html"), HAND);
  await write(path.join(root, "网页", "看板.html"), "<!doctype html><html><head><title>看板</title></head><body><h1>看板</h1></body></html>");
  // A plain page past 2 MB (nothing of it changes in Gallery: the top bar's 只读).
  await write(path.join(root, "网页", "大页面.html"), `<!doctype html><html><head><title>大页面</title></head><body><h1>大页面</h1><p>${"字".repeat(800_000)}</p></body></html>`);
  await write(path.join(root, "数据", "订单.csv"), "编号,金额\n1,30\n");
  await write(path.join(root, "竞品分析", "doc.html"), '<!doctype html>\n<html lang="zh-CN">\n<head><meta charset="utf-8"><title>竞品分析</title></head>\n<body>\n<main class="doc-page" data-doc-id="jingpin">\n  <header class="doc-header"><h1 class="doc-title">竞品分析</h1></header>\n  <p>我们和三家主要对手放在一起比。</p>\n</main>\n</body>\n</html>\n');
  await write(path.join(root, "竞品分析", "doc.json"), JSON.stringify({ title: "竞品分析", description: "旧的", type: "report" }));
  // A plain page with the data file of its name beside it (MF-16d): a page and a data file, never an old document.
  await write(path.join(root, "看板数据", "report.html"), '<!doctype html><html><head><title>周看板</title></head><body><div id="app"></div><script>fetch("report.json")</script></body></html>');
  await write(path.join(root, "看板数据", "report.json"), '{"rows":[1,2,3]}');
  const folder = { root, id: null };
  await context.openHome(t);
  t.check((await addByCommand(t, context.workbenchPost, folder)).status === 200, "the folder registered");
  return folder;
}

export async function folderMixedSidebar(t, context) {
  const { waitFor } = context;
  const folder = await mixedFolder(t, context);
  // The Gallery document known as one (opened once: lazy detection), then the column read again.
  const listed = await tree(t, folder.id);
  const gallery = listed.documents.find((each) => each.path === "实验分析.html");
  await t.page.evaluate(async ({ folder, doc }) => fetch(`/~${folder}/generated/${doc}.html`), { folder: folder.id, doc: gallery.id });
  const legacy = (await tree(t, folder.id)).documents.find((each) => each.path === "竞品分析");
  t.check(legacy?.format === "gallery-legacy" && legacy.name === "竞品分析", "an old Gallery document: one document named as its folder", JSON.stringify(await tree(t, folder.id)));
  t.check(!(await tree(t, folder.id)).folders.some((each) => each.path === "竞品分析"), "no folder row of it");
  // A plain page beside a .json of its name (MF-16d; told by the names alone it was an old document, which gallery migrate then
  // could not take): a folder row, a page and a data file in it, by the one rule (src/core/documents/legacy.mjs legacySource).
  const dashboard = await tree(t, folder.id, "看板数据");
  const kinds = Object.fromEntries(dashboard.documents.map((each) => [each.path, each.format]));
  t.check(kinds["看板数据/report.html"] === "web-html" && kinds["看板数据/report.json"] === "json" && !Object.values(kinds).includes("gallery-legacy"), "a plain page and its data, no old document", JSON.stringify(dashboard));
  t.check((await tree(t, folder.id)).folders.some((each) => each.path === "看板数据"), "its folder a folder row");
  await context.openHome(t);
  await t.page.waitForSelector(row(folder.id, "竞品分析"), { timeout: 10000 });
  for (const dir of ["网页", "数据"]) await t.page.evaluate((selector) => document.querySelector(selector)?.click(), `.section[data-folder="${folder.id}"] .row.folder-dir[data-path="${dir}"]`);
  await t.page.waitForSelector(row(folder.id, "数据/订单.csv"), { timeout: 10000 });
  const looks = await t.page.evaluate((folder) => Object.fromEntries([...document.querySelectorAll(`.section[data-folder="${folder}"] .row.folder-doc`)].map((node) => [node.dataset.path, { format: node.dataset.format, title: node.querySelector(".row-title")?.textContent, ext: node.querySelector(".row-ext")?.textContent ?? null, tag: node.querySelector(".row-legacy")?.textContent ?? null, icon: node.querySelector(".row-icon svg, .row-icon img, .row-icon .pg-icon")?.outerHTML.slice(0, 80) ?? "" }])), folder.id);
  t.check(looks["实验分析.html"]?.format === "gallery-html" && looks["实验分析.html"].title === "实验分析" && looks["实验分析.html"].ext === null, "a Gallery document: its file's name, no extension", JSON.stringify(looks));
  t.check(looks["README.md"]?.ext === ".md", "a Markdown note: its extension pale");
  t.check(looks["网页/看板.html"]?.format === "web-html", "a plain page listed as one");
  t.check(looks["竞品分析"]?.tag === "旧版" && looks["竞品分析"].title === "竞品分析", "the old document: 旧版 at its row's end", JSON.stringify(looks["竞品分析"]));
  await shot(t, "sidebar-light");
  // The old document opened: read only, its line on top, its button copying the sentence for an Agent.
  await t.page.evaluate((selector) => document.querySelector(selector).click(), row(folder.id, "竞品分析"));
  const frame = await frameOf(t, waitFor, legacy.id, ".folder-line-copy");
  t.check(Boolean(frame), "its page, with the line on top");
  t.check(await frame.evaluate(() => !document.querySelector("[contenteditable=true]") && document.querySelector(".folder-line-words")?.textContent.includes("旧版 Gallery 文档")), "read only, and says so");
  t.check(await t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.textContent.includes("只读")), "the topbar's 只读");
  // What the button writes to the clipboard (the page's own call, caught: a headless browser's clipboard is none of the test's).
  await frame.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (text) => { window.__copied = text; }; });
  await frame.click(".folder-line-copy");
  await waitFor(t, () => frame.evaluate(() => window.__copied !== null), 3000);
  const copied = await frame.evaluate(() => window.__copied ?? "");
  t.check(copied.startsWith("用 gallery migrate 把「") && copied.includes(path.join(folder.root, "竞品分析")) && copied.endsWith("迁移成单个 .html，先给我看计划。"), "the sentence for an Agent, its folder's path in it", copied);
  await frame.hover(".folder-line-copy");
  await t.sleep(900);
  await shot(t, "legacy-doc-light");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(500);
  if (SHOTS) await shot(t, "legacy-doc-dark");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  // A plain page of 2 MB at most: its bar there (预览宽度), no switch of an edit mode (no view, no pencil), no 只读; its menu
  // keeps its own title and reload actions.
  const web = (await tree(t, folder.id, "网页")).documents.find((each) => each.path === "网页/看板.html");
  await t.page.evaluate((selector) => document.querySelector(selector).click(), row(folder.id, "网页/看板.html"));
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector('.topbar .tb-data [data-tool="width"]'))), 10000), "a plain page: its tools in the top bar");
  t.check(await t.page.evaluate(() => !document.querySelector('.topbar [data-tool="edit"]') && !document.querySelector(".topbar .tb-data-view")), "no switch of an edit mode", await t.page.evaluate(() => document.querySelector(".topbar .tb-data")?.outerHTML.slice(0, 400) ?? ""));
  t.check(await t.page.evaluate(() => !document.querySelector(".topbar .tb-readonly")), "no 只读");
  // The page can show its tools before the title query returns. As in startRetitle, a menu
  // opened before that answer has a snapshot of the old capabilities. Reopen it when needed.
  let webMenu = [];
  await waitFor(t, async () => {
    if (webMenu.length) {
      await t.press("Escape");
      await t.page.waitForSelector(".menu .mi-label", { hidden: true, timeout: 2000 });
    }
    await t.page.click('.topbar .icon-btn[aria-label="操作"]');
    await t.page.waitForSelector(".menu .mi-label", { timeout: 5000 });
    webMenu = await menuLabels(t);
    return webMenu.includes("修改网页标题");
  }, 5000);
  t.check(webMenu.join() === "复制内容,复制路径,历史版本,在文件夹中显示,在外部编辑器中打开,切换为源码视图,修改网页标题,重新载入网页" && !webMenu.some((label) => /整理格式|导出/.test(label)), "plain page includes title and reload, no block editing or exports", JSON.stringify(webMenu));
  await t.press("Escape");
  void web;
  // Past 2 MB: 只读, its tip the page's own reason; no switch of an edit mode either.
  await t.page.evaluate((selector) => document.querySelector(selector).click(), row(folder.id, "网页/大页面.html"));
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.dataset.tip === "超过 2 MB 的网页只能看和批注，Gallery 不改它的字"), 15000), "a plain page past 2 MB: 只读, its tip the page's reason", await t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.dataset.tip ?? "(no 只读)"));
  t.check(await t.page.evaluate(() => !document.querySelector('.topbar [data-tool="edit"]') && !document.querySelector(".topbar .tb-data-view")), "no switch of an edit mode");
}

export async function folderNewKinds(t, context) {
  // MF-17: the ＋ asks the kind each time (the user's 2026-12-11: 点了 + 号就出现类型的下拉框，然后第一个是 gallery 文档): nothing is
  // made until one is picked, the first row (新建 Gallery 文档) is the one in focus as it opens, Enter makes it, whatever the folder
  // holds (a folder of Markdown alone no longer gets a Markdown note by itself); no kind is kept for next time.
  const notes = path.join(t.root, "notes-2b");
  await write(path.join(notes, "a.md"), "# A\n");
  await write(path.join(notes, "sub", "b.md"), "# B\n");
  const folder = { root: notes, id: null };
  await context.openHome(t);
  t.check((await addByCommand(t, context.workbenchPost, folder)).status === 200, "a folder of Markdown alone");
  const head = `.sec-head[data-folder="${folder.id}"]`;
  await t.page.waitForSelector(head, { timeout: 10000 });
  const plus = `${head} .row-act[aria-label="在这个文件夹里新建文档"]`;
  const names = async () => (await tree(t, folder.id)).documents.map((each) => each.path).sort();
  t.check(JSON.stringify(await names()) === JSON.stringify(["a.md"]), "to start with: a.md alone");
  t.check(!("newFormat" in (await tree(t, folder.id))), "the tree no longer says a kind for the ＋");
  const tip = await t.page.evaluate((selector) => document.querySelector(selector)?.getAttribute("data-tip"), plus);
  t.check(tip === "在这个文件夹里新建文档", "its tip no longer names a kind", String(tip));
  await t.page.evaluate((selector) => document.querySelector(selector).click(), plus);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const labels = await menuLabels(t);
  t.check(JSON.stringify(labels) === JSON.stringify(["新建 Gallery 文档", "新建 Markdown", "新建其他…", "新建文件夹", "导入为 Gallery 文档…"]), "the ＋ asks: 新建 Gallery 文档 first, 新建 Markdown, 新建其他… ›, a line, 新建文件夹, 导入为 Gallery 文档…", JSON.stringify(labels));
  t.check(await t.page.evaluate(() => document.querySelector(".menu .menu-sep") !== null && document.querySelector(".menu .menu-item[aria-haspopup='menu'] .mi-label")?.textContent === "新建其他…"), "a line before 新建文件夹, 新建其他… holding a submenu");
  const active = await t.page.evaluate(() => [...document.querySelectorAll(".menu > .menu-item.active .mi-label")].map((node) => node.textContent));
  t.check(JSON.stringify(active) === JSON.stringify(["新建 Gallery 文档"]), "the first row is in focus as the menu opens", JSON.stringify(active));
  t.check(JSON.stringify(await names()) === JSON.stringify(["a.md"]), "nothing made by opening the menu");
  // 新建其他… ›: the kinds (JSON since MF-7, YAML since MF-8, LaTeX since latex-files), no plain page, no .log.
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "新建其他…").click());
  await t.page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 });
  const others = await t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .menu-item .mi-label, .menu-sub .menu-sep")].map((node) => (node.matches(".menu-sep") ? "—" : node.textContent)));
  t.check(JSON.stringify(others) === JSON.stringify(["Excel 工作簿", "表格（CSV）", "—", "JSON", "JSONL", "YAML", "—", "文本（TXT）", "LaTeX"]), "新建其他… ›: Excel 工作簿, 表格（CSV）, a line, JSON, JSONL, YAML, a line, 文本（TXT）, LaTeX (the owner's of 2026-12-27)", JSON.stringify(others));
  await shot(t, "new-menu-sub-light");
  if (SHOTS) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(SHOTS, "new-menu-sub-dark.png") });
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  }
  await t.press("Escape");
  t.check(await t.page.evaluate(() => document.querySelector(".menu-sub") === null && document.querySelector(".menu") !== null), "Esc closes the submenu first");
  // Esc closes the menu, nothing made.
  await t.press("Escape");
  await t.sleep(300);
  t.check(await t.page.evaluate(() => document.querySelector(".menu") === null), "Esc again closes the menu");
  t.check(JSON.stringify(await names()) === JSON.stringify(["a.md"]), "Esc made nothing");
  // Enter makes the first row's: a Gallery document, in a folder of Markdown alone too.
  await t.page.evaluate((selector) => document.querySelector(selector).click(), plus);
  await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
  await t.press("Enter");
  await context.waitFor(t, async () => (await names()).includes("未命名.html"), 10000);
  const made = (await tree(t, folder.id)).documents.find((each) => each.path === "未命名.html");
  t.check(made?.format === "gallery-html", "Enter made a Gallery document", JSON.stringify(made));
  const text = await fs.readFile(path.join(notes, "未命名.html"), "utf8");
  t.check(hasDraftNote(text) && /^[0-9a-f-]{36}$/.test(headOf(text).nativeId ?? ""), "the starter: its hint line, its Native ID");
  // 新建 Markdown: an empty note, whatever was made before.
  const markdown = async () => {
    await t.page.evaluate((selector) => document.querySelector(selector).click(), plus);
    if (!(await t.page.waitForSelector(".menu-item", { timeout: 2000 }).catch(() => null)) || !(await clickMenu(t, "新建 Markdown"))) return false;
    return context.waitFor(t, async () => (await names()).includes("未命名.md"), 10000);
  };
  // The new document's page may take the focus a moment after it opens and close a menu opened before: tried again until one is made.
  await context.waitFor(t, async () => (await names()).includes("未命名.md") || markdown(), 20000);
  t.check((await fs.readFile(path.join(notes, "未命名.md"), "utf8")) === "", "a Markdown note made, empty");
  // Its page takes the keys as well once it is open (the caret in its title), and would close one of the menus below: waited for first.
  const note = (await tree(t, folder.id)).documents.find((each) => each.path === "未命名.md");
  await context.waitFor(t, async () => {
    const frame = t.page.frames().find((each) => !each.isDetached() && each.url().includes(`/generated/${note?.id}.html`));
    return Boolean(await frame?.evaluate(() => document.activeElement?.matches('[data-ge-kind="title"]')).catch(() => false));
  }, 10000);
  t.check(!("newFormat" in JSON.parse(await fs.readFile(path.join(folder.state, "settings.json"), "utf8").catch(() => "{}"))), "no kind kept in settings.json");
  // A folder row's ＋: the same menu, made in that folder (opened by it).
  const dirRow = `.section[data-folder="${folder.id}"] .row.folder-dir[data-path="sub"]`;
  await t.page.waitForSelector(dirRow, { timeout: 10000 });
  // A real click (not a synthetic .click()): MF-17 found an earlier document still holds focus in its
  // iframe, so Escape's window listener never sees the key unless a real click first takes focus back.
  await t.page.hover(dirRow);
  await t.page.click(`${dirRow} .row-act[aria-label="在这个文件夹里新建文档"]`);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const rowLabels = await menuLabels(t);
  t.check(JSON.stringify(rowLabels) === JSON.stringify(["新建 Gallery 文档", "新建 Markdown", "新建其他…", "新建文件夹", "导入为 Gallery 文档…"]), "a folder row's ＋: the same menu", JSON.stringify(rowLabels));
  await shot(t, "new-menu-light");
  if (SHOTS) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(SHOTS, "new-menu-dark.png") });
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  }
  await t.press("Escape");
  t.check(await t.page.evaluate(() => document.querySelector(".menu") === null), "Esc closes a folder row's ＋ menu too");
  // A folder row's ··· and its right click: nothing of 新建 or 导入 any more, only what is done to the row.
  await t.page.click(`${dirRow} .row-act[aria-label="更多操作"]`);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const dots = await menuLabels(t);
  t.check(dots.join() === "重命名,复制路径,打开本地文件夹,选择多个,移动到…,移到回收站", "a folder row's ···: its own actions alone, in the user's groups of 2026-12-17 (选择多个 and 移动到… the third: docs/workbench.md \"Choosing several\", \"Moving several\")", JSON.stringify(dots));
  await t.press("Escape");
  await t.sleep(200);
  const at = await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, dirRow);
  await t.page.mouse.click(at.x, at.y, { button: "right" });
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const right = await menuLabels(t);
  t.check(right.join() === "重命名,复制路径,打开本地文件夹,选择多个,移动到…,移到回收站", "a folder row's right click: the same", JSON.stringify(right));
  await t.press("Escape");
  // The column's ···: no 新建 either.
  await t.page.evaluate((id) => document.querySelector(`.sec-head[data-folder="${id}"] .row-act[aria-label="这一栏的操作"]`).click(), folder.id);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const column = await menuLabels(t);
  t.check(!column.some((label) => /新建|导入/.test(label)) && column.includes("文件夹设置…"), "the column's ···: no 新建, no 导入", JSON.stringify(column));
  await t.press("Escape");
  // The ＋ of a folder row makes in that folder, expanded.
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="在这个文件夹里新建文档"]`).click(), dirRow);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await clickMenu(t, "新建 Markdown");
  await context.waitFor(t, async () => (await tree(t, folder.id, "sub")).documents.some((each) => each.path === "sub/未命名.md"), 10000);
  t.check((await tree(t, folder.id, "sub")).documents.some((each) => each.path === "sub/未命名.md"), "made in the folder the row is of");
  // A folder that holds other files than Markdown: the same, a Gallery document first (nothing differs by what a folder holds).
  const mixed = path.join(t.root, "mixed-new-2b");
  await write(path.join(mixed, "a.md"), "# A\n");
  await write(path.join(mixed, "page.html"), "<p>x</p>");
  const other = { root: mixed, id: null };
  t.check((await addByCommand(t, context.workbenchPost, other)).status === 200, "the mixed folder registered");
  const mixedMade = await post(t, other.id, "/__gallery/folder/new", { dir: "" });
  t.check(mixedMade.status === 200 && mixedMade.body.doc.format === "gallery-html" && mixedMade.body.doc.path === "未命名.html", "asked no kind: a Gallery document", JSON.stringify(mixedMade));
}

export async function folderGalleryHtmlTitled(t, context) {
  const { waitFor } = context;
  const root = path.join(t.root, "titled-2b");
  await write(path.join(root, "keep.md"), "# 别的\n");
  await write(path.join(root, "季度复盘.html"), "<p>an existing file of that name</p>");
  const folder = { root, id: null };
  await context.openHome(t);
  t.check((await addByCommand(t, context.workbenchPost, folder)).status === 200);
  const made = await post(t, folder.id, "/__gallery/folder/new", { dir: "", format: "gallery-html" });
  t.check(made.status === 200 && made.body.doc.path === "未命名.html", "a draft", JSON.stringify(made));
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${made.body.doc.id}.html`, { waitUntil: "load" });
  await t.ready();
  await t.page.click("main h1.doc-title");
  await t.type("季度复盘");
  await t.page.click("main p");
  await waitFor(t, async () => (await tree(t, folder.id)).documents.some((each) => each.id === made.body.doc.id && each.path !== "未命名.html"), 10000);
  const first = (await tree(t, folder.id)).documents.find((each) => each.id === made.body.doc.id);
  t.check(first?.path === "季度复盘 2.html", "its first title renamed its file once, never over another file", JSON.stringify(first));
  t.check((await fs.readFile(path.join(root, "季度复盘.html"), "utf8")) === "<p>an existing file of that name</p>", "the file of that name untouched");
  await t.settle();
  await t.page.click("main h1.doc-title");
  await t.press("End");
  await t.type("（修订）");
  await t.page.click("main p");
  await t.settle();
  await t.sleep(800);
  const later = (await tree(t, folder.id)).documents.find((each) => each.id === made.body.doc.id);
  t.check(later?.path === "季度复盘 2.html", "a later title only its content", JSON.stringify(later));
  t.check((await fs.readFile(path.join(root, "季度复盘 2.html"), "utf8")).includes("季度复盘（修订）"), "its title in the file");
}

export async function folderGalleryHtmlMore(t, context) {
  const { waitFor } = context;
  const folder = await mixedFolder(t, context);
  const doc = (await tree(t, folder.id)).documents.find((each) => each.path === "实验分析.html");
  await t.page.waitForSelector(row(folder.id, "实验分析.html"), { timeout: 10000 });
  await t.page.evaluate((selector) => document.querySelector(selector).click(), row(folder.id, "实验分析.html"));
  t.check(Boolean(await frameOf(t, waitFor, doc.id, "html[data-ge-editing]")), "opened, the editor's page");
  await t.page.click('.topbar .icon-btn[aria-label="操作"]');
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const labels = await menuLabels(t);
  t.check(labels.length > 0, "its 更多 opened");
  for (const label of ["复制页面内容", "复制底稿路径", "历史版本", "导出", "字体与布局", "目录", "全宽"]) t.check(labels.includes(label), `更多 has ${label}`, JSON.stringify(labels));
  for (const label of ["整理格式", "隔离预览", "在外部编辑器中打开"]) t.check(!labels.includes(label), `更多 has no ${label} (a document with nothing Gallery does not run; a Gallery page has no use for an external editor)`, JSON.stringify(labels));
  await shot(t, "gallery-doc-more-light");
  if (SHOTS) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await t.sleep(400);
    await shot(t, "gallery-doc-more-dark");
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await t.sleep(300);
  }
  await t.press("Escape");
  // 导出: offline HTML and PDF through the folder's transfer route, nothing written of the file.
  const html = await post(t, folder.id, "/__gallery/transfer/export", { slug: doc.id, options: { format: "html", content: "everything", subpages: false, folders: false, paper: "A4", scale: 1 } });
  t.check(html.status === 200 && html.name === "实验分析.html" && html.body.size > 10000, "an offline HTML file", JSON.stringify(html));
  const pdf = await post(t, folder.id, "/__gallery/transfer/export", { slug: doc.id, options: { format: "pdf", content: "everything", subpages: false, folders: false, paper: "A4", scale: 1 } });
  t.check(pdf.status === 200 && pdf.type.includes("pdf") && pdf.name === "实验分析.pdf", "a PDF", JSON.stringify(pdf));
  t.check((await fs.readFile(path.join(folder.root, "实验分析.html"), "utf8")) === HAND, "nothing written of the file");
  const copied = await post(t, folder.id, "/__gallery/transfer/markdown", { slug: doc.id });
  t.check(copied.status === 200 && copied.body.text.includes("效果有") && /- \[x\]\s+收集数据/.test(copied.body.text), "复制页面内容: its Markdown", JSON.stringify(copied.body));
}

export async function folderLooseFile(t, context) {
  const { waitFor } = context;
  const place = path.join(t.root, "loose-2b");
  await fs.mkdir(place, { recursive: true });
  await write(path.join(place, "other.md"), "# 别的文件\n");
  await write(path.join(place, "assets", "dot.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>');
  await write(path.join(place, "beside.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>');
  await context.openHome(t);
  const file = path.join(place, "散落.html");
  const said = t.gallery("new", file, "散落的笔记");
  t.check(said.includes("单独打开") && said.includes(`gallery folder add ${place}`), "gallery new of a file in no folder: opened by itself, how to add its folder", said);
  const id = /#~(fp-[a-z2-7]{26})\//.exec(said)?.[1];
  t.check(Boolean(id) && hasDraftNote(await fs.readFile(file, "utf8")), "a Gallery document made there", said);
  const opened = t.gallery("open", file, "--no-browser");
  t.check(opened.includes(`#~${id}/`), "gallery open: the same", opened);
  await context.openHome(t);
  await t.page.evaluate(async () => (await import("/src/workbench/app/state/tree.ts")).openSection("temp-files")); // 临时文件 is folded by default (0.5.2)
  await t.page.waitForSelector(`.section[data-section="temp-files"] .row.folder-doc`, { timeout: 10000 });
  t.check(await t.page.evaluate(() => document.querySelector('.section[data-section="temp-files"] .sec-label')?.textContent === "临时文件"), "the sidebar's 临时文件");
  t.check(!(await t.page.evaluate((root) => [...document.querySelectorAll(".row.folder-doc")].some((node) => node.dataset.path === "other.md"), place)), "nothing else of its folder listed");
  await shot(t, "loose-sidebar-light");
  const fileId = id.slice(3);
  // Its page edits; its references: the assets/ beside it, nothing else of its folder.
  await t.page.goto(`${new URL(t.home()).origin}/~${id}/generated/${fileId}.html`, { waitUntil: "load" });
  await t.ready();
  await t.page.click("main p");
  await t.type("单独打开的文件里写的字。");
  await t.settle();
  t.check((await fs.readFile(file, "utf8")).includes("单独打开的文件里写的字。"), "its words written");
  const pictures = await t.page.evaluate(async ({ id, fileId }) => Promise.all(["assets/dot.svg", "beside.svg", "../loose-2b/other.md"].map(async (src) => (await fetch(`/~${id}/__gallery/folder/file/${fileId}?src=${encodeURIComponent(src)}`)).status)), { id, fileId });
  t.check(pictures[0] === 200 && pictures[1] === 404 && pictures[2] === 404, "the assets/ beside it alone", JSON.stringify(pictures));
  // Asked from here, not the page (a refusal is a 404, which the page would count as an error of its own).
  const link = await (await fetch(`${new URL(t.home()).origin}/~${id}/__gallery/folder/resolve?from=${fileId}&href=${encodeURIComponent("./other.md")}`)).json();
  t.check(link.reason === "loose", "a link to another file of its folder: refused, its folder to add first", JSON.stringify(link));
  // Its folder added: the same file id, in that folder's column; 临时文件 gone.
  await context.openHome(t);
  const folder = { root: place, id: null };
  t.check((await addByCommand(t, context.workbenchPost, folder)).status === 200, "its folder added");
  const there = (await tree(t, folder.id)).documents.find((each) => each.path === "散落.html");
  t.check(there?.id === fileId, "one file, one id: its record taken along", JSON.stringify(await tree(t, folder.id)));
  await context.openHome(t);
  await waitFor(t, () => t.page.evaluate(() => !document.querySelector('.section[data-section="temp-files"]')), 10000);
  t.check(await t.page.evaluate(() => !document.querySelector('.section[data-section="temp-files"]')), "临时文件 gone");
}

// folderGalleryHtmlLinks (2b, item 3): a folder's Gallery document's relative links to other documents of the folder (a Markdown
// note, a CSV, a plain page) opened in Gallery as its row would open them; one out of the folder, and one to a file not there,
// said; a file opened by itself: none of its folder's other files opened, said so. Its export keeps those links' words alone.
export async function folderGalleryHtmlLinks(t, context) {
  const { waitFor } = context;
  const root = path.join(t.root, "links-2b", "project");
  await write(path.join(t.root, "links-2b", "outside.md"), "# 外面\n");
  await write(path.join(root, "README.md"), "# 说明\n\n一段说明。\n");
  await write(path.join(root, "数据", "订单.csv"), "编号,金额\n1,30\n");
  await write(path.join(root, "看板.html"), "<!doctype html><html><head><title>看板</title></head><body><h1>看板</h1></body></html>");
  const page = HAND.replace("<p>效果有 <mark>明显</mark> 提升。</p>", '<p>见 <a href="./README.md">说明</a>、<a href="./数据/订单.csv">订单</a>、<a href="./看板.html">看板</a>、<a href="../outside.md">外面</a>、<a href="./没有.md">没有的</a>。</p>');
  await write(path.join(root, "分析.html"), page);
  const folder = { root, id: null };
  await context.openHome(t);
  t.check((await addByCommand(t, context.workbenchPost, folder)).status === 200, "the folder registered");
  const docs = Object.fromEntries((await tree(t, folder.id)).documents.map((each) => [each.path, each.id]));
  const csv = (await tree(t, folder.id, "数据")).documents.find((each) => each.path === "数据/订单.csv")?.id;
  await t.page.waitForSelector(row(folder.id, "分析.html"), { timeout: 10000 });
  const openSource = async () => {
    await t.page.evaluate((selector) => document.querySelector(selector).click(), row(folder.id, "分析.html"));
    const frame = await frameOf(t, waitFor, docs["分析.html"], "html[data-ge-editing]");
    // (0.5.4: a page looked at a moment ago is kept, hidden, and is there before it is shown again: the click waits for that.)
    const shown = await waitFor(t, () => t.page.evaluate((id) => {
      const at = [...document.querySelectorAll("iframe")].find((each) => each.src.includes(id));
      const box = at?.getBoundingClientRect();
      return Boolean(box?.width) && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === at;
    }, docs["分析.html"]), 6000);
    return shown ? frame : null;
  };
  const click = async (frame, words) => {
    const box = await frame.evaluate((words) => {
      const link = [...document.querySelectorAll("main a")].find((node) => node.textContent === words);
      link.scrollIntoView({ block: "center" });
      const rect = link.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }, words);
    const offset = await (await frame.frameElement()).boundingBox();
    await t.page.mouse.click(offset.x + box.x, offset.y + box.y);
  };
  const shows = (doc) => waitFor(t, () => t.page.frames().some((frame) => frame.url().includes(`/generated/${doc}.html`) && !frame.isDetached() && !frame.url().includes(docs["分析.html"])), 10000);
  for (const [words, target] of [["说明", docs["README.md"]], ["订单", csv], ["看板", docs["看板.html"]]]) {
    const frame = await openSource();
    t.check(Boolean(frame), "the Gallery document opened");
    await click(frame, words);
    t.check(await shows(target), `${words}: opened in Gallery`, JSON.stringify(t.page.frames().map((each) => each.url())));
  }
  const frame = await openSource();
  await click(frame, "外面");
  t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".toast")].some((node) => node.textContent.includes("文件夹外面"))), 6000), "out of the folder: said");
  await click(frame, "没有的");
  t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".toast")].some((node) => node.textContent.includes("没有找到"))), 6000), "a file not there: said");
  t.check((await fs.readFile(path.join(root, "分析.html"), "utf8")) === page, "nothing written");
  // Its export: those links' words, no link.
  const html = await t.page.evaluate(async ({ folder, doc }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/transfer/export`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug: doc, options: { format: "html", content: "everything", subpages: false, folders: false, paper: "A4", scale: 1 } }) });
    return { status: response.status, text: response.ok ? await response.text() : JSON.stringify(await response.json()) };
  }, { folder: folder.id, doc: docs["分析.html"] });
  t.check(html.status === 200 && html.text.includes("见 说明、订单、看板、外面、没有的。") && !html.text.includes('href="./README.md"'), "its export: the links' words alone", html.text.slice(0, 300));
}
