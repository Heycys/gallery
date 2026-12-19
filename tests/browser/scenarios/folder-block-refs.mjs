import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// folderBlockRefs (S9 of the Obsidian alignment, E9 and E10; docs/folders.md "Links"): a vault's link to a block of another note
// (`[[目标#^para]]`, a Markdown link's `目标.md#^item`) opens the note in the workbench with that block in view, as a link to a heading
// opens at its heading (the page's own jump: brought to the middle of the window, selected); `[[目标#丙#乙]]` at the heading 乙 under 丙, not the
// first 乙 of the note; `[[目标#^nope]]` the note at its top, said as a heading not there is (这篇文档里没有这个标题。); the page's own
// `[[#^own]]` scrolled to on the page. Nothing of the vault written.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const filler = (label) => Array.from({ length: 30 }, (_, index) => `${label}的第 ${index + 1} 段，撑开页面。`).join("\n\n");
const docRow = (folder, rel) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${rel}"]`;
const idOf = (t, folder, rel) => t.page.evaluate(async ({ id, rel }) => {
  const level = await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json();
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
// Whether the block of tag `tag` in the page's main whose words (or, with `next`, the next block's) start with `words` stands in the
// window, the page scrolled down to it, and is the block selected (as a heading's jump selects its heading: revealBlock).
const inView = (frame, tag, words, next = false) => frame.evaluate(({ tag, words, next }) => {
  const element = [...document.querySelectorAll(`main ${tag}`)].find((node) => ((next ? node.nextElementSibling : node)?.textContent ?? "").startsWith(words));
  const top = element?.getBoundingClientRect().top ?? -1;
  const selected = (globalThis.__gallerySelected?.() ?? []).some((node) => node === element || node.contains(element));
  return { found: Boolean(element), top: Math.round(top), y: Math.round(scrollY), height: innerHeight, selected, ok: Boolean(element) && scrollY > 300 && top >= -2 && top < innerHeight - 40 && selected };
}, { tag, words, next });

export async function folderBlockRefs(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "block-vault");
  await write(path.join(root, ".obsidian", "app.json"), "{}");
  await write(path.join(root, "目标.md"), [
    "# 目标", "", filler("开头"), "",
    "段落目标。 ^para", "", filler("段落后"), "",
    "- 第一项 ^item", "  - 子项", "- 第二项", "", filler("列表后"), "",
    "## 甲", "", "### 乙", "", "甲下面的乙。", "", filler("甲后"), "",
    "## 丙", "", "### 乙", "", "丙下面的乙。", "", filler("丙后"), "",
  ].join("\n"));
  await write(path.join(root, "引用.md"), [
    "# 引用", "",
    "[[目标#^para]] [md](目标.md#^item) [[目标#丙#乙]] [[目标#^nope]] [[#^own]]", "",
    filler("引用"), "", "自己的一段。 ^own", "", filler("自己后"), "",
  ].join("\n"));
  const vault = { root, id: null };
  const before = Object.fromEntries(await Promise.all(["目标.md", "引用.md"].map(async (name) => [name, await fs.readFile(path.join(root, name), "utf8")])));
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, vault)).status === 200, "the vault registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(vault, "引用.md"), { timeout: 10000 });
  const refs = await idOf(t, vault, "引用.md");
  const target = await idOf(t, vault, "目标.md");
  const toast = () => t.page.evaluate(() => [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | "));
  const click = (frame, selector) => frame.evaluate((selector) => {
    const element = document.querySelector(selector);
    element?.scrollIntoView({ block: "center" });
    element?.click();
    return Boolean(element);
  }, selector);
  // 引用 opened from its row of the sidebar (each time: a jump to a block is a step of the workbench's history of its own).
  const openRefs = async (label) => {
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(vault, "引用.md"));
    const frame = await shownFrame(t, waitFor, vault, refs);
    t.check(Boolean(frame), label);
    return frame;
  };
  // A link of 引用 clicked: 目标 shown, or null.
  const follow = async (frame, selector, label) => {
    t.check(await click(frame, selector), `${label}: on the page`);
    const shown = await shownFrame(t, waitFor, vault, target);
    t.check(Boolean(shown), `${label}: 目标 opened in the workbench`);
    return shown;
  };
  let at = null;

  // [[目标#^nope]] first, 目标 never opened before: the note at its top, said as a heading not there is.
  let frame = await openRefs("引用.md opened");
  if (!frame) return;
  let shown = await follow(frame, '.doc-md-atom[data-md-href="目标#^nope"]', "[[目标#^nope]]");
  if (shown) {
    t.check(await waitFor(t, async () => (await toast()).includes("这篇文档里没有这个标题"), 6000), "an id the note has not: said as a heading not there is", await toast());
    t.check(await shown.evaluate(() => scrollY < 50), "and the note at its top", String(await shown.evaluate(() => scrollY)));
  }

  // [[目标#^para]]: the note, at the paragraph its id names.
  if (!(frame = await openRefs("back to 引用"))) return;
  if ((shown = await follow(frame, '.doc-md-atom[data-md-href="目标#^para"]', "[[目标#^para]]"))) t.check(await waitFor(t, async () => (at = await inView(shown, "p", "段落目标。")).ok, 8000), "at the paragraph its ^para names, in view", JSON.stringify(at));

  // A Markdown link's #^item: the list item of that line.
  if (!(frame = await openRefs("back to 引用 again"))) return;
  if ((shown = await follow(frame, 'main a[href="目标.md#^item"]', "[md](目标.md#^item)"))) t.check(await waitFor(t, async () => (at = await inView(shown, "li", "第一项")).ok, 8000), "a Markdown link's #^item: at the list item of that line", JSON.stringify(at));

  // [[目标#丙#乙]]: the heading 乙 under 丙, not the first 乙.
  if (!(frame = await openRefs("back to 引用 a third time"))) return;
  if ((shown = await follow(frame, '.doc-md-atom[data-md-href="目标#丙#乙"]', "[[目标#丙#乙]]"))) {
    t.check(await waitFor(t, async () => (at = await inView(shown, "h3", "丙下面", true)).ok, 8000), "[[目标#丙#乙]]: at the 乙 under 丙", JSON.stringify(at));
    const first = await inView(shown, "h3", "甲下面", true);
    t.check(first.found && !first.selected, "not the first 乙 of the note", JSON.stringify(first));
  }

  // [[#^own]]: a block of the page itself, scrolled to.
  if (!(frame = await openRefs("back to 引用 a fourth time"))) return;
  await frame.evaluate(() => window.scrollTo(0, 0));
  await click(frame, '.doc-md-atom[data-md-href="#^own"]');
  t.check(await waitFor(t, async () => (at = await inView(frame, "p", "自己的一段。")).ok, 6000), "[[#^own]]: the page's own block scrolled into view", JSON.stringify(at));

  for (const [name, text] of Object.entries(before)) t.check((await fs.readFile(path.join(root, name), "utf8")) === text, `${name} as it was, byte for byte`);
}
