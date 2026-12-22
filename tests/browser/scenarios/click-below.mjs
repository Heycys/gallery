import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// 052-click-below (0.5.2; geometry.mjs endOf, docs/editor.md "Selecting blocks", *A click on empty space*): the page's last block
// holds blocks and ends with an empty paragraph (Enter at the end of its words), and a click on the page's empty space 45px
// below it (main itself, past the block's padding) puts a paragraph after the block, at the page's level; a second click on
// the same spot takes the caret back into that paragraph (one, not two), and what is typed is written after the block. 0.5.1
// put the caret into the empty paragraph inside, and the words went into the highlight block (the user's notes, 6.1). A click
// on the empty paragraph inside still edits it, in the block. A highlight block (an icon, none), a 提示块, an open disclosure
// and a section were the ones that took the caret in; a quote, a row of columns and a paragraph (its empty paragraph after it
// taken again, no second one) wrote outside already and still do.
// clickBelowContainers: a Gallery document. folderClickBelowContainers: a Markdown file of a plain folder (a highlight block of
// an emoji and of none, 提示块 of GitHub's `[!NOTE]` and of `[!callout]` (0.5.2's 6.2: a quote before), an open `<details>`
// (0.5.2's 6.5: a read-only block before); a quote and a paragraph as before). In the Gallery document a 提示块 of a type (data-callout) as one of none.

const CLICKED = "CLICKTEST";
const INSIDE = "INSIDE";

// The steps on a page open and editing whose last block is `container` (a selector of main's child) holding "Alpha" (`words`:
// the words the caret goes after): Enter there, two clicks 45px below the block, CLICKTEST typed; then, when the block holds an
// empty paragraph, a click on it and INSIDE typed. Returns what each step found.
async function clickBelow(t, container, words = "Alpha") {
  const { page } = t;
  await t.caret(words);
  await t.press("Enter");
  await t.sleep(150);
  // Where 45px below the block is, and what is there (main: the page's empty space, no block).
  const spot = await page.evaluate((container) => {
    const block = document.querySelector(container);
    block.scrollIntoView({ block: "center" });
    const rect = block.getBoundingClientRect();
    const x = rect.left + Math.min(100, rect.width / 2);
    const y = rect.bottom + 45;
    const hit = document.elementFromPoint(x, y);
    return { x, y, hit: hit?.localName === "main" ? "main" : (hit?.outerHTML.slice(0, 80) ?? null), innerEmpty: [...block.querySelectorAll("p")].some((p) => p.textContent === "" && p === [...block.querySelectorAll("p")].at(-1)) };
  }, container);
  // What stands after the block in main (its paragraphs: their words, whether the caret is in it), and whether the caret is in the block.
  const after = () => page.evaluate((container) => {
    const block = document.querySelector(container);
    const following = [];
    for (let node = block.nextElementSibling; node; node = node.nextElementSibling) {
      following.push({ tag: node.localName, words: node.textContent, focused: node === document.activeElement || node.contains(document.activeElement) });
    }
    return { following, inBlock: block.contains(document.activeElement) };
  }, container);
  await page.mouse.click(spot.x, spot.y);
  await t.sleep(600); // past a double click's 450ms (insert/ doubleBlank)
  const first = await after();
  await page.mouse.click(spot.x, spot.y);
  await t.sleep(300);
  const second = await after();
  await t.type(CLICKED);
  await t.settle();
  const typed = await after();
  let inside = null;
  if (spot.innerEmpty) {
    const at = await page.evaluate((container) => {
      const p = [...document.querySelector(container).querySelectorAll("p")].at(-1);
      const rect = p.getBoundingClientRect();
      return { x: rect.left + 20, y: (rect.top + rect.bottom) / 2 };
    }, container);
    await page.mouse.click(at.x, at.y);
    await t.sleep(300);
    await t.type(INSIDE);
    await t.settle();
    inside = await page.evaluate((container, word) => {
      const p = [...document.querySelectorAll("main p")].find((node) => node.textContent === word);
      return Boolean(p) && Boolean(p.closest(container)) && p.closest(container) === document.querySelector(container);
    }, container, INSIDE);
  }
  return { spot, first, second, typed, inside };
}

// One paragraph after the block, the caret in it, empty: the click's paragraph (or a paragraph's own, taken again).
const oneAfter = ({ following, inBlock }, words = "") => following.length === 1 && following[0].tag === "p" && following[0].focused && following[0].words === words && !inBlock;

// The paragraph "Alpha" after "正文。" (main's second paragraph; the title is a heading).
const PARAGRAPH = "main > p:nth-of-type(2)";

const folded = (text) => text.replace(/ data-block-id="[a-z0-9]{8}"/g, "").replace(/>\s+</g, "><");

// The Gallery document: each case its page written by the Agent, then opened.
const NATIVE = [
  // [label, its body, the block, its closing tag in the file (what CLICKTEST follows), whether it held the caret before]
  ["高亮块（有图标）", '<div class="doc-panel"><div class="doc-icon">💡</div><p>Alpha</p></div>', "main > .doc-panel", "</div>", true],
  ["高亮块（无图标）", "<aside><p>Alpha</p></aside>", "main > .doc-panel", "</aside>", true],
  ["提示块", '<div class="doc-callout"><p>Alpha</p></div>', "main > .doc-callout", "</div>", true],
  ["提示块（Warning）", '<div class="doc-callout" data-callout="warning"><p>Alpha</p></div>', "main > .doc-callout", "</div>", true],
  ["展开的折叠列表", "<details open><summary>折叠标题</summary><p>Alpha</p></details>", "main > details", "</details>", true],
  ["分区", "<section><h2>分区标题</h2><p>Alpha</p></section>", "main > section", "</section>", true],
  ["引用", "<blockquote><p>Alpha</p></blockquote>", "main > blockquote", "</blockquote>", false],
  ["分栏", '<div class="doc-columns"><div class="doc-column"><p>左栏</p></div><div class="doc-column"><p>Alpha</p></div></div>', "main > .doc-columns", "</div></div>", false],
];

export async function clickBelowContainers(t, { pageOf }) {
  for (const [label, body, container, close, heldBefore] of NATIVE) {
    await t.agentEdit(pageOf("点击下方", `<p>正文。</p>\n    ${body}`));
    await t.open();
    const found = await clickBelow(t, container);
    t.check(found.spot.hit === "main", `${label}: 45px below it is the page's empty space`, JSON.stringify(found.spot));
    if (heldBefore) t.check(found.spot.innerEmpty, `${label}: Enter left an empty paragraph at its end, in it`, JSON.stringify(found.spot));
    t.check(oneAfter(found.first), `${label}: a click there puts a paragraph after it, the caret in it, not in the block`, JSON.stringify(found.first));
    t.check(oneAfter(found.second), `${label}: a second click on the same spot makes no second one`, JSON.stringify(found.second));
    t.check(oneAfter(found.typed, CLICKED), `${label}: what is typed stands after it on the page`, JSON.stringify(found.typed));
    const text = folded((await t.body()) ?? "");
    t.check(text.includes(`${close}<p>${CLICKED}</p></main>`) && text.split(CLICKED).length === 2, `${label}: and is written after it, at the page's end`, text);
    if (found.inside !== null) {
      t.check(found.inside, `${label}: a click on its empty paragraph still edits it, in the block`);
      t.check(new RegExp(`<p>${INSIDE}</p>(?:</[a-z]+>)*${close.replace(/\//g, "\\/")}<p>${CLICKED}</p></main>`).test(folded((await t.body()) ?? "")), `${label}: written in the block, before its end`, folded((await t.body()) ?? ""));
    } else t.check(!heldBefore, `${label}: an empty paragraph in it to click on`);
  }
  // A paragraph last: Enter makes the empty paragraph after it, which a click below takes (no second one).
  await t.agentEdit(pageOf("点击下方", "<p>正文。</p>\n    <p>Alpha</p>"));
  await t.open();
  const found = await clickBelow(t, PARAGRAPH);
  t.check(oneAfter(found.first) && oneAfter(found.second), "段落: a click below takes the empty paragraph Enter made after it, twice, no second one", JSON.stringify([found.first, found.second]));
  t.check(folded((await t.body()) ?? "").includes(`<p>Alpha</p><p>${CLICKED}</p></main>`), "段落: what is typed written right after it", folded((await t.body()) ?? ""));
}

// The Markdown files of a plain folder: [label, its file, the block's selector, whether it held the caret before].
const MARKDOWN = [
  ["高亮块（有图标）", "hl-icon.md", "> [!highlight|blue] 💡\n> Alpha\n", "main > .doc-panel", true],
  ["高亮块（无图标）", "hl-plain.md", "> [!highlight|blue]\n> Alpha\n", "main > .doc-panel", true],
  ["引用", "quote.md", "> Alpha\n", "main > blockquote", false],
  // 0.5.2's notes 6.2: GitHub's alert and `[!callout]` are 提示块, which holds the empty paragraph Enter makes, as a highlight block.
  ["[!NOTE]", "note.md", "> [!NOTE]\n> Alpha\n", "main > .doc-callout", true],
  ["[!callout]", "callout.md", "> [!callout]\n> Alpha\n", "main > .doc-callout", true],
  // 0.5.2's notes 6.5: GitHub's <details> an editable disclosure, open as its file says, holding the empty paragraph Enter makes.
  ["<details open>", "details.md", "<details open><summary>折叠标题</summary>\n\nAlpha\n\n</details>\n", "main > details", true],
];

export async function folderClickBelowContainers(t, { openHome, workbenchPost }) {
  const root = path.join(t.root, "click-below");
  await fs.mkdir(root, { recursive: true });
  const files = [...MARKDOWN.map(([, file, text]) => [file, `# 点击下方\n\n正文。\n\n${text}`]), ["para.md", "# 点击下方\n\n正文。\n\nAlpha\n"]];
  for (const [file, text] of files) await fs.writeFile(path.join(root, file), text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const open = async (file) => {
    await openHome(t);
    const doc = await t.page.evaluate(async (id, file) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === file)?.id ?? null, folder.id, file);
    await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
    await t.ready();
  };
  const read = (file) => fs.readFile(path.join(root, file), "utf8");
  for (const [label, file, , container, heldBefore] of MARKDOWN) {
    await open(file);
    const shown = await t.page.evaluate((container) => Boolean(document.querySelector(container)), container);
    t.check(shown, `${label}: drawn as ${container}`);
    if (!shown) continue;
    const found = await clickBelow(t, container);
    t.check(found.spot.hit === "main", `${label}: 45px below it is the page's empty space`, JSON.stringify(found.spot));
    if (heldBefore) t.check(found.spot.innerEmpty, `${label}: Enter left an empty paragraph at its end, in it`, JSON.stringify(found.spot));
    t.check(oneAfter(found.first), `${label}: a click there puts a paragraph after it, the caret in it, not in the block`, JSON.stringify(found.first));
    t.check(oneAfter(found.second), `${label}: a second click on the same spot makes no second one`, JSON.stringify(found.second));
    t.check(oneAfter(found.typed, CLICKED), `${label}: what is typed stands after it on the page`, JSON.stringify(found.typed));
    const text = await read(file);
    t.check(/\n\nCLICKTEST\n?$/.test(text) && !/^>.*CLICKTEST/m.test(text) && text.indexOf(CLICKED) > text.lastIndexOf("</details>"), `${label}: written after it, its own paragraph, no quote's mark`, text);
    if (found.inside !== null) {
      t.check(found.inside, `${label}: a click on its empty paragraph still edits it, in the block`);
      const now = await read(file);
      const within = file === "details.md" ? /\nAlpha\n\nINSIDE\n\n<\/details>\n/.test(now) : /^> ?INSIDE$/m.test(now);
      t.check(within && now.indexOf(INSIDE) < now.indexOf(CLICKED), `${label}: written in the block (under its mark, or before its </details>), before CLICKTEST`, now);
    } else t.check(!heldBefore, `${label}: an empty paragraph in it to click on`);
  }
  await open("para.md");
  const found = await clickBelow(t, PARAGRAPH);
  t.check(oneAfter(found.first) && oneAfter(found.second), "段落: a click below takes the empty paragraph Enter made after it, twice, no second one", JSON.stringify([found.first, found.second]));
  const text = await read("para.md");
  t.check(text.endsWith("Alpha\n\nCLICKTEST\n") || text.endsWith("Alpha\n\nCLICKTEST"), "段落: written right after it", text);
}
