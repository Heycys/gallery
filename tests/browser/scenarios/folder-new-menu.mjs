import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { jsonView, jsonViews } from "./source-view.mjs";

// MF-17 of the multi-format work (D18, D21; docs/folders.md "New documents"), in the real browser. The
// kinds in 新建其他… › and the top buttons; the ＋'s own menu (its first row in focus, Esc, the ··· menus without 新建) is
// folderNewKinds's (folder-2b.mjs).
// folderNewOther: 表格（CSV）, JSONL, 文本（TXT）, JSON (MF-7) and YAML (MF-8) made from the column's ＋ (its 新建其他… ›): the file
//   named 未命名.<its extension> (" 2" when taken), what it holds at first (a CSV's header of 列 1 to 列 4 and three lines of empty
//   cells, the user's of 2026-12-17; a JSONL three records of those keys holding "", the review of 2026-12-17; a text file and a YAML empty), its page opened, its sidebar row in its rename box (the whole name in it, the stem selected) at once: a
//   name typed renames the file once (never a second .csv after the typed one), Esc leaves it as it is; a CSV's table opens with
//   four columns over three empty rows and 新建一行 under them; a JSON (MF-7) holds {} and a line break, renamed by its box, its tree (加一个键,
//   its value typed next) and its text both written; a YAML's text page in an editor that edits; a LaTeX file (未命名.tex) holding the
//   simplest document's skeleton, its page the text surface that edits, a .bib refused as its name.
// (Excel 工作簿, the bytes of a workbook: folder-sheet-new.mjs.)
// folderNewTop: the sidebar's 新建文档 and the same button of the empty page (the document kinds and 添加文件夹…),
//   Enter making the first, in the folder of the document that is open; a folder that hides a kind (its settings) refuses it.
// GALLERY_MF17_SHOTS=<folder> takes the pictures of the change.

const SHOTS = process.env.GALLERY_MF17_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(400);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-light.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(500);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-dark.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
};

const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const exists = (file) => fs.stat(file).then(() => true, () => false);
const tree = (t, folder, dir = "") => t.page.evaluate(async ({ folder, dir }) => (await (await fetch(`/~${folder}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json()), { folder, dir });
const post = (t, folder, route, body) => t.page.evaluate(async ({ folder, route, body }) => {
  const { token } = await (await fetch("/__gallery/workspace/info")).json();
  const response = await fetch(`/~${folder}${route}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}, { folder, route, body });
const menuLabels = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .mi-label")].map((node) => node.textContent));
const clickMenu = (t, label) => t.page.evaluate((label) => {
  const item = [...document.querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label);
  item?.click();
  return Boolean(item);
}, label);
const renameBox = (t) => t.page.evaluate(() => {
  const input = document.querySelector(".row-rename");
  return input ? { value: input.value, from: input.selectionStart, to: input.selectionEnd, focused: document.activeElement === input, row: input.closest(".row")?.getAttribute("data-path") ?? null } : null;
});

export async function folderNewOther(t, context) {
  const { waitFor } = context;
  const root = path.join(t.root, "new-other");
  await write(path.join(root, "a.md"), "# A\n");
  await write(path.join(root, "未命名.txt"), "already here\n");
  const folder = { root, id: null };
  await context.openHome(t);
  t.check((await addByCommand(t, context.workbenchPost, folder)).status === 200, "a folder");
  const head = `.sec-head[data-folder="${folder.id}"]`;
  await t.page.waitForSelector(head, { timeout: 10000 });
  const plus = `${head} .row-act[aria-label="在这个文件夹里新建文档"]`;
  const row = (relative) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${relative}"]`;
  const names = async () => (await tree(t, folder.id)).documents.map((each) => each.path).sort();
  // Opens the ＋'s 新建其他… › and clicks one of its kinds (the page of a document made before may take the focus a moment after it
  // opens and close a menu opened too early: tried until the file is there).
  const make = async (label, relative) => {
    await waitFor(t, async () => {
      if ((await names()).includes(relative)) return true;
      await t.page.evaluate((selector) => document.querySelector(selector).click(), plus);
      await t.page.waitForSelector(".menu-item", { timeout: 5000 });
      await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "新建其他…").click());
      await t.page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 });
      await t.page.evaluate((label) => [...document.querySelectorAll(".menu-sub .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label).click(), label);
      return waitFor(t, async () => (await names()).includes(relative), 6000);
    }, 25000);
  };

  // 表格（CSV）: its header and three lines of empty cells, its rename box on the row.
  await make("表格（CSV）", "未命名.csv");
  const csv = (await tree(t, folder.id)).documents.find((each) => each.path === "未命名.csv");
  t.check(csv?.format === "csv", "a CSV made", JSON.stringify(csv));
  t.check((await fs.readFile(path.join(root, "未命名.csv"), "utf8")) === "列 1,列 2,列 3,列 4\n,,,\n,,,\n,,,\n", "its header of four columns and three lines of empty cells");
  t.check(await waitFor(t, async () => (await renameBox(t))?.row === "未命名.csv", 10000), "its sidebar row is in its rename box", JSON.stringify(await renameBox(t)));
  const box = await renameBox(t);
  t.check(box?.value === "未命名.csv" && box.from === 0 && box.to === 3 && box.focused, "the whole name in the box, the stem selected, the box in focus", JSON.stringify(box));
  // Its page opened beside it, the table of four columns over three rows and 新建一行 under them (the box stays: the page did not take the focus).
  let frame = null;
  await waitFor(t, async () => {
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/generated/${csv.id}.html`) || each.isDetached()) continue;
      if (await each.evaluate(() => Boolean(document.querySelector(".dv-new")) && Boolean(document.querySelector(".dv-th"))).catch(() => false)) frame = each;
    }
    return Boolean(frame);
  }, 15000);
  t.check(Boolean(frame), "its table opened: 新建一行 and a header cell");
  if (frame) {
    const header = await frame.evaluate(() => [...document.querySelectorAll(".dv-th .dv-th-name")].map((node) => node.textContent));
    t.check(JSON.stringify(header) === JSON.stringify(["列 1", "列 2", "列 3", "列 4"]), "its columns are 列 1 to 列 4", JSON.stringify(header));
    t.check(await frame.evaluate(() => Boolean(document.querySelector(".dv-th-add"))), "a button to add a column");
  }
  t.check((await renameBox(t))?.row === "未命名.csv", "the page opening left the rename box where it was", JSON.stringify(await renameBox(t)));
  await shot(t, "new-csv-renaming");
  await t.page.keyboard.type("客户");
  await t.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(root, "客户.csv")), 8000), "typed over the stem: the file is 客户.csv, not 客户.csv.csv");
  t.check(!(await exists(path.join(root, "未命名.csv"))) && !(await exists(path.join(root, "客户.csv.csv"))), "no 未命名.csv left, no .csv.csv");
  const crumb = () => t.page.evaluate(() => document.querySelector(".topbar .crumb[data-current] .t")?.textContent);
  t.check(await waitFor(t, async () => (await crumb()) === "客户.csv", 4000), "the top bar has its new name", await crumb());
  t.check((await fs.readFile(path.join(root, "客户.csv"), "utf8")) === "列 1,列 2,列 3,列 4\n,,,\n,,,\n,,,\n", "the CSV as it was");
  // A new row, written after the three empty ones and typed into.
  if (frame) {
    await frame.evaluate(() => document.querySelector(".dv-new").click());
    t.check(await waitFor(t, async () => (await fs.readFile(path.join(root, "客户.csv"), "utf8")).split("\n").length > 5, 6000), "新建一行 added a line to the file", JSON.stringify(await fs.readFile(path.join(root, "客户.csv"), "utf8")));
    await t.page.keyboard.type("张三");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await fs.readFile(path.join(root, "客户.csv"), "utf8")).startsWith("列 1,列 2,列 3,列 4\n,,,\n,,,\n,,,\n张三"), 6000), "typed into it", JSON.stringify(await fs.readFile(path.join(root, "客户.csv"), "utf8")));
  }

  // JSONL: three records of 列 1 to 列 4 holding "" (as a new CSV's table: the review of 2026-12-17), opened on 表格; Esc in its
  // rename box leaves the name.
  await make("JSONL", "未命名.jsonl");
  t.check((await fs.readFile(path.join(root, "未命名.jsonl"), "utf8")) === '{"列 1":"","列 2":"","列 3":"","列 4":""}\n'.repeat(3), "a JSONL made, three records of four keys holding \"\"");
  t.check((await tree(t, folder.id)).documents.find((each) => each.path === "未命名.jsonl")?.format === "jsonl", "of format jsonl");
  t.check(await waitFor(t, async () => (await renameBox(t))?.row === "未命名.jsonl", 10000), "its row in its rename box too", JSON.stringify(await renameBox(t)));
  const jsonlBox = await renameBox(t);
  t.check(jsonlBox?.from === 0 && jsonlBox.to === 3, "the stem selected (未命名 before .jsonl)", JSON.stringify(jsonlBox));
  await t.press("Escape");
  t.check(await t.page.evaluate(() => document.querySelector(".row-rename") === null), "Esc ends the rename box");
  t.check(await exists(path.join(root, "未命名.jsonl")), "the file keeps its name");

  // 文本（TXT）: its name taken (a 未命名.txt there): " 2"; empty.
  await make("文本（TXT）", "未命名 2.txt");
  t.check((await fs.readFile(path.join(root, "未命名 2.txt"), "utf8")) === "", "a text file made, empty");
  t.check((await fs.readFile(path.join(root, "未命名.txt"), "utf8")) === "already here\n", "the file of that name untouched");
  t.check((await tree(t, folder.id)).documents.find((each) => each.path === "未命名 2.txt")?.format === "text", "of format text");
  t.check(await waitFor(t, async () => (await renameBox(t))?.row === "未命名 2.txt", 10000), "its row in its rename box", JSON.stringify(await renameBox(t)));
  await t.page.keyboard.type("笔记.txt");
  await t.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(root, "笔记.txt")), 8000), "a name typed with the extension: 笔记.txt, not 笔记.txt.txt");
  t.check(!(await exists(path.join(root, "笔记.txt.txt"))), "no .txt.txt");
  // JSON (MF-7): {} and a line break; its rename box; its tree and its text both edit.
  await make("JSON", "未命名.json");
  t.check((await fs.readFile(path.join(root, "未命名.json"), "utf8")) === "{}\n", "a JSON made: {} and a line break", JSON.stringify(await fs.readFile(path.join(root, "未命名.json"), "utf8")));
  const json = (await tree(t, folder.id)).documents.find((each) => each.path === "未命名.json");
  t.check(json?.format === "json", "of format json", JSON.stringify(json));
  t.check(await waitFor(t, async () => (await renameBox(t))?.row === "未命名.json", 10000), "its row in its rename box", JSON.stringify(await renameBox(t)));
  const jsonBox = await renameBox(t);
  t.check(jsonBox?.value === "未命名.json" && jsonBox.from === 0 && jsonBox.to === 3 && jsonBox.focused, "the stem selected (未命名 before .json)", JSON.stringify(jsonBox));
  await shot(t, "new-json-renaming");
  await t.page.keyboard.type("数据");
  await t.press("Enter");
  const data = path.join(root, "数据.json");
  t.check(await waitFor(t, () => exists(data), 8000), "renamed: 数据.json");
  t.check(!(await exists(path.join(root, "未命名.json"))) && !(await exists(path.join(root, "数据.json.json"))), "no 未命名.json left, no .json.json");
  // Its page: the tree of an empty object, 加一个键 under it, 树 and 文本, no 只读.
  const jsonPage = async (ready) => {
    let found = null;
    await waitFor(t, async () => {
      found = null;
      for (const each of t.page.frames()) {
        if (!each.url().includes(`/generated/${json?.id}.html`) || each.isDetached()) continue;
        if (await each.evaluate((ready) => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(ready)), ready).catch(() => false)) found = each;
      }
      return Boolean(found);
    }, 15000);
    return found;
  };
  const views = () => jsonViews(t); // 树 and 文本: no buttons since 2026-12-16 (./source-view.mjs)
  let jsonFrame = await jsonPage("[data-jv-tree] [data-act='add']");
  t.check(Boolean(jsonFrame), "its page: the tree, 加一个键");
  t.check(await waitFor(t, async () => JSON.stringify(await views()) === JSON.stringify([["tree", "true"], ["text", "false"]]), 6000), "树 shown (no 树 or 文本 button: the text is the source view)", JSON.stringify(await views()));
  t.check(!(await t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.textContent ?? "")), "no 只读");
  const parsed = async () => { try { return JSON.parse(await fs.readFile(data, "utf8")); } catch { return undefined; } };
  if (jsonFrame) {
    // The tree: 加一个键, its value typed next.
    await (await jsonFrame.$("[data-jv-tree] [data-act='add']")).click();
    await t.sleep(100);
    await t.page.keyboard.type("名称");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => JSON.stringify(await parsed()) === JSON.stringify({ 名称: null }), 8000), "加一个键: written", JSON.stringify(await fs.readFile(data, "utf8")));
    await t.sleep(150);
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("a");
    await t.page.keyboard.up("Control");
    await t.page.keyboard.type("1");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => JSON.stringify(await parsed()) === JSON.stringify({ 名称: 1 }), 8000), "its value typed next: written", JSON.stringify(await fs.readFile(data, "utf8")));
    // The text: a space typed before it, written.
    const before = await fs.readFile(data, "utf8");
    await jsonView(t, "text");
    t.check(await waitFor(t, async () => JSON.stringify(await views()) === JSON.stringify([["tree", "false"], ["text", "true"]]), 6000), "文本 on (更多 › 切换为源码视图)", JSON.stringify(await views()));
    jsonFrame = await jsonPage(".cm-content[aria-readonly='false'], .cm-content:not([aria-readonly])");
    t.check(Boolean(jsonFrame), "its text editable");
    if (jsonFrame) {
      await (await jsonFrame.$(".cm-content")).click();
      await t.page.keyboard.down("Control");
      await t.page.keyboard.press("Home");
      await t.page.keyboard.up("Control");
      await t.page.keyboard.type(" ");
      t.check(await waitFor(t, async () => (await fs.readFile(data, "utf8")) === ` ${before}`, 8000), "typed in its text: written", JSON.stringify(await fs.readFile(data, "utf8")));
    }
  }


  // YAML (MF-8): an empty 未命名.yaml, its row in its rename box, its page the text surface that edits; a name typed: 配置.yaml.
  await make("YAML", "未命名.yaml");
  t.check((await fs.readFile(path.join(root, "未命名.yaml"), "utf8")) === "", "a YAML made, empty");
  const yaml = (await tree(t, folder.id)).documents.find((each) => each.path === "未命名.yaml");
  t.check(yaml?.format === "yaml", "of format yaml", JSON.stringify(yaml));
  t.check(await waitFor(t, async () => (await renameBox(t))?.row === "未命名.yaml", 10000), "its row in its rename box", JSON.stringify(await renameBox(t)));
  const yamlBox = await renameBox(t);
  t.check(yamlBox?.value === "未命名.yaml" && yamlBox.from === 0 && yamlBox.to === 3, "the stem selected (未命名 before .yaml)", JSON.stringify(yamlBox));
  let yamlFrame = null;
  await waitFor(t, async () => {
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/generated/${yaml?.id}.html`) || each.isDetached()) continue;
      if (await each.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector("[data-tv-editor] .cm-content"))).catch(() => false)) yamlFrame = each;
    }
    return Boolean(yamlFrame);
  }, 15000);
  t.check(Boolean(yamlFrame) && (await yamlFrame.evaluate(() => document.querySelector(".cm-content").getAttribute("aria-readonly"))) !== "true", "its page opened: the text surface, editable");
  t.check((await renameBox(t))?.row === "未命名.yaml", "the page opening left the rename box where it was", JSON.stringify(await renameBox(t)));
  await t.page.keyboard.type("配置");
  await t.press("Enter");
  t.check(await waitFor(t, () => exists(path.join(root, "配置.yaml")), 8000), "typed over the stem: 配置.yaml");
  t.check(!(await exists(path.join(root, "未命名.yaml"))) && !(await exists(path.join(root, "配置.yaml.yaml"))), "no 未命名.yaml left, no .yaml.yaml");
  // LaTeX (latex-files): 未命名.tex holding the simplest document's skeleton, of format latex, its row in its rename box, its page the text
  // surface that edits, colored as TeX.
  await make("LaTeX", "未命名.tex");
  t.check((await fs.readFile(path.join(root, "未命名.tex"), "utf8")) === "\\documentclass{article}\n\n\\begin{document}\n\n\\end{document}\n", "a LaTeX file made: the skeleton", JSON.stringify(await fs.readFile(path.join(root, "未命名.tex"), "utf8")));
  const tex = (await tree(t, folder.id)).documents.find((each) => each.path === "未命名.tex");
  t.check(tex?.format === "latex", "of format latex", JSON.stringify(tex));
  t.check(await waitFor(t, async () => (await renameBox(t))?.row === "未命名.tex", 10000), "its row in its rename box", JSON.stringify(await renameBox(t)));
  t.check((await renameBox(t))?.from === 0 && (await renameBox(t))?.to === 3, "the stem selected", JSON.stringify(await renameBox(t)));
  let texFrame = null;
  await waitFor(t, async () => {
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/generated/${tex?.id}.html`) || each.isDetached()) continue;
      if (await each.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && document.querySelectorAll("[data-tv-editor] .cm-content .cm-line span[class]").length > 0).catch(() => false)) texFrame = each;
    }
    return Boolean(texFrame);
  }, 15000);
  t.check(Boolean(texFrame) && (await texFrame.evaluate(() => document.querySelector(".cm-content").getAttribute("aria-readonly"))) !== "true", "its page opened: the text surface, editable, its words colored");
  await t.press("Escape");
  // Nothing of .log, a plain page in the route.
  for (const [format, name] of [["web-html", null], ["log", null], ["text", "x.log"], ["text", "x.md"], ["csv", "x.tsv"], ["jsonl", "x.ndjson"], ["json", "x.jsonl"], ["jsonl", "x.json"], ["yaml", "x.json"], ["json", "x.yaml"], ["latex", "x.bib"], ["text", "x.tex"]]) {
    const refused = await post(t, folder.id, "/__gallery/folder/new", { dir: "", format, ...(name ? { name } : {}) });
    t.check(refused.status === 400 && !refused.body.ok, `${format}${name ? ` named ${name}` : ""}: refused`, JSON.stringify(refused));
  }
  t.check(!(await exists(path.join(root, "x.log"))) && !(await exists(path.join(root, "x.tsv"))), "nothing written by the refusals");
  const named = await post(t, folder.id, "/__gallery/folder/new", { dir: "", format: "csv", name: "表.csv" });
  t.check(named.status === 200 && named.body.doc.path === "表.csv" && (await fs.readFile(path.join(root, "表.csv"), "utf8")) === "列 1,列 2,列 3,列 4\n,,,\n,,,\n,,,\n", "named by a command: its file, the starter", JSON.stringify(named));
  // A folder that hides a kind (A3, Q7): made all the same, its facts saying the column does not list it (unlisted "hidden"),
  // never in the tree (before A3: 400 hidden, nothing made).
  const hidden = await post(t, folder.id, "/__gallery/folder/settings", { hidden: ["csv"] });
  t.check(hidden.status === 200, "csv hidden in the folder's settings", JSON.stringify(hidden));
  const madeHidden = await post(t, folder.id, "/__gallery/folder/new", { dir: "", format: "csv" });
  t.check(madeHidden.status === 200 && madeHidden.body.doc.unlisted === "hidden" && (await exists(path.join(root, madeHidden.body.doc.path))), "a hidden kind: made, unlisted hidden", JSON.stringify(madeHidden));
}

export async function folderNewTop(t, context) {
  const { waitFor } = context;
  const root = path.join(t.root, "new-top");
  await write(path.join(root, "项目", "计划.md"), "# 计划\n");
  const folder = { root, id: null };
  await context.openHome(t);
  t.check((await addByCommand(t, context.workbenchPost, folder)).status === 200, "a folder");
  await t.page.waitForSelector(`.section[data-folder="${folder.id}"] .row.folder-dir[data-path="项目"]`, { timeout: 10000 });
  await t.page.evaluate((selector) => document.querySelector(selector).click(), `.section[data-folder="${folder.id}"] .row.folder-dir[data-path="项目"]`);
  const doc = `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="项目/计划.md"]`;
  await t.page.waitForSelector(doc, { timeout: 10000 });
  await t.page.evaluate((selector) => document.querySelector(selector).click(), doc);
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".row.selected"))), 10000);
  // The sidebar's 新建文档: document kinds, then 添加文件夹… (a folder to register).
  const names = async () => (await tree(t, folder.id, "项目")).documents.map((each) => each.path).sort();
  await t.page.click(".sb-new");
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const labels = await menuLabels(t);
  t.check(JSON.stringify(labels) === JSON.stringify(["新建 Gallery 文档", "新建 Markdown", "新建其他…", "添加文件夹…"]), "the top button's menu: document kinds and 添加文件夹…", JSON.stringify(labels));
  const active = await t.page.evaluate(() => [...document.querySelectorAll(".menu > .menu-item.active .mi-label")].map((node) => node.textContent));
  t.check(JSON.stringify(active) === JSON.stringify(["新建 Gallery 文档"]), "its first row in focus", JSON.stringify(active));
  await shot(t, "new-top-menu");
  await t.press("Escape");
  await t.sleep(300);
  t.check(await t.page.evaluate(() => document.querySelector(".menu") === null), "Esc closes it");
  t.check(JSON.stringify(await names()) === JSON.stringify(["项目/计划.md"]), "nothing made by Esc");
  // End jumps over the separator. Opening the existing card must never pick a folder or create a file on its own.
  await t.page.click(".sb-new");
  await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
  await t.press("End");
  await t.press("Enter");
  await t.page.waitForSelector(".folder-form-one .folder-path input", { timeout: 5000 });
  t.check(await t.page.evaluate(() => document.querySelector(".folder-form-one .folder-pick")?.getAttribute("aria-label") === "选择文件夹"
    && document.querySelector(".folder-form-one .folder-confirm")?.disabled), "添加文件夹… opens the same empty path card as the column menu");
  await t.press("Escape");
  await t.page.waitForSelector(".folder-form-one", { hidden: true, timeout: 5000 });
  t.check(JSON.stringify(await names()) === JSON.stringify(["项目/计划.md"]), "closing the card made nothing");
  // Enter: a Gallery document beside the open one (in 项目).
  await t.page.click(".sb-new");
  await t.page.waitForSelector(".menu-item.active", { timeout: 5000 });
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await names()).includes("项目/未命名.html"), 10000), "Enter made a Gallery document beside the open document", JSON.stringify(await names()));
  // 新建其他… › from it: a text file beside the open document, its row in its rename box.
  await waitFor(t, async () => {
    if ((await names()).includes("项目/未命名.txt")) return true;
    await t.page.click(".sb-new");
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "新建其他…").click());
    await t.page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 });
    await shot(t, "new-top-sub");
    await t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "文本（TXT）").click());
    return waitFor(t, async () => (await names()).includes("项目/未命名.txt"), 6000);
  }, 25000);
  t.check(await waitFor(t, async () => (await renameBox(t))?.row === "项目/未命名.txt", 10000), "its row in its rename box", JSON.stringify(await renameBox(t)));
  await t.press("Escape");
  // The empty page's own button is this one (FolderForm.tsx newOrAddFolder): none of the sidebar's, the page's, opens a menu of 新建文件夹 or 导入 either.
  t.check(!(await t.page.evaluate(() => document.querySelector(".menu") !== null)), "no menu left open");
}
