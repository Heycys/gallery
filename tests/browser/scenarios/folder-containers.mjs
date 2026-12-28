import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The containers between two lines of colons of a Markdown file (0.5.5; docs/folders.md "The page" *A container's spellings*): `::: tip 标题`,
// `:::note[标题]`, `::: details 标题 {open}`, `:::spoiler`, … each the callout or the fold it is.
// folderContainers  a plain folder's note of them beside the same blocks in Gallery's own spelling (`> [!NOTE]`, `> [!info] 标题`, `<details>`),
//                in a list, a quote, a fold and each other, with one never closed and one of a name nobody knows, and the same note in a
//                vault: drawn as those, the two that are none the words they are, not a byte changed by opening it and folding. A title typed,
//                cleared and typed again, one given to a callout that had none, a type changed (类型), 无类型 in Gallery's callout, a paragraph
//                more at the end, a table's cell, a fold's title, a line of three colons typed in one, a callout deleted whole by its menu
//                and one moved by its handle: each that place alone, in the file's own spelling, and Ctrl+Z each back byte for byte. The
//                closing line of one taken away by another program while the reader types in it, then put back: the words typed there
//                still. One copied into another note: in Gallery's own spelling, no colons. And those written by their indentation (`!!! note "标题"`,
//                `??? note`, `???+ note`: MkDocs's), in a plain folder and a vault: drawn as those, a fold of no title named by its type, one with
//                no body in under it words; a paragraph more, a list begun (its item empty a while), a line more of code and lines pasted into one all in
//                by its columns, a title typed, a fold turned into a quote, one emptied (written in Gallery's own spelling, its body gone), each undone byte for byte.

const SHOTS = process.env.GALLERY_CONTAINER_SHOTS ?? "";
async function shot(t, name, { fullPage = false } = {}) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  const size = t.page.viewport() ?? { width: 1280, height: 900 };
  if (fullPage) await t.page.setViewport({ ...size, deviceScaleFactor: 1.25 });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), fullPage });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  if (fullPage) await t.page.setViewport(size);
}

const NOTE = [
  "# 部署说明",
  "",
  "开头一段。",
  "::: warning 小心**这一步**",
  "先停服务，再换文件。",
  "",
  "| 步骤 | 用时 |",
  "| - | - |",
  "| 备份 | 5 分钟 |",
  ":::",
  "",
  ":::tip",
  "没有标题的提示。",
  ":::",
  "",
  ":::info[写在方括号里]{.wide}",
  "",
  "信息里的字。",
  "",
  ":::",
  "",
  "::: details 点开看配置 {open}",
  "```js",
  "const port = 8080;",
  "```",
  "::: danger 不要写错",
  "写错了起不来。",
  ":::",
  ":::",
  "",
  ":::spoiler 答案",
  "藏着的字。",
  ":::",
  "",
  "- 第一步",
  "  ::: note 列表里的",
  "  列表里的字。",
  "  :::",
  "- 第二步",
  "",
  "> 引用一句。",
  ">",
  "> ::: caution",
  "> 引用里的字。",
  "> :::",
  "",
  "::: code-group",
  "",
  "不认识的名字。",
  "",
  ":::",
  "",
  "::: tip 没有收尾",
  "",
  "结尾一段。",
  "",
].join("\n");

// Each beside the same block in Gallery's own spelling.
const BESIDE = [
  "# 两种写法", "",
  "> [!NOTE]", "> 写成 GitHub 的提示块。", "", "::: note", "写成 ::: 的。", ":::", "",
  "> [!warning] 有标题", "> 写成引用的。", "", "::: warning 有标题", "写成 ::: 的。", ":::", "",
  "> [!info] 有标题", "> 写成引用的。", "", "::: info 有标题", "写成 ::: 的。", ":::", "",
  "<details open><summary>折叠列表</summary>", "", "写成标签的。", "", "</details>", "", "::: details 折叠列表 {open}", "写成 ::: 的。", ":::", "",
  "::: info", "没有标题。", ":::", "", "::: tip 空的", ":::", "", "::: details", "没有标题的折叠。", ":::", "",
].join("\n");

// Written by their indentation.
const MARKS = [
  "# 上线步骤", "",
  '!!! warning "先备份"', "    停服务以前，把数据库备份一份。", "", "    ```sh", "    pg_dump shop > shop.sql", "    ```", "",
  '???+ note "回滚的办法"', "    把上一版的包换回去。", "", '    !!! danger "不要直接改表"', "        改表要单独排期。",
  "上线以后看半小时日志。", "",
  "??? tip", "    收着的，没有标题。", "",
  '!!! note "忘了缩进"', "这一行没有缩进。", "",
].join("\n");

export async function folderContainers(t, { openHome, workbenchPost, waitFor, openBlockMenu, pickInMenu, dragBlock }) {
  const { page } = t;
  const made = async (name, files, { vault = false } = {}) => {
    const root = path.join(await fs.mkdtemp(path.join(t.root, "containers-")), name);
    await fs.mkdir(root, { recursive: true });
    if (vault) {
      await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
      await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
    }
    for (const [relative, text] of Object.entries(files)) await fs.writeFile(path.join(root, relative), text);
    const folder = { root, id: null };
    await openHome(t);
    t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${name} registered`);
    const open = async (relative) => {
      const doc = await page.evaluate(async ({ id, relative }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === relative)?.id ?? null, { id: folder.id, relative });
      await page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
      await t.ready();
    };
    return { open, read: (relative) => fs.readFile(path.join(root, relative), "utf8"), write: (relative, text) => fs.writeFile(path.join(root, relative), text) };
  };
  const folder = await made("文档站", { "note.md": NOTE, "两种写法.md": BESIDE, "贴到.md": "贴在后面。\n", "上线.md": MARKS });
  const vault = await made("库", { "note.md": NOTE, "两种写法.md": BESIDE, "上线.md": MARKS }, { vault: true });
  const read = () => folder.read("note.md");
  const written = async (expected, label) => {
    await waitFor(t, async () => (await read()) === expected, 10000);
    const now = await read();
    t.check(now === expected, label, JSON.stringify(now));
  };
  const undo = async (label = "") => {
    await t.combo("Control", "z");
    await t.settle();
    if (label) await written(NOTE, `${label}: Ctrl+Z, every byte as it was`);
  };
  const cards = () => page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
  // Each callout and fold of the page in order: what it is, its title (null: no row for one), what stands around it.
  const boxes = () => page.evaluate(() => [...document.querySelectorAll("main :is(.doc-callout, blockquote[data-md-callout], details.doc-details)")].map((node) => {
    const style = getComputedStyle(node);
    return {
      type: node.localName === "details" ? "details" : node.dataset.callout ?? node.dataset.mdCallout,
      title: node.querySelector(":scope > summary .doc-details-summary-label, :scope > .doc-md-callout-title .doc-md-callout-label")?.textContent ?? null,
      open: node.localName === "details" ? node.open : null,
      line: style.borderLeftColor, width: style.borderLeftWidth, fill: style.backgroundColor, left: Math.round(node.getBoundingClientRect().left),
    };
  }));
  const said = (all) => JSON.stringify(all.map((each) => [each.type, each.title, ...(each.open === null ? [] : [each.open])]));

  // ---------- drawn ----------
  await folder.open("note.md");
  let all = await boxes();
  t.check(said(all) === JSON.stringify([["warning", "小心这一步"], ["tip", null], ["info", "写在方括号里"], ["details", "点开看配置", true], ["danger", "不要写错"], ["details", "答案", false], ["note", "列表里的"], ["caution", null]]), "each the callout or the fold it is, one in a fold, a list and a quote too", said(all));
  const words = await page.evaluate(() => document.querySelector("main").innerText);
  t.check(words.includes("::: code-group") && words.includes("::: tip 没有收尾") && words.includes("结尾一段。") && (words.match(/:::/g) ?? []).length === 3, "a name nobody knows and one never closed: the words they are, all after them there; no other colons on the page", words);
  t.check((await page.evaluate(() => document.querySelectorAll("main .doc-md-raw").length)) === 0, "no read-only block");
  await shot(t, "note-plain", { fullPage: true });
  await folder.open("两种写法.md");
  all = await boxes();
  t.check([0, 2, 4, 6].every((at) => ["type", "title", "open", "line", "width", "fill", "left"].every((key) => all[at][key] === all[at + 1][key])), "each drawn as the same block of Gallery's own spelling beside it", JSON.stringify(all));
  await shot(t, "beside-plain", { fullPage: true });
  await vault.open("两种写法.md");
  all = await boxes();
  t.check([0, 2, 4, 6].every((at) => ["type", "title", "open", "line", "width", "fill", "left"].every((key) => all[at][key] === all[at + 1][key])) && all[0].type === "note" && all[0].title === "", "in a vault: as Obsidian's callouts beside them", JSON.stringify(all));
  await shot(t, "beside-vault", { fullPage: true });
  await vault.open("note.md");
  await shot(t, "note-vault", { fullPage: true });
  t.check((await vault.read("note.md")) === NOTE && (await vault.read("两种写法.md")) === BESIDE && (await folder.read("两种写法.md")) === BESIDE, "opened: not a byte of a file changed");

  // ---------- its title ----------
  await folder.open("note.md");
  await t.caret("写在方括号里", { where: "end" });
  await t.type("的标题");
  await t.settle();
  await written(NOTE.replace("[写在方括号里]", "[写在方括号里的标题]"), "a title in brackets typed: in its brackets");
  await undo("a title");
  await t.caret("小心", { where: "end" });
  await page.keyboard.press("End");
  await t.combo("Shift", "Home");
  await page.keyboard.press("Backspace");
  await t.settle();
  await written(NOTE.replace("::: warning 小心**这一步**", "::: warning "), "a title cleared: the space that keeps its row");
  await shot(t, "title-cleared");
  await t.type("新标题");
  await t.settle();
  await written(NOTE.replace("小心**这一步**", "新标题"), "typed again");
  await undo();
  await undo("both");
  await t.caret("答案", { where: "end" });
  await t.type("在这里");
  await t.settle();
  await written(NOTE.replace(":::spoiler 答案", ":::spoiler 答案在这里"), "a fold's title typed while it is closed");
  await undo("a fold's title");

  // ---------- its type ----------
  await openBlockMenu(t, 'main > blockquote[data-md-callout="warning"] .doc-md-callout-title');
  await pickInMenu(t, "类型", "Danger");
  await t.settle();
  await written(NOTE.replace("::: warning", "::: danger"), "类型 › Danger: the word alone");
  await undo("a type");
  await openBlockMenu(t, "main > .doc-callout[data-callout=tip]", { dy: 14 });
  const types = await pickInMenu(t, "类型", "Important");
  await t.settle();
  await written(NOTE.replace(":::tip", ":::important"), "Gallery's callout, 类型 › Important", JSON.stringify(types));
  await undo("a callout's type");
  await openBlockMenu(t, "main > .doc-callout[data-callout=tip]", { dy: 14 });
  await pickInMenu(t, "类型", "无类型");
  await t.settle();
  await written(NOTE.replace(":::tip\n没有标题的提示。\n:::\n", "> [!callout]\n> 没有标题的提示。\n"), "无类型, which no such line can say: written as Gallery writes one");
  await undo("无类型");

  // ---------- its blocks ----------
  await t.caret("5 分钟", { where: "end" });
  await t.type("左右");
  await t.settle();
  await written(NOTE.replace("| 5 分钟 |", "| 5 分钟左右 |"), "a table's cell in one: that cell alone");
  await undo("a cell");
  await t.caret("没有标题的提示。", { where: "end" });
  await page.keyboard.press("Enter");
  await t.type("再来一段。");
  await t.settle();
  await written(NOTE.replace("没有标题的提示。\n", "没有标题的提示。\n\n再来一段。\n"), "a paragraph more in one: over its closing line, no blank line of its own");
  await shot(t, "paragraph-added");
  await undo();
  await undo("a paragraph more");
  // Three colons typed on a line of their own in one: the words they are; the blocks after stay out of it.
  await t.caret("先停服务，再换文件。", { where: "end" });
  await page.keyboard.press("Enter");
  await t.type(":::");
  await t.settle();
  await written(NOTE.replace("先停服务，再换文件。\n", "先停服务，再换文件。\n\n\\:::\n"), "three colons typed in one: a backslash before them");
  all = await boxes();
  t.check(all.length === 8 && all[0].title === "小心这一步", "it holds what it held", said(all));
  await undo();
  await undo("three colons typed");

  // ---------- the whole of it ----------
  const TABLED = NOTE.slice(NOTE.indexOf("::: warning"), NOTE.indexOf(":::tip"));
  const remove = () => page.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.getClientRects().length > 0 && row.textContent.startsWith("删除")).click());
  await openBlockMenu(t, 'main > blockquote[data-md-callout="info"] .doc-md-callout-title');
  await shot(t, "menu");
  await remove();
  await t.sleep(300);
  await t.settle();
  await written(NOTE.replace(":::info[写在方括号里]{.wide}\n\n信息里的字。\n\n:::\n\n", ""), "deleted by its menu: both its lines and what is in it");
  await undo("deleted");
  await dragBlock(t, "写在方括号里", "没有标题的提示。", "before");
  await t.settle();
  t.check((await read()).includes(":::info[写在方括号里]{.wide}\n\n信息里的字。\n\n:::\n"), "moved by its handle: its lines as they were", await read());
  await undo("moved");
  t.check((await cards()) === 0, "no card");

  // ---------- another program writes meanwhile ----------
  await folder.open("note.md"); // (one no undo of this page put back)
  const APART = NOTE.replace("信息里的字。\n\n:::\n", "信息里的字。\n");
  await t.caret("信息里的字。", { where: "end" });
  await t.type("读");
  await folder.write("note.md", (await read()).replace(/(信息里的字。读?\n)\n:::\n/, "$1"));
  await t.type("者写的");
  await waitFor(t, async () => (await read()) === APART.replace("信息里的字。", "信息里的字。读者写的"), 15000);
  t.check((await read()) === APART.replace("信息里的字。", "信息里的字。读者写的"), "its closing line taken away while the reader types in it: the words typed there still", await read());
  await waitFor(t, async () => (await boxes()).length === 7, 10000);
  t.check((await boxes()).length === 7 && (await page.evaluate(() => document.querySelector("main").innerText.includes(":::info[写在方括号里]{.wide}"))), "its opening the words it is", said(await boxes()));
  await shot(t, "closing-gone");
  await folder.write("note.md", NOTE.replace("信息里的字。", "信息里的字。读者写的"));
  await waitFor(t, async () => (await boxes()).length === 8, 15000);
  t.check((await boxes()).length === 8 && (await page.evaluate(() => document.querySelector("main").innerText.includes("信息里的字。读者写的"))) && (await cards()) === 0, "and put back: a callout again, no card", said(await boxes()));

  // ---------- copied into another note ----------
  await openBlockMenu(t, 'main > blockquote[data-md-callout="warning"] .doc-md-callout-title');
  await page.keyboard.press("Escape");
  await t.combo("Control", "c");
  await t.sleep(200);
  await folder.open("贴到.md");
  await t.caret("贴在后面", { where: "end" });
  await t.combo("Control", "v");
  await t.sleep(400);
  await t.settle();
  const pasted = await folder.read("贴到.md");
  t.check(!pasted.includes(":::") && pasted.startsWith("贴在后面。\n\n> [!warning] 小心**这一步**\n> 先停服务，再换文件。\n"), "copied into another note: a callout as Gallery writes one", JSON.stringify({ pasted, TABLED }));

  // ---------- those written by their indentation ----------
  for (const place of [folder, vault]) {
    const where = place === vault ? "in a vault" : "in a plain folder";
    await place.open("上线.md");
    all = await boxes();
    t.check(said(all) === JSON.stringify([["warning", "先备份"], ["details", "回滚的办法", true], ["danger", "不要直接改表"], ["details", "", false]]), `${where}: the callouts and the folds they are`, said(all));
    const named = await page.evaluate(() => {
      const main = document.querySelector("main");
      const label = [...main.querySelectorAll(".doc-details-summary-label")].at(-1);
      return { title: getComputedStyle(label, "::before").content, words: main.innerText, after: [...main.children].some((node) => node.textContent === "上线以后看半小时日志。") };
    });
    t.check(named.title === '"Tip"', `${where}: a fold of no title shows its type`, named.title);
    t.check(named.after && named.words.includes('!!! note "忘了缩进"') && (named.words.match(/!!!|\?\?\?/g) ?? []).length === 1, `${where}: one of no body the words it is, the line under the other outside it`, named.words);
    await shot(t, place === vault ? "marks-vault" : "marks-plain", { fullPage: true });
    t.check((await place.read("上线.md")) === MARKS, `${where}: opened, not a byte changed`);
  }
  await folder.open("上线.md");
  const marked = async (expected, label) => {
    await waitFor(t, async () => (await folder.read("上线.md")) === expected, 10000);
    const now = await folder.read("上线.md");
    t.check(now === expected, label, JSON.stringify(now));
  };
  const back = async (label) => {
    for (let time = 0; time < 5 && (await folder.read("上线.md")) !== MARKS; time++) {
      await t.combo("Control", "z");
      await t.settle();
    }
    await marked(MARKS, `${label}: Ctrl+Z, every byte as it was`);
  };
  await t.caret("先备份", { where: "end" });
  await t.type("一遍");
  await t.settle();
  await marked(MARKS.replace('"先备份"', '"先备份一遍"'), "a title typed: in its quotes");
  await back("a title");
  await t.caret("停服务以前", { where: "end" });
  await t.press("Enter");
  await t.type("再确认一次。");
  await t.settle();
  await marked(MARKS.replace("备份一份。\n", "备份一份。\n\n    再确认一次。\n"), "a paragraph more in one: in by its columns");
  await shot(t, "marks-paragraph");
  await back("a paragraph more");
  // A list begun in one, its item left empty a while; and items after it.
  await t.caret("停服务以前", { where: "end" });
  await t.press("Enter");
  await t.type("- ");
  await marked(MARKS.replace("备份一份。\n", "备份一份。\n\n    -\n"), "a list begun in one, nothing in it yet");
  // (The file has it a moment before the page hears that it is saved.)
  await page.waitForFunction(() => document.documentElement.dataset.geSave === "saved", { timeout: 15000 }).catch(() => {});
  t.check((await cards()) === 0 && (await page.evaluate(() => document.documentElement.dataset.geSave)) === "saved", "and saved", await page.evaluate(() => document.documentElement.dataset.geSave));
  await t.type("先通知");
  await t.press("Enter");
  await t.type("再动手");
  await t.settle();
  await marked(MARKS.replace("备份一份。\n", "备份一份。\n\n    - 先通知\n    - 再动手\n"), "its items");
  await back("a list");
  // A fold turned into a quote by its menu.
  await openBlockMenu(t, "main > details:last-of-type", { dy: 12 });
  await page.evaluate(() => document.querySelector('.ge-pop .ge-type[aria-label="引用块"]').click());
  await t.sleep(300);
  await t.settle();
  await marked(MARKS.replace("??? tip\n    收着的", "> 收着的"), "a fold of no title turned into a quote");
  await back("turned");
  await page.click("main .doc-code code");
  await t.sleep(200);
  await t.press("End");
  await t.press("Enter");
  await t.type("ls -l shop.sql");
  await t.settle();
  await marked(MARKS.replace("> shop.sql\n", "> shop.sql\n    ls -l shop.sql\n"), "a line more of code in it: in by its columns");
  await back("a line of code");
  // Lines pasted at once: a list and code of some lines, each of them in.
  await t.caret("改表要单独排期。", { where: "end" });
  await t.press("Enter");
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.setData("text/plain", "- 先提单\n- 再排期\n\n```sql\nselect 1;\n\nselect 2;\n```\n");
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
  await t.sleep(400);
  await t.settle();
  const PASTED = MARKS.replace("单独排期。\n", "单独排期。\n\n        - 先提单\n        - 再排期\n\n        ```sql\n        select 1;\n\n        select 2;\n        ```\n");
  await marked(PASTED, "lines pasted into one in another: every one of them in by both");
  t.check(said(await boxes()) === said(all), "what each holds is in it, nothing after", said(await boxes()));
  await back("lines pasted");
  // All it holds gone: its opening alone would be words.
  await openBlockMenu(t, 'main blockquote[data-md-callout="danger"] p');
  await remove();
  await t.sleep(300);
  await t.settle();
  await marked(MARKS.replace('    !!! danger "不要直接改表"\n        改表要单独排期。\n', "    > [!danger] 不要直接改表\n"), "all it holds gone: written as Gallery writes one of nothing");
  all = await boxes();
  t.check(all.length === 4 && all[2].type === "danger" && all[2].title === "不要直接改表", "still the callout it was", said(all));
  await back("emptied");
  t.check((await cards()) === 0, "no card");
}
