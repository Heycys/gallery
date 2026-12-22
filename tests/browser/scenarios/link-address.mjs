import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { newNativeId } from "../../../src/core/ids.mjs";
import { pageId } from "../../../src/shared/page-links.mjs";
import { folderOf, leave, openPage, peekOf, pressTool } from "./link-peek.mjs";
import { shownFrame, sourceFolder } from "./source-view.mjs";
import { say } from "./split-view-nav.mjs";

// A link's address in the link card and the peek (0.5.2 link-address: docs/editor.md "Browser side", "Peeks"; links/address.mjs,
// links/index.mjs, links/peek.mjs, links/pages.mjs peekAddress), and a link to a block of a Gallery document not opened yet
// (docs/folders.md: folder-runtime.mjs galleryAt).
// - linkAddressShown: a Gallery document's links, a Markdown page's: the card (Ctrl+K, a rest on a web or file: address) shows the
//   address as the file writes it, a non-ASCII escape as its character, %20 as written, #p1 of this page as #p1, 346 wide, a file:
//   address scrolled to its end (its file's name in sight) by Ctrl+K and by a rest alike, a web address not; the peek's gray line the
//   same address (a document beside this one too), a link to nothing its address and 没有找到这篇文档.
// - linkAddressEdit: a path changed in the field is written as typed (only that href changes), the field left as it was writes
//   nothing (Enter, Esc, a press elsewhere; %20 and an escaped name byte for byte); a path typed on a selection is a link (an input
//   method's Enter commits its letters and writes nothing); words with a slash take the first row of the search; on a Markdown page
//   a space typed is %20.
// - linkAddressCopy: the card's 复制链接 and the peek's copy the same, on a Gallery document's page and a Markdown page; a vault's
//   wikilink's peek copies its note's address, a wikilink to a file its path.
// - peekBlockLink: in the workbench, a link to a block of a Gallery document this run has not opened (a heading of no id in it):
//   its peek shows that block, a click opens the document at it.

const nid = () => newNativeId();
const filler = (count, words) => Array.from({ length: count }, (_, index) => `<p>${words}第 ${index + 1} 段。</p>`).join("\n");
// A Gallery document as an Agent writes one (its Native ID in its head: no first edit stamps one).
const gallery = (title, body) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="${nid()}">
<title>${title}</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
${body}
</main>
</body>
</html>
`;
const PLAN = (more = "") => gallery("计划", [
  '<p data-block-id="b-intro">计划的第一段。</p>', filler(30, "计划的铺垫"),
  '<h2 data-block-id="b-goal">目标</h2>', '<p data-block-id="b-goal-text">目标这一段的文字，块链接指向这里。</p>',
  "<h3>没有块 id 的小标题</h3>", filler(20, "计划的后面"), more,
].join("\n"));
const PDF = "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n";

// A file of no registered folder, its path long, its file: address written with its characters escaped (as a browser writes one).
async function elsewhere(t) {
  const file = path.join(t.root, "别处的文件夹", "一个很长很长很长的子目录名字", "别处的笔记.md");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "# 别处的笔记\n\n在另一个文件夹。\n");
  const url = pathToFileURL(file).href;
  return { url, shown: decodeURI(url) };
}

// The folder of the scenarios: a Gallery document 起点.html with a link of each kind, the documents they lead to.
async function addressFolder(t, helpers, name, file) {
  const start = gallery("起点", [
    `<p data-block-id="p1">网址：<a class="k-web" href="https://example.com/a/b?q=1">示例网站</a> 后文</p>`,
    `<p data-block-id="p2">页面：<a class="k-page" href="计划.html">到计划</a> 后文</p>`,
    `<p data-block-id="p3">块：<a class="k-block" href="计划.html#b-goal-text">目标这一段</a> 后文</p>`,
    `<p data-block-id="p4">笔记：<a class="k-md" href="笔记/会议.md">会议记录</a> 后文</p>`,
    `<p data-block-id="p5">章节：<a class="k-mdh" href="笔记/会议.md#结论">会议的结论</a> 后文</p>`,
    `<p data-block-id="p6">附件：<a class="k-pdf" href="资料/报告.pdf">报告附件</a> 后文</p>`,
    `<p data-block-id="p7">断链：<a class="k-broken" href="不存在.html">打不开的</a> 后文</p>`,
    `<p data-block-id="p8">转义：<a class="k-enc" href="%E8%AE%A1%E5%88%92.html">编码的计划</a> 后文</p>`,
    `<p data-block-id="p9">空格：<a class="k-space" href="有%20空格.md">有空格的</a> 后文</p>`,
    `<p data-block-id="p10">别处：<a class="k-file" href="${file.url}">别处的笔记</a> 后文</p>`,
    `<p data-block-id="p11">本页：<a class="k-self" href="#p1">回第一段</a> 后文</p>`,
    `<p data-block-id="p12">新链接放在这一段。</p>`,
    `<p data-block-id="p13">再加一个链接。</p>`,
    `<p data-block-id="p14">第三个新链接。</p>`,
    `<p data-block-id="p15">结尾。</p>`,
  ].join("\n"));
  return folderOf(t, helpers, name, {
    "起点.html": start,
    "计划.html": PLAN(),
    "流程.html": gallery("CI/CD 流程说明", '<p data-block-id="f1">流程的话。</p>'),
    "有 空格.md": "# 有空格\n\n有空格的话。\n",
    "笔记/会议.md": [
      "# 会议记录", "",
      "相对链接：[到计划](../计划.html) 后文", "",
      "到另一篇：[第二篇](第二篇.md) 后文", "",
      "附件：[报告](../资料/报告.pdf) 后文", "",
      "空格：[空格文件](有%20空格.md) 后文", "",
      "本篇：[本篇结论](#结论) 后文", "",
      "## 结论", "", "结论这一段。", "",
    ].join("\n"),
    "笔记/第二篇.md": "# 第二篇\n\n第二篇的正文。\n",
    "笔记/有 空格.md": "# 笔记里有空格\n\n正文。\n",
    "资料/报告.pdf": PDF,
  });
}

// The page's own clipboard: what is written to it, kept (window.__copied).
const holdClipboard = (where) => where.evaluate(() => {
  window.__copied = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { window.__copied.push(text); } } });
});
const lastCopied = (where) => where.evaluate(() => window.__copied.at(-1) ?? null);

// The link of `main` whose words are `words` (its address may be the page's escaping of it: a Markdown page's).
const linkPoint = (where, words) => where.evaluate((words) => {
  const link = [...document.querySelectorAll("main a[href]")].find((node) => node.textContent.trim() === words);
  if (!link) return null;
  link.scrollIntoView({ block: "center" });
  const rect = link.getClientRects()[0] ?? link.getBoundingClientRect();
  return { x: rect.left + Math.min(10, rect.width / 2), y: rect.top + rect.height / 2 };
}, words);

// The caret put in the link of words `words` (after its first character), its block focused, then Ctrl+K: the card as it stands
// ({ value, width, scrolled, focus, tools }), the card left with Esc. `keep`: the card stays open.
async function cardByKeys(t, words, { keep = false } = {}) {
  const placed = await t.page.evaluate((words) => {
    const link = [...document.querySelectorAll("main a[href]")].find((node) => node.textContent.trim() === words);
    const host = link?.closest("[data-ge-block]");
    const text = link ? document.createTreeWalker(link, NodeFilter.SHOW_TEXT).nextNode() : null;
    if (!host || !text) return false;
    host.scrollIntoView({ block: "center" });
    host.focus();
    const range = document.createRange();
    range.setStart(text, 1);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return true;
  }, words);
  if (!placed) return null;
  await t.sleep(60);
  await t.combo("Control", "k");
  await t.page.waitForSelector(".ge-link input", { visible: true, timeout: 5000 }).catch(() => null);
  const card = await cardNow(t.page);
  if (!keep) {
    await t.page.keyboard.press("Escape");
    await t.page.waitForFunction(() => !document.querySelector(".ge-link"), { timeout: 3000 }).catch(() => null);
  }
  return card;
}
const cardNow = (where) => where.evaluate(() => {
  const node = document.querySelector(".ge-link");
  const input = node?.querySelector("input");
  if (!input) return null;
  return {
    value: input.value, width: Math.round(node.getBoundingClientRect().width), scrolled: input.scrollLeft, room: input.scrollWidth - input.clientWidth,
    focus: document.activeElement === input, tools: [...node.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")),
  };
});

// The pointer moved onto the link of words `words` (from a little below it) and left there: the peek once it came, or null.
async function restAt(t, waitFor, words, { card = ".ge-peek", within = 4000 } = {}) {
  await t.page.mouse.move(2, 2);
  await t.sleep(150);
  const at = await linkPoint(t.page, words);
  if (!at) return null;
  await t.page.mouse.move(at.x + 40, at.y + 60);
  await t.sleep(80);
  await t.page.mouse.move(at.x, at.y, { steps: 3 });
  const came = await waitFor(t, () => t.page.evaluate((card) => Boolean(document.querySelector(card)), card), within);
  return came ? (card === ".ge-peek" ? peekOf(t.page) : cardNow(t.page)) : null;
}

// What the file's main says of its links: [words, href] in its order.
const hrefsOf = (text) => [...text.slice(text.indexOf("<main")).matchAll(/<a\b[^>]*?\shref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map((match) => [match[2].replace(/<[^>]+>/g, ""), match[1]]);
// The page's selection on `part` of the block that holds `text`, its block focused.
const selectWords = (t, text, part) => t.page.evaluate((text, part) => {
  const host = [...document.querySelectorAll("[data-ge-block]")].find((node) => node.textContent.includes(text));
  if (!host) return false;
  host.scrollIntoView({ block: "center" });
  host.focus();
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const at = node.data.indexOf(part);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + part.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return true;
  }
  return false;
}, text, part);

export async function linkAddressShown(t, helpers) {
  const { waitFor } = helpers;
  await t.page.setViewport({ width: 1280, height: 900 });
  const file = await elsewhere(t);
  const folder = await addressFolder(t, helpers, "address-shown", file);
  await openPage(t, folder.address("起点.html"));
  // The card by Ctrl+K: the address as the file writes it, its escapes of characters outside ASCII as those characters, 346 wide.
  const keys = [
    ["示例网站", "https://example.com/a/b?q=1"], ["到计划", "计划.html"], ["目标这一段", "计划.html#b-goal-text"], ["会议记录", "笔记/会议.md"],
    ["会议的结论", "笔记/会议.md#结论"], ["报告附件", "资料/报告.pdf"], ["打不开的", "不存在.html"], ["编码的计划", "计划.html"],
    ["有空格的", "有%20空格.md"], ["别处的笔记", file.shown], ["回第一段", "#p1"],
  ];
  for (const [words, shown] of keys) {
    const card = await cardByKeys(t, words);
    t.check(card?.value === shown && card.width === 346, `Ctrl+K on ${words}: its address as written (${shown}), 346 wide`, say(card));
  }
  // A file: address by Ctrl+K: its end in sight (its file's name); a web address from its start.
  const fileCard = await cardByKeys(t, "别处的笔记");
  t.check(fileCard?.room > 0 && fileCard.scrolled >= fileCard.room - 2, "Ctrl+K on a long file: address: the field scrolled to its end", say(fileCard));
  // By a rest: a web address's and a file: address's card (no peek: no relative address), the file's scrolled to its end, no focus.
  const web = await restAt(t, waitFor, "示例网站", { card: ".ge-link" });
  t.check(web?.value === "https://example.com/a/b?q=1" && web.width === 346 && web.scrolled === 0 && !web.focus, "a rest on a web address: its card, its address from its start, 346 wide", say(web));
  await t.page.mouse.move(2, 2, { steps: 2 });
  await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".ge-link")), 2000);
  const rested = await restAt(t, waitFor, "别处的笔记", { card: ".ge-link" });
  t.check(rested?.value === file.shown && rested.room > 0 && rested.scrolled >= rested.room - 2 && !rested.focus, "a rest on a file: address: its card, its file's name in sight (scrolled to its end), the focus where it was", say(rested));
  await t.page.mouse.move(2, 2, { steps: 2 });
  await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".ge-link")), 2000);

  // The peek's gray line: the same address; a document beside this one too; a block of a document not opened yet brings its peek.
  const peeks = [
    ["到计划", "计划.html", "计划"], ["目标这一段", "计划.html#b-goal-text", "计划"], ["会议记录", "笔记/会议.md", "会议"], ["会议的结论", "笔记/会议.md#结论", "会议"],
    ["报告附件", "资料/报告.pdf", "报告.pdf"], ["编码的计划", "计划.html", "计划"], ["有空格的", "有%20空格.md", "有 空格"],
  ];
  for (const [words, shown, title] of peeks) {
    const card = await restAt(t, waitFor, words);
    t.check(card?.path === shown && card.title === title, `the peek of ${words}: ${title}, its address in gray (${shown})`, say(card));
    if (words === "目标这一段") t.check(Boolean(card?.words.includes("目标这一段的文字")), "a block of a document not opened yet: its words (it was a 500, no card)", say(card));
    await leave(t, waitFor, t.page);
  }
  const broken = await restAt(t, waitFor, "打不开的");
  t.check(broken?.title === "打不开的" && broken.path === "不存在.html" && broken.note === "没有找到这篇文档" && broken.tools.join() === "复制链接,编辑链接", "a link to nothing: its words, its address in gray, 没有找到这篇文档; 复制链接 and 编辑链接, no 打开", say(broken));
  await leave(t, waitFor, t.page);
  // A long address cut short: the whole of it on a rest over the gray line (none where it fits).
  const fits = await t.page.evaluate(() => { const line = document.querySelector(".ge-peek-path"); return line ? line.scrollWidth <= line.clientWidth : null; });
  t.check(fits === null, "the card gone");

  // A Markdown page's: its links' addresses as the file writes them (the page's own escaping of its characters shown as them).
  await openPage(t, folder.address("笔记/会议.md"));
  for (const [words, shown] of [["第二篇", "第二篇.md"], ["空格文件", "有%20空格.md"], ["报告", "../资料/报告.pdf"], ["到计划", "../计划.html"]]) {
    const card = await restAt(t, waitFor, words);
    t.check(card?.path === shown, `a Markdown page's ${words}: its address in gray (${shown})`, say(card));
    await leave(t, waitFor, t.page);
    const keyed = await cardByKeys(t, words);
    t.check(keyed?.value === shown && keyed.width === 346, `a Markdown page's ${words} by Ctrl+K: ${shown}, 346 wide`, say(keyed));
  }
  const own = await cardByKeys(t, "本篇结论");
  t.check(Boolean(own?.value.startsWith("#")) && own.width === 346, "a Markdown page's link to its own heading: its #fragment", say(own));
}

export async function linkAddressEdit(t, helpers) {
  const { waitFor } = helpers;
  await t.page.setViewport({ width: 1280, height: 900 });
  const file = await elsewhere(t);
  const folder = await addressFolder(t, helpers, "address-edit", file);
  await openPage(t, folder.address("起点.html"));
  const away = async () => {
    const at = await t.page.evaluate(() => { const rect = document.querySelector("main h1").getBoundingClientRect(); return { x: rect.left + 5, y: rect.top + rect.height / 2 }; });
    await t.page.mouse.click(at.x, at.y);
    await t.sleep(300);
  };
  const original = await folder.read("起点.html");
  // Left as it was: nothing written, by Enter, Esc or a press elsewhere (an escaped name and %20 byte for byte too).
  for (const words of ["会议记录", "编码的计划", "有空格的", "目标这一段", "别处的笔记", "回第一段"]) {
    for (const how of ["Enter", "Escape", "away"]) {
      const card = await cardByKeys(t, words, { keep: true });
      if (!card) return void t.fail(`no card on ${words}`);
      if (how === "away") await away();
      else await t.press(how);
      await t.sleep(250);
      t.check(!(await t.page.$(".ge-link")), `${words}, ${how}: the card goes`);
    }
  }
  await t.sleep(1200);
  t.check((await folder.read("起点.html")) === original, "a card left as it was writes nothing, byte for byte", say(hrefsOf(await folder.read("起点.html"))));

  // A path changed: written as typed, that href alone.
  const before = hrefsOf(original);
  let card = await cardByKeys(t, "会议记录", { keep: true });
  t.check(card?.focus && card.value === "笔记/会议.md", "Ctrl+K: the field focused on the path", say(card));
  await t.page.$eval(".ge-link input", (input) => input.select());
  await t.type("笔记/第二篇.md");
  await t.sleep(300);
  const rows = await t.page.evaluate(() => [...document.querySelectorAll(".ge-link .ge-pop-row")].map((row) => ({ label: row.textContent, active: row.hasAttribute("data-active") })));
  t.check(!rows.some((row) => row.active), "a path typed: no row is what Enter takes", say(rows));
  await t.press("Enter");
  await t.settle();
  const changed = hrefsOf(await folder.read("起点.html"));
  t.check(JSON.stringify(changed) === JSON.stringify(before.map(([words, href]) => [words, words === "会议记录" ? "笔记/第二篇.md" : href])), "the path written as typed, that href alone changed", say(changed));
  // Opened again, Enter: nothing more.
  const now = await folder.read("起点.html");
  card = await cardByKeys(t, "会议记录", { keep: true });
  t.check(card?.value === "笔记/第二篇.md", "opened again: the new path", say(card));
  await t.press("Enter");
  await t.sleep(800);
  t.check((await folder.read("起点.html")) === now, "Enter on it again: nothing written");

  // A path typed on selected words, by an input method: its Enter commits its letters and writes nothing; then Enter makes the link.
  if (!(await selectWords(t, "再加一个链接", "再加一个"))) return void t.fail("cannot select 再加一个");
  await t.combo("Control", "k");
  await t.page.waitForSelector(".ge-link input", { visible: true, timeout: 5000 });
  const client = await t.page.createCDPSession();
  const key = (type, name, code, keyCode) => client.send("Input.dispatchKeyEvent", { type, key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  await key("rawKeyDown", "Process", "KeyZ", 229);
  await client.send("Input.imeSetComposition", { text: "资料/bao", selectionStart: 6, selectionEnd: 6 });
  await t.sleep(150);
  await key("rawKeyDown", "Process", "Enter", 229);
  await client.send("Input.insertText", { text: "资料/报" });
  await key("keyUp", "Enter", "Enter", 13);
  await t.sleep(400);
  const composed = await cardNow(t.page);
  t.check(composed?.value === "资料/报" && !(await folder.read("起点.html")).includes(">再加一个</a>"), "an input method's Enter commits its letters: the card stays, nothing written", say(composed));
  await t.press("End");
  await t.type("告.pdf");
  await t.press("Enter");
  await t.settle();
  t.check((await folder.read("起点.html")).includes('<a href="资料/报告.pdf">再加一个</a>'), "a path typed (资料/报告.pdf): a link to it, as typed", say(hrefsOf(await folder.read("起点.html"))));
  await client.detach().catch(() => {});

  // Words with a slash and no file's ending (a title's): Enter takes the first row.
  if (!(await selectWords(t, "第三个新链接", "第三个"))) return void t.fail("cannot select 第三个");
  await t.combo("Control", "k");
  await t.page.waitForSelector(".ge-link input", { visible: true, timeout: 5000 });
  await t.type("CI/CD 流程");
  const found = await waitFor(t, () => t.page.evaluate(() => document.querySelector(".ge-link .ge-pop-row[data-active]")?.textContent ?? "").then((text) => text.includes("CI/CD 流程说明")), 4000);
  t.check(found, "CI/CD 流程: its page found, the first row what Enter takes");
  await t.press("Enter");
  await t.settle();
  t.check((await folder.read("起点.html")).includes('<a href="流程.html">第三个</a>'), "Enter: the page of the first row", say(hrefsOf(await folder.read("起点.html"))));

  // A Markdown page: a space typed is %20, as "@" writes it; the field left as it was writes nothing.
  await openPage(t, folder.address("笔记/会议.md"));
  const markdown = await folder.read("笔记/会议.md");
  for (const words of ["空格文件", "第二篇"]) {
    await cardByKeys(t, words, { keep: true });
    await t.press("Enter");
    await t.sleep(300);
  }
  await t.sleep(1000);
  t.check((await folder.read("笔记/会议.md")) === markdown, "a Markdown page's card left as it was: nothing written");
  card = await cardByKeys(t, "空格文件", { keep: true });
  t.check(card?.value === "有%20空格.md", "its field: %20 as written", say(card));
  await t.page.$eval(".ge-link input", (input) => input.select());
  await t.type("有 空格2.md");
  await t.press("Enter");
  await t.settle();
  const written = await folder.read("笔记/会议.md");
  t.check(written.includes("[空格文件](有%20空格2.md)") && !written.includes("<有 空格2.md>"), "a space typed on a Markdown page: written %20", written.split("\n").find((line) => line.includes("空格文件")));
}

export async function linkAddressCopy(t, helpers) {
  const { waitFor } = helpers;
  await t.page.setViewport({ width: 1280, height: 900 });
  const file = await elsewhere(t);
  const folder = await addressFolder(t, helpers, "address-copy", file);
  const origin = new URL(t.home()).origin;
  // Both copies of one link: the card's (Ctrl+K, 复制链接) and the peek's (a rest, 复制链接).
  const both = async (words) => {
    const card = await cardByKeys(t, words, { keep: true });
    if (!card) return null;
    await pressCardCopy(t);
    const byCard = await lastCopied(t.page);
    await t.page.keyboard.press("Escape");
    await t.page.waitForFunction(() => !document.querySelector(".ge-link"), { timeout: 3000 }).catch(() => null);
    const peek = await restAt(t, waitFor, words);
    if (!peek) return { byCard, byPeek: null };
    await pressTool(t, t.page, "复制链接");
    const byPeek = await lastCopied(t.page);
    await leave(t, waitFor, t.page);
    return { byCard, byPeek };
  };
  await openPage(t, folder.address("起点.html"));
  await holdClipboard(t.page);
  const plan = `计划-${pageId(folder.ids["计划.html"])}`;
  const meeting = `会议-${pageId(folder.ids["笔记/会议.md"])}`;
  for (const [words, whole] of [["到计划", plan], ["目标这一段", `${plan}/b-goal-text`], ["会议记录", meeting], ["会议的结论", meeting], ["编码的计划", plan], ["报告附件", null], ["打不开的", null]]) {
    const got = await both(words);
    const same = Boolean(got) && got.byCard === got.byPeek;
    const right = whole ? Boolean(got?.byCard?.startsWith(`${origin}/#`) && got.byCard.includes(whole)) : got?.byCard === { 报告附件: "资料/报告.pdf", 打不开的: "不存在.html" }[words];
    t.check(same && right, `${words}: the card and the peek copy the same (${whole ? "the document's address" : "the link as written"})`, say(got));
  }
  t.check(await waitFor(t, async () => (await t.status()).includes("已复制链接"), 3000), "said 已复制链接", await t.status());
  // A Markdown page's.
  await openPage(t, folder.address("笔记/会议.md"));
  await holdClipboard(t.page);
  const second = `第二篇-${pageId(folder.ids["笔记/第二篇.md"])}`;
  for (const [words, whole] of [["第二篇", second], ["到计划", plan], ["报告", null]]) {
    const got = await both(words);
    const right = whole ? Boolean(got?.byCard?.includes(whole)) : got?.byCard === "../资料/报告.pdf";
    t.check(Boolean(got) && got.byCard === got.byPeek && right, `a Markdown page's ${words}: the card and the peek copy the same`, say(got));
  }
  // A vault's wikilinks: a note's address, a file's path; none for a note not there.
  const vault = await folderOf(t, helpers, "address-vault", {
    "首页.md": "# 首页\n\n去 [[笔记甲]]，看 [[笔记甲#小节|甲的小节]]，附件 [[附件.pdf]]，没有 [[还没有的笔记]]。\n",
    "笔记甲.md": "# 笔记甲\n\n正文。\n\n## 小节\n\n小节的字。\n",
    "附件.pdf": PDF,
  }, { vault: true });
  await openPage(t, vault.address("首页.md"));
  await holdClipboard(t.page);
  const atom = (href) => `main .doc-md-atom[data-md-href="${href}"]`;
  const rest = async (href) => {
    await t.page.mouse.move(2, 2);
    await t.sleep(150);
    const at = await t.page.$eval(atom(href), (node) => { node.scrollIntoView({ block: "center" }); const rect = node.getBoundingClientRect(); return { x: rect.left + Math.min(10, rect.width / 2), y: rect.top + rect.height / 2 }; });
    await t.page.mouse.move(at.x + 40, at.y + 60);
    await t.sleep(80);
    await t.page.mouse.move(at.x, at.y, { steps: 3 });
    return (await waitFor(t, async () => Boolean(await peekOf(t.page)), 4000)) ? peekOf(t.page) : null;
  };
  const note = `笔记甲-${pageId(vault.ids["笔记甲.md"])}`;
  for (const [href, shown, copied] of [["笔记甲", "笔记甲.md", note], ["笔记甲#小节", "笔记甲.md#小节", note], ["附件.pdf", "附件.pdf", "附件.pdf"]]) {
    const card = await rest(href);
    if (!card) {
      t.fail(`no peek on [[${href}]]`);
      continue;
    }
    await pressTool(t, t.page, "复制链接");
    const got = await lastCopied(t.page);
    t.check(card.path === shown && (copied === "附件.pdf" ? got === copied : Boolean(got?.startsWith(`${origin}/#`) && got.includes(copied))), `[[${href}]]: its path in gray (${shown}), 复制链接 ${copied}`, say({ card, got }));
    await leave(t, waitFor, t.page);
  }
  const none = await rest("还没有的笔记");
  t.check(none?.path === "还没有的笔记" && !none.tools.includes("复制链接"), "[[还没有的笔记]]: its name in gray, no 复制链接", say(none));
}

// The card's 复制链接, by a real click.
async function pressCardCopy(t) {
  const at = await t.page.$eval('.ge-link button[aria-label="复制链接"]', (node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(200);
}

export async function peekBlockLink(t, helpers) {
  const { waitFor } = helpers;
  await t.page.setViewport({ width: 1400, height: 860 });
  const start = gallery("起点", [
    '<p data-block-id="p1">块：<a class="k-block" href="计划.html#b-goal-text">目标这一段</a> 后文</p>',
    '<p data-block-id="p2">结尾。</p>',
  ].join("\n"));
  const folder = await sourceFolder(t, helpers, "block-link", { "起点.html": start, "计划.html": PLAN() });
  const startId = await folder.idOf("起点.html");
  const planId = await folder.idOf("计划.html");
  await folder.click("起点.html");
  let frame = await shownFrame(t, waitFor, startId);
  if (!frame) return void t.fail("起点 not shown");
  await frame.waitForSelector("html[data-ge-save]", { timeout: 15000 }).catch(() => null);
  // A rest on the link: the peek of that block (the document never opened: its record web-html, a heading of no id in it).
  const box = await (await frame.frameElement()).boundingBox();
  const at = await frame.$eval("main a.k-block", (node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + Math.min(10, rect.width / 2), y: rect.top + rect.height / 2 }; });
  await t.page.mouse.move(box.x + at.x + 40, box.y + at.y + 60);
  await t.sleep(80);
  await t.page.mouse.move(box.x + at.x, box.y + at.y, { steps: 3 });
  const came = await waitFor(t, async () => Boolean(await peekOf(frame)), 5000);
  const card = came ? await peekOf(frame) : null;
  t.check(card?.title === "计划" && card.path === "计划.html#b-goal-text" && card.words.includes("目标这一段的文字") && !card.words.includes("计划的第一段"), "the peek: that block's words, its address in gray", say(card));
  await t.page.mouse.move(3, 3, { steps: 2 });
  await waitFor(t, async () => !(await peekOf(frame)), 2000);
  // A click: the document opened at that block, nothing said of a block not there.
  const toasts = [];
  await t.page.mouse.click(box.x + at.x, box.y + at.y);
  const arrived = await waitFor(t, async () => {
    const shown = await shownFrame(t, waitFor, planId, null, 500);
    if (!shown) return false;
    frame = shown;
    return shown.evaluate(() => window.__gallerySelected?.()[0]?.getAttribute("data-block-id") === "b-goal-text").catch(() => false);
  }, 15000);
  toasts.push(await t.status());
  t.check(arrived, "a click: 计划 opened at that block", say(toasts));
  t.check(!toasts.join().includes("这个块已经不在了"), "nothing said of a block not there", say(toasts));
}
