import fs from "node:fs/promises";
import path from "node:path";
import { DEMO, makeDemo } from "./subpages.mjs";

// The link menu (0.5.2 双链, docs/editor.md "Links", docs/folders.md "Links, peeks and backlinks"): "@" and "[[" one menu, the
// folder's files under its pages, 新建「…」 where words name no page, "[[" reading "#", "|" and "]]".
// - wikiMenuGallery: a Gallery document's "[[": the hint, the rows, Enter a page block; "]]" the page named whole; "|" a plain link of
//   its words; a name of no page left as typed; "[[" alone and Enter an ordinary Enter; Esc; a space after it; "[[]]"; nothing of what
//   is typed in the file while it stands.
// - wikiMenuIme: 【【 and ［［ as an input method types them (Input.insertText), 】】 ending it; ＠ still "@".
// - wikiMenuNew: 新建「…」 (a Gallery document's page under it; a Markdown page's note under it, written as a page block
//   [标题](路径)<!-- gallery:mention -->), never chosen by Enter alone; "@" on a Markdown page and "[[…]]" there, byte for byte.
// The three below ask the folder (GET link-files, link-headings, link-for: src/server/folder-link-menu.mjs) and wait for it:
// - mentionFiles: a folder's PDF and picture under 文件 below 页面, a plain link of its name; "@" not given up while files match.
// - wikiMenuTargets: "[[x#" a page's headings (a Gallery document's block, a Markdown page's slug: 标题 > 章节).
// - wikiMenuVault: a vault's "[[" as the vault writes it: [[a]], [[a|b]], [[a#h]], a note not there [[name]], ![[a]], in a cell \|;
//   a picture's embed alone in its paragraph said, its text kept.
// - wikiMenuPlain: a plain Markdown page's "[[" and "@": a page's page block, a PDF's and a picture's plain link (a space %20), an alias's
//   plain link of no comment, byte for byte.
// - wikiMenuCancel: a vault's "[[x" given up (Esc, the caret leaving) stays as its text, written as it is; nothing in the file while
//   the menu stands.
// Pictures (GALLERY_TEST_SHOTS=<folder>): light and dark.

const exists = (file) => fs.stat(file).then(() => true, () => false);
const docRow = (folder, relative) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${relative}"]`;
const docIdOf = (t, folder, relative) => t.page.evaluate(async ({ id, relative }) => {
  const dir = relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "";
  const tree = await (await fetch(`/~${id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json();
  return tree.documents?.find((doc) => doc.path === relative)?.id ?? null;
}, { id: folder.id, relative });

/** The frame of document `docId` open in the workbench, its editor started */
async function frameOfDoc(t, waitFor, docId) {
  let frame = null;
  await waitFor(t, () => { frame = t.page.frames().find((each) => each.url().includes(docId)) ?? null; return Boolean(frame); }, 15000);
  await frame.waitForSelector("[data-doc-ready]", { timeout: 15000 });
  await frame.waitForSelector("html[data-ge-editing][data-ge-save]", { timeout: 15000 });
  await t.sleep(300);
  return frame;
}
/** Document `relative` of `folder` opened in the workbench: its frame */
async function openDoc(t, { waitFor }, folder, relative) {
  const docId = await docIdOf(t, folder, relative);
  await t.page.click(`${docRow(folder, relative)} .row-title`);
  return frameOfDoc(t, waitFor, docId);
}
/** The caret at the end of the first block of `on` (a page or a frame) holding `words` */
async function caretAtEnd(on, words) {
  await on.evaluate((words) => {
    const host = [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((node) => node.textContent.includes(words) && node.getClientRects().length > 0);
    host.scrollIntoView({ block: "center" });
    host.focus();
    const range = document.createRange();
    range.selectNodeContents(host);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, words);
  await new Promise((done) => setTimeout(done, 80));
}
/** What the menu shows in `on`: open, its rows' labels, its titles, the highlighted row, the field over what is typed and its hint */
const menuOf = (on) => on.evaluate(() => {
  const pop = document.querySelector(".ge-pop:not([hidden])");
  return {
    open: Boolean(pop),
    rows: [...(pop?.querySelectorAll(".ge-pop-row .ge-pop-label") ?? [])].map((node) => node.textContent),
    titles: [...(pop?.querySelectorAll(".ge-pop-title") ?? [])].map((node) => node.textContent),
    first: pop?.querySelector(".ge-pop-row[data-active] .ge-pop-label")?.textContent ?? null,
    field: document.querySelectorAll(".ge-at").length,
    hint: document.querySelector(".ge-at")?.textContent ?? "",
  };
});
const lineOf = (on, words) => on.evaluate((words) => [...document.querySelectorAll("main p, main td")].find((node) => node.textContent.startsWith(words))?.innerHTML ?? null, words);
const settled = (on) => on.waitForFunction(() => document.documentElement.getAttribute("data-ge-save") === "saved", { timeout: 15000 }).then(() => true, () => false);
const toastSays = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast.show, .ge-toast")].map((node) => node.textContent).join(" | "));
// Pictures of a moment (GALLERY_TEST_SHOTS=<folder>), light and dark, the window as it is
async function momentShots(t, name) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(400);
    await t.page.evaluate(() => { for (const run of document.getAnimations()) { try { run.finish(); } catch { /* endless */ } } });
    await t.page.screenshot({ path: path.join(shots, `link-menu-${name}-${scheme}.png`), captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}
/** Types `text` a character at a time, as a reader does, the menu following each */
async function typeSlowly(t, text) {
  for (const char of text) {
    await t.page.keyboard.type(char);
    await t.sleep(90);
  }
  await t.sleep(200);
}
// A CDP session's input method on t.page: `insert(text)` what it commits.
async function inputMethod(t) {
  const client = await t.page.createCDPSession();
  return {
    async insert(text) {
      await client.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Process", code: "BracketLeft", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
      await client.send("Input.insertText", { text });
      await t.sleep(150);
    },
  };
}

/**
 * wikiMenuGallery: on a Gallery document "[[" opens the menu as "@" does (its hint 链接到页面或文件…), Enter takes the first row (a
 * page block), "]]" the page named whole, "|" its words a plain link; a name of no page, "[[]]", "[[" alone and Enter, Esc and a
 * space after it leave what is typed as text. While it stands nothing of it is in the file.
 */
export async function wikiMenuGallery(t, { pageOf, hrefOf, targetOf }) {
  const { page } = t;
  t.newReport("weekly", "周报汇总");
  t.newReport("plan", "方案");
  await t.agentEdit(pageOf("双链", ["第一段", "第二段", "第三段", "第四段", "第五段", "第六段", "第七段", "第八段"].map((words) => `<p>${words}</p>`).join("\n    ")));
  await t.open();
  const before = await t.read();
  await t.caret("第一段");
  await typeSlowly(t, "[[");
  let shown = await menuOf(page);
  t.check(shown.open && shown.field === 1 && shown.hint === "链接到页面或文件…", "[[ opens it, its hint", JSON.stringify(shown));
  t.check(shown.rows.includes("周报汇总") && shown.rows.includes("方案") && shown.first === null, "the pages listed, none highlighted before words", JSON.stringify(shown));
  await typeSlowly(t, "周");
  shown = await menuOf(page);
  t.check(shown.first === "周报汇总" && shown.hint === "" && shown.titles.length === 0, "a word: the page found first, no group titles with one group", JSON.stringify(shown));
  await momentShots(t, "1-wiki-gallery");
  await t.sleep(1800);
  t.check((await t.read()) === before, "standing two seconds: nothing of it in the file");
  await t.press("Enter");
  await t.sleep(200);
  let line = await lineOf(page, "第一段");
  t.check(line.includes(`href="${hrefOf(t, "weekly")}"`) && !line.includes("[["), "Enter: its page block in place of all of it", line);

  await t.caret("第二段");
  await typeSlowly(t, "[[方案]]");
  line = await lineOf(page, "第二段");
  t.check(line.includes(`href="${hrefOf(t, "plan")}"`) && line.includes("doc-link-mention") && !line.includes("]]") && !(await menuOf(page)).open, "]]: the page named whole", line);

  await t.caret("第三段");
  await typeSlowly(t, "[[周报汇总|这周]]");
  line = await lineOf(page, "第三段");
  t.check(line.endsWith(`<a href="${hrefOf(t, "weekly")}">这周</a>`), "|: a plain link of its words", line);

  await t.caret("第四段");
  await typeSlowly(t, "[[没有这一页]]");
  line = await lineOf(page, "第四段");
  t.check(line.endsWith("[[没有这一页]]") && !(await menuOf(page)).open, "a name of no page outside a vault: the text stays", line);

  await t.caret("第五段");
  await typeSlowly(t, "[[");
  const count = await page.$$eval("main p", (nodes) => nodes.length);
  await t.press("Enter");
  await t.sleep(200);
  t.check((await page.$$eval("main p", (nodes) => nodes.length)) === count + 1 && (await lineOf(page, "第五段")).endsWith("[["), "[[ alone and Enter: an ordinary Enter", await lineOf(page, "第五段"));

  await t.caret("第六段");
  await typeSlowly(t, "[[周");
  await t.press("Escape");
  t.check((await lineOf(page, "第六段")).endsWith("[[周") && !(await menuOf(page)).open, "Esc: the text stays", await lineOf(page, "第六段"));
  await t.caret("第七段");
  await typeSlowly(t, "[[ 周");
  t.check(!(await menuOf(page)).open && (await lineOf(page, "第七段")).endsWith("[[ 周"), "a space right after it: no search");
  await t.caret("第八段");
  await typeSlowly(t, "[[]]");
  t.check(!(await menuOf(page)).open && (await lineOf(page, "第八段")).endsWith("[[]]"), "[[]]: the text stays");
  await t.settle();
  const text = await t.read();
  t.check(text.includes(`第一段<a class="doc-link-mention" href="${hrefOf(t, "weekly")}"${await targetOf(t, "weekly")}>`), "the file: the page block", text.match(/<p[^>]*>第一段[\s\S]{0,160}/)?.[0]);
  t.check(text.includes(`第三段<a href="${hrefOf(t, "weekly")}">这周</a>`) && text.includes("第四段[[没有这一页]]"), "the link and the words as they are", text.match(/<p[^>]*>第三段[\s\S]{0,300}/)?.[0]);
  t.check(t.takeErrors().length === 0, "no page error");
}

/** wikiMenuIme: 【【 and ［［ as an input method commits them open it, 】】 ends it; ＠ still opens "@"; a first 【 alone opens nothing. */
export async function wikiMenuIme(t, { pageOf, hrefOf }) {
  const { page } = t;
  t.newReport("weekly", "周报汇总");
  await t.agentEdit(pageOf("输入法", "<p>第一段</p>\n    <p>第二段</p>\n    <p>第三段</p>"));
  await t.open();
  const ime = await inputMethod(t);
  await t.caret("第一段");
  await ime.insert("【");
  t.check(!(await menuOf(page)).open, "one 【: nothing");
  await ime.insert("【");
  let shown = await menuOf(page);
  t.check(shown.open && shown.hint === "链接到页面或文件…", "【【 opens it", JSON.stringify(shown));
  await ime.insert("周报");
  await ime.insert("】】");
  await t.sleep(200);
  const line = await lineOf(page, "第一段");
  t.check(line.includes(`href="${hrefOf(t, "weekly")}"`) && !line.includes("【") && !line.includes("】"), "】】 ends it: the page named", line);
  await t.caret("第二段");
  await ime.insert("［［");
  shown = await menuOf(page);
  t.check(shown.open && shown.field === 1, "［［ committed at once opens it", JSON.stringify(shown));
  await ime.insert("周");
  t.check((await menuOf(page)).first === "周报汇总", "and filters");
  await t.press("Escape");
  t.check((await lineOf(page, "第二段")).endsWith("［［周"), "Esc: its text stays");
  await t.caret("第三段");
  await ime.insert("＠");
  shown = await menuOf(page);
  t.check(shown.open && shown.hint === "链接到页面或文件…", "＠ as before", JSON.stringify(shown));
  await t.press("Escape");
  await t.settle();
  t.check((await t.read()).includes("第二段［［周") && (await t.read()).includes("第三段＠"), "what stayed is saved as text");
  t.check(t.takeErrors().length === 0, "no page error");
}

/**
 * wikiMenuNew: words that name no page offer 新建「…」 last; Enter alone never takes it (no row found: an ordinary Enter would be,
 * "[[" there writing nothing), ↓ then Enter does: on a Gallery document a page under it, its page block; on a Markdown page (outside a
 * vault) a note under it, written [标题](路径)<!-- gallery:mention --> as a page chosen is. "@" and "[[…]]" on a Markdown page, every
 * other byte as it was.
 */
export async function wikiMenuNew(t, context) {
  const { pageOf } = context;
  const { page } = t;
  t.newReport("weekly", "周报汇总");
  await t.agentEdit(pageOf("新建", "<p>第一段</p>\n    <p>第二段</p>"));
  await t.open();
  await t.caret("第一段");
  await typeSlowly(t, "[[季度复盘");
  let shown = await menuOf(page);
  t.check(shown.rows.at(-1) === "新建「季度复盘」" && shown.first === null, "新建 last, not highlighted", JSON.stringify(shown));
  await momentShots(t, "2-new-row");
  await t.press("ArrowDown");
  t.check((await menuOf(page)).first === "新建「季度复盘」", "↓ to it");
  await t.press("Enter");
  t.check(await context.waitFor(t, async () => (await lineOf(page, "第一段"))?.includes("doc-link-mention"), 10000), "the page made, its block in place of what was typed", await lineOf(page, "第一段"));
  t.check((await lineOf(page, "第一段")).includes("季度复盘") && !(await lineOf(page, "第一段")).includes("[["), "its title");
  t.check(await context.waitFor(t, async () => (await toastSays(t)).includes("已新建子页面：季度复盘"), 6000), "said", await toastSays(t));
  await t.settle();
  const made = (await fs.readdir(t.studio, { recursive: true })).find((name) => name.endsWith("季度复盘.html"));
  t.check(Boolean(made) && path.dirname(made) !== ".", "a Gallery document under the page (its folder)", made);
  t.check(/第一段<a class="doc-link-mention" href="[^"]*季度复盘\.html" data-doc-target="[^"]+">/.test(await t.read()), "the file: its page block, its Native ID", (await t.read()).match(/<p[^>]*>第一段[\s\S]{0,200}/)?.[0]);
  await t.caret("第二段");
  await typeSlowly(t, "@周报汇总");
  t.check(!(await menuOf(page)).rows.some((label) => label.startsWith("新建")), "words naming a page whole: no 新建");
  await t.press("Escape");

  // A Markdown page (outside a vault).
  const before = "# 周报\n\n本周进展\n";
  const folder = await makeDemo(t, context, "项目文档", { ...DEMO(), "周报.md": before });
  const frame = await openDoc(t, context, folder, "周报.md");
  await frame.click("main p");
  await caretAtEnd(frame, "本周进展");
  await t.page.keyboard.press("Enter");
  await typeSlowly(t, "看@会议");
  t.check((await menuOf(frame)).first === "会议纪要", "@ finds the Markdown page", JSON.stringify(await menuOf(frame)));
  await t.page.keyboard.press("Enter");
  await t.sleep(200);
  await typeSlowly(t, "和[[读书]]");
  await typeSlowly(t, "和[[会议记录二");
  shown = await menuOf(frame);
  t.check(shown.rows.at(-1) === "新建「会议记录二」", "新建 on a Markdown page", JSON.stringify(shown));
  await t.page.keyboard.press("ArrowDown");
  await t.sleep(100);
  await t.page.keyboard.press("Enter");
  const note = path.join(folder.root, "周报", "会议记录二.md");
  t.check(await context.waitFor(t, () => exists(note), 10000), "周报/会议记录二.md made");
  t.check(await settled(frame), "saved");
  const want = `${before}\n看[会议纪要](会议纪要.md)<!-- gallery:mention -->和[读书](笔记/读书.md)<!-- gallery:mention -->和[会议记录二](周报/会议记录二.md)<!-- gallery:mention -->\n`;
  const done = await context.waitFor(t, async () => (await fs.readFile(path.join(folder.root, "周报.md"), "utf8")) === want, 10000);
  t.check(done, "page blocks, every other byte as it was", JSON.stringify(await fs.readFile(path.join(folder.root, "周报.md"), "utf8")));
  await momentShots(t, "3-markdown-written");
  t.check(t.takeErrors().length === 0, "no page error");
}

// ---------- asking the folder (wait for src/server/folder-link-menu.mjs) ----------

/**
 * mentionFiles: a Gallery document's "@资料" lists the folder's files under 文件, below its pages under 页面; a PDF chosen is a plain
 * link of its name, a path from the page's folder; "@" not given up while what is typed names a file.
 */
export async function mentionFiles(t, context) {
  const folder = await makeDemo(t, context, "项目文档", { ...DEMO(), "资料/年度报告.pdf": "%PDF-1.4\n", "图片/封面.png": "png", "单页.html": (await import("./subpages.mjs")).galleryPage("单页") });
  const frame = await openDoc(t, context, folder, "单页.html");
  await frame.click("main p");
  await caretAtEnd(frame, "单页的说明。");
  await typeSlowly(t, "@资料");
  t.check(await context.waitFor(t, async () => (await menuOf(frame)).rows.includes("年度报告.pdf"), 5000), "the PDF found", JSON.stringify(await menuOf(frame)));
  let shown = await menuOf(frame);
  t.check(shown.titles.join() === "页面,文件" && shown.rows[0] === "资料", "页面 first, then 文件", JSON.stringify(shown));
  await momentShots(t, "4-files");
  await typeSlowly(t, "/年度");
  shown = await menuOf(frame);
  t.check(shown.open && shown.rows.includes("年度报告.pdf"), "a path's words: not given up while a file matches", JSON.stringify(shown));
  await t.page.keyboard.press("Enter");
  t.check(await settled(frame), "saved");
  const text = await fs.readFile(path.join(folder.root, "单页.html"), "utf8");
  t.check(text.includes('<a href="资料/年度报告.pdf">年度报告.pdf</a>'), "a plain link of its name", text.match(/单页的说明。[\s\S]{0,120}/)?.[0]);
  t.check(t.takeErrors().length === 0, "no page error");
}

/**
 * wikiMenuTargets: "[[方案#" lists 方案's headings (a Gallery document's: its page block of the heading's block), "[[周报#" a Markdown
 * page's (written [周报 > 进展](周报.md#进展)<!-- gallery:mention -->); "[[#" this page's.
 */
export async function wikiMenuTargets(t, context) {
  const folder = await makeDemo(t, context, "项目文档", { ...DEMO(), "周报.md": "# 周报\n\n## 进展\n\n本周\n\n## 计划\n\n下周\n", "会议纪要.md": "# 会议纪要\n\n第一条\n" });
  const frame = await openDoc(t, context, folder, "会议纪要.md");
  await frame.click("main p");
  await caretAtEnd(frame, "第一条");
  await typeSlowly(t, "[[周报#");
  t.check(await context.waitFor(t, async () => (await menuOf(frame)).rows.includes("进展"), 5000), "周报's headings", JSON.stringify(await menuOf(frame)));
  const shown = await menuOf(frame);
  t.check(shown.titles[0] === "周报" && shown.rows.join() === "周报,进展,计划", "its name over them, its headings (its big title among them)", JSON.stringify(shown));
  await momentShots(t, "5-headings");
  await typeSlowly(t, "计");
  await t.page.keyboard.press("Enter");
  t.check(await settled(frame), "saved");
  const text = await fs.readFile(path.join(folder.root, "会议纪要.md"), "utf8");
  t.check(text === "# 会议纪要\n\n第一条[周报 > 计划](周报.md#计划)<!-- gallery:mention -->\n", "标题 > 章节 and its slug", JSON.stringify(text));
  t.check(t.takeErrors().length === 0, "no page error");
}

/**
 * wikiMenuVault: in a vault's Markdown page the folder writes it (GET link-for): [[周报]], [[周报|这周]], [[周报#进展]], a note not there
 * [[新笔记]] (by "]]", and by Enter with words and no row), ![[周报]]; in a table's cell the alias's bar \|; a picture's embed alone in
 * its paragraph said, its text kept; no 新建 row (its note is made as the pale link is clicked).
 */
export async function wikiMenuVault(t, context) {
  const lines = ["一", "二", "三", "四", "五", "六", "七"];
  const vault = await makeDemo(t, context, "库", { ".obsidian/app.json": "{}", "日记.md": `# 日记\n\n${lines.join("\n\n")}\n\n| 甲 | 乙 |\n| --- | --- |\n| 格 | 二 |\n`, "周报.md": "# 周报\n\n## 进展\n\n本周\n", "图.png": "png" });
  const frame = await openDoc(t, context, vault, "日记.md");
  await frame.click("main p");
  const at = async (words, typed, enter = false) => {
    await caretAtEnd(frame, words);
    await typeSlowly(t, typed);
    if (enter) {
      await t.sleep(400);
      await t.page.keyboard.press("Enter");
    }
    await t.sleep(600);
  };
  await caretAtEnd(frame, "一");
  await typeSlowly(t, "[[周");
  const shown = await menuOf(frame);
  t.check(shown.first === "周报" && !shown.rows.some((label) => label.startsWith("新建")), "the note found, no 新建 in a vault", JSON.stringify(shown));
  await t.page.keyboard.press("Enter");
  await t.sleep(600);
  await at("二", "[[周报|这周]]");
  await at("三", "[[周报#进展]]");
  await at("四", "[[新笔记]]");
  await at("五", "[[另一个", true);
  await at("六", "![[周报]]");
  await at("格", "[[周报|这周]]");
  t.check(await settled(frame), "saved");
  const text = await fs.readFile(path.join(vault.root, "日记.md"), "utf8");
  const want = { 一: "一[[周报]]", 二: "二[[周报|这周]]", 三: "三[[周报#进展]]", 四: "四[[新笔记]]", 五: "五[[另一个]]", 六: "六![[周报]]" };
  for (const [line, written] of Object.entries(want)) t.check(text.includes(`\n${written}\n`), `${written}: as the vault writes it`, JSON.stringify(text));
  t.check(text.includes("| 格[[周报\\|这周]] | 二 |"), "in a cell the bar \\|", JSON.stringify(text));
  // A picture's embed alone in its paragraph: said, its text kept.
  await caretAtEnd(frame, "七");
  await t.page.keyboard.press("Enter");
  await typeSlowly(t, "![[图");
  t.check(await context.waitFor(t, async () => (await menuOf(frame)).rows.includes("图.png"), 5000), "the picture found", JSON.stringify(await menuOf(frame)));
  await t.page.keyboard.press("Enter");
  t.check(await context.waitFor(t, async () => (await toastSays(t)).includes("单独一段的图片嵌入暂时写不进文件"), 5000), "a picture's embed alone: said", await toastSays(t));
  t.check((await lineOf(frame, "![[图")) !== null, "its text kept");
  await momentShots(t, "6-vault");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", JSON.stringify(errors).slice(0, 800));
}

/**
 * wikiMenuPlain: on a plain Markdown page (no vault) "[[周报" and Enter is its page block [周报](周报.md)<!-- gallery:mention -->,
 * a PDF found among the folder's files a plain link of its whole name (a space in its path %20, as the folder's link-for and "/"
 * 子页面 write one), "@" a picture the same, "[[周报|这周]]" a plain link [这周](周报.md) of no comment; every other byte as it was.
 */
export async function wikiMenuPlain(t, context) {
  const before = "# 会议纪要\n\n第一条\n\n第二条\n\n第三条\n\n第四条\n";
  const folder = await makeDemo(t, context, "项目文档", { ...DEMO(), "会议纪要.md": before, "附件/年度 报告.pdf": "%PDF-1.4\n", "封面.png": "png" });
  const frame = await openDoc(t, context, folder, "会议纪要.md");
  await frame.click("main p");
  await caretAtEnd(frame, "第一条");
  await typeSlowly(t, "[[周报");
  t.check((await menuOf(frame)).first === "周报", "the page found", JSON.stringify(await menuOf(frame)));
  await t.page.keyboard.press("Enter");
  await t.sleep(300);
  await caretAtEnd(frame, "第二条");
  await typeSlowly(t, "[[年度");
  t.check(await context.waitFor(t, async () => (await menuOf(frame)).first === "年度 报告.pdf", 5000), "the PDF found, highlighted", JSON.stringify(await menuOf(frame)));
  await t.page.keyboard.press("Enter");
  await t.sleep(300);
  await caretAtEnd(frame, "第三条");
  await typeSlowly(t, "@封面");
  t.check(await context.waitFor(t, async () => (await menuOf(frame)).first === "封面.png", 5000), "@: the picture found", JSON.stringify(await menuOf(frame)));
  await t.page.keyboard.press("Enter");
  await t.sleep(300);
  await caretAtEnd(frame, "第四条");
  await typeSlowly(t, "[[周报|这周]]");
  await t.sleep(300);
  t.check(await settled(frame), "saved");
  const want = "# 会议纪要\n\n第一条[周报](周报.md)<!-- gallery:mention -->\n\n第二条[年度 报告.pdf](附件/年度%20报告.pdf)\n\n第三条[封面.png](封面.png)\n\n第四条[这周](周报.md)\n";
  const done = await context.waitFor(t, async () => (await fs.readFile(path.join(folder.root, "会议纪要.md"), "utf8")) === want, 10000);
  t.check(done, "a page block, plain links, every other byte as it was", JSON.stringify(await fs.readFile(path.join(folder.root, "会议纪要.md"), "utf8")));
  t.check(t.takeErrors().length === 0, "no page error");
}

/**
 * wikiMenuCancel: in a vault's Markdown page "[[周" stands two seconds with nothing of it in the file; Esc leaves it as its text, and
 * "[[读" with the caret moved elsewhere too; the file then holds them as they are (an unclosed [[ is words to Obsidian and to the
 * view alike, so the writer escapes nothing of it).
 */
export async function wikiMenuCancel(t, context) {
  const before = "# 日记\n\n一\n\n二\n";
  const vault = await makeDemo(t, context, "库", { ".obsidian/app.json": "{}", "日记.md": before, "周报.md": "# 周报\n" });
  const file = path.join(vault.root, "日记.md");
  const frame = await openDoc(t, context, vault, "日记.md");
  await frame.click("main p");
  await caretAtEnd(frame, "一");
  await typeSlowly(t, "[[周");
  t.check((await menuOf(frame)).first === "周报", "open, the note found", JSON.stringify(await menuOf(frame)));
  await t.sleep(1800);
  t.check((await fs.readFile(file, "utf8")) === before, "standing two seconds: nothing of it in the file");
  await t.page.keyboard.press("Escape");
  await t.sleep(200);
  t.check(!(await menuOf(frame)).open && (await lineOf(frame, "一")) === "一[[周", "Esc: its text stays", await lineOf(frame, "一"));
  await caretAtEnd(frame, "二");
  await typeSlowly(t, "[[读");
  t.check((await menuOf(frame)).open, "open again");
  await caretAtEnd(frame, "一");
  await t.sleep(200);
  t.check(!(await menuOf(frame)).open && (await lineOf(frame, "二")) === "二[[读", "the caret leaving: its text stays", await lineOf(frame, "二"));
  t.check(await settled(frame), "saved");
  const want = "# 日记\n\n一[[周\n\n二[[读\n";
  const done = await context.waitFor(t, async () => (await fs.readFile(file, "utf8")) === want, 10000);
  t.check(done, "written as words, as they are", JSON.stringify(await fs.readFile(file, "utf8")));
  t.check(t.takeErrors().length === 0, "no page error");
}
