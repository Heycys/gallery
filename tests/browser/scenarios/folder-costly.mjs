import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// md-parse-bound (2026-12-12; docs/folders.md "A file too costly to read"), in a real browser. folderCostlyMarkdown: a folder of
// two Markdown files, one micromark takes far past its limit to read (emphasis nested thousands deep in one paragraph: the
// square of its length), one ordinary. The slow one's page is its text as it is (A6: the text page's raw view, with its headings at
// the side), read only, a line on top saying why (text-view/fallback.mjs's words), nothing typed into it reaching the file; the server answers meanwhile, the sidebar lists
// both, and the other file opens, is edited and saved as ever. Then the ordinary file, open, written so by someone else: its page
// shown again as the slow one's, read only, the file as they wrote it. And a third file of 80,000 items `- x` (320 KB), which the
// worker reads within its limit but whose page would weigh past what the server's thread makes (the review of md-parse-bound:
// bounded.mjs pageMost, 150,000 at most): read only too, its line saying it is too large.

const SHOTS = process.env.GALLERY_TEST_SHOTS || "";
// Emphasis nested `n` deep in one paragraph: micromark's attention matches each opener against the closers, the events spliced
// each time (some 5 s for 48 KB, a minute for 64 KB on this machine), far past the view's limit (5 s and 3 s a MB).
const nested = (n) => `# 慢的笔记\n\n${"*a ".repeat(n)}中间的字${" a*".repeat(n)}\n`;
const SLOW = nested(16000);
const OK = "# 普通的笔记\n\n第一段，原来的字。\n\n- 一项\n- 二项\n";
// 80,000 items: 160,000 units and text blocks and 2.9 MB of HTML, a weight of some 189,000.
const LARGE = `# 大的清单\n\n${"- x\n".repeat(80000)}`;

const pageOf = async (t, folder, name) => {
  const doc = await t.page.evaluate(async ({ id, name }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === name)?.id ?? null, { id: folder.id, name });
  return `${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`;
};

export async function folderCostlyMarkdown(t, { openHome, waitFor, workbenchPost }) {
  const { page } = t;
  // A shard shares t.root across scenarios. folderEdit and folderProfile also write to notes/.
  const root = path.join(await fs.mkdtemp(path.join(t.root, "costly-")), "notes");
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, "慢.md"), SLOW);
  await fs.writeFile(path.join(root, "普通.md"), OK);
  await fs.writeFile(path.join(root, "大.md"), LARGE);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  const expected = ["大.md", "慢.md", "普通.md"].sort();
  let listed = [];
  const complete = await waitFor(t, async () => {
    listed = await page.evaluate((section) => [...document.querySelectorAll(`${section} .row.folder-doc .row-title`)].map((node) => node.textContent).sort(), section);
    return listed.length === expected.length && listed.every((name, index) => name === expected[index]);
  }, 30000); // The folder's search index reads the slow one first: the limit, a worker's start, a busy machine.
  t.check(complete, "the sidebar lists all three", complete ? "" : JSON.stringify({ expected, listed, files: await fs.readdir(root) }));

  // The slow one: its page within the limit (and a worker's start), read only, its text as it is.
  const slowUrl = await pageOf(t, folder, "慢.md");
  const started = Date.now();
  await page.goto(slowUrl, { waitUntil: "load", timeout: 30000 });
  await page.waitForSelector("[data-doc-ready]", { timeout: 15000 });
  const took = Date.now() - started;
  t.check(took < 15000, "the page within the limit", `${took} ms`);
  await page.waitForSelector(".cm-content", { timeout: 15000 });
  const shown = await page.evaluate(() => {
    const line = document.querySelector('[data-tv-fallback="slow"]');
    const content = document.querySelector(".cm-content");
    return {
      words: line?.textContent ?? null,
      buttons: line?.querySelectorAll("button").length ?? -1,
      height: line?.getBoundingClientRect().height ?? 0,
      text: content?.textContent.slice(0, 40) ?? null,
      readonly: content?.getAttribute("aria-readonly") ?? null,
      editing: document.documentElement.hasAttribute("data-ge-editing"),
      blocks: document.querySelectorAll("[data-ge-block]").length,
      strong: document.querySelectorAll("em, strong").length,
      outline: document.querySelector("[data-tv-outline]") !== null,
    };
  });
  t.check(/这个 Markdown 文件太复杂，Gallery 读它超过了 \d+ 秒（或者太占内存），所以只读显示它的原文，不能在这里编辑。/.test(shown.words ?? "") && shown.buttons === 0 && shown.height > 10 && shown.height < 80, "the line saying why: its words, one line, no button", JSON.stringify(shown));
  t.check(shown.text?.startsWith("# 慢的笔记") && shown.readonly === "true" && shown.strong === 0, "its text as it is, none of it read as Markdown, read only", JSON.stringify(shown));
  t.check(!shown.editing && shown.blocks === 0, "no editor on it", JSON.stringify(shown));
  // Nothing typed into it reaches the file.
  const box = await page.evaluate(() => {
    const rect = document.querySelector(".cm-content").getBoundingClientRect();
    return { x: rect.left + 40, y: rect.top + 10 };
  });
  await page.mouse.click(box.x, box.y);
  await page.keyboard.type("zz");
  await t.sleep(800);
  t.check((await fs.readFile(path.join(root, "慢.md"), "utf8")) === SLOW, "the file as it was");
  // Opened again: at once (the text remembered as too costly).
  const again = Date.now();
  await page.goto(slowUrl, { waitUntil: "load" });
  await page.waitForSelector('[data-tv-fallback="slow"]', { timeout: 10000 });
  t.check(Date.now() - again < 4000, "opened again at once", `${Date.now() - again} ms`);
  if (SHOTS) {
    await fs.mkdir(SHOTS, { recursive: true });
    for (const scheme of ["light", "dark"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(300);
      await page.screenshot({ path: path.join(SHOTS, `costly-md-${scheme}.png`) });
    }
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  }

  // The large one: read within the limit, its page too large to make: its text as it is, read only, the line saying so.
  const largeUrl = await pageOf(t, folder, "大.md");
  await page.goto(largeUrl, { waitUntil: "load", timeout: 30000 });
  await page.waitForSelector('[data-tv-fallback="heavy"]', { timeout: 15000 });
  await page.waitForSelector(".cm-content", { timeout: 15000 });
  const large = await page.evaluate(() => {
    const line = document.querySelector('[data-tv-fallback="heavy"]');
    const content = document.querySelector(".cm-content");
    return { words: line?.textContent ?? null, buttons: line?.querySelectorAll("button").length ?? -1, height: line?.getBoundingClientRect().height ?? 0, text: content?.textContent.slice(0, 12) ?? null, readonly: content?.getAttribute("aria-readonly") ?? null, editing: document.documentElement.hasAttribute("data-ge-editing"), items: document.querySelectorAll("li").length };
  });
  t.check(large.words === "这个 Markdown 文件太大（块太多），Gallery 在这里编辑它会太慢、太占内存，所以只读显示它的原文。拆成几个小一点的文件就能编辑。" && large.buttons === 0 && large.height > 10 && large.height < 80, "the large one: the line saying so, no button", JSON.stringify(large));
  t.check(large.text?.startsWith("# 大的清单") && large.readonly === "true" && !large.editing && large.items === 0, "the large one: its text as it is, no editor", JSON.stringify(large));
  if (SHOTS) {
    for (const scheme of ["light", "dark"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(300);
      await page.screenshot({ path: path.join(SHOTS, `large-md-${scheme}.png`) });
    }
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  }

  // The ordinary one: opened, typed in, saved, as ever.
  const okUrl = await pageOf(t, folder, "普通.md");
  await page.goto(okUrl, { waitUntil: "load" });
  await t.ready();
  await t.caret("第一段", { after: "原来的" });
  await t.type("新");
  await t.settle();
  const typed = OK.replace("原来的字", "原来的新字");
  t.check((await fs.readFile(path.join(root, "普通.md"), "utf8")) === typed, "the other file edited and saved");

  // Someone else writes it so: the page shown again as the slow one's (a reload: the page an editor's no more), the file theirs.
  const reloaded = page.waitForNavigation({ waitUntil: "load", timeout: 40000 }).then(() => true, () => false);
  const written = nested(16001);
  await fs.writeFile(path.join(root, "普通.md"), written);
  t.check(await reloaded, "the page shown again");
  t.check(await waitFor(t, () => page.evaluate(() => Boolean(document.querySelector('[data-tv-fallback="slow"]')) && !document.documentElement.hasAttribute("data-ge-editing")), 30000), "read only now, the line saying why");
  await t.sleep(1500);
  t.check((await fs.readFile(path.join(root, "普通.md"), "utf8")) === written, "their file as they wrote it");
}
