import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { folderKey, foldersOf } from "../../../src/shared/folders.mjs";
import { writeOldWorkspace } from "../../fixtures/migration/old-workspace.mjs";
import { asideStudio } from "./fresh-start.mjs";

// Stage 3c of the unified folders (docs/folders.md "One entry"), the studio's server started again
// with its default folder one of the scenario's (GALLERY_DEFAULT_WORKSPACE), the system's folder dialog answered by
// GALLERY_FOLDER_PICKER (src/server/folder-picker.mjs); no runtime of a workspace of Gallery's own (no <studio>/data/workspace
// made: G9 of the plan's 8).
// folderUnifiedFirstStart: a first start registers 我的文档, its starter document of one file listed and opened, its column's
//   menu one 添加文件夹… (no 添加其他 Gallery 项目…), 新建 beside the open document, a second start changing nothing, no
//   <data>/workspace made by either (G9).
// folderUnifiedAddCard: 添加文件夹…'s card: 选择文件夹 fills the path, the preview counted by names alone (Markdown, tables,
//   pages) with its details in the tip and the old documents' line, every refusal said in the card (home, a disk, the data
//   folder, the asset folder, a junction to the data folder, a folder in 我的文档 or holding it, another case), an old workspace (written
//   as the old runtime left it: tests/fixtures/migration/old-workspace.mjs) a grey line with 复制给 Agent 的话; the folder added,
//   its files untouched.
// folderUnifiedG1 (G1 of the plan's 8): one folder of a Gallery document, a plain page, Markdown, CSV and JSONL, added through the
//   one entry, each listed and opened; 我的文档 removed: its files untouched, the documents open still, 新建 makes one in the other
//   folder, a restart never brings it back (nor makes it again once its folder is gone), the asset folder as it was; no folder
//   left: the sidebar says so and 新建 opens the add card.
// GALLERY_3C_SHOTS=<folder> takes the pictures of the change.

const SHOTS = process.env.GALLERY_3C_SHOTS ?? "";
const shot = async (t, name) => { if (SHOTS) await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
const STARTER = "开始使用 Gallery.html";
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
  <p>效果有明显提升。</p>
</main>
</body>
</html>
`;

// Every file of a folder (relative path -> sha256 of its bytes), or null when it is not there.
async function fingerprint(root) {
  if (!(await exists(root))) return null;
  const found = {};
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { found[`${path.relative(root, full)}/`] = "dir"; await walk(full); }
      else found[path.relative(root, full)] = createHash("sha256").update(await fs.readFile(full)).digest("hex");
    }
  };
  await walk(root);
  return found;
}

// The studio's server again, `mine` its default folder, `picker` what the folder dialog answers; the page left first (a document's
// editor still loading when the server goes is no page's error).
// The studio's own registration is put aside at the scenario's first start and put back at its end (fresh-start.mjs: `mine` its
// 我的文档 as a first start makes it). A scenario's starts and its end are one after another, never two at once.
let aside = null;
async function startUnified(t, mine, picker = "cancel") {
  await t.page.goto("about:blank").catch(() => {});
  const first = !aside;
  aside ??= asideStudio(t);
  await t.restart({ env: { GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_FOLDER_PICKER: picker }, between: first ? aside.aside : null });
}
// The workbench, its sidebar read (a folder's column, or the line saying there is none).
async function openUnified(t) {
  await t.page.goto(t.home(), { waitUntil: "load" });
  await t.page.waitForSelector(".sec-head[data-folder], .sb-no-folders", { timeout: 20000 });
  await t.sleep(300);
}
// The studio's server back as it was, what the scenario left in the data folder and its folders taken away.
async function endUnified(t, folders) {
  await t.page.goto("about:blank").catch(() => {});
  for (const name of ["data/workspace", "data/settings.json", "data/made.json", "data/workbench.json", "data/workbench.lock", "data/hints.json", "data/blocks.json", "data/pages", "data/trash", "assets"]) {
    await fs.rm(path.join(t.root, name), { recursive: true, force: true, maxRetries: 5 });
  }
  for (const folder of folders) await fs.rm(folder, { recursive: true, force: true, maxRetries: 5 });
  const studio = aside;
  aside = null;
  await t.restart({ between: studio?.back });
}
// The sidebar's columns but an old workspace's (ws-…: the migration card's, should one be registered).
const columnsOf = (t) => t.page.evaluate(() => [...document.querySelectorAll(".section[data-column]")].filter((section) => !section.dataset.column.startsWith("ws-")).map((section) => ({ id: section.dataset.column, folder: section.dataset.folder ?? null, label: section.querySelector(".sec-label")?.textContent ?? null })));
const registered = async (t) => foldersOf(await fs.readFile(path.join(t.root, "data", "folders.json"), "utf8").catch(() => "")).folders;
const settingsOf = async (t) => JSON.parse((await t.file("data/settings.json")) ?? "{}");
const row = (folder, relative) => `.section[data-folder="${folder}"] .row.folder-doc[data-path="${relative}"]`;
// The frame showing folder document `entry` (~fp-…/<file id>), once it holds `ready`, or null.
async function frameOf(t, waitFor, entry, ready = "html[data-doc-drawn]") {
  const file = entry.slice(entry.indexOf("/") + 1);
  let found = null;
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/generated/${file}`) || frame.isDetached()) continue;
      if (!ready || (await frame.evaluate((selector) => Boolean(document.querySelector(selector)), ready).catch(() => false))) found = frame;
    }
    return Boolean(found);
  }, 15000);
  return found;
}
// A document of a folder's column opened by its row: its frame (holding `ready`), the row the current one.
async function openRow(t, waitFor, folder, relative, ready) {
  await t.page.waitForSelector(row(folder, relative), { timeout: 10000 });
  const entry = await t.page.evaluate((selector) => { const node = document.querySelector(selector); node.click(); return node.dataset.id; }, row(folder, relative));
  const frame = await frameOf(t, waitFor, entry, ready);
  const current = await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.getAttribute("aria-current") === "page", row(folder, relative)), 8000);
  return { entry, frame, current };
}
const card = ".folder-form-one";
const box = `${card} input[name="path"]`;
async function typeInto(t, text) {
  await t.page.evaluate((selector) => { const input = document.querySelector(selector); input.focus(); input.select(); }, box);
  if (text) await t.page.keyboard.type(text);
  else await t.page.keyboard.press("Backspace");
}
// 添加文件夹…'s card opened from column `column`'s menu.
async function openCard(t, sideColumnMenu, column) {
  await sideColumnMenu(t, column, "添加文件夹…");
  await t.page.waitForSelector(box, { timeout: 5000 });
}
const cardState = (t) => t.page.evaluate((card) => {
  const node = document.querySelector(card);
  const preview = node?.querySelector(".folder-preview");
  return {
    open: Boolean(node),
    path: node?.querySelector('input[name="path"]')?.value ?? null,
    preview: preview?.textContent ?? null,
    tip: preview?.dataset.tip ?? null,
    sub: preview?.dataset.sub ?? null,
    old: node?.querySelector(".folder-old")?.textContent ?? null,
    oldReason: node?.querySelector(".folder-old")?.dataset.reason ?? null,
    error: node?.querySelector(".link-error")?.textContent ?? null,
    reason: node?.querySelector(".link-error")?.dataset.reason ?? null,
    add: node ? !node.querySelector(".folder-confirm").disabled : null,
  };
}, card);

export async function folderUnifiedFirstStart(t, { waitFor, sideColumnMenu }) {
  const mine = path.join(t.root, "mydocs-3c-first");
  try {
    // (One an earlier server of the studio left, were there one, taken away first: what is checked is this start's.)
    await fs.rm(path.join(t.root, "data", "workspace"), { recursive: true, force: true, maxRetries: 5 });
    await startUnified(t, mine);
    t.check(JSON.stringify(await fs.readdir(mine)) === JSON.stringify([STARTER]), "a first start makes 我的文档 with its starter document alone (no gallery.json, no .gallery)", JSON.stringify(await fs.readdir(mine).catch(() => null)));
    const settings = await settingsOf(t);
    const id = settings.defaultFolder?.id ?? "";
    t.check(settings.defaultFolder?.how === "made" && folderKey(settings.defaultFolder.root) === folderKey(mine) && /^fp-[a-z2-7]{26}$/.test(id), "registered and marked in the data folder's settings.json", JSON.stringify(settings.defaultFolder));
    t.check((await registered(t)).length === 1, "one folder registered");
    // G9 (5a-A): the app host runs no workspace, Gallery's own none either (the harness's servers before it left none: endUnified).
    t.check(!(await exists(path.join(t.root, "data", "workspace"))), "no <data>/workspace (G9): the app host opens no workspace");
    await openUnified(t);
    const columns = await columnsOf(t);
    t.check(columns.length === 1 && columns[0].folder === id && columns[0].label === "我的文档", "the sidebar: 我的文档 alone (no 默认文档 column)", JSON.stringify(columns));
    await t.page.waitForSelector(row(id, STARTER), { timeout: 10000 });
    t.check(await t.page.evaluate((selector) => document.querySelector(`${selector} .row-title`)?.textContent, row(id, STARTER)) === "开始使用 Gallery", "its starter document listed by its name");
    await shot(t, "first-start-light");
    const labels = await sideColumnMenu(t, id);
    t.check(labels.includes("添加文件夹…") && !labels.includes("添加其他 Gallery 项目…") && !labels.includes("添加本地文件夹…"), "one entry: 添加文件夹…", JSON.stringify(labels));
    // Opened: its page, editable, its title.
    const opened = await openRow(t, waitFor, id, STARTER);
    t.check(Boolean(opened.frame) && opened.current, "the starter document opens");
    t.check(opened.frame ? await opened.frame.evaluate(() => (document.querySelector("h1")?.textContent ?? "").includes("开始使用 Gallery") && document.body.textContent.includes("添加文件夹…")) : false, "its title and its words");
    // 新建 beside it: a document of the same folder, nothing elsewhere (MF-17: the button opens a menu, 新建 Gallery 文档 first and in focus: Enter).
    await t.page.click(".sb-new");
    await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
    await t.press("Enter");
    t.check(await waitFor(t, async () => (await fs.readdir(mine)).length === 2, 10000), "新建 makes a document in 我的文档, beside the one open", JSON.stringify(await fs.readdir(mine)));
    t.check(!(await fs.readdir(mine)).some((name) => name === "gallery.json" || name.startsWith(".gallery")), "nothing of a workspace in it");
    // A second start: nothing made or registered again.
    const before = await fingerprint(mine);
    await startUnified(t, mine);
    t.check(JSON.stringify(await fingerprint(mine)) === JSON.stringify(before) && (await registered(t)).length === 1 && (await settingsOf(t)).defaultFolder?.at === settings.defaultFolder.at, "a second start changes nothing");
    t.check(!(await exists(path.join(t.root, "data", "workspace"))), "nor makes a <data>/workspace (G9)");
  } finally {
    await endUnified(t, [mine]);
  }
}

export async function folderUnifiedAddCard(t, { waitFor, sideColumnMenu }) {
  const zone = path.join(t.root, "zone-3c");
  const mine = path.join(zone, "我的文档");
  const library = path.join(t.root, "library-3c");
  await write(path.join(library, "a.md"), "# A\n");
  await write(path.join(library, "笔记", "b.md"), "# B\n");
  await write(path.join(library, "数据", "表.csv"), "a,b\n1,2\n");
  await write(path.join(library, "数据", "记录.jsonl"), "{\"a\":1}\n");
  await write(path.join(library, "实验分析.html"), HAND);
  await write(path.join(library, "网页", "c.html"), "<!doctype html><title>网页</title><h1>网页</h1>");
  await write(path.join(library, "旧文档", "doc.html"), "<!doctype html><html><head><title>旧</title></head><body><main class=\"doc-page\"><h1>旧</h1></main></body></html>");
  await write(path.join(library, "旧文档", "doc.json"), "{}");
  await write(path.join(library, ".gitignore"), "skipped/\n");
  await write(path.join(library, "skipped", "d.md"), "# D\n");
  const libraryBefore = await fingerprint(library);
  const old = path.join(t.root, "old-3c");
  await writeOldWorkspace(old);
  const junction = path.join(t.root, "j-data-3c");
  try {
    await startUnified(t, mine, library);
    await fs.mkdir(path.join(mine, "子"), { recursive: true });
    await fs.mkdir(path.join(t.root, "assets", "pages"), { recursive: true });
    await fs.symlink(path.join(t.root, "data"), junction, "junction");
    const id = (await settingsOf(t)).defaultFolder?.id;
    await openUnified(t);
    await openCard(t, sideColumnMenu, id);
    const look = await t.page.evaluate((card) => {
      const node = document.querySelector(card);
      const confirm = node.querySelector(".folder-confirm");
      const pick = node.querySelector(".folder-pick");
      const flat = (button) => getComputedStyle(button).borderTopWidth === "0px" && getComputedStyle(button).boxShadow === "none";
      return { head: node.querySelector(".menu-head")?.textContent, add: confirm.textContent, primary: confirm.classList.contains("primary"), flat: flat(confirm) && flat(pick), pick: pick.dataset.tip, label: pick.getAttribute("aria-label"), buttons: [...node.querySelectorAll("button")].map((each) => each.textContent) };
    }, card);
    t.check(look.head === "添加文件夹" && look.add === "添加" && look.primary && look.flat && look.pick === "选择文件夹" && look.label === "选择文件夹" && !look.buttons.includes("取消"), "the card: 添加文件夹, 选择文件夹 (a tip), one light-blue 添加, no border, no 取消", JSON.stringify(look));
    if (SHOTS) await shot(t, "add-empty-light");
    // 选择文件夹: the system's dialog (answered here by GALLERY_FOLDER_PICKER) fills the path; the preview follows.
    await t.page.click(`${card} .folder-pick`);
    t.check(await waitFor(t, async () => (await cardState(t)).path === library, 8000), "选择文件夹 fills the path box", JSON.stringify(await cardState(t)));
    t.check(await waitFor(t, async () => Boolean((await cardState(t)).preview), 8000), "the preview, without 添加 pressed");
    let state = await cardState(t);
    t.check(state.preview === "2 篇 Markdown、2 个表格、2 个网页", "Markdown and tables counted, every .html a page (its content unread)", JSON.stringify(state));
    t.check((state.tip ?? "").includes("分在 4 个文件夹里") && (state.tip ?? "").includes("按 .gitignore 跳过了 1 个") && state.sub === "Gallery 会直接修改这些文件，每次修改都留历史版本，可以恢复。", "the details in its tip", JSON.stringify(state));
    t.check((state.old ?? "").includes("有旧版 Gallery 的文档，可以让 Agent 迁移") && (state.old ?? "").includes("复制给 Agent 的话"), "the old documents' line", JSON.stringify(state));
    t.check((await registered(t)).length === 1, "the preview registers nothing");
    await shot(t, "add-preview-light");
    // Every refusal said in the card, 添加 off.
    const refusals = [
      [os.homedir(), "home", "不能添加整个用户文件夹"],
      [path.parse(t.root).root, "drive", "不能添加整个磁盘"],
      [path.join(t.root, "data"), "data", "Gallery 自己存数据"],
      [junction, "data", "Gallery 自己存数据"],
      [path.join(t.root, "assets", "pages"), "assets", "存放全局资产"],
      [path.join(mine, "子"), "overlap", "它已经在「我的文档」那一栏里了"],
      [zone, "overlap", "「我的文档」已经单独添加了。先移除那一栏再添加，历史版本和批注会跟过来"],
      [path.join(t.root, "nowhere-3c"), "missing", "找不到这个文件夹"],
      ["library-3c", "relative", "完整路径"],
    ];
    for (const [typed, reason, words] of refusals) {
      await typeInto(t, typed);
      const said = await waitFor(t, async () => (await cardState(t)).reason === reason, 8000);
      state = await cardState(t);
      t.check(said && (state.error ?? "").includes(words) && state.add === false && state.open, `${reason}: said in the card (${typed}), 添加 off`, JSON.stringify(state));
      if (reason === "home") await shot(t, "add-refused-light");
    }
    if (process.platform === "win32") {
      await typeInto(t, mine.toUpperCase());
      t.check(await waitFor(t, async () => (await cardState(t)).preview === "这个文件夹已经在侧边栏里了", 8000), "another case: the same folder, added already", JSON.stringify(await cardState(t)));
      await typeInto(t, path.join(t.root, "DATA"));
      t.check(await waitFor(t, async () => (await cardState(t)).reason === "data", 8000), "another case of the data folder: refused");
    }
    // An old workspace: a grey line, not an error, with 复制给 Agent 的话.
    await typeInto(t, old);
    t.check(await waitFor(t, async () => (await cardState(t)).oldReason === "legacy", 8000), "an old workspace: said as one an Agent migrates", JSON.stringify(await cardState(t)));
    state = await cardState(t);
    t.check(state.error === null && state.add === false && (state.old ?? "").includes("这是旧版 Gallery 的文件夹"), "no red error, 添加 off", JSON.stringify(state));
    await t.page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (text) => { window.__copied = text; }; });
    await t.page.click(`${card} .folder-old .folder-copy-ask`);
    await waitFor(t, () => t.page.evaluate(() => window.__copied !== null), 3000);
    const copied = await t.page.evaluate(() => window.__copied ?? "");
    t.check(copied.startsWith(`用 gallery migrate 把旧版工作区「${path.basename(old)}」（`) && copied.includes(`（${old}）`) && copied.endsWith("先给我看计划，我确认后再执行。"), "复制给 Agent 的话: the sentence of the sidebar's small card of an old workspace (sentences.ts discoverWorkspaceSentence), its name and path in it", copied);
    await shot(t, "add-old-light");
    // The folder added: its column after 我的文档, its files untouched.
    await typeInto(t, library);
    await waitFor(t, async () => (await cardState(t)).preview === "2 篇 Markdown、2 个表格、2 个网页", 8000);
    await t.page.click(`${card} .folder-confirm`);
    t.check(await waitFor(t, async () => !(await cardState(t)).open, 8000), "added: the card closes");
    t.check(await waitFor(t, async () => (await columnsOf(t)).map((column) => column.label).join() === "我的文档,library-3c", 8000), "its column right after 我的文档", JSON.stringify(await columnsOf(t)));
    t.check(JSON.stringify(await fingerprint(library)) === JSON.stringify(libraryBefore), "its files untouched, nothing added to it");
  } finally {
    await fs.rm(junction, { recursive: false, force: true }).catch(() => {});
    await fs.unlink(junction).catch(() => {});
    await endUnified(t, [zone, library, old]);
  }
}

export async function folderUnifiedG1(t, { waitFor, sideColumnMenu }) {
  const mine = path.join(t.root, "mydocs-3c-g1");
  const mixed = path.join(t.root, "mixed-3c");
  await write(path.join(mixed, "实验分析.html"), HAND);
  await write(path.join(mixed, "看板.html"), "<!doctype html><html><head><title>看板</title></head><body><h1>看板</h1></body></html>");
  await write(path.join(mixed, "说明.md"), "# 说明\n\n一段 Markdown。\n");
  await write(path.join(mixed, "订单.csv"), "编号,金额\n1,30\n");
  await write(path.join(mixed, "记录.jsonl"), "{\"编号\":1,\"金额\":30}\n");
  try {
    await startUnified(t, mine, mixed);
    const id = (await settingsOf(t)).defaultFolder?.id;
    await openUnified(t);
    // One entry: the folder added through 添加文件夹… (选择文件夹, then 添加).
    await openCard(t, sideColumnMenu, id);
    await t.page.click(`${card} .folder-pick`);
    t.check(await waitFor(t, async () => (await cardState(t)).preview === "1 篇 Markdown、2 个表格、2 个网页", 8000), "the mixed folder previewed", JSON.stringify(await cardState(t)));
    await t.page.click(`${card} .folder-confirm`);
    await waitFor(t, async () => !(await cardState(t)).open, 8000);
    const other = (await registered(t)).find((entry) => folderKey(entry.root) === folderKey(mixed));
    const folder = other ? `fp-${other.id}` : "";
    t.check(Boolean(folder), "registered");
    // Every format listed in its one column, and each opened.
    for (const name of ["实验分析.html", "看板.html", "说明.md", "订单.csv", "记录.jsonl"]) {
      t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), row(folder, name)), 10000), `${name} listed`);
    }
    const formats = await t.page.evaluate((folder) => Object.fromEntries([...document.querySelectorAll(`.section[data-folder="${folder}"] .row.folder-doc`)].map((node) => [node.dataset.path, node.dataset.format])), folder);
    t.check(formats["说明.md"] === "markdown" && formats["订单.csv"] === "csv" && formats["记录.jsonl"] === "jsonl" && /html/.test(formats["实验分析.html"] ?? "") && /html/.test(formats["看板.html"] ?? ""), "each by its format", JSON.stringify(formats));
    const markdown = await openRow(t, waitFor, folder, "说明.md", "body");
    t.check(Boolean(markdown.frame) && (await waitFor(t, () => markdown.frame.evaluate(() => document.body.textContent.includes("一段 Markdown。")), 8000)), "the Markdown note opens");
    const gallery = await openRow(t, waitFor, folder, "实验分析.html");
    t.check(Boolean(gallery.frame) && (await gallery.frame.evaluate(() => document.body.textContent.includes("效果有明显提升。"))), "the Gallery document opens");
    for (const name of ["订单.csv", "记录.jsonl", "看板.html"]) {
      const opened = await openRow(t, waitFor, folder, name, null);
      t.check(Boolean(opened.frame) && opened.current, `${name} opens`);
    }
    await shot(t, "g1-mixed-light");

    // 我的文档 removed: its files untouched, the rest as it was.
    const mineBefore = await fingerprint(mine);
    const assetsBefore = await fingerprint(path.join(t.root, "assets"));
    const markBefore = (await settingsOf(t)).defaultFolder;
    await sideColumnMenu(t, id, "移除文件夹");
    t.check(await waitFor(t, async () => (await columnsOf(t)).map((column) => column.folder).join() === folder, 8000), "its column gone, the other folder's alone", JSON.stringify(await columnsOf(t)));
    t.check(JSON.stringify(await fingerprint(mine)) === JSON.stringify(mineBefore), "its files untouched");
    t.check(!(await t.page.$(".sb-no-folders")), "no line of no folder while one is there");
    await shot(t, "g1-removed-light");
    // The documents open still; 新建 makes one in the other folder.
    const again = await openRow(t, waitFor, folder, "说明.md", "body");
    t.check(Boolean(again.frame) && again.current, "a document opens after 我的文档 is removed");
    const names = await fs.readdir(mixed);
    await t.page.click(".sb-new");
    await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
    await t.press("Enter");
    t.check(await waitFor(t, async () => (await fs.readdir(mixed)).length === names.length + 1, 10000), "新建 makes a document in the folder there is", JSON.stringify(await fs.readdir(mixed)));
    t.check(JSON.stringify(await fingerprint(mine)) === JSON.stringify(mineBefore), "nothing written in the removed 我的文档");
    // Started again: never registered again, nor made again once its folder is gone.
    await startUnified(t, mine, mixed);
    t.check((await registered(t)).map((entry) => `fp-${entry.id}`).join() === folder && JSON.stringify((await settingsOf(t)).defaultFolder) === JSON.stringify(markBefore), "a restart registers it not again", JSON.stringify(await registered(t)));
    await fs.rm(mine, { recursive: true, force: true });
    await startUnified(t, mine, mixed);
    t.check(!(await exists(mine)) && (await registered(t)).length === 1, "its folder gone: not made again");
    t.check(JSON.stringify(await fingerprint(path.join(t.root, "assets"))) === JSON.stringify(assetsBefore), "the asset folder as it was");
    await openUnified(t);
    t.check((await columnsOf(t)).map((column) => column.folder).join() === folder, "the other folder's column as it was");
    // No folder left: the sidebar says so, 新建 opens the add card.
    await sideColumnMenu(t, folder, "移除文件夹");
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".sb-no-folders"))), 8000), "no folder: the sidebar says so, with 添加文件夹…");
    t.check(await t.page.evaluate(() => document.querySelector(".sb-no-folders")?.textContent.includes("还没有文件夹") && document.querySelector(".sb-no-folders .sb-add-folder")?.textContent === "添加文件夹…"), "还没有文件夹 and 添加文件夹…");
    await shot(t, "g1-none-light");
    const files = await fingerprint(mixed);
    await t.page.click(".sb-new");
    t.check(await waitFor(t, async () => (await cardState(t)).open, 5000), "新建 with no folder: the add card");
    t.check(JSON.stringify(await fingerprint(mixed)) === JSON.stringify(files) && !(await exists(mine)), "nothing made anywhere");
    await t.press("Escape");
    await t.page.click(".sb-add-folder");
    t.check(await waitFor(t, async () => (await cardState(t)).open, 5000), "the line's 添加文件夹… opens it too");
    await t.press("Escape");
  } finally {
    await endUnified(t, [mine, mixed]);
  }
}
