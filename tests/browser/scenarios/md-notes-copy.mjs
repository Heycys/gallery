import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { settledOf, shownFrame, sourceFolder } from "./source-view.mjs";

// A Markdown file's 批注 in the workbench's list and in 复制批注 (docs/workbench.md "Annotations", docs/folders.md "Notes on a Markdown
// file"): the lines of the .md each is on in the list (第 11 行, 第 13–14 行（整块）, 行号可能过期), what one not found says (上次在第 22 行,
// under 找不到原来的位置, never a line to go by), and the Markdown 复制批注 and 复制这一条给 Agent put on the clipboard (the file's path,
// each note headed path:lines, a sentence for what is lost, ambiguous or may be out of date; no block id), in either language of the UI,
// the .md not written by any of it (its bytes and time, no commit sent).
// The notes are made through the folder's route (the page's own way of making them is md-notes.mjs's), then an Agent writes the file: its
// second paragraph's words taken out, and the words of another written twice, so that the notes are found, lost and in two places.
// `stale` (the lines are of another version of the file) is an answer of the server's for a moment, or for a file shown as its text; the
// page's reads are rewritten here to carry it on one note, so that the list's and the copy's words for it are seen.
// GALLERY_MD_NOTES_COPY_SHOTS=<folder>: the pictures, light and dark, and the text 复制批注 copied in each language.

const SHOTS = process.env.GALLERY_MD_NOTES_COPY_SHOTS ?? "";
async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const value of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
    await t.sleep(500);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${value}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(250);
}
async function keep(name, text) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await fs.writeFile(path.join(SHOTS, name), text ?? "");
}

const BEFORE = [
  "---", "title: 方案说明", "---", "",
  "# 方案说明", "",
  "开头一段，**很重要**的话在这里。", "",
  "## 第一节", "",
  "第一节的第一段，选中这几个字来批注。", "",
  "- 列表第一项", "- 列表第二项", "",
  "一句会重复的话在第一节。", "",
  "## 第二节", "",
  "第二节只有这一句。", "",
  "一段要被删掉的话。", "",
];
// An Agent's write: the last paragraph taken out, the sentence of the first section moved into two other sections.
const AFTER = [
  "---", "title: 方案说明", "---", "",
  "# 方案说明", "",
  "开头一段，**很重要**的话在这里。", "",
  "## 第一节", "",
  "第一节的第一段，选中这几个字来批注。", "",
  "- 列表第一项", "- 列表第二项", "",
  "## 第二节", "",
  "第二节只有这一句。", "",
  "一句会重复的话在第一节。", "",
  "## 第三节", "",
  "一句会重复的话在第一节。", "",
];
const lineIn = (lines, words) => lines.findIndex((line) => line.includes(words)) + 1;
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex");
const stampOf = async (file) => `${hashOf(await fs.readFile(file))} ${(await fs.stat(file)).mtimeMs}`;

// The workbench's list of 批注, as the rows say it.
const listNow = (t) => t.page.evaluate(() => {
  const list = document.querySelector(".annot-list");
  if (!list) return null;
  return [...list.querySelectorAll(".menu-head, .menu-scroll .menu-item")].map((node) => (node.classList.contains("menu-head")
    ? { head: node.textContent }
    : { label: node.querySelector(".mi-line:not(.mi-detail)")?.textContent ?? "", detail: node.querySelector(".mi-detail")?.textContent ?? "", tip: node.getAttribute("data-tip") ?? "" }));
});
const catchCopies = (t) => t.page.evaluate(() => {
  window.__copied = null;
  navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
  navigator.clipboard.writeText = async (text) => { window.__copied = text; };
});
const copiedNow = (t) => t.page.evaluate(() => window.__copied);

export async function mdNotesCopy(t, context) {
  const { openHome, waitFor, workbenchPost, clickAt, noteListRow, noteRowMore } = context;
  await t.page.setViewport({ width: 1440, height: 900 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "md-notes-copy", { "方案.md": BEFORE.join("\n") });
  const file = path.join(made.root, "方案.md");
  const id = await made.idOf("方案.md");
  const commits = [];
  t.page.on("request", (request) => { if (/\/__gallery\/edit\/commit/.test(request.url())) commits.push(request.url()); });
  await made.click("方案.md");
  const frame = await shownFrame(t, waitFor, id);
  t.check(Boolean(frame), "the document shows");
  if (!frame) return;
  const origin = new URL(t.home()).origin;
  const route = async (method, body = null) => {
    const { token } = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
    const response = await fetch(`${origin}/~${made.folder.id}/__gallery/edit/annotations${method === "GET" ? `?slug=${id}` : ""}`, {
      method, headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": token }, ...(body ? { body: JSON.stringify({ slug: id, ...body }) } : {}),
    });
    return response.json();
  };
  const idOfBlock = (words) => frame.evaluate((words) => [...document.querySelectorAll("main [data-block-id]")].find((node) => node.textContent.includes(words))?.getAttribute("data-block-id") ?? null, words);

  // Four notes: on words, on a list whole, on words an Agent will move into two places, on words an Agent will take out.
  const blocks = { words: await idOfBlock("选中这几个字"), list: await idOfBlock("列表第一项"), twin: await idOfBlock("一句会重复的话"), gone: await idOfBlock("一段要被删掉的话") };
  t.check(Object.values(blocks).every(Boolean), "every paragraph has its id", JSON.stringify(blocks));
  const text = (blocksId, quote, words, kind = "text") => ({ text: words, anchor: kind === "text" ? { kind, blocks: [blocksId], quote, prefix: "", suffix: "" } : { kind, blocks: [blocksId], quote } });
  for (const [noteId, note] of [
    ["mdcp0001", text(blocks.words, "选中这几个字来批注", "改短一点")],
    ["mdcp0002", text(blocks.list, "列表第一项\n列表第二项", "合成一项", "blocks")],
    ["mdcp0003", text(blocks.twin, "一句会重复的话在第一节", "只留一处")],
    ["mdcp0004", text(blocks.gone, "一段要被删掉的话", "补回来")],
  ]) {
    const answer = await route("POST", { put: { id: noteId, ...note } });
    t.check(answer.ok === true, `note ${noteId} made`, JSON.stringify(answer).slice(0, 300));
  }
  const placed = await route("GET");
  t.check(placed.kind === "markdown" && placed.items.every((item) => item.lines && item.stale === false), "the server's answer: kind markdown, each note with its lines, none out of date", JSON.stringify(placed.items?.map((item) => [item.id, item.lines, item.stale])));

  // The page's reads of the notes carry `stale` on the list note (the real one is for a moment only).
  await frame.evaluate(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await real(input, init);
      if (!String(input).includes("/__gallery/edit/annotations") || (init?.method ?? "GET") !== "GET") return response;
      const data = await response.clone().json().catch(() => null);
      if (!data?.items) return response;
      for (const item of data.items) if (item.id === "mdcp0002" || item.text === "合成一项") item.stale = true;
      return new Response(JSON.stringify(data), { status: response.status, headers: { "Content-Type": "application/json" } });
    };
  });

  // The Agent writes the file; its bytes are the ones none of what follows may change.
  await fs.writeFile(file, AFTER.join("\n"));
  const written = await settledOf(t, file, id);
  const lines = {
    words: lineIn(AFTER, "选中这几个字来批注"),
    list: [lineIn(AFTER, "列表第一项"), lineIn(AFTER, "列表第二项")],
    twin: lineIn(BEFORE, "一句会重复的话"), // where it was last
    gone: lineIn(BEFORE, "一段要被删掉的话"),
  };
  t.check(await waitFor(t, async () => {
    const items = (await route("GET")).items ?? [];
    return items.length === 4 && items.find((item) => item.id === "mdcp0004")?.lines?.start === lines.gone && items.find((item) => item.id === "mdcp0003");
  }, 10000), "the Agent's write found: the notes still four, their lines kept");
  await t.sleep(1500);

  // The list: each note's lines, as the rows say them.
  await clickAt(t, ".annot-btn");
  t.check(await waitFor(t, async () => (await listNow(t))?.filter((row) => row.label).length === 4, 8000), "the list has the four", JSON.stringify(await listNow(t)));
  const rows = (await listNow(t)) ?? [];
  const row = (label) => rows.find((each) => each.label === label);
  t.check(row("改短一点")?.detail === `第 ${lines.words} 行 · 选中这几个字来批注`, "found, on words: its line, then its words", JSON.stringify(row("改短一点")));
  t.check(row("合成一项")?.detail.startsWith(`第 ${lines.list[0]}–${lines.list[1]} 行（整块） · 行号可能过期 · `), "on a block: the block's lines, 整块, 行号可能过期 after them", JSON.stringify(row("合成一项")));
  t.check(row("合成一项")?.tip.includes("可能已经不准"), "and its tip says why", JSON.stringify(row("合成一项")));
  t.check(row("补回来")?.detail === "上次在第 " + lines.gone + " 行 · 一段要被删掉的话" && row("补回来").tip.includes("不会凭行号挪到别处"), "not found: where it was last, never as where it is, its tip says so", JSON.stringify(row("补回来")));
  t.check(row("只留一处")?.detail === `页面上有 2 处一样的字 · 上次在第 ${lines.twin} 行 · 一句会重复的话在第一节`, "in two places: how many, where it was last", JSON.stringify(row("只留一处")));
  const heads = rows.filter((each) => each.head).map((each) => each.head);
  t.check(heads.join() === "有几处分不清,找不到原来的位置", "the two groups after the found ones", heads.join());
  await shoot(t, "1-list");
  // The tip of a row whose lines may be out of date, of one not found.
  await t.page.evaluate(() => { document.querySelectorAll(".annot-list .menu-scroll").forEach((node) => { node.scrollTop = 0; }); });
  const hoverRow = async (label) => {
    const at = await t.page.evaluate((label) => { const rect = [...document.querySelectorAll(".annot-list .menu-scroll .menu-item")].find((node) => node.textContent.includes(label)).getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2 }; }, label);
    await t.page.mouse.move(at.x, at.y, { steps: 3 });
    await t.sleep(1400);
  };
  await hoverRow("补回来");
  await shoot(t, "2-lost-tip");

  // 复制批注: the Markdown for an Agent.
  await catchCopies(t);
  await noteListRow(t, "复制批注");
  t.check(await waitFor(t, async () => Boolean(await copiedNow(t)), 8000), "复制批注 copied");
  const all = (await copiedNow(t)) ?? "";
  await keep("copied-all-zh.md", all);
  const resolved = path.resolve(file);
  t.check(all.startsWith("以下是我对这份 Markdown 文件的批注，共 4 条。请逐条按“建议”修改源文件，只改它给出的行，不要往文件里加批注标记、注释或 id。"), "a line saying what it is, how many, and what not to write into the file", all.slice(0, 160));
  t.check(all.includes(`- 源文件：${resolved}\n`) && all.includes("- 文档：方案说明\n"), "the title and the file's path", all.slice(0, 700));
  t.check(all.includes(`## 1. ${resolved}:${lines.words}\n`) || all.includes(`${resolved}:${lines.words}\n`), "the exact one headed path:line", all);
  t.check(all.includes(`${resolved}:${lines.list[0]}-${lines.list[1]} · 整块 · 行号可能过期\n\n行号是上次算的，文件后来改过，可能已经不准`), "the block's: path:lines · 整块 · 行号可能过期 and its sentence", all);
  t.check(all.includes(`${resolved} · 原文找不到了\n\n原文现在找不到了（上次在第 ${lines.gone} 行）：`) && !all.includes(`${resolved}:${lines.gone}`), "not found: said so, where it was last, no path:line to go by", all);
  t.check(all.includes(`${resolved} · 有 2 处一样的字\n\n文件里有 2 处一样的字，分不清是哪一处（上次在第 ${lines.twin} 行）。`), "in two places: how many, where it was last, to ask the user", all);
  t.check(!all.includes("data-block-id") && !all.includes("块：") && !/## \d+\. [^\n]*mdcp/.test(all), "no block id in it", all);
  for (const words of ["建议：改短一点", "建议：合成一项", "建议：只留一处", "建议：补回来", "> 选中这几个字来批注", "> 一段要被删掉的话"]) t.check(all.includes(words), `it holds ${words}`);
  await t.page.keyboard.press("Escape");
  await t.sleep(300);

  // 复制这一条给 Agent, of the one not found.
  await clickAt(t, ".annot-btn");
  await waitFor(t, async () => Boolean(await listNow(t)), 4000);
  await catchCopies(t);
  await noteRowMore(t, "补回来");
  const sub = await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .menu-item")].some((node) => node.textContent.includes("复制这一条给 Agent"))), 4000);
  t.check(sub, "the row's ··· has 复制这一条给 Agent");
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .menu-item")].find((node) => node.textContent.includes("复制这一条给 Agent")).click());
  t.check(await waitFor(t, async () => Boolean(await copiedNow(t)), 8000), "copied");
  const one = (await copiedNow(t)) ?? "";
  await keep("copied-one-zh.md", one);
  t.check(one.startsWith("以下是我对这份 Markdown 文件的一条批注。") && one.includes("原文找不到了") && one.includes("建议：补回来") && !one.includes("改短一点"), "one: its own first line, its note alone", one);

  // Nothing of it wrote the file.
  t.check((await stampOf(file)) === written.file && commits.length === 0, "the .md's bytes and time as the Agent left them, no commit sent", JSON.stringify({ commits, before: written.file, now: await stampOf(file) }));

  // In English.
  await t.page.keyboard.press("Escape");
  await t.page.evaluate(() => localStorage.setItem("gallery:language", "en"));
  await openHome(t);
  await waitFor(t, () => made.idOf("方案.md"), 10000);
  await made.click("方案.md");
  const english = await shownFrame(t, waitFor, id);
  t.check(Boolean(english), "the document shows in English");
  if (english) {
    await t.sleep(1500);
    await clickAt(t, ".annot-btn");
    t.check(await waitFor(t, async () => (await listNow(t))?.filter((each) => each.label).length === 4, 8000), "the list has the four", JSON.stringify(await listNow(t)));
    const now = (await listNow(t)) ?? [];
    const said = (label) => now.find((each) => each.label === label);
    t.check(said("改短一点")?.detail === `Line ${lines.words} · 选中这几个字来批注`, "English: Line N (the line begins with it)", JSON.stringify(said("改短一点")));
    t.check(said("补回来")?.detail === `Last at line ${lines.gone} · 一段要被删掉的话`, "English: Last at line N", JSON.stringify(said("补回来")));
    t.check(said("合成一项")?.detail.startsWith(`Lines ${lines.list[0]}–${lines.list[1]} (whole block)`), "English: Lines N–M (whole block)", JSON.stringify(said("合成一项")));
    await shoot(t, "3-list-en");
    await catchCopies(t);
    await noteListRow(t, "Copy annotations");
    t.check(await waitFor(t, async () => Boolean(await copiedNow(t)), 8000), "English: copied");
    const text = (await copiedNow(t)) ?? "";
    await keep("copied-all-en.md", text);
    t.check(text.startsWith("These are my 4 annotations on this Markdown file.") && text.includes(`- Source file: ${resolved}`), "English: its first line and the file's path", text.slice(0, 400));
    t.check(text.includes(`${resolved} · words not found\n\nThe words are not in the file now (last at line ${lines.gone}): `) && text.includes(`${resolved} · these words are in 2 places\n\nThe file has these words in 2 places and it can't tell which one (last at line ${lines.twin}).`), "English: not found and in two places", text);
    t.check(!/[一-鿿]/.test(text.replace(/方案说明|方案|选中这几个字来批注|列表第一项|列表第二项|改短一点|合成一项|只留一处|补回来|一段要被删掉的话|一句会重复的话在第一节|\n/g, "")), "English: nothing of it in Chinese but the notes' own words", text);
    await t.page.keyboard.press("Escape");
    await t.page.evaluate(() => localStorage.removeItem("gallery:language"));
  }
  t.check((await stampOf(file)) === written.file && commits.length === 0, "and still the same bytes, no commit sent");
}
