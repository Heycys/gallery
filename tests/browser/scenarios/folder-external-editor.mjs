import fs from "node:fs/promises";
import path from "node:path";
import { EXCEL_DIR } from "../../fixtures/xlsx/index.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// MF-2, 在外部编辑器中打开 (docs/folders.md "Open in an external editor"; tests/unit/external-editor.mjs holds the command and the
// route). folderExternalEditor: the menu item where it belongs and nowhere else (no row of the sidebar since the user's 2026-12-17, a document's
// nor a folder's; the top bar's 更多操作 of a Markdown file, a CSV and a plain page, after 历史版本; 隔离预览 only where the file has what Gallery does not run, the Gallery documents have none of it), a click asking
// POST external-editor for the folder's id and the file's path alone (no program, no arguments from the page), the answer's file the real path of
// it, no editor started under GALLERY_NO_SYSTEM_OPEN and the toast saying why in the reader's words (no name of a variable: 0.5.1's 4.1) with 复制路径, which copies the file's path; a file the folder does not list
// (an .exe) not in the sidebar and refused by the route when named, and a path out of the folder refused. With GALLERY_MF2_SHOTS=<folder> the
// menus and the toast are saved as pictures.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const SHOTS = process.env.GALLERY_MF2_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
const dirRow = (folder, relative) => `${section(folder)} .row.folder-dir[data-path="${relative}"]`;
const menuLabels = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item, .menu .menu-sep")].map((node) => (node.classList.contains("menu-sep") ? "—" : node.querySelector(".mi-label")?.textContent)));

export async function folderExternalEditor(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "external editor");
  await fs.rm(root, { recursive: true, force: true });
  await write(path.join(root, "笔记.md"), "# 笔记\n\n一段话。\n");
  await write(path.join(root, "数据 & 表.csv"), "a,b\n1,2\n");
  await write(path.join(root, "页面.html"), "<!doctype html><html><head><title>页面</title></head><body><p>网页</p></body></html>\n");
  await write(path.join(root, "子", "内页.md"), "# 内页\n");
  await write(path.join(root, "工具.exe"), "not a program\n");
  await fs.copyFile(path.join(EXCEL_DIR, "zh-basic.xlsx"), path.join(root, "报表.xlsx"));
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "笔记.md")), 10000), "its rows");
  const listed = await t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row[data-scope="folder"]`)].map((row) => row.dataset.path), section(folder));
  t.check(!listed.includes("工具.exe") && listed.includes("笔记.md") && listed.includes("页面.html"), "the column lists what Gallery shows, not an .exe", JSON.stringify(listed));
  const real = (name) => fs.realpath(path.join(root, ...name.split("/")));
  await t.page.evaluate(() => {
    window.__copied = null;
    navigator.clipboard.writeText = async (text) => { window.__copied = text; };
  });

  // A request, as the page sends it: the answer and what was sent.
  const asked = () => t.page.waitForResponse((response) => response.url().endsWith("/workspace/external-editor") && response.request().method() === "POST", { timeout: 10000 });
  const seen = async (response) => ({ sent: JSON.parse(response.request().postData() ?? "null"), answer: await response.json() });

  // A document's row menu: no such item (the user's 2026-12-17: the sidebar's rows tidied); the top bar's 更多操作 has it, and a click.
  await t.page.hover(docRow(folder, "笔记.md"));
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), docRow(folder, "笔记.md"));
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const rowMenu = await menuLabels(t);
  t.check(!rowMenu.includes("在外部编辑器中打开") && rowMenu.includes("在文件夹中显示"), "a document's row ···: no 在外部编辑器中打开", JSON.stringify(rowMenu));
  await shot(t, "row-menu");
  await t.press("Escape");
  await t.sleep(200);
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "笔记.md"));
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector('.tb-right [aria-label="操作"]'))), 10000);
  await t.sleep(600);
  await t.page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const reply = asked();
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "在外部编辑器中打开").click());
  let { sent, answer } = await seen(await reply);
  t.check(JSON.stringify(Object.keys(sent).sort()) === JSON.stringify(["folder", "path"]) && sent.folder === folder.id && sent.path === "笔记.md", "the page names the folder and the file's path alone: no program, no arguments", JSON.stringify(sent));
  t.check(answer.ok === true && path.resolve(answer.path) === path.resolve(await real("笔记.md")) && answer.opened === false && answer.why === "GALLERY_NO_SYSTEM_OPEN is set" && answer.text?.startsWith("这个 Gallery 服务设成了不打开系统里的程序"), "the answer: the file's real path, nothing opened under GALLERY_NO_SYSTEM_OPEN, why in the reader's words", JSON.stringify(answer));
  // The toast says why in a line, with 复制路径.
  t.check(await waitFor(t, () => t.page.evaluate(() => (document.querySelector(".toast.show")?.textContent ?? "").includes("没有用外部编辑器打开")), 5000), "the toast says it was not opened");
  const toast = await t.page.evaluate(() => ({ text: document.querySelector(".toast.show")?.textContent ?? "", buttons: [...document.querySelectorAll(".toast.show button")].map((button) => button.textContent) }));
  t.check(toast.text.includes("没有用外部编辑器打开：这个 Gallery 服务设成了不打开系统里的程序") && !/GALLERY_|is set/.test(toast.text) && JSON.stringify(toast.buttons) === '["复制路径"]', "one line with the reason in the reader's words (no variable's name) and 复制路径", JSON.stringify(toast));
  await shot(t, "toast");
  await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((button) => button.textContent === "复制路径").click());
  t.check(await waitFor(t, () => t.page.evaluate(() => window.__copied !== null), 5000), "复制路径 copies");
  const copied = await t.page.evaluate(() => window.__copied);
  t.check(path.basename(copied) === "笔记.md" && path.basename(path.dirname(copied)) === "external editor" && (path.sep !== "\\" || copied.includes("\\")), "the file's path as this computer writes it", copied);

  // A folder's row has no such item (it is a file's).
  await t.page.hover(dirRow(folder, "子"));
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), dirRow(folder, "子"));
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const dirMenu = await menuLabels(t);
  t.check(!dirMenu.includes("在外部编辑器中打开") && dirMenu.includes("在文件夹中显示"), "a folder's row: none (it is a file's)", JSON.stringify(dirMenu));
  await t.press("Escape");
  await t.sleep(200);

  // The top bar's 更多操作, a kind of document at a time.
  const topMenu = async (name) => {
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
    await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector('.tb-right [aria-label="操作"]'))), 10000);
    await t.sleep(600);
    await t.page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    return menuLabels(t);
  };
  const clickTop = async (expected) => {
    const reply = asked();
    await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "在外部编辑器中打开").click());
    const { sent, answer } = await seen(await reply);
    t.check(sent.folder === folder.id && sent.path === expected && Object.keys(sent).length === 2 && answer.ok === true && path.resolve(answer.path) === path.resolve(await real(expected)), `the top bar's item asks for ${expected}`, JSON.stringify({ sent, answer }));
  };
  const markdown = await topMenu("笔记.md");
  t.check(markdown.slice(0, 13).join() === "复制页面内容,复制底稿路径,—,演示视图,历史版本,—,在文件夹中显示,在外部编辑器中打开,切换为源码视图,—,导出,转换为,—" && !markdown.includes("隔离预览"), "Markdown groups, external editor below reveal", JSON.stringify(markdown));
  await shot(t, "topbar-markdown");
  await clickTop("笔记.md");
  const csv = await topMenu("数据 & 表.csv");
  t.check(csv.slice(0, 9).join() === "复制内容,复制路径,—,历史版本,在文件夹中显示,在外部编辑器中打开,—,切换为源码视图,转换为", "CSV groups including conversion and external editor", JSON.stringify(csv));
  await clickTop("数据 & 表.csv");
  // 修改网页标题 (hi-title) comes once the page has asked whether its <title> edits, a moment after it is shown: left out here
  // (folderWeb, folderWebTitle check it); 重新载入网页 always there.
  const web = (await topMenu("页面.html")).filter((label) => label !== "修改网页标题");
  t.check(web.join() === "复制内容,复制路径,—,历史版本,在文件夹中显示,在外部编辑器中打开,—,切换为源码视图,重新载入网页", "plain page groups, reload and external editor together", JSON.stringify(web));
  await clickTop("页面.html");
  // An Excel workbook (X4 of the Excel work): its 更多操作 has the item after reveal (no 历史版本: a workbook keeps none), asking for its path alone
  // as any file's does (the server opens it with the system's program: nothing started under GALLERY_NO_SYSTEM_OPEN); its row has it too.
  const workbook = await topMenu("报表.xlsx");
  t.check(workbook.slice(0, 5).join() === "复制内容,复制路径,—,在文件夹中显示,在外部编辑器中打开" && !workbook.includes("历史版本"), "workbook groups without history", JSON.stringify(workbook));
  await shot(t, "topbar-workbook");
  await clickTop("报表.xlsx");
  await t.page.hover(docRow(folder, "报表.xlsx"));
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), docRow(folder, "报表.xlsx"));
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const sheetRow = await menuLabels(t);
  t.check(!sheetRow.includes("在外部编辑器中打开") && sheetRow.includes("在文件夹中显示"), "a workbook's row ···: no 在外部编辑器中打开 (the top bar's 更多操作 has it)", JSON.stringify(sheetRow));
  await t.press("Escape");
  await t.sleep(300);

  // What the route refuses, asked as the page asks it (the token and Origin are the page's own).
  const refused = async (body, status, reason) => {
    const answered = await workbenchPost(t, "external-editor", body);
    t.check(answered.status === status && answered.body.ok === false && answered.body.reason === reason, `refused ${JSON.stringify(body)}: ${status} ${reason}`, JSON.stringify(answered));
  };
  await refused({ folder: folder.id, path: "工具.exe" }, 400, "format");
  await refused({ folder: folder.id, path: "../笔记.md" }, 400, "path");
  await refused({ folder: folder.id, path: "子/../笔记.md" }, 400, "path");
  await refused({ folder: folder.id, path: path.join(root, "笔记.md") }, 400, "path");
  await refused({ folder: folder.id, path: "没有.md" }, 404, "missing");
  await refused({ folder: folder.id, path: "子" }, 400, "format");
  await refused({ folder: "fp-aaaaaaaaaaaaaaaaaaaaaaaaaa", path: "笔记.md" }, 404, "missing");
  // The console sees each refusal as the failed load it is (the server's 4xx, nothing else): the runner's check of the page's errors is for the rest.
  const refusals = t.takeErrors();
  t.check(refusals.length > 0 && refusals.every((text) => /Failed to load resource: the server responded with a status of 4\d\d/.test(text)), "the refusals are the only page errors, each a failed load of a 4xx", JSON.stringify(refusals));
  // A program in the body is nobody's: the answer is the same as without it (nothing is started either way).
  const smuggled = await workbenchPost(t, "external-editor", { folder: folder.id, path: "笔记.md", command: "calc.exe", args: ["x"], externalEditor: { command: "calc.exe" } });
  t.check(smuggled.status === 200 && smuggled.body.opened === false && smuggled.body.why === "GALLERY_NO_SYSTEM_OPEN is set", "a program in the body is read by no one", JSON.stringify(smuggled));
}
