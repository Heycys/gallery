import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A Markdown file's disclosures (0.5.2, notes 6.5; docs/folders.md "The page" *A disclosure*, docs/editor.md "Profiles"): GitHub's
// `<details><summary>…</summary>`, a blank line, Markdown blocks, a blank line, `</details>`, an editable 折叠列表 of the page.
// folderDetails  a plain folder's note of two (one closed holding a table and a titled code block, its summary on the line under
//                <details>; one `open`): drawn as disclosures, no read-only block; the closed one opened by its arrow and the
//                open one closed (folding hides the inside alone: its title and the blocks around it stay) asks for no commit,
//                leaves the .md's bytes, its modified time and its history as they were, and is as the reader left it once the
//                page is opened again; a cell of the table typed is that cell alone; the `open` one's title typed while the reader
//                has it closed is its summary's words, `open` kept; "/" 折叠列表 at the end, its title and a paragraph typed:
//                <details><summary>…</summary>, the paragraph, </details> (written closed, as the editor writes a new one). Then
//                undo and redo: a title's character typed, and the `open` one deleted whole by its handle's menu, each back
//                byte for byte and gone again (Chinese typed: a Latin letter after Chinese takes autoSpace's space).

const NOTE = [
  "# 折叠",
  "",
  "前文。",
  "",
  "<details>",
  "<summary>评测明细</summary>",
  "",
  "| 模型 | 分数 |",
  "| --- | --- |",
  "| 模型甲 | 91 |",
  "",
  '```python title="demo.py"',
  'print("hello")',
  "```",
  "",
  "</details>",
  "",
  "<details open><summary>展开的</summary>",
  "",
  "里面的字。",
  "",
  "</details>",
  "",
  "结论。",
  "",
].join("\n");

export async function folderDetails(t, { openHome, workbenchPost, waitFor, openBlockMenu }) {
  const { page } = t;
  const root = path.join(t.root, "details");
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, "note.md");
  await fs.writeFile(file, NOTE);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const doc = await page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "note.md")?.id ?? null, folder.id);
  const address = `${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`;
  await page.goto(address, { waitUntil: "load" });
  await t.ready();
  const read = () => fs.readFile(file, "utf8");
  const written = async (expected, label) => {
    await waitFor(t, async () => (await read()) === expected, 10000);
    const now = await read();
    t.check(now === expected, label, JSON.stringify(now));
  };
  const versions = () => page.evaluate(async ({ folder, slug }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/edit/history`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, action: "versions", all: true }) });
    return (await response.json()).versions?.length ?? -1;
  }, { folder: folder.id, slug: doc });
  // Each disclosure of the page: its title, open or not, its content shown, what it holds; and whether the blocks around them show.
  const shown = () => page.evaluate(() => {
    const visible = (node) => Boolean(node) && node.checkVisibility() && node.getBoundingClientRect().height > 0;
    const paragraph = (words) => [...document.querySelectorAll("main p")].find((node) => node.textContent === words);
    return {
      raw: document.querySelectorAll("main .doc-md-raw").length,
      around: [visible(paragraph("前文。")), visible(paragraph("结论。"))],
      details: [...document.querySelectorAll("main details.doc-details")].map((node) => ({
        title: node.querySelector(":scope > summary .doc-details-summary-label")?.textContent ?? null,
        open: node.open,
        titleShown: visible(node.querySelector(":scope > summary")),
        content: visible(node.querySelector(":scope > .doc-details-content")),
        table: Boolean(node.querySelector(".doc-details-content table")),
        code: node.querySelector(".doc-details-content .doc-code > .doc-code-title")?.textContent ?? null,
      })),
    };
  });
  // A click on the arrow of the disclosure whose title is `title` (the summary's first column, outside the title's words).
  const arrow = async (title) => {
    const at = await page.evaluate((title) => {
      const node = [...document.querySelectorAll("main details.doc-details")].find((each) => each.querySelector(".doc-details-summary-label")?.textContent === title);
      const summary = node.querySelector(":scope > summary");
      summary.scrollIntoView({ block: "center" });
      const rect = summary.getBoundingClientRect();
      return { x: rect.left + 6, y: rect.top + rect.height / 2 };
    }, title);
    await page.mouse.move(at.x, at.y, { steps: 2 });
    await t.sleep(120);
    await page.mouse.click(at.x, at.y);
    await t.sleep(300);
  };

  let now = await shown();
  t.check(now.raw === 0 && now.details.length === 2, "two disclosures, no read-only block", JSON.stringify(now));
  const [closed, opened] = now.details;
  t.check(closed?.title === "评测明细" && !closed.open && !closed.content && closed.titleShown && closed.table && closed.code === "demo.py", "the first: closed as its file says, its title shown, its table and its code titled demo.py in it", JSON.stringify(closed));
  t.check(opened?.title === "展开的" && opened.open && opened.content, "the second: open as its file says (`<details open>`)", JSON.stringify(opened));

  // Opened and closed by the reader: the reader's (view-state), no commit, the .md as it was.
  await t.sleep(1200);
  const before = { file: await read(), time: (await fs.stat(file)).mtimeMs, versions: await versions() };
  const commits = [];
  const listen = (request) => { if (/\/__gallery\/(edit\/commit|folder\/text-edit)/.test(request.url())) commits.push(request.url()); };
  page.on("request", listen);
  await arrow("评测明细");
  await arrow("展开的");
  now = await shown();
  t.check(now.details[0].open && now.details[0].content && !now.details[1].open && !now.details[1].content && now.details[1].titleShown && now.around.every(Boolean),
    "the first opened, the second closed: its title and the blocks around it still shown, its inside alone hidden", JSON.stringify(now));
  await t.sleep(1500);
  const after = { file: await read(), time: (await fs.stat(file)).mtimeMs, versions: await versions() };
  t.check(commits.length === 0 && after.file === before.file && after.time === before.time && after.versions === before.versions && before.versions >= 0,
    "no commit asked; the .md's bytes, its modified time and its history as they were", JSON.stringify({ commits, before: { ...before, file: before.file.length }, after: { ...after, file: after.file.length } }));
  page.off("request", listen);

  // Opened again: as the reader left it.
  await page.goto(address, { waitUntil: "load" });
  await t.ready();
  now = await shown();
  t.check(now.details[0]?.open && !now.details[1]?.open, "opened again: the first open, the second closed (the reader's)", JSON.stringify(now));

  // A cell of the table typed: that cell alone.
  await t.caret("模型甲", { after: "模型甲" });
  await t.type("乙");
  await t.settle();
  const celled = NOTE.replace("| 模型甲 | 91 |", "| 模型甲乙 | 91 |");
  await written(celled, "a cell typed: that cell alone, every other byte as it was");

  // The `open` one's title typed while the reader has it closed: its summary's words, `open` kept.
  await t.caret("展开的", { where: "end" });
  await t.type("列表");
  await t.settle();
  const titled = celled.replace("<details open><summary>展开的</summary>", "<details open><summary>展开的列表</summary>");
  await written(titled, "its title typed: the summary's words alone, `open` as the file had it");

  // "/" 折叠列表 after 结论。, its title and a paragraph typed.
  await t.caret("结论。", { where: "end" });
  await t.press("Enter");
  await t.type("/");
  await page.waitForSelector(".ge-pop-row", { visible: true, timeout: 5000 });
  const row = await page.evaluateHandle(() => [...document.querySelectorAll(".ge-pop-row")].find((node) => node.getClientRects().length > 0 && node.querySelector(".ge-pop-label")?.textContent === "折叠列表"));
  const box = await row.asElement()?.boundingBox();
  t.check(Boolean(box), "\"/\" offers 折叠列表 on a Markdown page");
  if (!box) return;
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await t.sleep(250);
  await t.type("新折叠");
  await t.press("Enter");
  await t.type("里面一段");
  await t.settle();
  await written(`${titled.replace(/\n$/, "")}\n\n<details><summary>新折叠</summary>\n\n里面一段\n\n</details>\n`, "\"/\" 折叠列表, its title and a paragraph: <details><summary>, the paragraph, </details>");
  now = await shown();
  t.check(now.details.length === 3 && now.details[2].title === "新折叠" && now.raw === 0, "three disclosures on the page", JSON.stringify(now));

  // Undone and redone (the review's, 2026-12-21): a title's characters, and a whole disclosure deleted by its handle's menu, each
  // back byte for byte (its two HTML blocks and the blocks between, `open` as its file had it).
  const made = await read();
  await t.caret("评测明细", { where: "end" });
  await t.type("表");
  await t.settle();
  const retitled = made.replace("<summary>评测明细</summary>", "<summary>评测明细表</summary>");
  await written(retitled, "a title typed: its summary's words");
  await t.combo("Control", "z");
  await t.settle();
  await written(made, "Ctrl+Z: the title as it was, every byte");
  await t.combo(["Control", "Shift"], "z");
  await t.settle();
  await written(retitled, "redone: the title typed again");
  await openBlockMenu(t, "main > details.doc-details:nth-of-type(2) > summary");
  await page.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.getClientRects().length > 0 && row.textContent.startsWith("删除")).click());
  await t.sleep(300);
  await t.settle();
  const gone = retitled.replace("<details open><summary>展开的列表</summary>\n\n里面的字。\n\n</details>\n\n", "");
  await written(gone, "the open one deleted whole: both its HTML blocks and what is between");
  await t.combo("Control", "z");
  await t.settle();
  await written(retitled, "Ctrl+Z: back, `open` and every byte as they were");
  await t.combo(["Control", "Shift"], "z");
  await t.settle();
  await written(gone, "redone: deleted again");
  t.check((await page.evaluate(() => document.querySelectorAll(".ge-conflict").length)) === 0, "no card");
}
