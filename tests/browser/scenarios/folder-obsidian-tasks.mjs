import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// S7 of the Obsidian alignment (ob-task-states; docs/folders.md "Obsidian's task statuses"), in a real browser.
// folderObsidianTaskStates: a vault's CRLF note whose tasks have statuses of Obsidian's (`[/]` `[?]` `[-]` `[>]` `["]`) among
// `[ ]` and `[x]`, among plain items, in a numbered list, a quote, a callout, beside a wikilink and a #tag: each drawn as `[x]` is
// (Gallery's ticked box, its words at 65% struck through), light and dark, `[ab]`, `[/]` alone a bullet's words; opening it writes
// nothing; a click on a status's box writes ` ` for it and nothing else (the file byte for byte but that one), a second click `x`,
// Ctrl+Z ` ` again and the next Ctrl+Z the status itself; the same one character in each place, `"` too, no card; a task in a quote no
// marker of the browser's beside its box, ticked or not (its dot showed through the box: S7's review of 2026-12-17). The same note
// in a plain folder (the counter-example): `[/]` words, the file as it was.

const LINES = [
  "# 任务状态", "",
  "- [ ] 未完成", "- [x] 已完成", "- [/] 进行中", "- [?] 问号", "- [-] 取消", "- [>] 转发", "- [\"] 引号", "- [?] 带 [[另一篇]] 和 #标签 的任务", "",
  "段落。", "",
  "- 普通项", "- [/] 普通项中间", "",
  "1. 编号一", "2. [-] 编号里的", "",
  "> - [>] 引用里的", "> - [ ] 引用里的未完成", "",
  "> [!note] 标注", "> - [/] 标注里的", "",
  "段落。", "",
  "- [ab] 两个字符", "- [/]", "",
];
const NOTE = LINES.join("\r\n");
const STATUSES = { 进行中: "/", 问号: "?", 取消: "-", 转发: ">", 引号: "\"", 带: "?", 普通项中间: "/", 编号里的: "-", 引用里的: ">", 标注里的: "/" };

async function openNote(t, { openHome, workbenchPost }, vault) {
  const root = path.join(t.root, vault ? "tasks-vault" : "tasks-plain");
  await fs.mkdir(root, { recursive: true });
  if (vault) {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
  }
  await fs.writeFile(path.join(root, "note.md"), NOTE);
  await fs.writeFile(path.join(root, "另一篇.md"), "# 另一篇\n");
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${vault ? "the vault" : "the plain folder"} registered`);
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "note.md")?.id ?? null, folder.id);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  return () => fs.readFile(path.join(root, "note.md"), "utf8");
}

// Each item's words (its own, not its lists') and how it is drawn.
const items = (t) => t.page.evaluate(() => [...document.querySelectorAll("main li")].map((item) => {
  const box = getComputedStyle(item, "::before");
  const words = getComputedStyle(item);
  return { text: item.textContent.trim(), task: item.hasAttribute("data-md-task") || Boolean(item.closest("ul.doc-todo")), checked: item.hasAttribute("data-checked"), status: item.getAttribute("data-md-task-char"), box: box.backgroundColor, boxWidth: box.width, line: words.textDecorationLine, color: words.color, marker: words.listStyleType };
}));

// The file with the task whose words start so ticked with `mark`.
const marked = (text, start, mark) => {
  const at = text.search(new RegExp(`\\[.\\] ${start}`));
  return `${text.slice(0, at + 1)}${mark}${text.slice(at + 2)}`;
};

export async function folderObsidianTaskStates(t, context) {
  const { waitFor } = context;
  const read = await openNote(t, context, true);
  await t.sleep(800);
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    const drawn = await items(t);
    const done = drawn.find((item) => item.text === "已完成");
    const statuses = Object.keys(STATUSES).map((start) => drawn.find((item) => item.text.startsWith(start)));
    t.check(statuses.every((item) => item && item.task && item.checked), `${scheme}: every status a done task`, JSON.stringify(statuses));
    t.check(statuses.map((item) => item?.status).join("") === Object.values(STATUSES).join(""), `${scheme}: each carrying its character`, JSON.stringify(statuses.map((item) => item?.status)));
    t.check(done.boxWidth === "16px" && done.line === "line-through" && statuses.every((item) => item.box === done.box && item.boxWidth === done.boxWidth && item.line === done.line), `${scheme}: drawn as [x] is (its box ${done.box}, 16px, its words struck through)`, JSON.stringify({ done, statuses }));
    t.check(statuses.filter((item) => item.text !== "引用里的").every((item) => item.color === done.color), `${scheme}: their words at [x]'s 65%`, JSON.stringify(statuses.map((item) => item.color)));
    const words = drawn.filter((item) => ["[ab] 两个字符", "[/]"].includes(item.text));
    t.check(words.length === 2 && words.every((item) => !item.task && item.boxWidth !== "16px"), `${scheme}: [ab] and [/] alone a bullet's words`, JSON.stringify(words));
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(1500);
  t.check((await read()) === NOTE, "opened: the file as it was", JSON.stringify(await read()));

  const spot = (start) => t.page.evaluate((start) => {
    const item = [...document.querySelectorAll("main li")].find((node) => node.textContent.trim().startsWith(start));
    item.scrollIntoView({ block: "center" });
    const rect = item.getBoundingClientRect();
    return { x: rect.left - 14, y: rect.top + 13 };
  }, start);
  const click = async (start) => {
    const at = await spot(start);
    await t.page.mouse.click(at.x, at.y);
    await t.settle();
  };
  const cards = () => t.page.evaluate(() => document.querySelectorAll(".ge-conflict").length);
  const saved = async (want, what) => {
    const done = await waitFor(t, async () => (await read()) === want, 15000);
    t.check(done && (await cards()) === 0 && (await t.state()) !== "held", `${what}: the file byte for byte but that, no card, nothing held`, JSON.stringify({ file: await read(), state: await t.state() }));
  };
  // [/] clicked: ` `, one character; again: `x`; Ctrl+Z: ` `; Ctrl+Z: `/`.
  let file = NOTE;
  await click("进行中");
  await saved(marked(file, "进行中", " "), "[/] clicked: [ ]");
  await click("进行中");
  await saved(marked(file, "进行中", "x"), "clicked again: [x]");
  await t.combo("Control", "z");
  await t.settle();
  await saved(marked(file, "进行中", " "), "Ctrl+Z: [ ]");
  await t.combo("Control", "z");
  await t.settle();
  await saved(file, "Ctrl+Z again: [/], the file as it was");
  const back = (await items(t)).find((item) => item.text === "进行中");
  t.check(back?.checked && back.status === "/", "and the page's item ticked, its character back", JSON.stringify(back));
  // Each place: one character.
  for (const start of ["引号", "带", "普通项中间", "编号里的", "引用里的", "标注里的"]) {
    await click(start);
    file = marked(file, start, " ");
    await saved(file, `${start} (${STATUSES[start]}) clicked: [ ]`);
  }
  t.check(!/[^\r]\n/.test(await read()), "every line ending still CRLF");
  const quoted = (await items(t)).filter((item) => item.text.startsWith("引用里的"));
  t.check(quoted.length === 2 && quoted.every((item) => item.task && !item.checked && item.marker === "none"), "a quote's tasks, its status clicked off and one never ticked: no marker of the browser's in the box", JSON.stringify(quoted));

  // The counter-example: a plain folder's page.
  const plain = await openNote(t, context, false);
  await t.sleep(800);
  const plainItems = await items(t);
  const slash = plainItems.find((item) => item.text === "[/] 进行中");
  t.check(slash && !slash.task && slash.boxWidth !== "16px" && plainItems.every((item) => item.status === null), "a plain folder: [/] 进行中 a bullet's words, no status", JSON.stringify(slash));
  await t.sleep(1500);
  t.check((await plain()) === NOTE, "a plain folder's file as it was", JSON.stringify(await plain()));
}
