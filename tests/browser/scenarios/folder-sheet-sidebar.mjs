import fs from "node:fs/promises";
import path from "node:path";
import { EXCEL_DIR } from "../../fixtures/xlsx/index.mjs";
import { docRow } from "./folder-data.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// An Excel workbook in the sidebar, the top bar and the information page (X4 of the Excel work; docs/folders.md "Excel workbooks",
// docs/workbench.md "Local folder columns"): the places a workbook is seen before its page is.
// folderSheetSidebar: a folder of workbooks (.xlsx, .xlsm, one in a folder, a CSV beside them) registered: each workbook's row listed
//   with its own icon (the sheet's grid, not the CSV's page of four cells), the owner files Excel and WPS leave (~$, .~) not; the row's
//   menu without 创建副本, 转换为, 演示视图 and (since the user's 2026-12-17) 在外部编辑器中打开; the folder's settings card hiding the
//   workbooks (Excel unticked: the rows leave, ticked: back with the same ids); a workbook opened: its top bar (the folder's name, the
//   file's, 只读 with its tip, the star) and its 更多操作 (在外部编辑器中打开, the three path items, its facts at the foot: no 历史版本,
//   no 转换为, no 导出); 全部文件: an old Excel file (.xls, .xlt, .xlsb: of tab-separated words, which are never read as text) listed with the
//   workbook's icon and opened into its information page, saying what it is and how to see it here, with 复制路径 and 在文件夹中显示 and
//   nothing registered, the file's bytes as they were.
// GALLERY_XLSX_SHOTS=<folder> takes the pictures, light and dark: the sidebar, the top bar with its menu, the information page.

const SHOTS = process.env.GALLERY_XLSX_SHOTS ?? "";
const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const menuLabels = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item, .menu .menu-sep")].map((node) => (node.classList.contains("menu-sep") ? "—" : node.querySelector(".mi-label")?.textContent)));

export async function folderSheetSidebar(t, { openHome, waitFor, workbenchPost, sideColumnMenu }) {
  const root = path.join(t.root, "sheet-sidebar");
  await fs.rm(root, { recursive: true, force: true });
  await fs.copyFile(EXCEL_DIR + "/zh-basic.xlsx", await prepared(root, "销售.xlsx"));
  await fs.copyFile(EXCEL_DIR + "/macro.xlsm", await prepared(root, "宏.xlsm"));
  await fs.copyFile(EXCEL_DIR + "/zh-basic.xlsx", await prepared(root, "数据/明细.xlsx"));
  await write(path.join(root, "数据", "预算.csv"), "名称,金额\n甲,1\n乙,2\n");
  await write(path.join(root, "笔记.md"), "# 笔记\n\n一段话。\n");
  // Excel's owner file (~$) and WPS's (.~): not workbooks.
  await write(path.join(root, "~$销售.xlsx"), "owner");
  await write(path.join(root, ".~销售.xlsx"), "owner");
  // Old Excel files: the real binary ones (.xls, .xlsb), and a template whose bytes are text, as a workbook saved as text is (never read as text).
  await fs.copyFile(EXCEL_DIR + "/legacy.xls", await prepared(root, "old.xls"));
  await fs.copyFile(EXCEL_DIR + "/binary.xlsb", await prepared(root, "bin.xlsb"));
  await write(path.join(root, "tpl.xlt"), "名称\t金额\n甲\t1\n乙\t2\n");
  const before = await Promise.all(["old.xls", "bin.xlsb", "tpl.xlt"].map((name) => fs.readFile(path.join(root, name))));

  const shot = async (name) => {
    if (!SHOTS) return;
    await fs.mkdir(SHOTS, { recursive: true });
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(300);
      await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  };
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  const section = `.section[data-folder="${folder.id}"]`;
  t.check(await waitFor(t, () => has(docRow(folder, "销售.xlsx")), 15000), "the workbook's row listed");
  t.check(await waitFor(t, () => has(docRow(folder, "宏.xlsm")), 8000), "the macro-enabled workbook's row listed");
  t.check(!(await has(docRow(folder, "~$销售.xlsx"))) && !(await has(docRow(folder, ".~销售.xlsx"))), "Excel's and WPS's owner files not listed");
  t.check(!(await has(`${section} .row[data-path="old.xls"]`)) && !(await has(`${section} .row[data-path="tpl.xlt"]`)), "an old Excel file is no document: not in 文档");

  // The row: its format, its icon (the sheet's grid: a square of rounded corners drawn with a rect; the CSV's is a page of four small cells).
  await t.page.click(`${section} .row.folder-dir[data-path="数据"]`);
  t.check(await waitFor(t, () => has(docRow(folder, "数据/明细.xlsx")), 8000), "a workbook inside a folder listed");
  const iconOf = (selector) => t.page.evaluate((selector) => {
    const row = document.querySelector(selector);
    const svg = row?.querySelector(".row-icon svg, .pg-icon svg");
    return row ? { format: row.dataset.format ?? null, grid: Boolean(svg?.querySelector("rect[width='18'][height='18']")), page: Boolean(svg?.querySelector("path[d^='M14 2v5']")) } : null;
  }, selector);
  const sheet = await iconOf(docRow(folder, "销售.xlsx"));
  const macro = await iconOf(docRow(folder, "宏.xlsm"));
  const csv = await iconOf(docRow(folder, "数据/预算.csv"));
  t.check(sheet?.format === "xlsx" && sheet.grid && !sheet.page, "销售.xlsx: format xlsx, the sheet's grid", JSON.stringify(sheet));
  t.check(macro?.format === "xlsx" && macro.grid, "宏.xlsm: the same format and icon", JSON.stringify(macro));
  t.check(csv?.format === "csv" && !csv.grid && csv.page, "the CSV beside it: its own icon, a page", JSON.stringify(csv));
  await t.page.mouse.move(700, 500);

  // The row's menu: no copy, no conversion, no presentation, no external editor (the user's 2026-12-17: the top bar's 更多操作 has it).
  await t.page.hover(docRow(folder, "销售.xlsx"));
  await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), docRow(folder, "销售.xlsx"));
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const rowMenu = await menuLabels(t);
  t.check(["创建副本", "转换为其他格式", "演示视图", "历史版本", "在外部编辑器中打开"].every((label) => !rowMenu.includes(label)) && rowMenu.includes("重命名") && rowMenu.includes("移到回收区"), "no 创建副本, 转换为, 演示视图 or 在外部编辑器中打开; 重命名 and 移到回收区 as any file's", JSON.stringify(rowMenu));
  await t.press("Escape");
  await t.sleep(200);

  // The folder's settings: Excel unticked, the workbooks leave; ticked, they are back with their ids.
  const ids = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, docRow(folder, "销售.xlsx"));
  await sideColumnMenu(t, folder.id, "文件夹设置…");
  await t.page.waitForSelector('.folder-settings-formats .folder-format[data-format="xlsx"]', { timeout: 8000 });
  const box = () => t.page.evaluate(() => document.querySelector('.folder-settings-formats .folder-format[data-format="xlsx"]').getAttribute("aria-checked"));
  t.check((await box()) === "true", "Excel ticked at first, its tip the extensions");
  t.check((await t.page.evaluate(() => document.querySelector('.folder-settings-formats .folder-format[data-format="xlsx"]').dataset.tip)) === ".xlsx、.xlsm", "its tip: .xlsx、.xlsm");
  await t.page.evaluate(() => document.querySelector('.folder-settings-formats .folder-format[data-format="xlsx"]').click());
  t.check(await waitFor(t, async () => !(await has(docRow(folder, "销售.xlsx"))) && !(await has(docRow(folder, "宏.xlsm"))), 8000), "Excel unticked: the workbooks' rows leave");
  t.check(await has(docRow(folder, "笔记.md")), "the others stay");
  await t.page.evaluate(() => document.querySelector('.folder-settings-formats .folder-format[data-format="xlsx"]').click());
  t.check(await waitFor(t, () => has(docRow(folder, "销售.xlsx")), 8000), "ticked again: the row back");
  t.check((await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, docRow(folder, "销售.xlsx"))) === ids, "with the same id");
  await t.press("Escape");
  await t.sleep(200);

  // A workbook opened: its top bar.
  await t.page.click(docRow(folder, "销售.xlsx"));
  // (Its 只读 right of its name where 已保存 is, as the session's badge: none at the right, the user's 2026-12-17 item 26.)
  t.check(await waitFor(t, () => has(".topbar .session-badge[data-readonly]") && has('.topbar [aria-label="操作"]'), 15000), "opened: the top bar has 只读 by its name and 更多操作");
  const bar = await t.page.evaluate(() => ({
    crumbs: [...document.querySelectorAll(".topbar .crumb .t")].map((node) => node.textContent),
    readonly: document.querySelector(".topbar .session-badge[data-readonly]")?.textContent ?? null,
    tip: document.querySelector(".topbar .session-badge[data-readonly]")?.getAttribute("data-tip") ?? null,
    right: Boolean(document.querySelector(".topbar .tb-readonly")),
    star: Boolean(document.querySelector('.topbar [aria-label="收藏"]')),
  }));
  t.check(!bar.right, "no 只读 at the top bar's right", JSON.stringify(bar));
  t.check(bar.crumbs.length === 2 && bar.crumbs[1].startsWith("销售"), "the crumbs: the folder, then the workbook", JSON.stringify(bar.crumbs));
  t.check(bar.readonly === "只读" && bar.tip?.includes("只能看") && bar.tip.includes("Excel 或 WPS"), "只读, its tip saying to open it in Excel or WPS to change it", JSON.stringify(bar));
  t.check(bar.star, "the star of a document");
  // Its 更多操作 once the page has told its facts.
  t.check(await waitFor(t, async () => {
    await t.page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    const has = await t.page.evaluate(() => Boolean(document.querySelector(".menu .tb-data-facts")));
    if (!has) { await t.press("Escape"); await t.sleep(300); }
    return has;
  }, 15000), "更多操作 opened: the page's facts at its foot");
  const top = await menuLabels(t);
  t.check(JSON.stringify(top.slice(0, 5)) === JSON.stringify(["复制内容", "复制路径", "—", "在文件夹中显示", "在外部编辑器中打开"]), "更多操作: copy path, then reveal and external editor", JSON.stringify(top));
  t.check(["历史版本", "转换为", "导出", "字体与布局", "切换为源码视图"].every((label) => !top.includes(label)), "no 历史版本, 转换为, 导出, 字体与布局 or 切换为源码视图", JSON.stringify(top));
  const facts = await t.page.evaluate(() => document.querySelector(".menu .tb-data-facts")?.textContent ?? "");
  t.check(/Excel/.test(facts) && /\d+ 个工作表/.test(facts), "the foot: Excel and its sheets' count", facts);
  await shot("sheets-topbar-menu");
  await t.press("Escape");
  await t.sleep(200);
  await t.page.evaluate(() => document.activeElement?.blur()); // the menu's Esc gave the row the keyboard ring back
  await t.page.mouse.move(700, 500);
  await shot("sheets-sidebar");

  // 全部文件: an old Excel file listed with the workbook's icon, opened into its information page.
  await sideColumnMenu(t, folder.id, "显示全部文件", true);
  t.check(await waitFor(t, () => has(`${section} .row.entry-file[data-path="old.xls"]`), 10000), "全部文件: the .xls's row listed");
  const old = await t.page.evaluate((selector) => { const svg = document.querySelector(`${selector} .row[data-path="old.xls"] .pg-icon svg`); return { grid: Boolean(svg?.querySelector("rect[width='18'][height='18']")) }; }, section);
  t.check(old.grid, "its icon the workbook's");
  for (const [name, said] of [["old.xls", "旧版 Excel 文件（.xls）"], ["bin.xlsb", "二进制工作簿（.xlsb）"], ["tpl.xlt", "旧版 Excel 文件（.xlt）"]]) {
    await t.page.click(`${section} .row[data-path="${name}"]`);
    t.check(await waitFor(t, () => has(`.file-info[data-file="${name}"] .file-info-said`), 10000), `${name}: the information page`);
    const page = await t.page.evaluate(() => ({
      said: document.querySelector(".file-info-said")?.textContent ?? "",
      icon: Boolean(document.querySelector(".file-info-icon svg rect[width='18'][height='18']")),
      name: document.querySelector(".file-info-name")?.textContent ?? "",
      buttons: [...document.querySelectorAll(".file-info-actions button")].map((node) => node.textContent),
      editor: Boolean(document.querySelector(".cm-content, .tv-text, .text-view")),
    }));
    t.check(page.said.includes(said) && page.said.includes("Gallery 只能显示 .xlsx") && page.said.includes("另存为 .xlsx"), `${name}: it says what it is and how to see it here`, JSON.stringify(page.said));
    t.check(page.icon && page.name === name && JSON.stringify(page.buttons) === JSON.stringify(["复制路径", "在文件夹中显示"]) && !page.editor, `${name}: the workbook's icon, its name, 复制路径 and 在文件夹中显示 alone, no text page`, JSON.stringify(page));
    if (name === "old.xls") await shot("sheets-info");
  }
  // Still no document's row (a file's row, as any file of no format): nothing was registered by being looked at.
  const rows = await t.page.evaluate((section) => ["old.xls", "bin.xlsb", "tpl.xlt"].map((name) => document.querySelector(`${section} .row[data-path="${name}"]`)?.className ?? null), section);
  t.check(rows.every((each) => each?.includes("entry-file") && !each.includes("folder-doc")), "none of them registered as a document", JSON.stringify(rows));
  const after = await Promise.all(["old.xls", "bin.xlsb", "tpl.xlt"].map((name) => fs.readFile(path.join(root, name))));
  t.check(after.every((bytes, index) => bytes.equals(before[index])), "no byte of them written");
  t.check(t.takeErrors().filter((text) => !/Failed to load resource: the server responded with a status of 4\d\d/.test(text)).length === 0, "no page error");
}

// A copy's path: its folder made, its name returned.
async function prepared(root, relative) {
  const file = path.join(root, ...relative.split("/"));
  await fs.mkdir(path.dirname(file), { recursive: true });
  return file;
}
