import fs from "node:fs/promises";
import path from "node:path";
import { Z } from "../../../src/shared/layers.mjs";
import { pageId } from "../../../src/shared/page-links.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { sourceFolder } from "./source-view.mjs";
import { say, state as splitState } from "./split-view-nav.mjs";
import { studioPath } from "./studio-places.mjs";

// A link's peek and its clicks (0.5.2 双链: src/editor/page/links/peek.mjs, links/index.mjs, folder-links.mjs; docs/editor.md "Peeks",
// docs/folders.md "Links, peeks and backlinks"). A pointer that moved onto a link to something of the folder and rested 600ms brings a
// card of what it leads to (none before, none for a still pointer), 360 wide, at most 320 high, of the cards' layer (Z.card), no border;
// it goes 300ms after the pointer left the link and the card. What it shows is the folder's runtime's (GET /__gallery/folder/peek:
// src/server/folder-peek.mjs), read only.
// - peekChip: a Gallery document's page block (a.doc-link-mention): its target's title and words, its address in gray, 复制链接 and
//   打开 (a page block has no link card), which goes there; the card leaves.
// - peekWikilink: a vault's wikilinks: the note's words, in gray its path (a section's #part after it), a section's words alone, a
//   note not there yet 还没有这篇笔记 with no 复制链接 or 打开, its name in gray; a link of a note an embed shows opened, from another
//   folder of the vault: 复制链接 copies the address of the note it leads to there, not of the one of its name beside this page.
// - peekMarkdownLink: a plain folder's Markdown page: a relative link brings the peek (复制链接, 编辑链接 and 打开, its address in
//   gray), 编辑链接 swaps it for the link's card, its field taking the focus; a web address keeps its address card (.ge-link), no peek.
// - peekPicture: a link to a picture of the folder: the picture, drawn.
// - peekFileFacts: a link to a PDF of the folder: its kind, size and time, none of its bytes shown, its address in gray.
// - peekNoWrite: a Markdown page and a Gallery page: a peek brought and left, the files as they were, no POST on its way, the card
//   outside `main`, the editor's own (data-doc-dev); a word typed before it undone by one Ctrl+Z.
// - peekNotNested: a wikilink in a note a peek shows: resting on it brings no second card, a click on it goes nowhere.
// - linkTabsBrowser: the browser's workbench (no desktop app): a link of a Gallery document, of a plain Markdown page and a vault's
//   wikilink clicked with Ctrl opens a tab of the window's, with the middle button a tab too, with Alt the split's other side, and no
//   browser's tab opened.
// - vaultCreateOnClick: a vault's pale wikilink clicked: the note made at the vault's root (app.json's newFileLocation none), empty, and
//   opened; the link no longer pale.

const PEEK = ".ge-peek";
// A picture of 2 × 2 pixels.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mP8z8Dwn4GBgYGJAQoAAP//AwBJBwT9eT0+AAAAAElFTkSuQmCC", "base64");
const PDF = "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n";

// A folder of `files` (relative path -> text or bytes) under the run's root, registered (a vault with `vault`: its .obsidian/app.json
// `app`), the workbench open: { root, folder, ids (path -> doc id), address(path): its page's address, read(path) }.
export async function folderOf(t, { openHome, workbenchPost }, name, files, { vault = false, app = {} } = {}) {
  const root = path.join(t.root, name);
  for (const [relative, body] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await fs.writeFile(path.join(root, relative), body);
  }
  if (vault) {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), `${JSON.stringify(app)}\n`);
  }
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${name} registered`);
  const dirs = [...new Set(Object.keys(files).map((relative) => path.posix.dirname(relative)).map((dir) => (dir === "." ? "" : dir)))];
  // (0.5.4 lists a folder's names first and its documents' ids as they are read: asked again until each document has its own)
  const documents = Object.keys(files).filter((relative) => /\.(md|html)$/i.test(relative));
  let ids = {};
  for (let tries = 0; tries < 60; tries++) {
    ids = await t.page.evaluate(async (id, dirs) => {
      const level = async (dir) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json()).documents?.map((each) => [each.path, each.id]) ?? [];
      return Object.fromEntries((await Promise.all(dirs.map(level))).flat());
    }, folder.id, dirs);
    if (documents.every((relative) => ids[relative])) break;
    await t.sleep(250);
  }
  const address = (relative) => `${new URL(t.home()).origin}/~${folder.id}/generated/${ids[relative]}.html`;
  return { root, folder, ids, address, read: (relative) => fs.readFile(path.join(root, relative), "utf8") };
}

// The page at `address`, its editor started.
export async function openPage(t, address) {
  await t.page.goto(address, { waitUntil: "load" });
  await t.ready();
  await t.page.mouse.move(2, 2);
  await t.sleep(200);
}

// The peek's card in `where` (a page or a frame) as it stands, or null.
export const peekOf = (where) => where.evaluate(() => {
  const node = document.querySelector(".ge-peek");
  if (!node) return null;
  const style = getComputedStyle(node);
  const image = node.querySelector(".ge-peek-picture img");
  return {
    count: document.querySelectorAll(".ge-peek").length,
    title: node.querySelector(".ge-peek-title")?.textContent ?? "", path: node.querySelector(".ge-peek-path")?.textContent ?? "",
    words: node.querySelector(".ge-peek-body")?.innerText ?? "", note: node.querySelector(".ge-peek-note")?.textContent ?? "",
    tools: [...node.querySelectorAll(".ge-peek-tool")].map((button) => button.getAttribute("aria-label")),
    width: node.offsetWidth, height: node.offsetHeight, z: Number(style.zIndex), border: style.borderTopWidth, radius: style.borderTopLeftRadius, shadow: style.boxShadow !== "none",
    inMain: Boolean(node.closest("main")), dev: node.hasAttribute("data-doc-dev"),
    picture: image ? { done: image.complete, width: image.naturalWidth } : null,
    facts: Object.fromEntries([...node.querySelectorAll(".ge-peek-facts dt")].map((term) => [term.textContent, term.nextElementSibling?.textContent ?? ""])),
  };
});

// Where element `selector` of `where` (the page or a frame of it) stands in the page's coordinates: { x, y } near its start.
export async function pointOf(t, where, selector) {
  const offset = where === t.page ? { x: 0, y: 0 } : await (await where.frameElement()).boundingBox();
  const at = await where.$eval(selector, (node) => {
    node.scrollIntoView({ block: "center" });
    const rect = node.getClientRects()[0] ?? node.getBoundingClientRect();
    return { x: rect.left + Math.min(10, rect.width / 2), y: rect.top + rect.height / 2 };
  });
  return { x: offset.x + at.x, y: offset.y + at.y };
}

// The pointer moved onto `selector` (from a little below it) and left there: whether a card stood at 300ms (none should), then the
// card once it came (in `within` ms), or null.
export async function restOn(t, waitFor, where, selector, { within = 4000 } = {}) {
  const at = await pointOf(t, where, selector);
  await t.page.mouse.move(at.x + 40, at.y + 60);
  await t.sleep(80);
  await t.page.mouse.move(at.x, at.y, { steps: 3 });
  await t.sleep(300);
  const early = await peekOf(where);
  await waitFor(t, async () => Boolean(await peekOf(where)), within);
  return { early, card: await peekOf(where) };
}

// The pointer taken away: whether the card went (within a second).
export async function leave(t, waitFor, where) {
  await t.page.mouse.move(3, 3, { steps: 2 });
  return waitFor(t, async () => !(await peekOf(where)), 1500);
}

// A press on the card's button `label` (`key` held, the `button` given).
export async function pressTool(t, where, label, { key = null, button = "left" } = {}) {
  const at = await pointOf(t, where, `.ge-peek .ge-peek-tool[aria-label="${label}"]`);
  await t.page.mouse.move(at.x, at.y, { steps: 2 });
  if (key) await t.page.keyboard.down(key);
  await t.page.mouse.click(at.x, at.y, { button });
  if (key) await t.page.keyboard.up(key);
  await t.sleep(300);
}

// The look every card has: 360 wide, at most 320 high, the cards' layer, no border, rounded, a shadow, outside `main`, the editor's own.
function checkLook(t, card, where) {
  t.check(card.width === 360 && card.height <= 320 && card.z === Z.card && card.border === "0px" && card.radius !== "0px" && card.shadow, `${where}: 360 wide, at most 320 high, the cards' layer, no border, rounded, a shadow`, say(card));
  t.check(!card.inMain && card.dev, `${where}: outside the document, the editor's own`, say(card));
}

export async function peekChip(t, { waitFor }) {
  t.newReport("target", "目标页");
  await t.agentEdit((text) => text.replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>\n    <header class="doc-header"><h1 class="doc-title">目标页</h1></header>\n    <p>目标页的第一段。</p>\n    <h2>一节</h2>\n    <p>一节里的话。</p>\n    <ol><li>第一步<ul><li>细一点</li></ul></li><li>第二步</li></ol>\n  </main>`), "target");
  const target = /<meta name="gallery:id" content="([^"]+)"/.exec(await t.read("target"))?.[1];
  await t.agentEdit((text) => text.replace("</main>", `<p>去看 <a class="doc-link-mention" href="../${studioPath(t, "target")}" data-doc-target="${target}"><span class="doc-link-mention-icon"></span>目标页</a> 吧。</p>\n</main>`));
  await t.open();
  await t.page.mouse.move(2, 2);
  const { early, card } = await restOn(t, waitFor, t.page, "main a.doc-link-mention");
  t.check(!early, "no card before the rest is over", say(early));
  if (!card) return void t.fail("resting on a page block brought no card");
  t.check(card.title === "目标页" && card.words.includes("目标页的第一段") && card.words.includes("一节里的话"), "its target's title and words", say(card));
  // Its items as the server said them (depth, ordered): a numbered list numbered, an item under an item nested in it.
  const lists = await t.page.$$eval(".ge-peek-body :is(ol, ul)", (nodes) => nodes.map((list) => `${list.localName}>${list.parentElement.localName}:${list.children.length}:${list.firstElementChild?.firstChild?.textContent ?? ""}`));
  t.check(lists.join() === "ol>div:2:第一步,ul>li:1:细一点", "a numbered list numbered, an item under an item nested", say(lists));
  t.check(card.tools.join() === "复制链接,打开", "复制链接 and 打开 (a page block has no link card: no 编辑链接)", say(card.tools));
  t.check(card.path === `../${studioPath(t, "target")}`, "in gray its address as the file writes it", say(card));
  t.check(!(await t.page.$(".ge-link")), "no link card");
  checkLook(t, card, "a page block's card");
  // Into the card and back: it stays; away: it goes.
  const box = await t.page.$eval(PEEK, (node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + 60 }; });
  await t.page.mouse.move(box.x, box.y, { steps: 4 });
  await t.sleep(600);
  t.check(Boolean(await peekOf(t.page)), "the pointer in the card: it stays");
  t.check(await leave(t, waitFor, t.page), "the pointer gone from link and card: it goes");
  // 打开: the page goes to its target (a page by itself, no workbench: the page itself goes there).
  const again = await restOn(t, waitFor, t.page, "main a.doc-link-mention");
  if (!again.card) return void t.fail("no card the second time");
  await pressTool(t, t.page, "打开");
  t.check(await waitFor(t, () => t.page.url().includes(`/generated/${t.fileId("target")}.html`), 10000), "打开 goes to its target", t.page.url());
}

export async function peekWikilink(t, helpers) {
  const { waitFor } = helpers;
  const vault = await folderOf(t, helpers, "peek-vault", {
    "首页.md": "# 首页\n\n去 [[另一篇]]，看 [[另一篇#小节]]，还有 [[没有的笔记]]。\n\n![[子/甲]]\n",
    "另一篇.md": "# 另一篇\n\n第一段的话。\n\n## 小节\n\n小节里的话。\n\n## 后面\n\n后面的话。\n",
    // A note an embed shows opened, in another folder of the vault, its link to 乙.md that folder's 乙 (one of its name beside this page).
    "子/甲.md": "# 甲\n\n甲的话，见 [乙的链接](乙.md)。\n",
    "子/乙.md": "# 子里的乙\n\n子里的乙的话。\n",
    "乙.md": "# 外面的乙\n\n外面的乙的话。\n",
  }, { vault: true });
  await openPage(t, vault.address("首页.md"));
  const atom = (href) => `main .doc-md-atom[data-md-href="${href}"]`;
  let { early, card } = await restOn(t, waitFor, t.page, atom("另一篇"));
  t.check(!early, "no card before the rest is over");
  if (!card) return void t.fail("resting on a wikilink brought no card");
  t.check(card.title === "另一篇" && card.words.includes("第一段的话") && card.tools.join() === "复制链接,打开", "the note's title and words, 复制链接 and 打开", say(card));
  t.check(card.path === "另一篇.md", "in gray the path of the note it found", say(card));
  t.check(!card.tools.includes("编辑链接"), "a wikilink's card has no 编辑链接 (its atom is read only)", say(card.tools));
  checkLook(t, card, "a wikilink's card");
  t.check(await leave(t, waitFor, t.page), "it goes");
  ({ card } = await restOn(t, waitFor, t.page, atom("另一篇#小节")));
  t.check(Boolean(card) && card.words.includes("小节里的话") && !card.words.includes("第一段的话") && !card.words.includes("后面的话"), "a section's link: that section's words alone", say(card));
  t.check(card?.path === "另一篇.md#小节", "in gray its path and its section", say(card));
  await leave(t, waitFor, t.page);
  ({ card } = await restOn(t, waitFor, t.page, atom("没有的笔记")));
  t.check(Boolean(card) && card.note === "还没有这篇笔记" && card.tools.length === 0, "a note not there yet: 还没有这篇笔记, no 复制链接 and no 打开", say(card));
  t.check(card?.path === "没有的笔记", "in gray its name as written", say(card));
  await leave(t, waitFor, t.page);
  // A link of the note the embed shows: its address that note's (乙.md beside 子/甲.md), its copy the address of 子/乙.md, never of
  // the 乙.md beside this page, which this page's list would read it as.
  await t.page.evaluate(() => {
    window.__copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { window.__copied.push(text); } } });
  });
  const inner = 'main [data-ge-embed-from] a[href="乙.md"]';
  if (!(await waitFor(t, async () => Boolean(await t.page.$(inner)), 8000))) return void t.fail("the embed shows no link of its note");
  ({ card } = await restOn(t, waitFor, t.page, inner));
  t.check(card?.title === "乙" && card.words.includes("子里的乙的话") && card.path === "乙.md", "a link of the note an embed shows: the note it leads to there, its address as that note writes it", say(card));
  if (card) {
    await pressTool(t, t.page, "复制链接");
    const copied = await t.page.evaluate(() => window.__copied.at(-1) ?? "");
    t.check(copied.includes(`乙-${pageId(vault.ids["子/乙.md"])}`) && !copied.includes(pageId(vault.ids["乙.md"])), "复制链接: the address of the note it leads to (子/乙.md), not of the one of its name beside the page", say({ copied, sub: pageId(vault.ids["子/乙.md"]), beside: pageId(vault.ids["乙.md"]) }));
    t.check(await waitFor(t, async () => (await t.status()).includes("已复制链接"), 3000), "said 已复制链接", await t.status());
    await leave(t, waitFor, t.page);
  }
  // 打开 on the note's card: the page goes there.
  ({ card } = await restOn(t, waitFor, t.page, atom("另一篇")));
  if (card) {
    await pressTool(t, t.page, "打开");
    t.check(await waitFor(t, () => t.page.url().includes(`/generated/${vault.ids["另一篇.md"]}.html`), 10000), "打开 goes to the note", t.page.url());
  }
}

export async function peekMarkdownLink(t, helpers) {
  const { waitFor } = helpers;
  const plain = await folderOf(t, helpers, "peek-plain", {
    "a.md": "# A\n\n去 [到 B](b.md) 和 [一个网页](https://example.com/)。\n",
    "b.md": "# B\n\nB 的第一段。\n",
  });
  await openPage(t, plain.address("a.md"));
  const { early, card } = await restOn(t, waitFor, t.page, 'main a[href="b.md"]');
  t.check(!early, "no card before the rest is over");
  if (!card) return void t.fail("resting on a relative link brought no card");
  // A Markdown note's title is its file's name (as its tab and the sidebar say it); its big title, not its name, heads its words.
  t.check(card.title === "b" && /^B\s/.test(card.words) && card.words.includes("B 的第一段"), "its document's title and words", say(card));
  t.check(card.tools.join() === "复制链接,编辑链接,打开", "复制链接, 编辑链接 and 打开", say(card.tools));
  t.check(card.path === "b.md", "in gray its address as the file writes it", say(card));
  t.check(!(await t.page.$(".ge-link")), "no link card beside it");
  checkLook(t, card, "a Markdown link's card");
  await pressTool(t, t.page, "编辑链接");
  const swapped = await t.page.evaluate(() => ({ peek: Boolean(document.querySelector(".ge-peek")), card: Boolean(document.querySelector(".ge-link")), focus: document.activeElement === document.querySelector(".ge-link input") }));
  t.check(!swapped.peek && swapped.card && swapped.focus, "编辑链接: the link's card in its place, its field with the focus", say(swapped));
  await t.press("Escape");
  await t.page.mouse.move(2, 2);
  await t.sleep(400);
  // A web address: its address card, as before, no peek.
  const web = await pointOf(t, t.page, 'main a[href="https://example.com/"]');
  await t.page.mouse.move(web.x + 40, web.y + 60);
  await t.sleep(80);
  await t.page.mouse.move(web.x, web.y, { steps: 3 });
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".ge-link"))), 4000), "a web address: its address card");
  t.check(!(await peekOf(t.page)), "and no peek");
}

export async function peekPicture(t, helpers) {
  const { waitFor } = helpers;
  const plain = await folderOf(t, helpers, "peek-picture", { "a.md": "# A\n\n看 [这张图](图/点.png)。\n", "图/点.png": PNG });
  await openPage(t, plain.address("a.md"));
  const { card } = await restOn(t, waitFor, t.page, 'main a[href="图/点.png"]');
  if (!card) return void t.fail("resting on a picture's link brought no card");
  t.check(await waitFor(t, async () => (await peekOf(t.page))?.picture?.width === 2, 4000), "the picture, drawn", say(await peekOf(t.page)));
  t.check(card.title === "点.png" && card.tools.includes("打开"), "its name, 打开", say(card));
  checkLook(t, card, "a picture's card");
}

export async function peekFileFacts(t, helpers) {
  const { waitFor } = helpers;
  const plain = await folderOf(t, helpers, "peek-facts", { "a.md": "# A\n\n看 [报告](资料/报告.pdf)。\n", "资料/报告.pdf": PDF });
  await openPage(t, plain.address("a.md"));
  const { card } = await restOn(t, waitFor, t.page, 'main a[href="资料/报告.pdf"]');
  if (!card) return void t.fail("resting on a PDF's link brought no card");
  t.check(card.title === "报告.pdf" && card.path === "资料/报告.pdf", "its name, its address in gray", say(card));
  t.check(card.facts["类型"] === "PDF" && /字节|KB/.test(card.facts["大小"] ?? "") && Boolean(card.facts["修改时间"]), "its kind, size and time", say(card.facts));
  t.check(!card.words.includes("%PDF"), "none of its bytes shown", say(card.words));
}

export async function peekNoWrite(t, helpers) {
  const { waitFor } = helpers;
  const plain = await folderOf(t, helpers, "peek-nowrite", { "a.md": "# A\n\n第一段，去 [到 B](b.md)。\n\n第二段。\n", "b.md": "# B\n\nB 的话。\n" });
  const posts = [];
  const heard = (request) => { if (request.method() === "POST") posts.push(request.url()); };
  t.page.on("request", heard);
  try {
    // A Markdown page: a word typed first, then a peek brought and left; one Ctrl+Z takes the word back, the file as it was.
    await openPage(t, plain.address("a.md"));
    const before = await plain.read("a.md");
    await t.caret("第二段", { after: "第二段" });
    await t.type("字");
    await t.settle();
    t.check((await plain.read("a.md")).includes("第二段字"), "the word typed written");
    posts.length = 0;
    const { card } = await restOn(t, waitFor, t.page, 'main a[href="b.md"]');
    t.check(Boolean(card), "a peek brought");
    await t.page.mouse.move(2, 2);
    await t.sleep(1200);
    t.check(posts.length === 0, "no POST while it stood", say(posts));
    t.check(!(await t.dirty()), "nothing waits to be saved");
    await t.caret("第二段", { after: "第二段字" });
    await t.combo("Control", "z");
    await t.settle();
    t.check((await plain.read("a.md")) === before, "one Ctrl+Z: the word gone, the file as it was (the peek no step of the undo)", await plain.read("a.md"));
    t.check((await plain.read("b.md")) === "# B\n\nB 的话。\n", "its target as it was");
    // A Gallery document's page block: brought and left, the file as it was, no POST.
    t.newReport("other", "另一页");
    const target = /<meta name="gallery:id" content="([^"]+)"/.exec(await t.read("other"))?.[1];
    await t.agentEdit((text) => text.replace("</main>", `<p>去 <a class="doc-link-mention" href="../${studioPath(t, "other")}" data-doc-target="${target}"><span class="doc-link-mention-icon"></span>另一页</a>。</p>\n</main>`));
    await t.open();
    const file = await t.read();
    const other = await t.read("other");
    posts.length = 0;
    const gallery = await restOn(t, waitFor, t.page, "main a.doc-link-mention");
    t.check(Boolean(gallery.card), "a Gallery page block's peek brought");
    await t.page.mouse.move(2, 2);
    await t.sleep(1200);
    t.check(posts.length === 0, "no POST while it stood", say(posts));
    t.check((await t.read()) === file && (await t.read("other")) === other, "the page's file and its target's as they were");
  } finally {
    t.page.off("request", heard);
  }
}

export async function peekNotNested(t, helpers) {
  const { waitFor } = helpers;
  const vault = await folderOf(t, helpers, "peek-nested", {
    "首页.md": "# 首页\n\n去 [[甲]]。\n",
    "甲.md": "# 甲\n\n甲的话，见 [[乙]] 和 [乙的链接](乙.md)。\n",
    "乙.md": "# 乙\n\n乙的话。\n",
  }, { vault: true });
  await openPage(t, vault.address("首页.md"));
  const { card } = await restOn(t, waitFor, t.page, 'main .doc-md-atom[data-md-href="甲"]');
  if (!card) return void t.fail("resting on [[甲]] brought no card");
  t.check(card.title === "甲" && card.words.includes("甲的话"), "甲's card", say(card));
  const inner = await t.page.$(`${PEEK} [data-md-href="乙"], ${PEEK} a[href]`);
  if (!inner) return void t.fail("甲's card shows none of its links", say(card));
  const at = await inner.evaluate((node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + Math.min(6, rect.width / 2), y: rect.top + rect.height / 2 }; });
  await t.page.mouse.move(at.x, at.y, { steps: 4 });
  await t.sleep(1500);
  const still = await peekOf(t.page);
  t.check(still?.count === 1 && still.title === "甲", "resting on a link in the card: no second card, the first stays", say(still));
  const url = t.page.url();
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(800);
  t.check(t.page.url() === url, "a click on it goes nowhere", t.page.url());
}

export async function linkTabsBrowser(t, helpers) {
  const { openHome, waitFor } = helpers;
  await t.page.setViewport({ width: 1400, height: 820 });
  const context = t.page.browserContext();
  const born = [];
  const heard = (target) => { if (target.type() === "page") born.push(target); };
  context.on("targetcreated", heard);
  // The frame showing document `id` in any pane, drawn and ready, or null.
  const frameOf = async (id) => {
    let found = null;
    await waitFor(t, async () => {
      for (const handle of await t.page.$$(".report-view > iframe.report-frame:not([data-pending])")) {
        const src = await handle.evaluate((node) => node.getAttribute("src") ?? "");
        if (!src.includes(`/generated/${id}.html`)) continue;
        const frame = await handle.contentFrame();
        if (frame && (await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector("html[data-ge-save]"))).catch(() => false))) found = frame;
      }
      return Boolean(found);
    }, 15000);
    return found;
  };
  // One split no more, one tab left (the active one's).
  const reset = async () => {
    await t.page.evaluate(async () => {
      await (await import("/src/workbench/app/state/splitNav.ts")).unsplit();
      const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
      await (await import("/src/workbench/app/state/navigation.ts")).closeOtherTabs(tabsStore.get().active);
    });
    await waitFor(t, async () => { const now = await splitState(t); return !now.other && now.tabs.length === 1; }, 8000);
  };
  // A click on `selector` of the page `id` shows, `key` held, the `button` given.
  const clickIn = async (id, selector, { key = null, button = "left" } = {}) => {
    const frame = await frameOf(id);
    if (!frame) return false;
    await t.page.mouse.move(2, 2);
    const at = await pointOf(t, frame, selector);
    if (key) await t.page.keyboard.down(key);
    await t.page.mouse.click(at.x, at.y, { button });
    if (key) await t.page.keyboard.up(key);
    return true;
  };
  // A page's three links (`open` shows it, `id` its doc id, `links` [selector, doc id] three times): Ctrl+click a tab, the middle
  // button a tab, Alt+click the split's other side; no browser's tab.
  const kinds = async (where, open, id, links) => {
    await reset();
    await open();
    if (!(await frameOf(id))) return void t.fail(`${where}: the page not shown`);
    const [[ctrl, ctrlId], [middle, middleId], [alt, altId]] = links;
    const tabs = (await splitState(t)).tabs.length;
    t.check(await clickIn(id, ctrl, { key: "Control" }), `${where}: Ctrl+click`);
    t.check(await waitFor(t, async () => (await splitState(t)).tabs.length === tabs + 1, 8000) && Boolean(await frameOf(ctrlId)), `${where}: Ctrl+click opens a tab of the window's, its document shown`, say(await splitState(t)));
    await open();
    t.check(await clickIn(id, middle, { button: "middle" }), `${where}: the middle button`);
    t.check(await waitFor(t, async () => (await splitState(t)).tabs.length === tabs + 2, 8000) && Boolean(await frameOf(middleId)), `${where}: the middle button opens a tab of the window's, its document shown`, say(await splitState(t)));
    await open();
    t.check(await clickIn(id, alt, { key: "Alt" }), `${where}: Alt+click`);
    t.check(await waitFor(t, async () => Boolean((await splitState(t)).other), 8000) && Boolean(await frameOf(altId)) && Boolean(await frameOf(id)), `${where}: Alt+click opens it in the split's other side, the page staying in its own`, say(await splitState(t)));
    t.check(born.length === 0, `${where}: no browser's tab`, String(born.length));
  };
  try {
    // A Gallery document of the studio.
    for (const [slug, title] of [["tb1", "标签一"], ["tb2", "标签二"], ["tb3", "标签三"]]) t.newReport(slug, title);
    await t.agentEdit((text) => text.replace("</main>", `<p>去 ${["tb1", "tb2", "tb3"].map((slug) => `<a class="to-${slug}" href="../${studioPath(t, slug)}">${slug}</a>`).join("、")}。</p>\n</main>`));
    await openHome(t);
    t.check(await t.page.evaluate(() => window.galleryDesktop === undefined), "a browser's window");
    const sampleRow = `.row.folder-doc[data-scope="folder"][data-path="${studioPath(t)}"]`;
    const openSample = async () => {
      await t.page.waitForSelector(`${sampleRow}, .row.folder-dir[data-scope="folder"][data-path="${path.posix.dirname(studioPath(t))}"]`, { timeout: 15000 });
      if (!(await t.page.$(sampleRow))) await t.page.evaluate((dir) => document.querySelector(`${dir} .row-chevron`)?.click(), `.row.folder-dir[data-scope="folder"][data-path="${path.posix.dirname(studioPath(t))}"]`);
      await t.page.waitForSelector(sampleRow, { timeout: 10000 });
      await t.page.evaluate((row) => document.querySelector(row).click(), sampleRow);
    };
    await kinds("a Gallery document", openSample, t.fileId(), [["a.to-tb1", t.fileId("tb1")], ["a.to-tb2", t.fileId("tb2")], ["a.to-tb3", t.fileId("tb3")]]);
    // A plain folder's Markdown page.
    const plain = await sourceFolder(t, helpers, "tabs-plain", { "a.md": "# A\n\n去 [到 B](b.md)、[到 C](c.md) 和 [到 D](d.md)。\n", "b.md": "# B\n\nB 的话。\n", "c.md": "# C\n\nC 的话。\n", "d.md": "# D\n\nD 的话。\n" });
    const ids = {};
    for (const name of ["a.md", "b.md", "c.md", "d.md"]) ids[name] = await plain.idOf(name);
    await kinds("a plain Markdown page", () => plain.click("a.md"), ids["a.md"], ["b.md", "c.md", "d.md"].map((name) => [`main a[href="${name}"]`, ids[name]]));
    // A vault's wikilinks.
    const vault = await sourceFolder(t, helpers, "tabs-vault", { "首页.md": "# 首页\n\n去 [[乙]]、[[丙]] 和 [[丁]]。\n", "乙.md": "# 乙\n\n乙的话。\n", "丙.md": "# 丙\n\n丙的话。\n", "丁.md": "# 丁\n\n丁的话。\n", ".obsidian/app.json": "{}\n" });
    const notes = {};
    for (const name of ["首页.md", "乙.md", "丙.md", "丁.md"]) notes[name] = await vault.idOf(name);
    await kinds("a vault's wikilinks", () => vault.click("首页.md"), notes["首页.md"], ["乙", "丙", "丁"].map((name) => [`main .doc-md-atom[data-md-href="${name}"]`, notes[`${name}.md`]]));
  } finally {
    context.off("targetcreated", heard);
  }
}

export async function vaultCreateOnClick(t, helpers) {
  const { waitFor } = helpers;
  const vault = await folderOf(t, helpers, "make-vault", { "首页.md": "# 首页\n\n去 [[新的笔记]] 看看。\n", "子/放着.md": "# 放着\n\n放着的话。\n" }, { vault: true });
  await openPage(t, vault.address("首页.md"));
  const atom = 'main .doc-md-atom[data-md-href="新的笔记"]';
  const pale = () => t.page.$eval(atom, (node) => getComputedStyle(node).opacity !== "1" || (document.querySelector("style[data-ge-folder-links]")?.textContent ?? "").includes("新的笔记"));
  t.check(await waitFor(t, pale, 5000), "the link to a note not there drawn pale");
  const before = await t.page.url();
  const at = await pointOf(t, t.page, atom);
  await t.page.mouse.click(at.x, at.y);
  const made = path.join(vault.root, "新的笔记.md");
  t.check(await waitFor(t, () => fs.stat(made).then(() => true, () => false), 8000), "the note made at the vault's root");
  t.check((await fs.readFile(made, "utf8").catch(() => null)) === "", "empty, as Obsidian makes it");
  t.check(await waitFor(t, () => t.page.url() !== before && t.page.url().includes("/generated/"), 10000), "and opened", t.page.url());
  await t.ready().catch(() => {});
  // Back on the page: the link no longer pale.
  await openPage(t, before);
  t.check(await waitFor(t, async () => !(await pale()), 8000), "the link no longer pale");
}
