import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// S4 of the Obsidian alignment (ob-view-bits; docs/folders.md "Their looks"), in a real browser. folderObsidianBits: a vault's
// Markdown page draws a wikilink's headings after " > " and [[ ]] as words, its HTML comments faint (#ababab, #666666 dark: the one
// amid words and a block of them), a footnote's reference in brackets ([1]) and one to no footnote its label (nope); opening it and
// the caret moved past the comment write nothing, words typed beside [[ ]] keep its bytes, the comment block deleted by the block
// menu takes its bytes alone. The same note in a plain folder (the counter-example): no comment, no brackets, [^nope] as written.
// The visual check's (2026-12-17): a note opening with `# 标题[^nope]` has the file's name for its big title, the heading in the text
// where words typed beside the atom are written; a comment before `# 大标题` stands above the heading, as in the file, a block of
// comments as far from the words around it as a paragraph (12px; 4px in a callout).

const NOTE = "# 小样\n\n双链 [[另一篇#小节#更深]] 和空的 [[ ]] 在这里。\n\n行内注释：前<!-- 行内 -->后。\n\n<!-- 一段注释 -->\n\n脚注[^1]，未定义[^nope]。\n\n[^1]: 第一个脚注。\n";
const TITLED = "# 标题[^nope]\n\n正文。\n";
const LINTED = "<!-- markdownlint-disable -->\n# 大标题\n\n段一。\n\n<!-- 两段之间 -->\n\n段二。\n\n> [!note] 标注\n> 标注里的字\n>\n> <!-- 标注里单独一块 -->\n>\n> 后面的字\n";

// A folder beside the studio's workspace (`vault`: an Obsidian vault) holding note.md, registered, its page opened.
async function openNote(t, { openHome, workbenchPost }, text, { vault = false, others = {} } = {}) {
  const root = path.join(t.root, vault ? "bits-vault" : "bits-plain");
  await fs.mkdir(root, { recursive: true });
  if (vault) {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
  }
  await fs.writeFile(path.join(root, "note.md"), text);
  for (const [name, other] of Object.entries(others)) await fs.writeFile(path.join(root, name), other);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const open = async (name) => {
    const doc = await t.page.evaluate(async (id, name) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === name)?.id ?? null, folder.id, name);
    await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
    await t.ready();
  };
  await open("note.md");
  return { file: (name = "note.md") => fs.readFile(path.join(root, name), "utf8"), open };
}

// What the page draws of the note's bits.
const looks = (t) => t.page.evaluate(() => {
  const main = document.querySelector("main");
  const style = (element, pseudo = null) => (element ? getComputedStyle(element, pseudo) : null);
  const inline = main.querySelector('.doc-md-atom[data-md-kind="comment"]');
  const block = main.querySelector('.doc-md-raw[data-md-kind="comment"]');
  const reference = main.querySelector('.doc-md-atom[data-md-kind="footnote"]');
  return {
    marker: document.documentElement.getAttribute("data-ge-obsidian"),
    label: main.querySelector('.doc-md-atom[data-md-kind="wikilink"]')?.textContent ?? null,
    emptyWords: [...main.querySelectorAll("p")].some((p) => p.textContent.includes("和空的 [[ ]] 在这里")) && ![...main.querySelectorAll(".doc-md-atom")].some((atom) => atom.textContent.startsWith("[[")),
    inline: inline && { display: style(inline).display, color: style(inline).color, font: style(inline).fontFamily === style(inline.parentElement).fontFamily },
    block: block && { display: style(block).display, color: style(block.querySelector("pre")).color, words: block.textContent, background: style(block.querySelector("pre")).backgroundColor },
    number: reference && { content: style(reference, "::before").content, size: style(reference, "::before").fontSize, color: style(reference, "::before").color },
    nope: [...main.querySelectorAll(".doc-md-atom")].filter((atom) => atom.textContent === "nope").map((atom) => atom.getAttribute("data-md-kind")),
    nopeWords: main.textContent.includes("未定义[^nope]"),
  };
});

export async function folderObsidianBits(t, context) {
  const { page } = t;
  const { openBlockMenu, clickRow } = context;
  const { file, open } = await openNote(t, context, NOTE, { vault: true, others: { "titled.md": TITLED, "linted.md": LINTED } });
  // (Light and dark asked of the page in turn, whatever the machine's own; the machine's again at the end.)
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
  const light = await looks(t);
  t.check(light.marker === "markdown", "a vault's Markdown page", JSON.stringify(light));
  t.check(light.label === "另一篇 > 小节 > 更深" && light.emptyWords, "a wikilink's headings after \" > \", [[ ]] words", JSON.stringify(light));
  t.check(light.inline?.display === "inline" && light.inline.color === "rgb(171, 171, 171)" && light.inline.font, "the comment amid words shown in Obsidian's faint grey, the words' own font", JSON.stringify(light.inline));
  t.check(light.block?.display === "block" && light.block.color === "rgb(171, 171, 171)" && light.block.words === "<!-- 一段注释 -->" && light.block.background === "rgba(0, 0, 0, 0)", "a block of comments: its source, faint, no code background", JSON.stringify(light.block));
  t.check(light.number?.content === '"[1]"', "a footnote's reference in brackets", JSON.stringify(light.number));
  t.check(light.nope.length === 1 && light.nope[0] === "footnote-undefined" && !light.nopeWords, "[^nope]: its label", JSON.stringify(light));
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(200);
  const dark = await looks(t);
  await page.emulateMediaFeatures([]);
  t.check(dark.inline?.color === "rgb(102, 102, 102)" && dark.block?.color === "rgb(102, 102, 102)", "dark: #666666", JSON.stringify([dark.inline, dark.block]));
  // Opening it, and the caret moved over the comment amid words and back: nothing written.
  await t.sleep(1200);
  t.check((await file()) === NOTE, "opening it writes nothing", await file());
  await t.caret("行内注释", { after: "前" });
  await t.press("ArrowRight", 3);
  await t.press("ArrowLeft", 3);
  await t.sleep(1200);
  t.check((await file()) === NOTE, "the caret past the comment and back: nothing written", await file());
  // Words typed beside [[ ]]: its bytes as written (no \[\[).
  await t.caret("在这里", { after: "在这里" });
  await t.type("呀");
  await t.settle();
  const typed = NOTE.replace("在这里。", "在这里呀。");
  t.check((await file()) === typed, "typed in the paragraph of [[ ]]: its bytes as they were", await file());
  // The comment block deleted by its block menu: its bytes alone.
  await openBlockMenu(t, 'main .doc-md-raw[data-md-kind="comment"]');
  await clickRow(t, "删除");
  await t.settle();
  t.check((await file()) === typed.replace("<!-- 一段注释 -->\n\n", ""), "the comment block deleted: its bytes alone", await file());

  // A heading 1 holding [^nope]: no big title of it (the file's name), the heading in the text, words typed beside the atom written.
  await open("titled.md");
  const titled = await page.evaluate(() => ({
    title: document.querySelector(".doc-title")?.textContent ?? null,
    editable: document.querySelector(".doc-title")?.isContentEditable ?? null,
    tab: document.title,
    heading: ((heading) => heading && { words: heading.textContent, atom: heading.querySelector('.doc-md-atom[data-md-kind="footnote-undefined"]')?.textContent ?? null })([...document.querySelectorAll("main h1")].find((each) => !each.classList.contains("doc-title"))),
  }));
  t.check(titled.title === "" && titled.editable && titled.tab === "titled" && titled.heading?.words === "标题nope" && titled.heading.atom === "nope", "# 标题[^nope]: the big title the file's name, the heading below it", JSON.stringify(titled));
  await t.caret("标题", { after: "标题" });
  await t.type("甲");
  await t.settle();
  t.check((await file("titled.md")) === TITLED.replace("标题[^nope]", "标题甲[^nope]"), "typed beside the atom in the heading: written", await file("titled.md"));
  // A comment before the heading: above it, as in the file; a block of comments a paragraph's room (12px), a callout's (4px) in one.
  await open("linted.md");
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  const linted = await page.evaluate(() => {
    const main = document.querySelector("main");
    const top = (element) => element.getBoundingClientRect().top;
    const bottom = (element) => element.getBoundingClientRect().bottom;
    const comments = [...main.querySelectorAll('.doc-md-raw[data-md-kind="comment"]')];
    const heading = [...main.querySelectorAll("h1")].find((each) => !each.classList.contains("doc-title"));
    const paragraph = (words) => [...main.querySelectorAll("p")].find((each) => each.textContent === words);
    const [lead, between, inCallout] = comments;
    return {
      title: main.querySelector(".doc-title").textContent,
      order: lead && heading ? bottom(lead) <= top(heading) && top(main.querySelector(".doc-title")) < top(lead) : null,
      gaps: between && inCallout ? [top(between) - bottom(paragraph("段一。")), top(paragraph("段二。")) - bottom(between), top(inCallout) - bottom(paragraph("标注里的字")), top(paragraph("后面的字")) - bottom(inCallout)].map(Math.round) : null,
    };
  });
  await page.emulateMediaFeatures([]);
  t.check(linted.title === "" && linted.order === true, "the comment before # 大标题: above the heading, the big title the file's name", JSON.stringify(linted));
  t.check(JSON.stringify(linted.gaps) === "[12,12,4,4]", "a block of comments: a paragraph's room, a callout's in one", JSON.stringify(linted));
  await t.sleep(1200);
  t.check((await file("linted.md")) === LINTED, "and nothing written", await file("linted.md"));

  // The counter-example: the same note in a plain folder.
  const plain = await openNote(t, context, NOTE, { vault: false });
  const github = await looks(t);
  t.check(github.marker === null && github.label === null && github.inline?.display === "none" && github.block === null, "outside a vault: no wikilink, the comments hidden as on GitHub", JSON.stringify(github));
  t.check(github.number?.content === '"1"' && github.nope.length === 0 && github.nopeWords, "no brackets, [^nope] as written", JSON.stringify(github));
  await t.sleep(1200);
  t.check((await plain.file()) === NOTE, "and nothing written", await plain.file());
}
