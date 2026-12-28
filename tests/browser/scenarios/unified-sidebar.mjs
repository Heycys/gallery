import fs from "node:fs/promises";
import path from "node:path";
import { addFolder } from "../../../src/shared/folders.mjs";
import { registerOldWorkspaces, writeOldWorkspace } from "../../fixtures/migration/old-workspace.mjs";

// Stage 5a-B of the unified folders (docs/workbench.md "The sidebar", "The migration card"; docs/folders.md
// "Files and folders"): the workbench of a user of its own (data, asset and trash folders under the scenario's zone), an old
// workspace written and registered as the old runtime left them (tests/fixtures/migration/old-workspace.mjs).
// unifiedSidebarPlaces: the sidebar's columns the folders' alone (no 默认文档, no tree of a workspace's documents), an old workspace
//   registered beside them a section of its own where its column stood in the outline (as 4a-2 and the design v2) holding the small card; a
//   folder's column dragged above the other while that old workspace is not migrated written (and kept after a reload); a folder's assets/ not listed; a folder's
//   column menu without 添加文件夹… (in it until the user's 2026-12-27), 新建栏 or 添加其他 Gallery 项目…; a Gallery document's row menu in four groups (重命名 first,
//   创建副本 before 在右侧打开 and 移到回收区 alone, no 演示视图: the top bar's 更多 has it), a Markdown file's the same; 创建副本 writes 「<name> 副本」 beside it and opens
//   it (its row selected); the top bar's 更多 › 演示视图 shows the page as a reader sees it (the folder's runtime's ?present: no editor), a Markdown file's 更多 has it too
//   (Gallery and Markdown share the top bar's groups); a reload opens the same document again, the
//   sidebar's stored state of the old layout (a document's slug, fav:<slug>, ~ws-…/<slug>) dropped without a word, an address of
//   an old workspace (#~ws-…/…) falling back home without a word (a folder's address still said missing, and so is a title's words
//   and eight-character page id of none: that is a folder document's short address); both folders removed: the line
//   saying there is none, the old workspace's section still there.

const exists = (file) => fs.stat(file).then(() => true, () => false);
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const DOC = (title) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>${title}</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
  <p>召回率从 0.62 提到 0.79。</p>
</main>
</body>
</html>
`;
const TREE = "gallery/workbench:tree";

// The workbench opened (no tree of a workspace's documents): its sidebar's sections drawn, an added folder's column, the old
// content's section (the default folder's, an old workspace's) or the line saying there is none. collections.mjs,
// folder-favorites.mjs and unified-assets.mjs open the workbench with it.
export async function openUnifiedHome(t) {
  await t.page.goto(t.home(), { waitUntil: "load" });
  await t.page.waitForSelector(".section[data-folder], .section.mig-mine, .section.mig-old, .sb-no-folders", { timeout: 20000 });
}

async function openWorkbench(t, hash = "") {
  await t.page.goto(`${t.home()}${hash}`, { waitUntil: "load" });
  await t.page.waitForSelector(".sec-head[data-folder], .sb-no-folders", { timeout: 20000 });
  await t.sleep(400);
}
// The labels of the menu open now (closed after with Escape when `close`).
async function menuLabels(t, close = true) {
  await t.page.waitForSelector(".menu-item .mi-label", { timeout: 5000 }).catch(() => {});
  const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu-item .mi-label")].map((label) => label.textContent));
  if (close) {
    await t.page.keyboard.press("Escape");
    await t.sleep(250);
  }
  return labels;
}
async function rightClick(t, selector) {
  const node = await t.page.waitForSelector(selector, { timeout: 10000 });
  const box = await node.boundingBox();
  await t.page.mouse.click(box.x + Math.min(60, box.width / 2), box.y + box.height / 2, { button: "right" });
}
async function pick(t, label) {
  await t.page.evaluate((label) => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label)?.click(), label);
}
// The frame of a folder's document whose title is `title` (its page drawn), else null.
async function docFrame(t, waitFor, title, part = "/~fp-") {
  let found = null;
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (frame.isDetached() || !frame.url().includes(part)) continue;
      if (await frame.evaluate((title) => document.querySelector(".doc-title")?.textContent?.trim() === title, title).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, 15000);
  return found;
}
const post = (t, name, body) => t.page.evaluate(async (name, body) => {
  const info = await (await fetch("/__gallery/workspace/info")).json();
  const response = await fetch(`/__gallery/workspace/${name}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json().catch(() => null) };
}, name, body);
const toasts = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast")].map((toast) => toast.textContent).join("|"));

export async function unifiedSidebarPlaces(t, { waitFor }) {
  const base = path.join(t.root, "zone-5ab");
  const mine = path.join(base, "Documents", "Gallery");
  const lib = path.join(base, "资料");
  const old = path.join(base, "旧工作区");
  const data = path.join(base, "data");
  await write(path.join(lib, "报告.html"), DOC("报告"));
  await write(path.join(lib, "笔记.md"), "# 笔记\n\n一段话。\n");
  await write(path.join(lib, "子", "细节.md"), "# 细节\n");
  await write(path.join(lib, "assets", "附件说明.md"), "# 附件说明\n");
  await write(path.join(lib, "assets", "嵌入.html"), "<!DOCTYPE html><html><body><p>嵌入的网页</p></body></html>\n");
  await writeOldWorkspace(old);
  await fs.mkdir(data, { recursive: true });
  await addFolder(lib, { file: path.join(data, "folders.json") });
  await registerOldWorkspaces(data, [old]);
  const env = { GALLERY_DATA_DIR: data, GALLERY_ASSETS_DIR: path.join(base, "assets-home"), GALLERY_SYSTEM_TRASH: path.join(base, "trash"), GALLERY_DEFAULT_WORKSPACE: mine };
  await t.page.goto("about:blank").catch(() => {});
  await t.restart({ env });
  try {
    await openWorkbench(t);
    // ---------- the columns: the folders' alone, the old workspace a section where its column stood ----------
    const look = await t.page.evaluate((old) => {
      const sections = [...document.querySelectorAll(".sb-scroll .section")];
      const oldSection = sections.find((section) => section.dataset.oldRoot?.toLowerCase() === old.toLowerCase());
      return {
        columns: [...document.querySelectorAll(".section[data-column]")].map((section) => ({ folder: section.dataset.folder ?? null, label: section.querySelector(".sec-label")?.textContent ?? "" })),
        tree: document.querySelectorAll('.row[data-scope="tree"]').length,
        old: oldSection ? { label: oldSection.querySelector(".sec-label")?.textContent ?? "", note: oldSection.querySelector(".mig-note")?.textContent ?? "", rows: oldSection.querySelectorAll(".row").length } : null,
      };
    }, old);
    // The order of the sections, the outline's columns' (a folder's by its id, the old workspace's by its ws- id as the migration card's survey found it)
    const order = await t.page.evaluate(async (old) => {
      const groups = (await (await fetch("/__gallery/workspace/outline")).json()).outline?.groups ?? [];
      const ws = ((await (await fetch("/__gallery/workspace/migration")).json()).found?.workspaces ?? []).find((each) => each.root.toLowerCase() === old.toLowerCase())?.ws ?? null;
      const expected = groups.flatMap((column) => (column.folder ? [column.folder] : ws && column.workspace === ws ? ["old"] : []));
      const shown = [...document.querySelectorAll(".sb-scroll .section")].flatMap((section) => (section.dataset.folder ? [section.dataset.folder] : section.dataset.oldRoot?.toLowerCase() === old.toLowerCase() ? ["old"] : []));
      return { expected, shown };
    }, old);
    t.check(look.columns.length === 2 && look.columns.every((column) => column.folder) && look.columns.map((column) => column.label).sort().join() === ["我的文档", "资料"].sort().join(), "the columns: 我的文档 and 资料, folders alone", JSON.stringify(look.columns));
    t.check(look.tree === 0, "no row of a workspace's tree", String(look.tree));
    t.check(look.old?.note.includes("旧版工作区 · 3 篇") && look.old.rows === 0 && look.old.label === "旧工作区", "the old workspace: a section of its own, the small card, none of its documents", JSON.stringify(look.old));
    t.check(order.expected.includes("old") && JSON.stringify(order.shown) === JSON.stringify(order.expected), "its section where its column stood in the outline (4a-2, the design v2), the folders' around it in their order", JSON.stringify(order));
    const folder = look.columns.find((column) => column.label === "资料")?.folder;
    // ---------- a column dragged while the old workspace is not migrated: written (the workbench posts the old column's top too) ----------
    // The second folder's heading dragged above the first's (whichever the outline has first), the old workspace's column among them.
    const folderOrder = () => t.page.evaluate(async () => ((await (await fetch("/__gallery/workspace/outline")).json()).outline?.groups ?? []).flatMap((column) => (column.folder ? [column.folder] : column.workspace ? ["old"] : [])));
    const outlineBefore = await folderOrder();
    const [firstFolder, secondFolder] = outlineBefore.filter((each) => each !== "old");
    const headBox = (selector) => t.page.evaluate((selector) => { const rect = document.querySelector(selector)?.getBoundingClientRect(); return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, top: rect.top } : null; }, selector);
    const fromBox = await headBox(`.sec-head[data-folder="${secondFolder}"] .sec-toggle`);
    const toBox = await headBox(`.sec-head[data-folder="${firstFolder}"]`);
    if (fromBox && toBox) {
      await t.page.mouse.move(fromBox.x, fromBox.y);
      await t.page.mouse.down();
      await t.page.mouse.move(fromBox.x, fromBox.y + 8, { steps: 3 });
      await t.page.mouse.move(toBox.x, toBox.top + 4, { steps: 8 });
      await t.sleep(150);
      await t.page.mouse.up();
    }
    const swapped = (list) => list.filter((each) => each !== "old").join() === [secondFolder, firstFolder].join();
    t.check(Boolean(outlineBefore.includes("old") && fromBox && toBox) && await waitFor(t, async () => swapped(await folderOrder()), 8000), "the second folder's heading dragged above the first's with the old workspace not migrated: the outline written (8a33d0056 left the old column's top in and got 400)", JSON.stringify({ before: outlineBefore, now: await folderOrder() }));
    t.check((await folderOrder()).includes("old") && !(await toasts(t)).includes("目录没有保存"), "the old workspace's column kept, nothing said", JSON.stringify({ now: await folderOrder(), toasts: await toasts(t) }));
    await openWorkbench(t);
    t.check(await waitFor(t, () => t.page.evaluate((folders) => JSON.stringify([...document.querySelectorAll(".section[data-column]")].map((section) => section.dataset.folder)) === JSON.stringify(folders), [secondFolder, firstFolder]), 8000), "after a reload, in the order left", await t.page.evaluate(() => JSON.stringify([...document.querySelectorAll(".section[data-column]")].map((section) => section.dataset.folder))));
    const at = (file) => `.section[data-folder="${folder}"] .row.folder-doc[data-path="${file}"]`;
    // ---------- a folder's assets/ not listed ----------
    t.check(await waitFor(t, () => t.page.evaluate((folder) => Boolean(document.querySelector(`.section[data-folder="${folder}"] .row.folder-dir[data-path="子"]`)), folder), 10000), "a folder's subfolder listed");
    t.check(await t.page.evaluate((folder) => !document.querySelector(`.section[data-folder="${folder}"] .row.folder-dir[data-path="assets"]`), folder), "its assets/ not listed");
    // ---------- the column's menu ----------
    await rightClick(t, `.sec-head[data-folder="${folder}"]`);
    const columnMenu = await menuLabels(t);
    t.check(columnMenu.includes("文件夹设置…") && columnMenu.at(-1) === "移除文件夹" && !["添加文件夹…", "新建栏", "添加其他 Gallery 项目…"].some((label) => columnMenu.includes(label)), "the column's menu: of its own folder alone (no 添加文件夹… since the user's 2026-12-27, no 新建栏, no 添加其他 Gallery 项目…)", JSON.stringify(columnMenu));
    // ---------- the rows' menus ----------
    await rightClick(t, at("报告.html"));
    const docMenu = await menuLabels(t);
    t.check(docMenu[0] === "重命名" && docMenu.indexOf("移动到文件夹") > docMenu.indexOf("复制路径") && docMenu.indexOf("创建副本") === docMenu.indexOf("在右侧打开") - 1 && docMenu.at(-1) === "移到回收区" && !docMenu.includes("演示视图"), "a Gallery document's menu: 重命名 first, 创建副本 before 在右侧打开, 移到回收区 last, no 演示视图", JSON.stringify(docMenu));
    await rightClick(t, at("笔记.md"));
    const mdMenu = await menuLabels(t);
    t.check(mdMenu.includes("创建副本") && !mdMenu.includes("演示视图"), "a Markdown file's menu: 创建副本, no 演示视图", JSON.stringify(mdMenu));
    // ---------- 创建副本 ----------
    await rightClick(t, at("报告.html"));
    await menuLabels(t, false);
    await pick(t, "创建副本");
    t.check(await waitFor(t, () => exists(path.join(lib, "报告 副本.html")), 10000), "创建副本: 报告 副本.html beside it");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("selected") ?? false, at("报告 副本.html")), 10000), "the copy opened, its row selected");
    t.check(await waitFor(t, () => t.page.evaluate(() => /(?:^#|-)[a-z][a-z0-9]{7}$/.test(location.hash) && history.state?.slug?.startsWith("~fp-")), 5000), "its address a folder's", await t.page.evaluate(() => location.hash));
    t.check((await fs.readFile(path.join(lib, "报告.html"), "utf8")) === DOC("报告"), "the document copied untouched");
    // ---------- 演示视图 from the top bar's 更多 (a row's menu has none since the user's 2026-12-17) ----------
    await t.page.click(at("报告.html"));
    t.check(Boolean(await docFrame(t, waitFor, "报告")), "报告 opened to present it");
    await t.page.click(".tb-right .icon-btn[aria-haspopup=menu]");
    await menuLabels(t, false);
    await pick(t, "演示视图");
    t.check(await waitFor(t, () => t.page.evaluate(() => /\/~fp-[^/]+\/generated\/[^/]+\.html\?present$/.test(document.querySelector(".present .present-frame")?.getAttribute("src") ?? "")), 8000), "演示视图: the folder's page with ?present", await t.page.evaluate(() => document.querySelector(".present .present-frame")?.getAttribute("src") ?? "none"));
    const presented = await (async () => {
      let found = null;
      await waitFor(t, async () => {
        const frame = t.page.frames().find((each) => !each.isDetached() && each.url().includes("?present"));
        if (frame && await frame.evaluate(() => document.querySelector(".doc-title")?.textContent?.trim() === "报告").catch(() => false)) found = frame;
        return Boolean(found);
      }, 15000);
      return found;
    })();
    t.check(Boolean(presented), "the page shown, its title");
    if (presented) {
      // The editor's one module a presentation has (as an old workspace's: src/server/routes.mjs) is its links' (present-links.mjs, 5a-D).
      const editing = await presented.evaluate(() => ({ editable: document.querySelectorAll('[contenteditable="true"], [contenteditable=""]').length, editor: Boolean(document.querySelector("script[src*='editor']:not([src$='/present-links.mjs']), .ge-toolbar")), links: Boolean(document.querySelector("script[src$='/src/editor/page/present-links.mjs']")) }));
      t.check(editing.editable === 0 && !editing.editor, "as a reader sees it: no editor", JSON.stringify(editing));
      t.check(editing.links, "its links followed in the presentation (present-links.mjs)", JSON.stringify(editing));
    }
    await t.page.keyboard.press("Escape");
    t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".present")), 5000), "Esc ends it");
    // ---------- the topbar's 更多 ----------
    await t.page.click(at("报告.html"));
    t.check(Boolean(await docFrame(t, waitFor, "报告")), "报告 opened");
    await t.page.click(".tb-right .icon-btn[aria-haspopup=menu]");
    t.check((await menuLabels(t)).includes("演示视图"), "更多 of a Gallery document: 演示视图");
    await t.page.click(at("笔记.md"));
    await t.sleep(1500);
    await t.page.click(".tb-right .icon-btn[aria-haspopup=menu]");
    t.check((await menuLabels(t)).includes("演示视图"), "更多 of a Markdown file: 演示视图 too");
    // ---------- a reload: the same document again; the old layout's stored state dropped ----------
    await t.page.click(at("报告 副本.html"));
    t.check(Boolean(await docFrame(t, waitFor, "报告")), "the copy opened again");
    const address = await t.page.evaluate(() => location.hash);
    await t.page.evaluate((key, folder) => localStorage.setItem(key, JSON.stringify({ expanded: { "plan": true, "fav:plan": true, "~ws-abc123/plan": true, [`${folder}:子`]: true, "coll:c-0000000001": true }, collapsedSections: {} })), TREE, folder);
    await t.page.reload({ waitUntil: "load" });
    await t.page.waitForSelector(".sec-head[data-folder]", { timeout: 20000 });
    t.check(await waitFor(t, () => t.page.evaluate(() => location.hash), 3000) && (await t.page.evaluate(() => location.hash)) === address, "the address kept", await t.page.evaluate(() => location.hash));
    t.check(Boolean(await docFrame(t, waitFor, "报告")), "a reload opens the same document");
    t.check(await waitFor(t, async () => {
      const kept = await t.page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}").expanded ?? {}, TREE);
      return Object.keys(kept).sort().join() === [`${folder}:子`, "coll:c-0000000001"].sort().join();
    }, 5000), "the old layout's keys dropped, the folder's and the collection's kept", await t.page.evaluate((key) => localStorage.getItem(key), TREE));
    t.check(await t.page.evaluate((folder) => Boolean(document.querySelector(`.section[data-folder="${folder}"] .row.folder-doc[data-path="子/细节.md"]`)), folder), "the folder's subfolder still open");
    t.check(!(await toasts(t)).length, "nothing said", await toasts(t));
    // ---------- an old workspace's address: home, nothing said; a folder's that is gone: said ----------
    await openWorkbench(t, "#~ws-abc123/季度经营报告-abcd1234");
    await t.sleep(1500);
    t.check(!(await toasts(t)).includes("没有找到"), "an old workspace's address: nothing said", await toasts(t));
    await openWorkbench(t, `#~${folder}/f-gone0000000000000000000000`);
    t.check(await waitFor(t, async () => (await toasts(t)).includes("没有找到这个页面"), 5000), "a folder's document that is not there: said", await toasts(t));
    // A title's words and an eight-character page id are a folder document's short address (navigation.ts isFolderAddress):
    // one that names no document is said too, on a fresh load (a bookmark, a tab left open), the toast above gone with the page.
    await t.page.goto("about:blank");
    await openWorkbench(t, "#季度经营报告-abcd1234");
    t.check(await waitFor(t, async () => (await toasts(t)).includes("没有找到这个页面"), 8000), "a short address of no document: said", await toasts(t));
    // ---------- both folders removed: the line saying so, the old workspace's section still there ----------
    for (const column of look.columns) t.check((await post(t, "folder-remove", { id: column.folder })).status === 200, `${column.label} removed`);
    await openWorkbench(t);
    const after = await t.page.evaluate((old) => ({ none: Boolean(document.querySelector(".sb-no-folders")), columns: document.querySelectorAll(".section[data-column]").length, old: [...document.querySelectorAll(".section.mig-old")].some((section) => section.dataset.oldRoot?.toLowerCase() === old.toLowerCase()) }), old);
    t.check(after.none && after.columns === 0 && after.old, "no folder: the line saying so, the old workspace's section still there", JSON.stringify(after));
    t.check(await exists(path.join(lib, "报告.html")) && await exists(path.join(mine, "开始使用 Gallery.html")), "the folders' files untouched");
  } finally {
    await t.page.goto("about:blank").catch(() => {});
    await t.restart();
    await fs.rm(base, { recursive: true, force: true, maxRetries: 5 });
  }
}
