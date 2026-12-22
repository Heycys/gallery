import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// 052-across-read (docs/folders.md "Links", "References between documents"): a vault's Markdown link that leaves the folder into a document
// of another registered folder, as a reader sees it. Drawn as found (not paler: the library says there is such a document), one into no
// registered folder's document paler; clicked, it opens that document in the workbench, at the heading its #fragment names (the block the
// folder it is in knows, not the fragment as written, which no block of a Markdown page is called: the page said 这个块已经不在了。 and stayed
// at the top), and a heading that is not there said as a heading of a document of the folder's own is.

// Pictures of the page in each theme, where asked for (a folder of the caller's own: the user's look at it).
const SHOTS = process.env.GALLERY_ACROSS_SHOTS ?? "";
async function shot(t, name) {
  if (!SHOTS) return;
  for (const theme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${theme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const docRow = (folder, rel) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${rel}"]`;
const idOf = (t, folder, rel) => t.page.evaluate(async ({ id, rel }) => {
  const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  const level = await (await fetch(`/~${id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json();
  return level.documents.find((doc) => doc.path === rel)?.id ?? null;
}, { id: folder.id, rel });
// The frame showing the folder's document `doc`, drawn, or null.
async function shownFrame(t, waitFor, folder, doc, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/~${folder.id}/generated/${doc}.html`) || frame.isDetached()) continue;
      const element = await frame.frameElement().catch(() => null);
      const shown = element && (await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false));
      if (shown && (await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-drawn")).catch(() => false))) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return found;
}

export async function acrossLinksRead(t, { openHome, waitFor, workbenchPost }) {
  if (SHOTS) await t.page.setViewport({ width: 1100, height: 700 });
  const filler = Array.from({ length: 60 }, (_, index) => `Filler paragraph ${index + 1}.`).join("\n\n");
  // 甲库: an Obsidian vault, its home note linking out of the folder into 乙 (a document, a heading of it, a heading not there, a document
  // not there, a file that is no document) and out of every registered folder.
  const vault = { root: path.join(t.root, "甲库"), id: null };
  await write(path.join(vault.root, ".obsidian", "app.json"), JSON.stringify({}));
  await write(path.join(vault.root, "首页.md"), [
    "# 首页", "",
    "[去乙的笔记](../乙/笔记.md) [去结论](../乙/笔记.md#结论) [没有的标题](../乙/笔记.md#没有的标题) [没有的笔记](../乙/没有.md) [一份资料](../乙/资料.pdf) [别处](../别处/x.md)", "",
  ].join("\n"));
  const other = { root: path.join(t.root, "乙"), id: null };
  await write(path.join(other.root, "笔记.md"), `# 乙的笔记\n\n## 第一部分\n\n${filler}\n\n## 结论\n\n结论的话。\n\n${filler}\n`);
  await write(path.join(other.root, "资料.pdf"), "%PDF-1.4\n%%EOF\n");
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, vault)).status === 200 && (await addByCommand(t, workbenchPost, other)).status === 200, "the vault and the folder beside it registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(vault, "首页.md"), { timeout: 10000 });
  const home = await idOf(t, vault, "首页.md");
  const note = await idOf(t, other, "笔记.md");
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(vault, "首页.md"));
  const frame = await shownFrame(t, waitFor, vault, home);
  t.check(Boolean(frame), "首页.md opened");
  if (!frame) return;
  const linkTo = (href) => `main a[href="${href}"]`;
  const opacityOf = (href) => frame.evaluate((selector) => {
    const element = document.querySelector(selector);
    return element ? getComputedStyle(element).opacity : null;
  }, linkTo(href));
  const toast = () => t.page.evaluate(() => [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | "));

  // Drawn as found or as leading nowhere: the served sheet says it from the first paint, the page's asks keep it.
  const found = ["../乙/笔记.md", "../乙/笔记.md#结论", "../乙/笔记.md#没有的标题"];
  const lost = ["../乙/没有.md", "../乙/资料.pdf", "../别处/x.md"];
  let seen = null;
  const drawn = await waitFor(t, async () => {
    seen = Object.fromEntries(await Promise.all([...found, ...lost].map(async (href) => [href, await opacityOf(href)])));
    return found.every((href) => seen[href] === "1") && lost.every((href) => seen[href] === "0.7");
  }, 10000);
  t.check(drawn, "a link into a document of another registered folder (its heading too) not paler; one to a document not there, to a file that is none and out of every registered folder at 70%", JSON.stringify(seen));
  await t.sleep(1000);
  await shot(t, "across-links-drawn");
  seen =Object.fromEntries(await Promise.all([...found, ...lost].map(async (href) => [href, await opacityOf(href)])));
  t.check(found.every((href) => seen[href] === "1") && lost.every((href) => seen[href] === "0.7"), "the same a moment later (the page's asks answered as the server drew them)", JSON.stringify(seen));

  // Clicked: the other folder's document opens, at its heading.
  await frame.evaluate((selector) => document.querySelector(selector).click(), linkTo("../乙/笔记.md#结论"));
  const target = await shownFrame(t, waitFor, other, note);
  t.check(Boolean(target), "a link into another registered folder's document opens it in the workbench", await toast());
  if (target) {
    const atHeading = await waitFor(t, () => target.evaluate(() => {
      const heading = [...document.querySelectorAll("main h2")].find((node) => node.textContent === "结论");
      const top = heading?.getBoundingClientRect().top ?? -1;
      return scrollY > 300 && top >= -2 && top < innerHeight - 40;
    }), 8000);
    t.check(atHeading, "at the heading its #fragment names", JSON.stringify(await target.evaluate(() => ({ y: scrollY }))));
    t.check(!(await toast()).includes("这个块已经不在了"), "no word of a block that is not there", await toast());
    await shot(t, "across-links-at-heading");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("selected") ?? false, docRow(other, "笔记.md")), 6000), "its row in its own folder's column selected");
  }

  // A heading that is not there: the document opens all the same, said as a Markdown document's heading not there is.
  await t.page.goBack();
  const back = await shownFrame(t, waitFor, vault, home);
  t.check(Boolean(back), "back to 首页.md");
  if (!back) return;
  await back.evaluate((selector) => document.querySelector(selector).click(), linkTo("../乙/笔记.md#没有的标题"));
  t.check(await waitFor(t, async () => (await toast()).includes("这篇文档里没有这个标题。"), 8000), "a heading not there: said as a heading of a Markdown document's is", await toast());
  const again = await shownFrame(t, waitFor, other, note);
  t.check(Boolean(again), "the document opened all the same", JSON.stringify(t.page.frames().map((each) => each.url())));
}
