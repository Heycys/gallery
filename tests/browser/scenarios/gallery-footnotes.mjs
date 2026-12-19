import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { addByCommand } from "./folder-sidebar.mjs";

// A Gallery document's footnotes in a real browser (docs/editor.md "Footnotes in a Gallery document"; docs/components/footnote.md;
// the user's 2026-12-14: 脚注注册为一个内置的组件块), the Markdown page's footnotes (folder-footnotes.mjs) on the other format.
// galleryFootnoteBar: the format bar's 更多 has 脚注 after 斜体, before 详情卡片 (the user's 2026-12-16), with its key Ctrl+Alt+F; it puts a reference right after the
// selected words (kept), the caret in the new footnote, saying Esc goes back, one Ctrl+Z taking it away; Ctrl+Alt+F over selected
// words the same; no row in the title or in a footnote; across blocks no row, and the key says why.
// galleryFootnoteSlash: "/" 脚注 in a Gallery document, the reference where the "/" was, its words written into the area before
// the detail card; Esc back; Backspace after the reference takes both out of the file, Ctrl+Z puts both back.
// galleryFootnoteDialog: the first footnote's area made after the page's last block and before the detail cards (one in the
// middle of the page stays where it is), the card still opening and edited, a click below the area making no block; gallery
// check saying nothing of it.
// galleryFootnoteExport: an Agent's footnotes exported to an offline file, opened with no server: their numbers, the area in
// their order (one no one refers to last, said so), each reference a link to its footnote with its words under the pointer, ↩ back.
// galleryFootnoteAgentUndo: an Agent's reference (no data-md), its footnote's only one, deleted by Backspace with its footnote and
// put back by one Ctrl+Z: both in the file as written, nothing held (the paragraph was: the file had the reference no more).
// galleryFootnoteInCard: a footnote made over words of an open detail card (a modal, the area under it inert): the card closes,
// the caret and the words typed go into the footnote; Esc opens the card again, the caret after the reference; a click on it
// closes the card and goes to the footnote.
// galleryFootnotePaste: words referring to footnotes copied into another document, the footnotes with them (below).
// GALLERY_TEST_SHOTS=<folder>: pictures in either theme, each taken before the checks that follow it (so that the same steps
// picture a build without Gallery documents' footnotes too): footnote-more-*.png (更多 over words of a paragraph),
// footnote-made-*.png (one made from selected words, its words typed), footnote-card-typed-*.png and footnote-card-back-*.png
// (one made over words of an open detail card, its words typed; Esc back), footnote-page-top-*.png and footnote-page-area-*.png (an
// Agent's footnotes on the editing page), footnote-export-top-*.png and footnote-export-area-*.png (the same exported, no server), footnote-pasted-*.png and
// footnote-pasted-markdown-*.png (words with two references pasted into another Gallery document, the blocks holding them into
// a Markdown page).
const SHOTS = process.env.GALLERY_TEST_SHOTS || "";
async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(SHOTS, `footnote-${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(150);
}
// The page scrolled to its top, or to its footnotes' area at the bottom of the window, for a picture.
const scrollTop = (t) => t.page.evaluate(() => scrollTo(0, 0));
const scrollArea = (t) => t.page.evaluate(() => document.querySelector("main section.doc-md-footnotes")?.scrollIntoView({ block: "end" }));

const CARD = `<dialog class="doc-dialog" id="card"><div class="doc-dialog-panel"><div class="doc-dialog-content"><h3>卡片</h3><p>卡片里的字。</p></div></div></dialog>`;
const page = (body) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="gallery:format" content="1">
<title>脚注</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">脚注试验</h1></header>
${body}
</main>
</body>
</html>
`;
const DOC = page(`  <p>第一段要加脚注的话。</p>
  <p>第二段有<a class="doc-dialog-trigger" href="#card">一张卡片</a>。</p>
  <p>第三段的字。</p>
  ${CARD}`);

// Document `text` as notes.html of a folder of its own, registered and its editing page opened.
async function openDoc(t, { openHome, workbenchPost }, text) {
  const root = path.join(t.root, "gallery-notes");
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, "notes.html");
  await fs.writeFile(file, text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "notes.html")?.id ?? null, folder.id);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  return { file, read: () => fs.readFile(file, "utf8") };
}

// The words `part` of the block holding `text` selected, the format bar waited for (`bar` false: not waited for, the title's
// words showing none).
async function select(t, text, part, { bar = true } = {}) {
  const ok = await t.page.evaluate((text, part) => {
    const host = [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((node) => node.textContent.includes(text) && node.getClientRects().length > 0);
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
  if (!ok) throw new Error(`cannot select ${part}`);
  if (bar) await t.page.waitForSelector(".ge-format:not([hidden])", { timeout: 5000 });
  else await t.sleep(400);
  await t.sleep(150);
}
async function clickAt(t, selector) {
  await t.page.waitForSelector(selector, { visible: true, timeout: 5000 });
  const box = await t.page.$eval(selector, (node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
  await t.page.mouse.click(box.x, box.y);
  await t.sleep(200);
}
// The rows of the format bar's 更多 as they show ({ tool, name, key }), its list opened.
async function moreRows(t) {
  await clickAt(t, '.ge-format:not([hidden]) .ge-tool[data-tool="more"]');
  return t.page.evaluate(() => [...document.querySelectorAll(".ge-format:not([hidden]) .ge-more .ge-more-item")].filter((row) => row.getClientRects().length > 0)
    .map((row) => ({ tool: row.getAttribute("data-tool"), name: row.querySelector("span")?.textContent ?? "", key: row.querySelector("small")?.textContent ?? null })));
}
const caretInNote = (t) => t.page.evaluate(() => {
  const node = getSelection().anchorNode;
  return Boolean((node?.nodeType === 1 ? node : node?.parentElement)?.closest(".doc-md-footnote"));
});
// The page's references' labels and the words of the block each stands in.
const references = (t) => t.page.evaluate(() => [...document.querySelectorAll('main .doc-md-atom[data-md-kind="footnote"]')].map((ref) => `${ref.getAttribute("data-md-fn")}@${ref.parentElement.textContent}`));
const mainOf = (text) => text.slice(text.indexOf("<main"), text.indexOf("</main>"));

export async function galleryFootnoteBar(t, context) {
  const { page: browser } = t;
  const { read } = await openDoc(t, context, DOC);
  const before = mainOf(await read());
  // 更多 over words of a paragraph: 脚注 after 斜体, before 详情卡片 (the user's 2026-12-16; 链接 and 批注 in 更多 where 代码 and 公式 stood
  // by his 2026-12-18), its key beside it.
  await select(t, "第一段要加脚注的话", "要加脚注");
  const rows = await moreRows(t);
  await shoot(t, "more");
  const names = rows.map((row) => row.name);
  t.check(names.join() === "复制为富文本,链接,批注,删除线,斜体,脚注,详情卡片", "复制为富文本、链接、批注、删除线、斜体、脚注、详情卡片", JSON.stringify(names));
  t.check(rows.find((row) => row.name === "脚注")?.key === "Ctrl+Alt+F", "its key beside it", JSON.stringify(rows));
  await clickAt(t, '.ge-more .ge-more-item[data-tool="mdFootnote"]');
  await t.sleep(700);
  t.check(JSON.stringify(await references(t)) === JSON.stringify(["1@第一段要加脚注1的话。"]), "the reference right after the selected words, which stay", JSON.stringify(await references(t)));
  t.check(await caretInNote(t), "the caret in the new footnote");
  t.check((await t.status()).includes("已添加脚注 · Esc 回到正文 · Ctrl+Z 撤销"), "saying Esc goes back", await t.status());
  await t.settle();
  let file = mainOf(await read());
  t.check(/<p[^>]*>第一段要加脚注<span class="doc-md-atom" data-md-kind="footnote" data-md="[0-9a-f]{8}" data-md-fn="1"><sup>1<\/sup><\/span>的话。<\/p>/.test(file), "written: the reference after the words", file);
  t.check(file.indexOf("doc-md-footnotes") > file.indexOf("第三段的字") && file.indexOf("doc-md-footnotes") < file.indexOf("<dialog"), "the area after the last paragraph, before the detail card", file);
  // One Ctrl+Z: the reference and the footnote both gone.
  await t.combo("Control", "z");
  await t.settle();
  file = mainOf(await read());
  t.check(!file.includes("doc-md-footnote") && !file.includes("data-md-fn") && file.includes("第一段要加脚注的话。"), "one Ctrl+Z takes both away", file);
  t.check(file.replace(/ data-block-id="[^"]*"/g, "").replace(/ data-doc-id="[^"]*"/g, "") === before.replace(/ data-doc-id="[^"]*"/g, ""), "the page's text as it was", file);
  // Ctrl+Alt+F over selected words: the same, its words typed written in the footnote.
  await select(t, "第一段要加脚注的话", "要加脚注");
  await t.combo(["Control", "Alt"], "f");
  await t.sleep(700);
  t.check(JSON.stringify(await references(t)) === JSON.stringify(["1@第一段要加脚注1的话。"]) && (await caretInNote(t)), "Ctrl+Alt+F: after the selected words, the caret in the footnote", JSON.stringify(await references(t)));
  await t.type("脚注里的话");
  await t.settle();
  await shoot(t, "made");
  file = mainOf(await read());
  t.check(/<div class="doc-md-footnote" data-md-footnote="1"[^>]*>\s*<p[^>]*>脚注里的话<\/p>\s*<\/div>/.test(file), "its words written in the footnote", file);
  // No row in the title or in a footnote's words.
  await t.press("Escape");
  // (The title's words show no format bar at all, docs/editor.md "Inline formatting": so no row; one shown would have none.)
  await select(t, "脚注试验", "试验", { bar: false });
  const titleBar = await browser.evaluate(() => Boolean(document.querySelector(".ge-format:not([hidden])")));
  t.check(!titleBar || !(await moreRows(t)).some((row) => row.tool === "mdFootnote"), "no 脚注 in the title");
  await select(t, "脚注里的话", "里的");
  t.check(!(await moreRows(t)).some((row) => row.tool === "mdFootnote"), "nor in a footnote");
  // Across blocks: no row; the key says why and makes none.
  const ends = await browser.evaluate(() => {
    const hosts = [...document.querySelectorAll("main [data-ge-block]")];
    const second = hosts.find((node) => node.textContent.startsWith("第二段"));
    const third = hosts.find((node) => node.textContent.startsWith("第三段"));
    second.scrollIntoView({ block: "center" });
    const a = second.getBoundingClientRect();
    const b = third.getBoundingClientRect();
    return { x1: a.left + 8, y1: a.top + a.height / 2, x2: b.left + 40, y2: b.top + b.height / 2 };
  });
  await browser.mouse.move(ends.x1, ends.y1);
  await browser.mouse.down();
  await browser.mouse.move(ends.x2, ends.y2, { steps: 12 });
  await browser.mouse.up();
  await t.sleep(400);
  const across = await browser.evaluate(() => Boolean(document.querySelector(".ge-format:not([hidden])")));
  if (across) t.check(!(await moreRows(t)).some((row) => row.tool === "mdFootnote"), "across blocks: no 脚注 row");
  const count = (await references(t)).length;
  await t.combo(["Control", "Alt"], "f");
  await t.sleep(400);
  t.check((await references(t)).length === count, "the key across blocks makes none");
  t.check((await t.status()).includes("选中的文字跨了几块") || !(await browser.evaluate(() => !getSelection().isCollapsed)), "and says why", await t.status());
  t.check(await browser.evaluate(() => document.querySelectorAll(".ge-conflict").length === 0), "no card");
}

export async function galleryFootnoteSlash(t, context) {
  const { page: browser } = t;
  const { read } = await openDoc(t, context, DOC);
  await t.caret("第三段的字", { after: "第三段的字" });
  await t.type("/jiaozhu");
  await t.sleep(300);
  const row = await browser.evaluateHandle(() => [...document.querySelectorAll(".ge-pop-row")].find((node) => node.getClientRects().length > 0 && node.querySelector(".ge-pop-label")?.textContent === "脚注"));
  t.check(Boolean(await row.evaluate((node) => Boolean(node))), "the \"/\" menu of a Gallery document offers 脚注");
  await row.click();
  await t.sleep(800);
  t.check(JSON.stringify(await references(t)) === JSON.stringify(["1@第三段的字1。"]) && (await caretInNote(t)), "the reference where the \"/\" was, the caret in the footnote", JSON.stringify(await references(t)));
  await t.type("斜杠加的脚注");
  await t.settle();
  let file = mainOf(await read());
  t.check(/<p[^>]*>第三段的字<span class="doc-md-atom" data-md-kind="footnote" data-md="[0-9a-f]{8}" data-md-fn="1"><sup>1<\/sup><\/span>。<\/p>/.test(file), "the reference written, the \"/…\" gone", file);
  t.check(/<section class="doc-md-footnotes"[^>]*>\s*<div class="doc-md-footnote" data-md-footnote="1"[^>]*>\s*<p[^>]*>斜杠加的脚注<\/p>\s*<\/div>\s*<\/section>\s*<dialog/.test(file), "its footnote in the area, before the detail card", file);
  // The page's numbers: the reference's and the footnote's.
  const shown = await browser.evaluate(() => ({
    ref: getComputedStyle(document.querySelector('main .doc-md-atom[data-md-fn="1"]'), "::before").content,
    note: getComputedStyle(document.querySelector('main .doc-md-footnote[data-md-footnote="1"]'), "::before").content,
  }));
  t.check(shown.ref === '"1"', "the reference's number", JSON.stringify(shown));
  // Esc: back after the reference.
  await t.press("Escape");
  await t.sleep(700);
  t.check(await browser.evaluate(() => {
    const range = getSelection().getRangeAt(0);
    const ref = document.querySelector('main .doc-md-atom[data-md-fn="1"]');
    const node = range.startContainer;
    const before = node.nodeType === 3 ? (range.startOffset <= 1 ? node.previousSibling : null) : node.childNodes[range.startOffset - 1];
    return before === ref;
  }), "Esc: the caret right after the reference");
  const kept = await read();
  // Backspace after the reference: both out of the file; Ctrl+Z puts both back.
  await browser.evaluate(() => {
    const ref = document.querySelector('main .doc-md-atom[data-md-fn="1"]');
    const range = document.createRange();
    range.setStartAfter(ref);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.press("Backspace");
  await t.settle();
  file = mainOf(await read());
  t.check(!file.includes("data-md-fn") && !file.includes("doc-md-footnote") && file.includes("第三段的字。"), "Backspace after the reference: it and its footnote gone", file);
  await t.combo("Control", "z");
  await t.settle();
  t.check(mainOf(await read()) === mainOf(kept), "one Ctrl+Z: both back", mainOf(await read()));
}

export async function galleryFootnoteDialog(t, context) {
  const { page: browser } = t;
  const MIDDLE = `<dialog class="doc-dialog" id="early"><div class="doc-dialog-panel"><div class="doc-dialog-content"><h3>中间的卡片</h3><p>中间卡片的字。</p></div></div></dialog>`;
  const text = page(`  <p>开头一段，<a class="doc-dialog-trigger" href="#early">中间的卡片</a>。</p>
  ${MIDDLE}
  <p>最后一段正文。</p>
  ${CARD}`);
  const { file, read } = await openDoc(t, context, text);
  await t.caret("最后一段正文", { after: "最后一段正文" });
  await t.combo(["Control", "Alt"], "f");
  await t.sleep(700);
  await t.type("卡片之前的脚注");
  await t.settle();
  const main = mainOf(await read());
  const at = (words) => main.indexOf(words);
  t.check(at("中间卡片的字") < at("最后一段正文") && at("最后一段正文") < at("doc-md-footnotes") && at("doc-md-footnotes") < at("卡片里的字"), "the area after the last block, before the detail card at the end; the one in the middle where it was", main);
  // The card still opens from its entry and is edited.
  await t.press("Escape");
  await t.sleep(300);
  await browser.evaluate(() => scrollTo(0, 0));
  await clickAt(t, 'main a.doc-dialog-trigger[href="#early"]');
  await browser.waitForFunction(() => document.querySelector("dialog#early")?.open, { timeout: 5000 });
  await t.caret("中间卡片的字", { after: "中间卡片" });
  await t.type("改");
  await t.settle();
  t.check(mainOf(await read()).includes("中间卡片改的字"), "the card edited", mainOf(await read()));
  await t.press("Escape");
  await t.sleep(300);
  if (await browser.evaluate(() => document.querySelector("dialog#early")?.open)) {
    await t.press("Escape");
    await t.sleep(300);
  }
  // Below the area: no block made.
  const kept = await read();
  const below = await browser.evaluate(() => {
    const area = document.querySelector("main section.doc-md-footnotes");
    area.scrollIntoView({ block: "center" });
    const rect = area.getBoundingClientRect();
    return { x: rect.left + 100, y: Math.min(innerHeight - 4, rect.bottom + 40) };
  });
  await browser.mouse.click(below.x, below.y);
  await t.sleep(400);
  t.check(await browser.evaluate(() => {
    const area = document.querySelector("main section.doc-md-footnotes");
    return ![...document.querySelectorAll("main > [data-ge-new]")].some((node) => area.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING && node.localName !== "dialog");
  }), "a click below the area makes no block");
  await t.sleep(600);
  t.check((await read()) === kept, "the file as it was");
  // gallery check: nothing to say of its footnotes.
  const said = t.gallery("check", file);
  t.check(!/footnote/.test(said), "gallery check says nothing of its footnotes", said);
}

export async function galleryFootnoteExport(t, context) {
  const { page: browser } = t;
  const ref = (label) => `<span class="doc-md-atom" data-md-kind="footnote" data-md-fn="${label}"><sup>${label}</sup></span>`;
  const text = page(`  <p>正文先提到乙${ref("b")}，再提到甲${ref("a")}。</p>
${Array.from({ length: 30 }, (_, index) => `  <p>中间的第 ${index + 1} 段。</p>`).join("\n")}
  <section class="doc-md-footnotes">
    <div class="doc-md-footnote" data-md-footnote="a"><p>甲的脚注。</p></div>
    <div class="doc-md-footnote" data-md-footnote="b"><p>乙的脚注，第一段。</p><p>乙的第二段。</p></div>
    <div class="doc-md-footnote" data-md-footnote="c"><p>没有人提到的。</p></div>
  </section>
  ${CARD}`);
  const { file } = await openDoc(t, context, text);
  if (SHOTS) {
    await t.sleep(400);
    await scrollTop(t);
    await shoot(t, "page-top");
    await scrollArea(t);
    await shoot(t, "page-area");
  }
  const out = path.join(t.root, "exports", "footnotes.html");
  await fs.mkdir(path.dirname(out), { recursive: true });
  t.gallery("export", file, "--out", out);
  await browser.goto(pathToFileURL(out).href, { waitUntil: "load" });
  await browser.waitForSelector("[data-doc-ready]", { timeout: 15000 });
  if (SHOTS) {
    await scrollTop(t);
    await shoot(t, "export-top");
    await scrollArea(t);
    await shoot(t, "export-area");
  }
  const shown = await browser.evaluate(() => {
    const content = (node, part) => getComputedStyle(node, part).content.replace(/^"|"$/g, "").replace(/\ufe0e/g, "");
    const refs = [...document.querySelectorAll('main .doc-md-atom[data-md-kind="footnote"]')].map((node) => `${node.getAttribute("data-md-fn")}:${content(node, "::before")}`);
    const area = document.querySelector("main section.doc-md-footnotes");
    const notes = [...area.children].sort((a, b) => Number(getComputedStyle(a).order) - Number(getComputedStyle(b).order)).map((note) => {
      const back = note.querySelector("a[data-gallery-fn-back]");
      return `${note.getAttribute("data-md-footnote")}:${content(note, "::before")}:${back ? content(back, "::after") : content(note.lastElementChild, "::after")}`;
    });
    return { refs, notes, title: document.querySelector('main .doc-md-atom[data-md-fn="b"]').getAttribute("title") };
  });
  t.check(JSON.stringify(shown.refs) === JSON.stringify(["b:1", "a:2"]), "the references' numbers, with no editor", JSON.stringify(shown.refs));
  t.check(JSON.stringify(shown.notes) === JSON.stringify(["b:1.:↩", "a:2.:↩", "c:\u2013:没有被引用"]), "the area in the numbers' order, ↩ after each, the one no one refers to last", JSON.stringify(shown.notes));
  t.check(shown.title === "乙的脚注，第一段。", "its words under the pointer", shown.title);
  // A click on a reference: at its footnote; ↩: back at the reference.
  await browser.evaluate(() => scrollTo(0, 0));
  await clickAt(t, 'main a[data-gallery-fn] .doc-md-atom[data-md-fn="b"]');
  await t.sleep(500);
  const there = await browser.evaluate(() => {
    const note = document.querySelector('main .doc-md-footnote[data-md-footnote="b"]');
    const rect = note.getBoundingClientRect();
    return { hash: location.hash, visible: rect.top >= 0 && rect.top < innerHeight };
  });
  t.check(there.hash === "#doc-fn-1" && there.visible, "a click on a reference: at its footnote", JSON.stringify(there));
  await clickAt(t, 'main .doc-md-footnote[data-md-footnote="b"] a[data-gallery-fn-back]');
  await t.sleep(500);
  const back = await browser.evaluate(() => {
    const rect = document.querySelector('main .doc-md-atom[data-md-fn="b"]').getBoundingClientRect();
    return { hash: location.hash, visible: rect.top >= 0 && rect.bottom <= innerHeight };
  });
  t.check(back.hash === "#doc-fnref-1" && back.visible, "↩: back at the reference", JSON.stringify(back));
}

export async function galleryFootnoteAgentUndo(t, context) {
  const { page: browser } = t;
  const ref = (label) => `<span class="doc-md-atom" data-md-kind="footnote" data-md-fn="${label}"><sup>${label}</sup></span>`;
  const { read } = await openDoc(t, context, page(`  <p>正文有一个脚注${ref("a")}，后面的字。</p>
  <p>第二段。</p>
  <section class="doc-md-footnotes">
    <div class="doc-md-footnote" data-md-footnote="a"><p>甲的脚注。</p></div>
  </section>
  ${CARD}`));
  await t.settle();
  const kept = await read();
  const bare = (text) => mainOf(text).replace(/ data-block-id="[^"]*"/g, "").replace(/ data-doc-id="[^"]*"/g, "");
  // Backspace right after the Agent's reference (no data-md), its footnote's only one: both out of the file.
  await t.caret("正文有一个脚注", { after: "正文有一个脚注" });
  await browser.evaluate(() => {
    const ref = document.querySelector('main .doc-md-atom[data-md-fn="a"]');
    ref.closest("[data-ge-block]").focus();
    const range = document.createRange();
    range.setStartAfter(ref);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.press("Backspace");
  await t.settle();
  const gone = mainOf(await read());
  t.check(!gone.includes('data-md-fn="a"') && !gone.includes('data-md-footnote="a"') && gone.includes("正文有一个脚注，后面的字。"), "Backspace: the Agent's reference and its footnote out of the file", gone);
  // One Ctrl+Z: both back in the file as they were, nothing held, no card (it was: the paragraph held, 这一处的内容文档存不下).
  await t.combo("Control", "z");
  await t.settle().catch(() => {});
  const cards = await browser.evaluate(() => [...document.querySelectorAll(".ge-conflict")].filter((node) => node.getClientRects().length > 0).map((node) => node.textContent.replace(/\s+/g, " ").slice(0, 120)));
  t.check(await t.state() !== "held" && cards.length === 0, "nothing held, no card", `${await t.state()} ${JSON.stringify(cards)}`);
  t.check(bare(await read()) === bare(kept), "one Ctrl+Z: both back in the file as the Agent wrote them", mainOf(await read()));
}

export async function galleryFootnoteInCard(t, context) {
  const { page: browser } = t;
  const { read } = await openDoc(t, context, DOC);
  await t.settle();
  // Words selected in the open detail card (a modal: the page under it, the area among it, inert), Ctrl+Alt+F.
  await clickAt(t, 'main a.doc-dialog-trigger[href="#card"]');
  await browser.waitForFunction(() => document.querySelector("dialog#card")?.matches(":modal"), { timeout: 5000 });
  await t.sleep(400);
  await select(t, "卡片里的字", "卡片里", { bar: false });
  await t.combo(["Control", "Alt"], "f");
  await t.sleep(1200);
  const where = await browser.evaluate(() => {
    const node = getSelection().anchorNode;
    const at = node?.nodeType === 1 ? node : node?.parentElement;
    return { open: document.querySelector("dialog#card").open, inNote: Boolean(at?.closest(".doc-md-footnote")), focused: Boolean(document.activeElement?.closest(".doc-md-footnote")) };
  });
  t.check(!where.open && where.inNote && where.focused, "the card closed, the caret in the new footnote", JSON.stringify(where));
  t.check((await t.status()).includes("已添加脚注"), "已添加脚注 said", await t.status());
  await t.type("新脚注的字");
  await t.settle();
  await shoot(t, "card-typed");
  const file = mainOf(await read());
  t.check(/data-md-footnote="1"[^>]*>\s*<p[^>]*>新脚注的字<\/p>/.test(file), "the words typed written in the new footnote", file);
  t.check(/<p[^>]*>卡片里<span class="doc-md-atom" data-md-kind="footnote" data-md="[0-9a-f]{8}" data-md-fn="1"><sup>1<\/sup><\/span>的字。<\/p>/.test(file) && (file.match(/新脚注的字/g) ?? []).length === 1, "the reference after the selected words in the card, the words typed once", file);
  t.check(file.indexOf("doc-md-footnotes") < file.indexOf("<dialog"), "the area before the card", file);
  // Esc in the footnote: the card open again over the page, the caret right after the reference in it.
  await t.press("Escape");
  await t.sleep(800);
  await shoot(t, "card-back");
  const back = await browser.evaluate(() => {
    const card = document.querySelector("dialog#card");
    const ref = card.querySelector('.doc-md-atom[data-md-fn="1"]');
    const range = getSelection().rangeCount ? getSelection().getRangeAt(0) : null;
    const node = range?.startContainer;
    const before = !range ? null : node.nodeType === 3 ? (range.startOffset <= 1 ? node.previousSibling : null) : node.childNodes[range.startOffset - 1];
    return { modal: card.matches(":modal"), after: before === ref, focused: card.contains(document.activeElement) };
  });
  t.check(back.modal && back.after && back.focused, "Esc: the card open again, the caret right after the reference", JSON.stringify(back));
  // A click on the reference in the card: the card closed, the caret in its footnote, which shows.
  const box = await browser.$eval('dialog#card .doc-md-atom[data-md-fn="1"]', (node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
  await browser.mouse.click(box.x, box.y);
  await t.sleep(1200);
  const there = await browser.evaluate(() => {
    const note = document.querySelector('main .doc-md-footnote[data-md-footnote="1"]');
    const rect = note.getBoundingClientRect();
    const node = getSelection().anchorNode;
    const at = node?.nodeType === 1 ? node : node?.parentElement;
    return { open: document.querySelector("dialog#card").open, inNote: note.contains(at), focused: note.contains(document.activeElement), shows: rect.top >= 0 && rect.top < innerHeight };
  });
  t.check(!there.open && there.inNote && there.focused && there.shows, "a click on the reference in the card: the card closed, the caret in its footnote", JSON.stringify(there));
  t.check(mainOf(await read()) === file, "nothing else written", mainOf(await read()));
}

// galleryFootnotePaste: words with footnotes' references copied and pasted into another document, the footnotes they name
// carried with them (docs/editor.md "Copying text", "Footnotes in a Gallery document"): Gallery document to Gallery document
// (the label 1 taken there: 2, "note" its own; the references written with their hashes, the footnotes in their order; one
// Ctrl+Z takes it all back, one Ctrl+Y puts it again), Gallery document to a Markdown page (its blocks copied, Ctrl+A: [^2] and [^note]
// with their definitions, the page's [^1] as it was), and a Markdown page to the Gallery document (its 1, taken there by now:
// the next number). No card.
export async function galleryFootnotePaste(t, context) {
  const { page: browser } = t;
  const ref = (label) => `<span class="doc-md-atom" data-md-kind="footnote" data-md-fn="${label}"><sup>${label}</sup></span>`;
  const root = path.join(t.root, "paste-notes");
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "a.html"), page(`  <p>甲文说到一${ref("1")}，又说到注${ref("note")}。</p>
  <p>甲文第二段。</p>
  <section class="doc-md-footnotes">
    <div class="doc-md-footnote" data-md-footnote="1"><p>甲文的第一条脚注。</p></div>
    <div class="doc-md-footnote" data-md-footnote="note"><p>甲文的注，第一段。</p><ul><li>注里的列表</li></ul></div>
    <div class="doc-md-footnote" data-md-footnote="2"><p>没有被复制的。</p></div>
  </section>
`));
  await fs.writeFile(path.join(root, "b.html"), page(`  <p>乙文原有的话${ref("1")}。</p>
  <p>乙文结尾段</p>
  <section class="doc-md-footnotes">
    <div class="doc-md-footnote" data-md-footnote="1"><p>乙文自己的脚注。</p></div>
  </section>
`));
  await fs.writeFile(path.join(root, "c.md"), "# 丙\n\nMarkdown 的话[^1]。\n\n结尾一段。\n\n[^1]: Markdown 的脚注。\n");
  const folder = { root, id: null };
  await context.openHome(t);
  t.check((await addByCommand(t, context.workbenchPost, folder)).status === 200, "the folder registered");
  const open = async (relative) => {
    const id = await browser.evaluate(async ({ id, relative }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === relative)?.id ?? null, { id: folder.id, relative });
    await browser.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${id}.html`, { waitUntil: "load" });
    await t.ready();
  };
  const read = (relative) => fs.readFile(path.join(root, relative), "utf8");
  // The words of the block holding `words`, from `from` to the end of `to` (across its references), copied as the page copies.
  const copyWords = async (words, from, to) => {
    await t.caret(words);
    return browser.evaluate(({ words, from, to }) => {
      const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes(words));
      const range = document.createRange();
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (let node; (node = walker.nextNode());) {
        if (node.data.includes(from)) range.setStart(node, node.data.indexOf(from));
        if (node.data.includes(to)) range.setEnd(node, node.data.indexOf(to) + to.length);
      }
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      const transfer = new DataTransfer();
      document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }));
      return Object.fromEntries([...transfer.types].map((type) => [type, transfer.getData(type)]));
    }, { words, from, to });
  };
  // The blocks Ctrl+A selects from the block holding `words` (pressed until some are) copied whole.
  const copyBlock = async (words) => {
    await t.caret(words);
    for (let press = 0; press < 4 && (await browser.evaluate(() => window.__gallerySelected().length === 0)); press++) await t.combo("Control", "a");
    return browser.evaluate(() => {
      const transfer = new DataTransfer();
      document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }));
      return Object.fromEntries([...transfer.types].map((type) => [type, transfer.getData(type)]));
    });
  };
  const paste = (types) => browser.evaluate((types) => {
    const transfer = new DataTransfer();
    for (const [type, value] of Object.entries(types)) transfer.setData(type, value);
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, types);
  const bare = (text) => mainOf(text).replace(/ data-block-id="[^"]*"/g, "").replace(/ data-doc-id="[^"]*"/g, "");
  const tags = (text) => bare(text).replace(/>\s+</g, "><"); // (blocks made again written on lines of their own)
  const madeRef = (label) => new RegExp(`<span class="doc-md-atom" data-md-kind="footnote" data-md="[0-9a-f]{8}" data-md-fn="${label}"><sup>${label}</sup></span>`);
  const cards = () => browser.evaluate(() => [...document.querySelectorAll(".ge-conflict")].filter((node) => node.getClientRects().length > 0).length);

  // ---- a Gallery document's words, into another Gallery document ----
  await open("a.html");
  const words = await copyWords("甲文说到一", "说到一", "。");
  const own = JSON.parse(words["application/x-gallery-blocks"] ?? "{}");
  t.check(JSON.stringify((own.footnotes ?? []).map((note) => note.label)) === JSON.stringify(["1", "note"]), "the clipboard's own data carries the footnotes the words refer to", JSON.stringify(own.footnotes));
  await open("b.html");
  await t.settle();
  const before = await read("b.html");
  await t.caret("乙文结尾段", { after: "乙文结尾段" });
  await paste(words);
  await t.settle();
  await shoot(t, "pasted");
  const afterPaste = await read("b.html");
  let file = mainOf(afterPaste);
  const pasted = file.slice(file.indexOf("乙文结尾段"));
  t.check(new RegExp(`乙文结尾段说到一${madeRef("2").source}，又说到注${madeRef("note").source}。`).test(pasted), "the references written as the page makes them: 1 taken here, 2; note its own", file);
  t.check(/data-md-footnote="1"[^>]*>\s*<p[^>]*>乙文自己的脚注。<\/p>\s*<\/div>\s*<div class="doc-md-footnote" data-md-footnote="2"[^>]*>\s*<p[^>]*>甲文的第一条脚注。<\/p>\s*<\/div>\s*<div class="doc-md-footnote" data-md-footnote="note"[^>]*>\s*<p[^>]*>甲文的注，第一段。<\/p>\s*<ul[^>]*>\s*<li[^>]*>注里的列表<\/li>/.test(file), "the footnotes carried, in their numbers' order", file);
  t.check(!file.includes("没有被复制的"), "the one the words do not refer to left");
  const shown = await browser.evaluate(() => [...document.querySelectorAll('main .doc-md-atom[data-md-kind="footnote"]')].map((node) => `${node.getAttribute("data-md-fn")}:${getComputedStyle(node, "::before").content}`));
  t.check(JSON.stringify(shown) === JSON.stringify(['1:"1"', '2:"2"', 'note:"3"']), "numbered on the page", JSON.stringify(shown));
  await t.combo("Control", "z");
  await t.settle();
  t.check(bare(await read("b.html")) === bare(before), "one Ctrl+Z: the words and the footnotes gone", mainOf(await read("b.html")));
  await t.combo("Control", "y");
  await t.settle();
  t.check(tags(await read("b.html")) === tags(afterPaste), "Ctrl+Y: all of it again", mainOf(await read("b.html")));

  // ---- the Gallery document's blocks, into a Markdown page whose [^1] is taken ----
  await open("a.html");
  const block = await copyBlock("甲文说到一");
  t.check(JSON.parse(block["application/x-gallery-blocks"] ?? "{}").footnotes?.length === 2, "blocks copied carry them too");
  await open("c.md");
  await t.caret("结尾一段", { after: "结尾一段。" });
  await t.press("Enter");
  await paste(block);
  await t.settle();
  const markdown = await read("c.md");
  t.check(markdown.includes("甲文说到一[^2]，又说到注[^note]。"), "the references as Markdown's: 1 taken there, 2", markdown);
  t.check(/\[\^2\]: 甲文的第一条脚注。/.test(markdown) && /\[\^note\]: 甲文的注，第一段。[\s\S]*注里的列表/.test(markdown), "their definitions written", markdown);
  t.check(markdown.includes("Markdown 的话[^1]。") && markdown.includes("[^1]: Markdown 的脚注。"), "the page's own as it was", markdown);
  await shoot(t, "pasted-markdown");

  // ---- the Markdown page's words, into the Gallery document (its 1, 2 and note taken by now) ----
  const mdWords = await copyWords("Markdown 的话", "的话", "。");
  await open("b.html");
  await t.caret("乙文原有的话", { after: "乙文原有的话" });
  await paste(mdWords);
  await t.settle();
  file = mainOf(await read("b.html"));
  t.check(new RegExp(`乙文原有的话的话${madeRef("3").source}。`).test(file), "the Markdown page's reference: the next number free here", file);
  t.check(/data-md-footnote="3"[^>]*>\s*<p[^>]*>Markdown 的脚注。<\/p>/.test(file), "its footnote with it", file);
  t.check(await cards() === 0, "no card");
}
