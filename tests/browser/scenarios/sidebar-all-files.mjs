import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { moreState, pageUnderBar, toastsSeen, watchToasts } from "./doc-notices.mjs";

// A4 of the workbench plan (docs/folders.md "All files", docs/workbench.md "Local folder columns"), in the real browser.
// sidebarAllFiles: a local folder's column in 文档 as before (no empty folder, no dot folder, no picture), then 显示全部文件 from its
// menu: every folder and file of the disk, folders first, real names with their extensions, an empty folder, .github as any, .git and
// node_modules grey (opened all the same: one level read), the foot of the column saying 隐藏文件 (no tag on the heading); a picture opened into its file view
// (scenarios/file-view.mjs holds the view itself), a binary file into the information page (its facts, 复制路径 and 在文件夹中显示, no
// external editor), the page and the scope kept through a reload; a code file of no row opened by its path (A3's locate) and its row then a document's; files and a folder made by another program
// shown in their level; an unlisted folder's menu (复制路径, 打开本地文件夹 alone); a listed folder's 移到回收站 saying the whole folder goes,
// with the files the sidebar does not list (the folder in the bin, its binary file with it); 隐藏文件 back to 文档, the open code file
// then not in the column: why said once at the bottom and at the foot of the top bar's ··· (docs/workbench.md "A document's notices";
// nothing said of it in 全部文件).
// GALLERY_A4_SHOTS=<folder> takes the pictures (light and dark).

const SHOTS = process.env.GALLERY_A4_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
};
const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const exists = (file) => fs.stat(file).then(() => true, () => false);
const toastText = (t) => t.page.evaluate(() => {
  const toast = document.querySelector(".toast.show");
  return toast ? toast.querySelector(".toast-text")?.firstChild?.textContent ?? toast.querySelector("span")?.textContent ?? "" : null;
});

export async function sidebarAllFiles(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "all-files");
  await openHome(t);
  // A picture of some size (a gradient drawn by the page's canvas), so that its preview shows.
  const png = Buffer.from(await t.page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 200 });
    const context = canvas.getContext("2d");
    const fill = context.createLinearGradient(0, 0, 320, 200);
    fill.addColorStop(0, "#9cc3e6");
    fill.addColorStop(1, "#f2c48d");
    context.fillStyle = fill;
    context.fillRect(0, 0, 320, 200);
    return canvas.toDataURL("image/png").split(",")[1];
  }), "base64");
  await write(path.join(root, "README.md"), "# 说明\n\n列出的一篇。\n");
  await write(path.join(root, "papers", "a.md"), "# 笔记\n");
  await write(path.join(root, "papers", "raw.bin"), Buffer.from([0, 1, 2, 3, 255]));
  await write(path.join(root, ".github", "workflows", "ci.yml"), "name: ci\n");
  await write(path.join(root, ".git", "config"), "[core]\n\tbare = false\n");
  await write(path.join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  for (const name of ["alpha", "beta", "gamma"]) await write(path.join(root, "node_modules", name, "index.js"), "module.exports = 1;\n");
  await write(path.join(root, "src", "main.ts"), "export const answer = 42;\n");
  await write(path.join(root, "pic.png"), png);
  await write(path.join(root, "data.bin"), Buffer.from(Array.from({ length: 256 }, (_, at) => at)));
  // Old Excel files (.xls, .xlsb, .xlt): bytes that read as text, all the same never opened as text (E2 of the Excel work).
  const oldBook = "名称\t金额\n甲\t1\n";
  for (const name of ["old.xls", "bin.xlsb", "tpl.xlt"]) await write(path.join(root, name), oldBook);
  await fs.mkdir(path.join(root, "empty"), { recursive: true });
  const folder = { root, id: null };
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  await openHome(t);
  await watchToasts(t);
  // How many toasts said words holding `part`.
  const saidTimes = async (part) => (await toastsSeen(t)).filter((one) => one.text.includes(part)).length;
  const section = `.section[data-folder="${folder.id}"]`;
  const row = (relative) => `${section} .row[data-path="${relative}"]`;
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  const classOf = (selector) => t.page.evaluate((selector) => document.querySelector(selector)?.className ?? null, selector);
  t.check(await waitFor(t, () => has(`${section} .row.folder-doc[data-path="README.md"]`), 10000), "文档: the README's row");

  // 文档, as before: no empty folder, no dot folder, nothing Gallery does not open, the picture after the documents (0.5.5); no tag on the heading, 其他文件 at the foot (what 全部文件 lists more: .github, node_modules, data.bin…).
  const listedNow = () => t.page.evaluate((section) => [...document.querySelectorAll(`${section} .row[data-path]`)].map((node) => node.dataset.path), section);
  const docsRows = await listedNow();
  t.check(JSON.stringify(docsRows) === JSON.stringify(["papers", "README.md", "pic.png"]), "文档: the folders holding documents, the documents, then the picture", JSON.stringify(docsRows));
  t.check(!(await has(`${section} .sec-scope`)) && !(await has(`${section} .row.entry-dir`)), "文档: no 全部文件 tag, no row of all files");
  const foot = () => t.page.evaluate((section) => { const node = document.querySelector(`${section} .sb-extras`); return node ? { text: node.textContent, mode: node.dataset.extras } : null; }, section);
  t.check(await waitFor(t, async () => (await foot())?.text === "其他文件", 8000), "文档: 其他文件 at the foot of the column", JSON.stringify(await foot()));
  await shot(t, "1-docs");

  // 显示全部文件, from the column's menu (a switch, off).
  const headAt = await t.page.evaluate((id) => { const rect = document.querySelector(`.sec-head[data-column="${id}"]`).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, folder.id);
  await t.page.mouse.click(headAt.x, headAt.y, { button: "right" });
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const item = await t.page.evaluate(() => {
    const found = [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "显示全部文件");
    return found ? { role: found.getAttribute("role"), checked: found.getAttribute("aria-checked"), tip: found.getAttribute("data-tip") } : null;
  });
  t.check(item?.role === "menuitemcheckbox" && item.checked === "false" && item.tip?.includes(".github"), "the column's menu: 显示全部文件, a switch, off", JSON.stringify(item));
  const started = Date.now();
  await t.page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "显示全部文件").click());
  t.check(await waitFor(t, () => has(row("empty")), 8000), "全部文件: the empty folder's row");
  const shownIn = Date.now() - started;
  await t.press("Escape");
  const allRows = await listedNow();
  const expected = [".git", ".github", "empty", "node_modules", "papers", "src", "bin.xlsb", "data.bin", "old.xls", "pic.png", "README.md", "tpl.xlt"];
  t.check(JSON.stringify(allRows) === JSON.stringify(expected), "全部文件: every folder first, then every file, each by its name", JSON.stringify(allRows));
  t.check(shownIn < 3000, `the first level shown (${shownIn} ms with the click and the menu)`);
  const timed = await t.page.evaluate(async (id) => {
    const begun = performance.now();
    const answer = await (await fetch(`/~${id}/__gallery/folder/entries?dir=`)).json();
    return { ms: performance.now() - begun, ok: answer.ok, cut: answer.cut };
  }, folder.id);
  t.check(timed.ok && timed.cut === 0 && timed.ms < 300, `GET folder/entries of the root under 300 ms (${Math.round(timed.ms)} ms)`, JSON.stringify(timed));
  t.check((await classOf(row(".git")))?.includes("entry-dim") && (await classOf(row("node_modules")))?.includes("entry-dim"), ".git and node_modules grey");
  t.check(!(await classOf(row(".github")))?.includes("entry-dim") && !(await classOf(row("empty")))?.includes("entry-dim"), ".github and the empty folder as any");
  const readme = await t.page.evaluate((selector) => { const node = document.querySelector(selector); return node ? { doc: node.classList.contains("folder-doc"), title: node.querySelector(".row-title")?.textContent, ext: node.querySelector(".row-ext")?.textContent } : null; }, row("README.md"));
  t.check(readme?.doc && readme.title === "README.md" && readme.ext === ".md", "a registered file: its document row, the real name with its extension", JSON.stringify(readme));
  const tag = await t.page.evaluate((section) => document.querySelector(`${section} .sec-scope`)?.textContent ?? null, section);
  t.check(tag === null && (await foot())?.text === "隐藏文件", "the heading has no tag; the foot of the column says 隐藏文件", JSON.stringify({ tag, foot: await foot() }));

  // Folders opened: the empty one (nothing under it, no error), .github as any, .git grey with what it holds grey too.
  for (const relative of ["empty", ".github", ".git", "node_modules"]) await t.page.click(row(relative));
  t.check(await waitFor(t, () => has(row(".github/workflows")) && has(row(".git/config")) && has(row("node_modules/alpha")), 8000), "a level read as each opens");
  // (The column one flat list, docs/workbench.md "Local folder columns": what is under a row is the rows after it further in.)
  t.check(await t.page.evaluate((selector) => {
    const open = document.querySelector(selector);
    const next = open?.closest(".row-slot")?.nextElementSibling?.firstElementChild; // (each row in its .row-slot, 0.5.2 file tree ⑤)
    return open?.getAttribute("aria-expanded") === "true" && (!next || (next.matches(".row") && Number(next.dataset.depth) <= Number(open.dataset.depth)));
  }, row("empty")), "the empty folder open: nothing under it");
  t.check((await classOf(row(".git/config")))?.includes("entry-dim") && (await classOf(row("node_modules/alpha")))?.includes("entry-dim") && !(await classOf(row(".github/workflows")))?.includes("entry-dim"), "under .git and node_modules grey, under .github not");
  t.check((await t.page.evaluate((selector) => document.querySelector(selector)?.getAttribute("data-tip") ?? "", row(".git"))).includes("版本库"), ".git's tip says what it is");
  await t.page.click(row("node_modules"));
  await shot(t, "2-all-files");
  // Grey directories are deliberately not watched. Reopening one should read that level again.
  await write(path.join(root, "node_modules", "delta", "index.js"), "module.exports = 2;\n");
  await t.page.click(row("node_modules"));
  t.check(await waitFor(t, () => has(row("node_modules/delta")), 5000), "reopening an unwatched directory lists files added outside");
  await t.page.click(row("node_modules"));

  // A listed file needs no sidebar explanation. Read-only protection still has its own indicator.
  await t.page.click(row(".git/config"));
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".tb-readonly")?.getAttribute("data-tip")?.includes("版本库") ?? false), 10000), "全部文件: .git/config keeps its read-only indicator");
  await t.sleep(500);
  const gitMore = await moreState(t);
  t.check((await saidTimes("侧栏不列")) === 0 && gitMore?.state === null && (await pageUnderBar(t)), "nothing said of the column for a visible .git/config", JSON.stringify({ toasts: await toastsSeen(t), gitMore }));

  // A picture: its file view (the view itself: scenarios/file-view.mjs), never the information page.
  await t.page.click(row("pic.png"));
  t.check(await waitFor(t, () => has('.file-view[data-file="pic.png"][data-kind="image"]'), 8000), "pic.png: its file view");
  t.check(await waitFor(t, () => t.page.evaluate(() => (document.querySelector(".file-view .image-view-img")?.naturalWidth ?? 0) === 320), 8000), "the picture drawn (the picture view)");
  t.check(!(await has(".file-info")) && (await t.page.evaluate(() => location.hash)) === `#~${folder.id}?file=pic.png`, "no information page; its address");
  t.check((await classOf(row("pic.png")))?.includes("selected"), "its row the open one");
  await shot(t, "3-file-view");

  // A binary file: Gallery cannot open it, said so; its name, its facts, its buttons. The page and the scope through a reload.
  await t.page.click(row("data.bin"));
  t.check(await waitFor(t, () => has('.file-info[data-file="data.bin"]'), 8000), "data.bin: the information page");
  t.check((await t.page.evaluate(() => document.querySelector(".file-info-said")?.textContent ?? "")).includes("不能打开"), "it says Gallery cannot open it");
  const info = await t.page.evaluate(() => ({
    name: document.querySelector(".file-info-name")?.textContent,
    facts: [...document.querySelectorAll(".file-info-facts dt")].map((node) => node.textContent),
    where: document.querySelector(".file-info-facts .file-info-path")?.textContent ?? "",
    buttons: [...document.querySelectorAll(".file-info-actions button")].map((node) => node.textContent),
  }));
  t.check(info.name === "data.bin" && JSON.stringify(info.facts) === JSON.stringify(["大小", "修改时间", "位置"]) && info.where.endsWith("data.bin"), "its name and facts", JSON.stringify(info));
  t.check(JSON.stringify(info.buttons) === JSON.stringify(["复制路径", "在文件夹中显示"]), "复制路径 and 在文件夹中显示, no external editor", JSON.stringify(info.buttons));
  // An old Excel file (.xls, .xlsb, .xlt) is no format and never text, though these bytes read as text: its row the workbook's icon, its
  // information page saying what it is and how to see it here (the workbook's icon, 复制路径 and 在文件夹中显示 alone), no text page.
  for (const [name, said] of [["old.xls", "这是旧版 Excel 文件（.xls）"], ["bin.xlsb", "这是二进制工作簿（.xlsb）"], ["tpl.xlt", "这是旧版 Excel 文件（.xlt）"]]) {
    t.check(await t.page.evaluate((selector) => Boolean(document.querySelector(`${selector} svg rect[width='18'][height='18']`)), row(name)), `${name}: its row the workbook's icon`);
    await t.page.click(row(name));
    t.check(await waitFor(t, () => has(`.file-info[data-file="${name}"]`), 8000), `${name}: the information page, not a text page`);
    const old = await t.page.evaluate(() => ({ said: document.querySelector(".file-info-said")?.textContent ?? "", icon: Boolean(document.querySelector(".file-info-icon svg rect[width='18'][height='18']")), buttons: [...document.querySelectorAll(".file-info-actions button")].map((node) => node.textContent) }));
    t.check(old.said.startsWith(said) && old.said.includes("Gallery 只能显示 .xlsx") && old.said.includes("用 Excel 或 WPS 另存为 .xlsx 就能在这里看"), `${name}: it says what it is and how to see it here`, old.said);
    t.check(old.icon && JSON.stringify(old.buttons) === JSON.stringify(["复制路径", "在文件夹中显示"]), `${name}: the workbook's icon, no external editor`, JSON.stringify(old));
    t.check(await classOf(row(name)) !== null && !(await classOf(row(name))).includes("folder-doc"), `${name}: still no document's row (nothing registered)`);
    if (name === "old.xls") await shot(t, "3b-old-excel");
  }
  await t.page.click(row("data.bin"));
  t.check(await waitFor(t, () => has('.file-info[data-file="data.bin"]'), 8000), "data.bin: back to its information page");
  await t.page.reload({ waitUntil: "load" });
  t.check(await waitFor(t, () => has('.file-info[data-file="data.bin"]') && has(row("empty")), 15000), "reloaded: the same page, the column still 全部文件");

  // A code file of no row: opened by its path, its row then a document's.
  await t.page.click(row("src"));
  await t.page.waitForSelector(row("src/main.ts"), { timeout: 8000 });
  t.check(await has(`${section} .row.entry-file[data-path="src/main.ts"]`), "src/main.ts: a file's row, not registered");
  await t.page.click(row("src/main.ts"));
  t.check(await waitFor(t, () => has(`${section} .row.folder-doc[data-path="src/main.ts"]`), 10000), "opened by its path: its row a document's now");
  t.check(await waitFor(t, () => t.page.evaluate((id) => history.state?.slug?.startsWith(`~${id}/`) && !document.querySelector(".file-info"), folder.id), 10000), "its page open, no information page");

  await t.sleep(500);
  const mainMore = await moreState(t);
  t.check((await saidTimes("侧栏不列")) === 0 && mainMore?.state === null, "全部文件: nothing said of the column for src/main.ts", JSON.stringify({ toasts: await toastsSeen(t), mainMore }));

  // Made by another program: shown in their level.
  await t.page.click(row("papers"));
  await t.page.waitForSelector(row("papers/raw.bin"), { timeout: 8000 });
  await write(path.join(root, "papers", "later.txt"), "后来写的。\n");
  await write(path.join(root, "fresh.md"), "# 新\n");
  await fs.mkdir(path.join(root, "made"));
  t.check(await waitFor(t, () => has(row("papers/later.txt")) && has(row("fresh.md")) && has(row("made")), 10000), "files and a folder made outside shown");

  // An unlisted folder's menu: its path alone.
  const menuOf = async (selector) => {
    await t.page.click(selector, { button: "right" });
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    return t.page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].map((node) => ({ label: node.querySelector(".mi-label")?.textContent, tip: node.getAttribute("data-tip") })));
  };
  const emptyMenu = await menuOf(row("empty"));
  t.check(JSON.stringify(emptyMenu.map((entry) => entry.label)) === JSON.stringify(["复制路径", "打开本地文件夹", "选择多个"]), "an unlisted folder: 复制路径, 打开本地文件夹, then 选择多个 (its group after them: the user's order of 2026-12-17, docs/workbench.md \"Choosing several\")", JSON.stringify(emptyMenu));
  await t.press("Escape");
  await t.sleep(200);

  // A listed folder to the bin: the whole folder, its unlisted file with it, and its menu says so.
  const notesMenu = await menuOf(row("papers"));
  const trash = notesMenu.find((entry) => entry.label === "移到回收站");
  t.check(trash?.tip?.includes("整个文件夹") && trash.tip.includes("侧栏没列出的文件"), "移到回收站 of a folder says the whole folder goes", JSON.stringify(trash));
  await t.page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "移到回收站").click());
  t.check(await waitFor(t, async () => !(await has(row("papers"))), 10000), "its row gone");
  // The row goes at the press (docs/workbench.md "Local folder columns", 移到回收站), the folder as the server's answer comes.
  t.check(await waitFor(t, async () => !(await exists(path.join(root, "papers"))), 10000), "the folder gone from the disk, raw.bin with it");
  t.check(await waitFor(t, async () => (await toastText(t)) === "「papers」已移至回收区", 5000), "the toast", String(await toastText(t)));
  const bin = await fs.readdir(path.join(folder.state, "trash"), { recursive: true }).catch(() => []);
  t.check(bin.some((name) => name.split(/[\\/]/).includes("raw.bin")), "raw.bin in the bin", JSON.stringify(bin.slice(0, 12)));
  await shot(t, "4-after-trash");

  // 隐藏文件: back to 文档.
  await t.page.click(`${section} .sb-extras`);
  t.check(await waitFor(t, async () => !(await has(row("empty"))) && (await has(`${section} .row.folder-doc[data-path="README.md"]`)), 8000), "隐藏文件: 文档 again");
  t.check(await waitFor(t, async () => (await foot())?.text === "其他文件", 8000), "the foot says 其他文件 again", JSON.stringify(await foot()));
  const absent = "侧栏不列这类文件，按路径打开时才显示。";
  t.check(await waitFor(t, async () => (await saidTimes(absent)) === 1, 5000), "文档: the open code file now absent from the column, said once", JSON.stringify(await toastsSeen(t)));
  t.check((await moreState(t))?.state === absent && (await pageUnderBar(t)), "…at the foot of its ··· too, no line over its page");
}
