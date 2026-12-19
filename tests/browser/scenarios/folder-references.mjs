import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { TODO_EVENT, WORKSPACE_GLOBAL } from "../../../src/shared/workspace-query.mjs";
import { foldersOf } from "../../../src/shared/folders.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { asideStudio } from "./fresh-start.mjs";

// 3e of the unified folders (docs/folders.md "References between documents", "Cards across
// folders"), in the real browser, two registered folders 工作 and 家:
// folderReferences: on 工作's Gallery document "@" lists 家's documents too (家 beside them), the one chosen written as a path
//   from the document's folder with the target's Native ID (data-doc-target), never a file id; a page block an Agent wrote
//   with an old title drawn with the title its document has now; a click opens 家's document (on its own and in the
//   workbench); the document renamed and moved outside within 家: the block still finds it by its Native ID; two copies of
//   it in 家: the block drawn as unsure, a click offering both (可能是这几篇中的一篇), the one chosen opened; the cards' query
//   route of the page answers 家's to-dos and recent documents, a to-do of 家 checked from 工作's page written into 家's file;
//   "/" 页面 with words that name no document makes a subpage of them in the document's folder of its name (计划/, made first:
//   S4 of the subpages'), the block a path to it with its Native ID, never a file id.
// folderReferencesUnified: a first start, the default folder 我的文档 a plain folder registered as any other: the home's cards'
//   query answers the to-dos and recent documents of 我的文档 and of another folder added, each by its file id and folder.
// folderExportCards: a folder document's export opened offline, its cards reading its own folder's documents alone (below).
// GALLERY_3E_SHOTS=<folder> takes the pictures of the change.

const SHOTS = process.env.GALLERY_3E_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

const PLAN = "3e3e3e3e-0000-4000-8000-00000000000a";
const LIST = "3e3e3e3e-0000-4000-8000-00000000000b";
const galleryDoc = (title, nativeId, body) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="${nativeId}">
<title>${title}</title>
</head>
<body>
<main class="doc-page" data-doc-id="${nativeId}">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
${body}
</main>
</body>
</html>
`;

const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const tree = (t, folder, dir = "") => t.page.evaluate(async ({ folder, dir }) => (await (await fetch(`/~${folder}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json()), { folder, dir });
const row = (folder, relative) => `.section[data-folder="${folder}"] .row.folder-doc[data-path="${relative}"]`;
const docPage = (t, folder, doc) => `${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`;
// A file id (src/core/ids.mjs: 26 characters of lower-case base 32), which no file is to hold.
const FILE_ID = /(?<![a-z2-7])[a-z2-7]{25}[aeimquy4](?![a-z2-7])/;

export async function folderReferences(t, context) {
  const { waitFor } = context;
  const base = path.join(t.root, "refs-3e");
  const work = { root: path.join(base, "工作"), id: null };
  const home = { root: path.join(base, "家"), id: null };
  const planFile = path.join(work.root, "计划.html");
  const old = `<a class="doc-link-mention" href="../家/清单.html" data-doc-target="${LIST}"><span class="doc-link-mention-icon"></span>旧标题</a>`;
  await write(planFile, galleryDoc("季度计划", PLAN, `  <p>提到：</p>\n  <p>Agent 写的：${old}</p>\n  <p>结尾</p>`));
  await write(path.join(work.root, "README.md"), "# 说明\n\n一段说明。\n");
  await write(path.join(home.root, "清单.html"), galleryDoc("采购清单", LIST, '  <ul class="doc-todo"><li>买菜</li><li data-checked>交水费</li></ul>'));
  await context.openHome(t);
  t.check((await addByCommand(t, context.workbenchPost, work)).status === 200 && (await addByCommand(t, context.workbenchPost, home)).status === 200, "both folders registered");
  const idOf = async (folder, relative) => {
    let found = null;
    await waitFor(t, async () => Boolean(found = (await tree(t, folder.id, path.posix.dirname(relative) === "." ? "" : path.posix.dirname(relative))).documents?.find((each) => each.path === relative)?.id ?? null), 10000);
    return found;
  };
  const planId = await idOf(work, "计划.html");
  const listId = await idOf(home, "清单.html");
  t.check(Boolean(planId && listId), "both Gallery documents listed", JSON.stringify({ planId, listId }));
  const openPlan = async () => {
    await t.page.goto(docPage(t, work, planId), { waitUntil: "load" });
    await t.ready();
  };
  const chips = () => t.page.evaluate(() => [...document.querySelectorAll("main a.doc-link-mention")].map((node) => ({
    text: node.textContent, href: node.getAttribute("href"), target: node.getAttribute("data-doc-target"), gone: node.hasAttribute("data-doc-gone"), unsure: node.hasAttribute("data-doc-unsure"),
  })));
  const clickChip = async (index = 0) => {
    const spot = await t.page.evaluate((index) => {
      const node = document.querySelectorAll("main a.doc-link-mention")[index];
      node.scrollIntoView({ block: "center" });
      const rect = node.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }, index);
    await t.page.mouse.click(spot.x, spot.y);
  };
  const landed = async (folder) => {
    await waitFor(t, () => t.page.evaluate((folder) => location.pathname.startsWith(`/~${folder}/generated/`) && Boolean(document.querySelector("html[data-doc-drawn]")), folder.id), 15000);
    return t.page.evaluate(() => ({ path: location.pathname, nativeId: document.querySelector("main")?.getAttribute("data-doc-id"), title: document.querySelector(".doc-title")?.textContent }));
  };

  // ---------- "@": every registered folder's documents, this folder's first ----------
  await openPlan();
  let drawn = await chips();
  t.check(drawn.length === 1 && drawn[0].text === "采购清单" && !drawn[0].gone && !drawn[0].unsure, "an Agent's page block across folders: drawn with the title its document has now", JSON.stringify(drawn));
  t.check(!(await fs.readFile(planFile, "utf8")).includes("采购清单"), "drawing wrote nothing");
  await t.caret("提到", { after: "提到：" });
  await t.type("@");
  await t.page.waitForSelector(".ge-pop-row", { timeout: 5000 });
  await t.sleep(200);
  const rows = await t.page.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].map((each) => [each.querySelector(".ge-pop-label")?.textContent ?? "", each.querySelector(".ge-pop-hint")?.textContent ?? ""]));
  const at = (label) => rows.findIndex(([words]) => words === label);
  t.check(at("采购清单") >= 0 && rows[at("采购清单")][1] === "家", "the other folder's Gallery document listed, its folder beside it", JSON.stringify(rows));
  t.check(at("季度计划") >= 0 && at("README") >= 0 && at("季度计划") < at("采购清单") && at("README") < at("采购清单"), "this folder's documents first (a Markdown one too, by its name)", JSON.stringify(rows));
  await shot(t, "at-menu-across-folders");
  await t.type("采购");
  await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".ge-pop-row").length === 1), 5000);
  await t.press("Enter");
  await t.page.waitForFunction(() => document.querySelectorAll("main a.doc-link-mention").length === 2, { timeout: 5000 });
  await t.settle();
  const written = await fs.readFile(planFile, "utf8");
  const made = /<p[^>]*>提到：(<a class="doc-link-mention"[^>]*>(?:(?!<\/a>).)*<\/a>)<\/p>/s.exec(written)?.[1] ?? "";
  t.check(made.includes('href="../家/清单.html"') && made.includes(`data-doc-target="${LIST}"`) && made.endsWith("采购清单</a>"), "written as a path from this folder with the target's Native ID, the title as its words", made || written);
  t.check(!FILE_ID.test(written) && !written.includes(listId) && !written.includes(planId), "no file id in the file", written);
  t.check(written.includes(old), "the Agent's block as written");
  await shot(t, "chips-across-folders");

  // ---------- a click opens it: on its own, and in the workbench ----------
  await clickChip(0);
  let there = await landed(home);
  t.check(there.nativeId === LIST && there.title === "采购清单", "a click opens the other folder's document", JSON.stringify(there));
  await context.openHome(t);
  await t.page.waitForSelector(row(work.id, "计划.html"), { timeout: 10000 });
  await t.page.evaluate((selector) => document.querySelector(selector).click(), row(work.id, "计划.html"));
  const frameOf = async (doc, folder) => {
    let found = null;
    await waitFor(t, async () => {
      for (const frame of t.page.frames()) {
        if (!frame.url().includes(`/~${folder.id}/generated/${doc}.html`) || frame.isDetached()) continue;
        if (await frame.evaluate(() => Boolean(document.querySelector("html[data-doc-drawn]"))).catch(() => false)) found = frame;
      }
      return Boolean(found);
    }, 15000);
    return found;
  };
  const frame = await frameOf(planId, work);
  t.check(Boolean(frame), "the workbench shows 计划");
  if (frame) {
    const box = await frame.evaluate(() => {
      const node = document.querySelector("main a.doc-link-mention");
      node.scrollIntoView({ block: "center" });
      const rect = node.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    const offset = await (await frame.frameElement()).boundingBox();
    await t.page.mouse.click(offset.x + box.x, offset.y + box.y);
    t.check(Boolean(await frameOf(listId, home)), "in the workbench: the other folder's document opened there", JSON.stringify(t.page.frames().map((each) => each.url())));
  }

  // ---------- renamed and moved within 家, outside: found again by its Native ID ----------
  await fs.mkdir(path.join(home.root, "归档"), { recursive: true });
  await fs.rename(path.join(home.root, "清单.html"), path.join(home.root, "归档", "清单-改名.html"));
  const movedId = await idOf(home, "归档/清单-改名.html");
  t.check(Boolean(movedId), "the moved file listed in 家");
  await openPlan();
  drawn = await chips();
  t.check(drawn.length === 2 && drawn.every((each) => each.text === "采购清单" && !each.gone && !each.unsure), "both blocks still drawn with its title", JSON.stringify(drawn));
  await clickChip(0);
  there = await landed(home);
  t.check(there.nativeId === LIST && there.path === `/~${home.id}/generated/${movedId}.html`, "a click opens it where it is now", JSON.stringify(there));
  t.check((await fs.readFile(planFile, "utf8")) === written, "following it wrote nothing (the path a hint, the id deciding)");

  // ---------- two copies of it in 家: candidates, never a guess ----------
  await fs.copyFile(path.join(home.root, "归档", "清单-改名.html"), path.join(home.root, "清单副本.html"));
  const copyId = await idOf(home, "清单副本.html");
  t.check(Boolean(copyId), "the copy listed in 家");
  await openPlan();
  drawn = await chips();
  t.check(drawn.length === 2 && drawn.every((each) => each.unsure && !each.gone), "both blocks drawn as unsure", JSON.stringify(drawn));
  const look = await t.page.evaluate(() => { const style = getComputedStyle(document.querySelector("main a.doc-link-mention[data-doc-unsure]")); return style.textDecorationStyle; });
  t.check(look === "dotted", "an unsure block's line dotted", look);
  await clickChip(0);
  await t.page.waitForSelector(".ge-pop .ge-pop-row", { timeout: 6000 });
  const offered = await t.page.evaluate(() => ({
    title: document.querySelector(".ge-pop .ge-pop-name")?.textContent,
    rows: [...document.querySelectorAll(".ge-pop .ge-pop-row")].map((each) => [each.querySelector(".ge-pop-label")?.textContent ?? "", each.querySelector(".ge-pop-hint")?.textContent ?? ""]),
  }));
  t.check(offered.title === "可能是这几篇中的一篇" && offered.rows.length === 2 && offered.rows.every(([words]) => words === "采购清单"), "a click offers both", JSON.stringify(offered));
  t.check(offered.rows.some(([, where]) => where === "家 / 归档/清单-改名.html") && offered.rows.some(([, where]) => where === "家 / 清单副本.html"), "each with its folder and path", JSON.stringify(offered));
  t.check(t.page.url().endsWith(`/${planId}.html`), "nothing opened yet");
  await shot(t, "candidates-menu");
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((each) => each.querySelector(".ge-pop-hint")?.textContent.endsWith("清单副本.html"))?.click());
  there = await landed(home);
  t.check(there.path === `/~${home.id}/generated/${copyId}.html`, "the one chosen opened", JSON.stringify(there));
  await fs.rm(path.join(home.root, "清单副本.html"));
  await waitFor(t, async () => !(await tree(t, home.id)).documents?.some((each) => each.path === "清单副本.html"), 10000);

  // ---------- the cards' route: 家's to-dos and recent documents from 工作's page; a to-do of 家 checked from it ----------
  await openPlan();
  const ask = (kind, options) => t.page.evaluate(async ({ global, kind, options }) => (await fetch(`${globalThis[global]}?kind=${kind}&options=${encodeURIComponent(JSON.stringify(options))}`, { cache: "no-store" })).json(), { global: WORKSPACE_GLOBAL, kind, options });
  const todos = await ask("todos", { limit: 50 });
  const buy = todos.data?.find((each) => each.text === "买菜");
  t.check(todos.ok && buy?.slug === movedId && buy.folder === home.id && buy.done === false && todos.data.some((each) => each.text === "交水费" && each.done), "to-dos: 家's, by its file id and folder", JSON.stringify(todos));
  const recent = await ask("recent", { limit: 20 });
  t.check(recent.ok && recent.data.some((each) => each.slug === movedId && each.folder === home.id) && recent.data.some((each) => each.slug === planId && each.folder === work.id), "recent: both folders' documents", JSON.stringify(recent));
  const checked = await t.page.evaluate(({ event, ask }) => new Promise((resolve) => {
    const asked = new CustomEvent(event, { cancelable: true, detail: { ask, answer: (promise) => promise.then(resolve, () => resolve({ ok: false })) } });
    dispatchEvent(asked);
    if (!asked.defaultPrevented) resolve({ ok: false, reason: "nobody answered" });
  }), { event: TODO_EVENT, ask: { slug: buy?.slug, ref: buy?.ref, done: true } });
  t.check(checked.ok && checked.changed, "a to-do of 家 checked from 工作's page", JSON.stringify(checked));
  const list = await fs.readFile(path.join(home.root, "归档", "清单-改名.html"), "utf8");
  t.check(/<li[^>]*data-checked(?:="true")?[^>]*>买菜/.test(list), "written into 家's file", list);
  t.check(!FILE_ID.test(list), "no file id in it");

  // ---------- "/" 页面 with words that name no document: a subpage of them (S4 of the subpages') ----------
  await t.caret("结尾", { after: "结尾" });
  await t.type("/页面");
  await t.sleep(200);
  await t.press("Enter");
  await t.page.waitForSelector(".ge-link input", { visible: true, timeout: 5000 });
  await t.type("没有这一篇");
  await t.sleep(300);
  await t.press("Enter");
  const subpage = path.join(work.root, "计划", "没有这一篇.html");
  t.check(await waitFor(t, () => fs.access(subpage).then(() => true, () => false), 8000), "a subpage made in 计划/ (made first)");
  t.check(await waitFor(t, async () => (await t.status()).includes("已新建子页面：没有这一篇"), 5000), "said", await t.status());
  const native = /<meta name="gallery:id" content="([^"]+)"/.exec(await fs.readFile(subpage, "utf8").catch(() => ""))?.[1] ?? null;
  await t.settle();
  const planText = await fs.readFile(planFile, "utf8");
  const block = /<a class="doc-link-mention"[^>]*href="计划\/没有这一篇\.html"[^>]*>/.exec(planText)?.[0] ?? "";
  t.check(Boolean(native) && block.includes(`data-doc-target="${native}"`), "the block a path from the document's folder with its Native ID", block || planText.slice(0, 600));
  t.check(!FILE_ID.test(planText), "no file id in it");
}

export async function folderReferencesUnified(t, context) {
  const { waitFor } = context;
  const base = path.join(t.root, "unified-3e");
  const mine = path.join(base, "我的文档");
  const other = { root: path.join(base, "工作"), id: null };
  await write(path.join(mine, "清单.html"), galleryDoc("采购清单", LIST, '  <ul class="doc-todo"><li>买菜</li></ul>'));
  await write(path.join(other.root, "计划.html"), galleryDoc("季度计划", PLAN, '  <ul class="doc-todo"><li>写周报</li></ul>'));
  // The studio's own registrations put aside for this first start (./fresh-start.mjs), back after.
  const studio = asideStudio(t);
  try {
    await t.page.goto("about:blank").catch(() => {});
    await t.restart({ env: { GALLERY_DEFAULT_WORKSPACE: mine }, between: studio.aside });
    await t.page.goto(t.home(), { waitUntil: "load" });
    await t.page.waitForSelector(".sec-head[data-folder], .sb-no-folders", { timeout: 20000 });
    const entries = foldersOf(await fs.readFile(path.join(t.root, "data", "folders.json"), "utf8").catch(() => "")).folders;
    const mineId = entries.find((entry) => path.resolve(entry.root) === path.resolve(mine))?.id ?? null;
    t.check(Boolean(mineId), "我的文档 registered as a folder", JSON.stringify(entries));
    t.check(!(await fs.stat(path.join(mine, "gallery.json")).catch(() => null)), "no old workspace made in it");
    t.check((await addByCommand(t, context.workbenchPost, other)).status === 200, "another folder added");
    const ask = (kind, options) => t.page.evaluate(async ({ kind, options }) => (await fetch(`/__gallery/workspace/query?kind=${kind}&options=${encodeURIComponent(JSON.stringify(options))}`, { cache: "no-store" })).json(), { kind, options });
    const folderOf = { [`fp-${mineId}`]: "我的文档", [mineId]: "我的文档", [other.id]: "工作" };
    let todos = null;
    await waitFor(t, async () => {
      todos = await ask("todos", { limit: 50 });
      const told = (todos.data ?? []).map((each) => `${each.text}@${folderOf[each.folder] ?? each.folder}`);
      return told.includes("买菜@我的文档") && told.includes("写周报@工作");
    }, 15000);
    const told = (todos?.data ?? []).map((each) => `${each.text}@${folderOf[each.folder] ?? each.folder}`);
    t.check(todos?.ok && told.includes("买菜@我的文档") && told.includes("写周报@工作"), "the home's to-dos: 我的文档's and the other folder's", JSON.stringify(todos));
    t.check((todos?.data ?? []).every((each) => !each.folder || /^fp-/.test(each.folder)), "each by its folder", JSON.stringify(todos?.data));
    const recent = await ask("recent", { limit: 20 });
    const titles = (recent.data ?? []).map((each) => each.title);
    t.check(recent.ok && titles.includes("采购清单") && titles.includes("季度计划"), "the home's recent: both folders' documents", JSON.stringify(recent));
  } finally {
    await t.page.goto("about:blank").catch(() => {});
    for (const name of ["data/workspace", "data/settings.json", "data/made.json", "data/workbench.json", "data/workbench.lock", "data/hints.json", "data/blocks.json", "data/pages", "data/trash", "assets"]) {
      await fs.rm(path.join(t.root, name), { recursive: true, force: true, maxRetries: 5 });
    }
    await fs.rm(base, { recursive: true, force: true, maxRetries: 5 });
    await t.restart({ between: studio.back });
  }
}

// folderExportCards (docs/folders.md "Exported"): the default folder 我的文档 a plain folder, two folders 工作 and 家 added;
// a block of the user's on 工作's 计划.html reads the to-dos (every folder's on the page), its own document and its own table.
// The workbench's 导出 of it, opened offline in the browser: the block reads what the file embedded, 工作's documents alone
// (its Markdown note's to-do among them, 家's none), its own document by its Native ID, the table it asked for on the page, the
// kinds it queried there alone (no recent, stats, activity); the file holds no file id, no folder's id; a click on a card's
// document asks nothing and goes nowhere, as an old layout's export.
export async function folderExportCards(t, context) {
  const { waitFor, openOffline } = context;
  const base = path.join(t.root, "export-cards");
  const mine = path.join(base, "我的文档");
  const work = { root: path.join(base, "工作"), id: null };
  const home = { root: path.join(base, "家"), id: null };
  const planFile = path.join(work.root, "计划.html");
  const block = path.join(t.root, "assets", "components", "local", "work");
  const table = '<div class="doc-table-wrap" data-doc-chart-source="q4"><table>\n<thead><tr><th>任务</th><th>负责人</th></tr></thead>\n<tbody><tr><td>写周报</td><td>我</td></tr><tr><td>开会</td><td>小王</td></tr><tr><td>复盘</td><td>我</td></tr></tbody>\n</table></div>';
  await write(planFile, galleryDoc("季度计划", PLAN, `  <ul class="doc-todo"><li>写周报</li><li data-checked="true">开会</li></ul>\n  ${table}\n  <div data-doc-component="local/work"></div>`));
  await write(path.join(work.root, "笔记", "随手.md"), "# 随手\n\n- [ ] 买菜\n");
  await write(path.join(home.root, "清单.html"), galleryDoc("采购清单", LIST, '  <ul class="doc-todo"><li>家里的事</li></ul>'));
  await write(path.join(block, "kit.js"), `DocKit.component({
  id: "local/work",
  async mount(host, context) {
    const out = document.createElement("p");
    out.className = "work-out";
    const open = document.createElement("button");
    open.className = "work-open";
    open.textContent = "打开";
    host.append(out, open);
    try {
      const [todos, me] = await Promise.all([context.workspace.query("todos", { done: false }), context.workspace.query("document")]);
      const rows = await context.workspace.query("table", { slug: me.data.slug, key: "q4", where: { 负责人: "我" } });
      out.textContent = todos.data.map((todo) => todo.text).sort().join("、") + " | " + me.data.title + " | " + rows.data.rows.map((row) => row.values["任务"]).join("、");
      out.dataset.at = todos.at;
      out.dataset.state = "read";
      open.addEventListener("click", () => { context.workspace.open({ slug: todos.data[0].slug }); open.dataset.clicked = "yes"; });
    } catch (error) {
      out.textContent = "offline: " + error.code + " " + error.message;
      out.dataset.state = error.code;
    }
  },
});
`);
  await write(path.join(block, "template.html"), '<div data-doc-component="local/work"></div>\n');
  await write(path.join(block, "component.json"), JSON.stringify({ id: "local/work", apiVersion: 1, version: "1.0.0", name: { zh: "我的工作", en: "My work" }, description: { zh: "文档里的待办和任务", en: "The documents' to-dos and tasks" }, words: "work 工作", parts: {}, runtime: { generated: [":scope > .work-out", ":scope > .work-open"] }, places: ["document"], needs: ["workspace"] }, null, 2));
  const out = (page) => page.evaluate(() => { const node = document.querySelector(".work-out"); return node ? { state: node.dataset.state ?? "", text: node.textContent, at: node.dataset.at ?? null } : null; }).catch(() => null);
  try {
    await t.page.goto("about:blank").catch(() => {});
    await t.restart({ env: { GALLERY_DEFAULT_WORKSPACE: mine } });
    await t.page.goto(t.home(), { waitUntil: "load" });
    await t.page.waitForSelector(".sec-head[data-folder], .sb-no-folders", { timeout: 20000 });
    t.check((await addByCommand(t, context.workbenchPost, work)).status === 200 && (await addByCommand(t, context.workbenchPost, home)).status === 200, "both folders added");
    const idOf = async (folder, dir, relative) => {
      let found = null;
      await waitFor(t, async () => Boolean(found = (await tree(t, folder.id, dir)).documents?.find((each) => each.path === relative)?.id ?? null), 10000);
      return found;
    };
    const planId = await idOf(work, "", "计划.html");
    const noteId = await idOf(work, "笔记", "笔记/随手.md");
    const listId = await idOf(home, "", "清单.html");
    t.check(Boolean(planId && noteId && listId), "the documents listed", JSON.stringify({ planId, noteId, listId }));
    // On its page: every folder's to-dos, its own document and table (the table asked for kept for its export).
    await t.page.goto(docPage(t, work, planId), { waitUntil: "load" });
    await t.ready();
    let now = null;
    const [listed, rest] = [(now) => now.text.split(" | ")[0].split("、"), (now) => now.text.split(" | ").slice(1).join(" | ")];
    t.check(await waitFor(t, async () => { now = await out(t.page); return now?.state === "read"; }, 15000) && ["买菜", "家里的事", "写周报"].every((words) => listed(now).includes(words)) && rest(now) === "季度计划 | 写周报、复盘", "on its page: every folder's open to-dos, its own document, its table", JSON.stringify(now));
    // What it asked said to its folder by its page (Astra's security review of 2026-12-12: the query itself keeps nothing; the
    // editor, which starts after the block queried, posts each kind it was told, src/editor/page/cards-asked.mjs): its three
    // answered before the export, kept in the folder's data (<state>/cards-asked/<file id>.json).
    const askedFile = path.join(t.root, "data", "folders", work.id.slice(3), "cards-asked", `${planId}.json`);
    const saidAsked = () => fs.readFile(askedFile, "utf8").then((text) => JSON.parse(text).kinds ?? [], () => []);
    t.check(await waitFor(t, async () => (await saidAsked()).length >= 3, 8000), "its page said the three kinds its block asked", JSON.stringify(await saidAsked()));
    // The workbench's 导出 of it.
    const exported = await t.page.evaluate(async ({ folder, doc }) => {
      const { token } = await (await fetch("/__gallery/workspace/info")).json();
      const response = await fetch(`/~${folder}/__gallery/transfer/export`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug: doc, options: { format: "html", content: "everything", subpages: false, folders: false, paper: "A4", scale: 1 } }) });
      return { status: response.status, text: response.ok ? await response.text() : JSON.stringify(await response.json()) };
    }, { folder: work.id, doc: planId });
    t.check(exported.status === 200, "exported", exported.text.slice(0, 300));
    const found = /<script type="application\/json" data-doc-snapshot data-at="([^"]+)">([\s\S]*?)<\/script>/.exec(exported.text);
    t.check(Boolean(found), "a snapshot embedded", exported.text.slice(0, 300));
    const snapshot = found ? found[2] : "";
    const ids = [planId, noteId, listId, work.id, home.id, work.id.slice(3), home.id.slice(3)];
    t.check(ids.every((id) => !exported.text.includes(id)) && !/fp-[a-z2-7]{26}/.test(exported.text) && !FILE_ID.test(snapshot), "no file id, no folder's id in the file", snapshot.slice(0, 400));
    t.check(!exported.text.includes("家里的事") && !exported.text.includes("采购清单"), "nothing of 家", snapshot.slice(0, 400));
    let kinds = [];
    try {
      kinds = Object.keys(JSON.parse(snapshot)).sort();
    } catch {}
    t.check(JSON.stringify(kinds) === JSON.stringify(["document", "tables", "todos"]), "the kinds its block queried on the page alone (no recent, stats, activity)", JSON.stringify(kinds));
    const file = path.join(base, "计划-导出.html");
    await fs.writeFile(file, exported.text);
    const { reader, heard } = await openOffline(t, pathToFileURL(file).href);
    try {
      let shown = null;
      t.check(await waitFor(t, async () => { shown = await out(reader); return Boolean(shown?.state); }, 15000) && shown.state === "read" && shown.text === "买菜、写周报 | 季度计划 | 写周报、复盘" && shown.at === found?.[1],
        "offline: the block reads 工作's to-dos (its note's among them), its own document and its table, as of the export", JSON.stringify(shown));
      const before = reader.url();
      await reader.click(".work-open");
      await t.sleep(500);
      const after = await reader.evaluate(() => ({ url: location.href, clicked: document.querySelector(".work-open")?.dataset.clicked ?? "" }));
      t.check(after.clicked === "yes" && after.url === before && reader.url() === before, "a click on a card's document goes nowhere", JSON.stringify(after));
      t.check(heard.length === 0, "nothing asked of any server", JSON.stringify(heard));
    } finally {
      await reader.close();
    }
  } finally {
    await t.page.goto("about:blank").catch(() => {});
    for (const name of ["data/workspace", "data/settings.json", "data/made.json", "data/workbench.json", "data/workbench.lock", "data/hints.json", "data/blocks.json", "data/pages", "data/trash", "assets"]) {
      await fs.rm(path.join(t.root, name), { recursive: true, force: true, maxRetries: 5 });
    }
    await fs.rm(base, { recursive: true, force: true, maxRetries: 5 });
    await t.restart();
  }
}
