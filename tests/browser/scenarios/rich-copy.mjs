import { showAlternate } from "../menu-alternate.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { scan } from "../../../src/editor/source/blocks.mjs";
import { unitHash } from "../../../src/editor/source/units.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// 复制为富文本 (docs/workbench.md "Import and export", src/server/folder-rich.mjs), in the real browser:
// richCopyRoute: POST /__gallery/transfer/rich asked from a document's page, of the whole page and of a chart selected in it:
//   the chart, the formula and the picture each a picture this browser reads (the chart drawn, in more than a few colours), a
//   chart of a selection the block its page names, taken at twice its size (shown at 553 px at most); a picture of the web at its address, one
//   out of the folder its name, neither costing the charts theirs; nothing of this computer's in the HTML or the text; the
//   document's file as it was.
// richCopyPage, richCopyMarkdown, richCopySelection, richCopyParity, richCopyNoBrowser: its entries (the top bar's 更多, the block
//   menu, the format bar's 更多: src/workbench/app/workspace/commands.ts copyPageRich, src/editor/page/clipboard/rich.mjs), each
//   said where it stands; GALLERY_RICH_SHOTS=<folder> shoots their menus there, dark and light.

const CHART = `<figure class="doc-figure"><h3>工时图表</h3><div data-doc-chart="bars"><script type="application/json">[{"名称":"甲","工时":3},{"名称":"乙","工时":5},{"名称":"丙","工时":2}]</script></div><figcaption>图表的说明</figcaption></figure>`;
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="#4a7c59"/></svg>`;
const BODY = `
    <header class="doc-header"><h1 class="doc-title">富文本</h1></header>
    <p>第一段，有<strong>粗体</strong>和公式 <span class="doc-math-inline">\\(E=mc^2\\)</span>。</p>
    <table><thead><tr><th>项</th><th>数</th></tr></thead><tbody><tr><td>甲</td><td>3</td></tr></tbody></table>
    <figure class="doc-image"><img src="assets/rich-drawing.svg" alt="绿色的图"><figcaption></figcaption></figure>
    <figure class="doc-image"><img src="https://example.com/remote.png" alt="网上的图"><figcaption></figcaption></figure>
    <figure class="doc-image"><img src="../../../outside.png" alt="外面的图"><figcaption></figcaption></figure>
    ${CHART}
  `;

// What the page asks the route (its token, under its folder's base), each picture of the answer read by this browser.
const ask = (t, body) => t.page.evaluate(async (body) => {
  const base = location.pathname.split("/generated/")[0];
  const slug = location.pathname.split("/generated/")[1].replace(/\.html$/, "");
  const { token } = await (await fetch("/__gallery/workspace/info")).json();
  const response = await fetch(`${base}/__gallery/transfer/rich`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, ...body }) });
  const answer = await response.json();
  const pictures = [];
  for (const img of new DOMParser().parseFromString(answer.html ?? "", "text/html").querySelectorAll("img")) {
    const src = img.getAttribute("src");
    const read = { alt: img.alt, type: /^data:([^;]+)/.exec(src)?.[1] ?? src, width: Number(img.getAttribute("width")), height: Number(img.getAttribute("height")) };
    if (src.startsWith("data:")) {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.naturalWidth, height: image.naturalHeight });
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      const colors = new Set();
      for (let at = 0; at < data.length; at += 4) colors.add((data[at] << 16) | (data[at + 1] << 8) | data[at + 2]);
      Object.assign(read, { pixels: [image.naturalWidth, image.naturalHeight], colors: colors.size });
    }
    pictures.push(read);
  }
  return { status: response.status, reason: answer.reason ?? null, message: answer.message ?? null, notes: answer.notes ?? null, html: (answer.html ?? "").replace(/data:image\/[a-z+]+;base64,[^"]*/g, "data:"), text: answer.text ?? "", pictures, slug, base };
}, body);

export async function richCopyRoute(t) {
  await fs.mkdir(path.join(t.dir(), "assets"), { recursive: true });
  await fs.writeFile(path.join(t.dir(), "assets", "rich-drawing.svg"), PICTURE);
  await t.agentEdit((text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, more) => `<main${more}>${BODY}</main>`));
  await t.open();
  await t.settle();
  const before = await t.read();

  const page = await ask(t, {});
  const named = (answer, alt) => answer.pictures.find((each) => each.alt === alt);
  t.check(page.status === 200, "the whole page: answered", JSON.stringify({ ...page, html: page.html.slice(0, 300) }));
  const chart = named(page, "工时图表");
  t.check(chart?.type === "image/png" && chart.colors >= 8 && chart.width > 300 && chart.width <= 553, "its chart a picture, drawn, no wider than a page of Chinese Word holds", JSON.stringify(chart));
  const formula = named(page, "E=mc^2");
  t.check(formula?.type === "image/png" && formula.pixels[0] === formula.width * 2 && formula.height >= 14 && formula.height <= 40, "its formula a picture as high as the words, twice its size in pixels", JSON.stringify(formula));
  const drawing = named(page, "绿色的图");
  t.check(drawing?.type === "image/png" && drawing.pixels.join() === "120,60", "its SVG a PNG", JSON.stringify(drawing));
  t.check(named(page, "网上的图")?.type === "https://example.com/remote.png", "a picture of the web at its address", JSON.stringify(named(page, "网上的图")));
  t.check(page.html.includes("[图片：外面的图]"), "one out of the folder its name", page.html.slice(0, 900));
  t.check(JSON.stringify(page.notes) === JSON.stringify({ pictures: 2, overBudget: 0, chartsAsTables: 0, formulasAsText: 0, picturesAsNames: 1, remote: 1, skipped: 0 }), "what became of them, counted", JSON.stringify(page.notes));
  t.check(page.html.includes("<table") && page.html.includes("<strong>粗体</strong>") && !/\*\*|\|\s*---/.test(page.text) && page.text.includes("第一段，有粗体和公式"), "its words, no Markdown in the text", page.text.slice(0, 300));

  // What is selected: the chart as its page names it (its place among its kind, its hash), and a paragraph.
  const figures = scan(before).units.filter((unit) => unit.kind === "figure").sort((a, b) => a.elStart - b.elStart);
  const index = figures.findIndex((unit) => before.slice(unit.elStart, unit.elEnd).includes("data-doc-chart"));
  t.check(index >= 0, "the chart among its kind in the file", JSON.stringify(scan(before).units.map((unit) => unit.kind)));
  const copy = { type: "copy", kind: "figure", unit: 0, report: page.slug, text: "", html: CHART, chart: { kind: "figure", index, hash: index >= 0 ? unitHash(before, figures[index]) : null } };
  const selected = await ask(t, { own: { blocks: [{ type: "paragraph", html: "选中的一段" }, copy] } });
  t.check(selected.status === 200 && selected.notes?.pictures === 1 && selected.notes.chartsAsTables === 0 && selected.notes.skipped === 0, "a chart selected: its picture", JSON.stringify({ ...selected, html: selected.html.slice(0, 400) }));
  const block = selected.pictures[0];
  // Taken at twice its size, shown at it or at the widest a page of Chinese Word holds (553 px: Word reads the width written).
  t.check(block?.type === "image/png" && block.colors >= 8 && Math.abs(block.width - Math.min(553, block.pixels[0] / 2)) <= 1, "drawn, taken at twice its size, shown at it or at 553 px", JSON.stringify(block));
  t.check(selected.html.startsWith("<p>选中的一段</p>") && !selected.html.includes("第一段"), "nothing but what is selected", selected.html.slice(0, 300));

  for (const [name, answer] of [["the page", page], ["the selection", selected]]) {
    const found = [/127\.0\.0\.1/, /localhost/i, /\/~fp-/, /__gallery/, /data-ge-/, /data-doc-/, /gallery-(?:image|chart|formula)/, /class=/, /<script/i, /[A-Za-z]:\\/, new RegExp(page.slug), /outside/].filter((pattern) => pattern.test(answer.html) || pattern.test(answer.text));
    t.check(found.length === 0, `${name}: nothing of this computer's or of Gallery's`, found.map(String).join(" "));
  }
  t.check((await t.read()) === before, "the document's file is not written");
}

// exportDocx: 导出 › Word (R4; docs/folders.md "A Word file") from the top bar of a folder's Gallery document: the format menu
//   PDF, HTML, Markdown, Word (Gallery's own menu card), Word adding no row of a PDF's; the file downloaded a .docx of its title,
//   a zip (PK), its big title Word's Title, its heading, table and formula Word's own, its SVG and its chart pictures in it; the
//   format remembered; the document's file as it was. GALLERY_SHOTS: the dialog with Word chosen and its menu open, light and dark.
const WORD_BODY = `
    <header class="doc-header"><h1 class="doc-title">导出为 Word</h1></header>
    <p>第一段，有<strong>粗体</strong>和公式 <span class="doc-math-inline">\\(E=mc^2\\)</span>。</p>
    <h2>第二节</h2>
    <table><thead><tr><th>项</th><th>数</th></tr></thead><tbody><tr><td>甲</td><td>3</td></tr></tbody></table>
    <figure class="doc-image"><img src="assets/rich-drawing.svg" alt="绿色的图"><figcaption></figcaption></figure>
    ${CHART}
  `;

export async function exportDocx(t, { topbarMenu, waitFor, frameReady }) {
  const { readZip } = await import("../../../src/transfer/zip.mjs");
  await fs.mkdir(path.join(t.dir(), "assets"), { recursive: true });
  await fs.writeFile(path.join(t.dir(), "assets", "rich-drawing.svg"), PICTURE);
  await t.agentEdit((text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, more) => `<main${more}>${WORD_BODY}</main>`));
  await t.page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
  await frameReady(t);
  const before = await t.read();
  const shots = process.env.GALLERY_SHOTS;
  const shoot = async (name) => {
    if (!shots) return;
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(300);
      await t.page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
    }
    await t.page.emulateMediaFeatures([]);
    await t.sleep(200);
  };
  const dialog = () => t.page.evaluate(() => {
    const box = document.querySelector(".xf-export");
    return box && { rows: [...box.querySelectorAll(".xf-label")].map((node) => node.textContent), values: [...box.querySelectorAll(".xf-select > span:first-child")].map((node) => node.textContent) };
  });

  await topbarMenu(t, "导出");
  await t.page.waitForSelector(".xf-export", { timeout: 5000 });
  await t.page.evaluate(() => [...document.querySelectorAll(".xf-export .xf-row")].find((each) => each.querySelector(".xf-label").textContent === "导出格式").querySelector(".xf-select").click());
  await t.page.waitForSelector(".menu-select .menu-item", { timeout: 5000 });
  await t.sleep(250); // its pop-in done
  const items = await t.page.evaluate(() => [...document.querySelectorAll(".menu-select .menu-item")].map((item) => item.textContent));
  t.check(items.join() === "PDF,HTML,Markdown,Word", "the formats: PDF, HTML, Markdown, Word", JSON.stringify(items));
  await shoot("export-word-menu");
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-select .menu-item")].find((item) => item.textContent === "Word").click());
  await t.sleep(200);
  let state = await dialog();
  t.check(state.rows.join() === "导出格式,页面内容,保存到" && state.values.join() === "Word,所有内容,浏览器下载", "Word: no paper, no scale", JSON.stringify(state));
  await shoot("export-word-dialog");

  const downloaded = await t.downloads(0);
  await t.page.evaluate(() => document.querySelector(".xf-export .xf-btn.blue").click());
  let names = [];
  await waitFor(t, async () => (names = (await t.downloads(0)).filter((name) => !downloaded.includes(name))).length > 0, 120000);
  const name = names[0] ?? "";
  const bytes = name ? await fs.readFile(path.join(t.root, "downloads", name)) : Buffer.alloc(0);
  t.check(name.endsWith(".docx") && bytes.subarray(0, 2).toString("latin1") === "PK", "a .docx downloaded, a zip as Word's is", JSON.stringify({ name, head: bytes.subarray(0, 4).toString("hex") }));
  const parts = name ? readZip(bytes) : [];
  const document = parts.find((part) => part.name === "word/document.xml")?.data.toString("utf8") ?? "";
  const media = parts.filter((part) => part.name.startsWith("word/media/")).length;
  t.check(/<w:pStyle w:val="Title"\/>(?:(?!<\/w:p>)[\s\S])*导出为 Word/.test(document) && /<w:pStyle w:val="Heading2"\/>(?:(?!<\/w:p>)[\s\S])*第二节/.test(document), "its title Word's Title, its heading Word's", document.slice(0, 600));
  t.check(document.includes("<w:tbl>") && document.includes("<m:oMath>") && document.includes("第一段，有"), "its table and formula Word's own, its words as written", document.slice(0, 600));
  t.check(media === 2, "its SVG and its chart pictures in it", JSON.stringify(parts.map((part) => part.name)));
  t.check(!/127\.0\.0\.1|localhost|__gallery|~fp-/.test(parts.filter((part) => /\.(?:xml|rels)$/.test(part.name)).map((part) => part.data.toString("utf8")).join("")), "nothing of this computer's in it");

  await topbarMenu(t, "导出");
  await t.page.waitForSelector(".xf-export", { timeout: 5000 });
  state = await dialog();
  t.check(state.values[0] === "Word", "the format chosen last is remembered", JSON.stringify(state));
  await t.page.keyboard.press("Escape");
  t.check((await t.read()) === before, "the document's file is not written");
}
// ---------- the entries (R3): the top bar's 更多, the block menu, the format bar's 更多 ----------

async function waitFor(t, test, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await test().catch(() => false)) return true;
    await t.sleep(150);
  }
  return Boolean(await test().catch(() => false));
}

const SHOTS = process.env.GALLERY_RICH_SHOTS ?? ""; // a folder: the menus shot there, light and dark (the stage's pictures)
const shoot = async (t, name, target = t.page) => { if (SHOTS) await target.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
// Each theme in turn (the page's and the workbench's follow the system's), the light one last.
async function inThemes(t, run) {
  for (const scheme of SHOTS ? ["dark", "light"] : ["light"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(250);
    await run(scheme);
  }
}

// The clipboard as this browser holds it ({ html, text }; its HTML unsanitized, as a program pasting it reads it), the page let read it.
const allowClipboard = (t) => t.page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
const clipboardNow = (target) => target.evaluate(async () => {
  const out = { html: "", text: "" };
  for (const item of await navigator.clipboard.read({ unsanitized: ["text/html"] })) {
    if (item.types.includes("text/html")) out.html = await (await item.getType("text/html")).text();
    if (item.types.includes("text/plain")) out.text = await (await item.getType("text/plain")).text();
  }
  return out;
});
// The clipboard emptied of what a copy before put there (a mark to tell the next copy by).
const markClipboard = (target) => target.evaluate(() => navigator.clipboard.writeText("（剪贴板原来的字）"));
// The page's own notice (a page on its own; in the workbench it is the workbench's).
const pageNotice = (t) => t.page.evaluate(() => document.querySelector(".ge-toast[data-show]")?.textContent ?? "");
// What a clipboard's HTML holds, its pictures' bytes put aside.
const shown = (html) => html.replace(/data:image\/[a-z+]+;base64,[^"]*/g, "data:");
const LOCAL = [/127\.0\.0\.1/, /localhost/i, /\/~fp-/, /__gallery/, /data-ge-/];
// The rows of the block menu or the format bar's 更多 open, as they show.
const popRows = (t) => t.page.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].filter((row) => row.getClientRects().length > 0).map((row) => row.querySelector(".ge-pop-label")?.textContent ?? ""));
const moreRows = (t) => t.page.evaluate(() => [...document.querySelectorAll(".ge-format:not([hidden]) .ge-more:not([hidden]) .ge-more-item")].filter((row) => row.getClientRects().length > 0).map((row) => row.querySelector("span")?.textContent ?? ""));
async function clickAt(t, selector) {
  await t.page.waitForSelector(selector, { visible: true, timeout: 5000 });
  const box = await t.page.$eval(selector, (node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
  await t.page.mouse.click(box.x, box.y);
  await t.sleep(200);
}
// The rectangle of the block holding `text` on the page, scrolled into the middle.
const blockRect = (t, text) => t.page.evaluate((text) => {
  const node = [...document.querySelectorAll("main [data-ge-unit]")].find((each) => each.textContent.includes(text) && each.getClientRects().length > 0 && !each.querySelector("[data-ge-unit]"));
  node.scrollIntoView({ block: "center" });
  return node.getBoundingClientRect().toJSON();
}, text);
// The menu of the block holding `text` (of the blocks selected, when it is one of them), from its handle.
async function menuOfBlock(t, text) {
  const rect = await blockRect(t, text);
  await t.page.mouse.move(rect.left + 20, rect.top + Math.min(12, rect.height / 2));
  await t.sleep(250);
  await clickAt(t, ".ge-handle .ge-grip");
  await t.page.waitForSelector(".ge-pop .ge-pop-row", { visible: true, timeout: 5000 });
}
async function clickPopRow(t, label) {
  await t.page.evaluate((label) => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.getClientRects().length > 0 && row.querySelector(".ge-pop-label")?.textContent === label).click(), label);
}
// A box selection drawn with the mouse from left of the block holding `from` to the middle of the one holding `to`.
async function boxOver(t, from, to) {
  const first = await blockRect(t, from);
  const last = await blockRect(t, to);
  await t.page.mouse.move(first.left - 60, first.top + 3);
  await t.page.mouse.down();
  await t.page.mouse.move(first.left - 52, first.top + 11, { steps: 2 });
  await t.page.mouse.move(first.left + 400, (last.top + last.bottom) / 2, { steps: 8 }); // across the column: a picture stands in its middle
  await t.sleep(100);
  await t.page.mouse.up();
  await t.sleep(200);
}
// Text selected with the mouse, from the `at`th character of the text starting `from` to that of `to`.
async function dragWords(t, [fromText, fromAt], [toText, toAt]) {
  const spot = (text, at) => t.page.evaluate((text, at) => {
    const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
    let piece = walker.nextNode();
    while (piece && !piece.data.startsWith(text)) piece = walker.nextNode();
    const range = document.createRange();
    range.setStart(piece, at);
    range.setEnd(piece, at + 1);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + 1, y: rect.top + rect.height / 2 };
  }, text, at);
  await t.page.mouse.click(4, 4);
  const start = await spot(fromText, fromAt);
  const end = await spot(toText, toAt);
  await t.page.mouse.move(start.x, start.y);
  await t.page.mouse.down();
  await t.page.mouse.move(end.x, end.y, { steps: 12 });
  await t.page.mouse.up();
  await t.sleep(300);
}
// The format bar's 更多 opened over the selection.
async function openMore(t) {
  await t.page.waitForSelector(".ge-format:not([hidden])", { visible: true, timeout: 5000 });
  await clickAt(t, '.ge-format .ge-tool[data-tool="more"]');
  await t.page.waitForSelector(".ge-format .ge-more:not([hidden])", { visible: true, timeout: 5000 });
}

// richCopyPage: a Gallery document's 更多 (the workbench's top bar) has 复制为富文本 as the alternate of 复制页面内容. A word typed and not
// waited for, it copies: what waits saved first (the word in the file), the clipboard's HTML the page's words with the word,
// its table, its picture and its chart's picture in it, nothing of this computer's; its text no Markdown; 已复制为富文本 said.
export async function richCopyPage(t, { openHome, toastText, topbarMenu, visibleFrame, clickIn }) {
  await fs.mkdir(path.join(t.dir(), "assets"), { recursive: true });
  await fs.writeFile(path.join(t.dir(), "assets", "rich-drawing.svg"), PICTURE);
  await t.agentEdit((text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, more) => `<main${more}>${BODY.replace(/<figure class="doc-image"><img src="https[\s\S]*?<\/figure>\s*<figure class="doc-image"><img src="\.\.[\s\S]*?<\/figure>/, "")}</main>`));
  await allowClipboard(t);
  await openHome(t);
  await inThemes(t, async (scheme) => {
    await t.page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.sleep(250);
    const rows = await t.page.evaluate(() => [...document.querySelectorAll(".menu-item .mi-label")].map((label) => label.textContent));
    await shoot(t, `topbar-gallery-${scheme}`);
    t.check(await showAlternate(t.page, "复制为富文本"), "the format switch exposes rich copy");
    await t.press("Escape");
    t.check(!rows.includes("复制为富文本") && rows[0] === "复制页面内容", "copy formats share one row", JSON.stringify(rows));
  });
  await markClipboard(t.page);
  const frame = await visibleFrame(t);
  await clickIn(t, frame, "main p");
  await frame.evaluate(() => {
    const host = document.querySelector("main p");
    const range = document.createRange();
    range.selectNodeContents(host);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.page.keyboard.type("新打的字");
  await topbarMenu(t, "复制为富文本"); // at once: the word not saved yet
  const said = await waitFor(t, async () => (await toastText(t)).startsWith("已复制为富文本"), 40000);
  t.check(said, "已复制为富文本 said", await toastText(t));
  const copied = await clipboardNow(t.page);
  t.check(copied.html.includes("新打的字") && (await t.read()).includes("新打的字"), "what was typed saved first, and in the copy", shown(copied.html).slice(0, 400));
  t.check(copied.html.includes("<table") && copied.html.includes("<strong>粗体</strong>") && (copied.html.match(/data:image\/png;base64,/g) ?? []).length >= 2, "its table, its formats, its picture and its chart's in it", shown(copied.html).slice(0, 900));
  const local = LOCAL.filter((pattern) => pattern.test(copied.html) || pattern.test(copied.text));
  t.check(local.length === 0, "nothing of this computer's or of Gallery's", local.map(String).join(" "));
  t.check(copied.text.includes("第一段，有粗体") && !/\*\*|\|\s*---/.test(copied.text), "its text readable, no Markdown", copied.text.slice(0, 300));
}

const markdownActions = ["复制页面内容", "复制底稿路径", "演示视图", "历史版本", "在文件夹中显示", "在外部编辑器中打开", "切换为源码视图", "导出", "转换为"];

// A Markdown document uses the same four choices as Gallery. Its Word export keeps the
// document's structure and pictures and leaves the original unchanged.
export async function exportDocxMarkdown(t, { openHome, topbarMenu, workbenchPost }) {
  const { readZip } = await import("../../../src/transfer/zip.mjs");
  const root = path.join(t.root, "rich-md-word");
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  const SOURCE = "# 文档标题\n\n第一段有**粗体**和[网页](https://example.com/)，也有[另一篇](b.md)。\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n\n![绿色的图](pic.svg)\n\n![外面](../outside.png)\n\n最后一段。\n";
  await fs.writeFile(path.join(root, "a.md"), SOURCE);
  await fs.writeFile(path.join(root, "b.md"), "# 另一篇\n");
  await fs.writeFile(path.join(root, "pic.svg"), PICTURE);
  const folder = { root, id: null };
  await openHome(t);
  const added = await addByCommand(t, workbenchPost, folder);
  t.check(added.status === 200, "the folder registered", JSON.stringify(added));
  const row = `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="a.md"]`;
  await t.page.waitForSelector(row, { timeout: 10000 });
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents?.find((each) => each.path === "a.md")?.id ?? null, folder.id);
  await t.page.evaluate((selector) => document.querySelector(selector).click(), row);
  const opened = await waitFor(t, async () => {
    for (const frame of t.page.frames()) if (frame.url().includes(`/~${folder.id}/generated/${doc}.html`) && (await frame.evaluate(() => Boolean(document.querySelector("html[data-ge-editing][data-ge-save]"))).catch(() => false))) return true;
    return false;
  }, 15000);
  t.check(opened, "opened");
  if (!opened) return;
  const remembered = () => t.page.evaluate(() => JSON.parse(localStorage.getItem("workbench:export-options") ?? "{}").format ?? null);

  await inThemes(t, async (scheme) => {
    await t.page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.sleep(250);
    const rows = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((label) => label.textContent));
    await shoot(t, `topbar-markdown-word-${scheme}`);
    await t.press("Escape");
    t.check(markdownActions.every((label, index) => rows[index] === label), "导出 after source and before conversion", JSON.stringify(rows));
    t.check(rows.filter(label => label === "导出").length === 1, "one export entry", JSON.stringify(rows));
  });
  await topbarMenu(t, "导出");
  await t.page.waitForSelector(".xf-export", { timeout: 5000 });
  const dialog = () => t.page.evaluate(() => {
    const box = document.querySelector(".xf-export");
    return box && { rows: [...box.querySelectorAll(".xf-label")].map((node) => node.textContent), values: [...box.querySelectorAll(".xf-select > span:first-child")].map((node) => node.textContent) };
  });
  const state = await dialog();
  t.check(state.rows.includes("导出格式") && state.values[0] === ((await remembered()) ?? "Markdown"), "shared export format", JSON.stringify(state));
  await inThemes(t, async (scheme) => { await t.sleep(150); await shoot(t, `export-markdown-word-dialog-${scheme}`); });
  await t.page.evaluate(() => [...document.querySelectorAll(".xf-export .xf-row")].find((each) => each.querySelector(".xf-label").textContent === "导出格式").querySelector(".xf-select").click());
  await t.page.waitForSelector(".menu-select .menu-item", { timeout: 5000 });
  await t.sleep(250);
  const items = await t.page.evaluate(() => [...document.querySelectorAll(".menu-select .menu-item")].map((item) => item.textContent));
  t.check(items.join() === "PDF,HTML,Markdown,Word", "all four export formats", JSON.stringify(items));
  await inThemes(t, async (scheme) => shoot(t, `export-markdown-word-menu-${scheme}`));
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-select .menu-item")].find((item) => item.textContent === "Word").click());
  await t.sleep(200);
  await t.page.waitForSelector(".xf-export", { timeout: 5000 });

  const downloaded = await t.downloads(0);
  await t.page.evaluate(() => document.querySelector(".xf-export .xf-btn.blue").click());
  let names = [];
  await waitFor(t, async () => (names = (await t.downloads(0)).filter((name) => !downloaded.includes(name))).length > 0, 120000);
  const name = names[0] ?? "";
  const bytes = name ? await fs.readFile(path.join(t.root, "downloads", name)) : Buffer.alloc(0);
  t.check(name === "a.docx" && bytes.subarray(0, 2).toString("latin1") === "PK", "a.docx downloaded, a zip as Word's is", JSON.stringify({ name, head: bytes.subarray(0, 4).toString("hex") }));
  const parts = name ? readZip(bytes) : [];
  const document = parts.find((part) => part.name === "word/document.xml")?.data.toString("utf8") ?? "";
  const relations = parts.find((part) => part.name === "word/_rels/document.xml.rels")?.data.toString("utf8") ?? "";
  t.check(/<w:pStyle w:val="Title"\/>(?:(?!<\/w:p>)[\s\S])*文档标题/.test(document) && document.includes("<w:tbl>") && document.includes("粗体"), "its big title Word's Title, its table, its words", document.slice(0, 500));
  t.check(parts.filter((part) => part.name.startsWith("word/media/")).length === 1 && document.includes("图片：外面"), "its picture in it, the one out of the folder its name", JSON.stringify(parts.map((part) => part.name)));
  t.check(relations.includes('Target="https://example.com/"') && !/b\.md/.test(relations) && document.includes("另一篇"), "a link of the web a link, one to another document its words");
  t.check(!/127\.0\.0\.1|localhost|__gallery|~fp-|data-ge-/.test(parts.filter((part) => /\.(?:xml|rels)$/.test(part.name)).map((part) => part.data.toString("utf8")).join("")), "nothing of this computer's in it");
  t.check((await remembered()) === "docx", "the shared dialog remembers Word");
  t.check((await fs.readFile(path.join(root, "a.md"), "utf8")) === SOURCE, "the file as it was");
}

// richCopyMarkdown: a Markdown document's 更多 has 复制为富文本 (with the copy rows, after 在外部编辑器中打开); it copies the page
// as the whole page reads it, its picture in it and named in the text. Blocks of it selected on its page and copied from the
// block menu name it in the page's language: the page sends it (a Markdown page's had been read as Chinese whatever it said).
export async function richCopyMarkdown(t, { openHome, toastText, topbarMenu, workbenchPost }) {
  const root = path.join(t.root, "rich-md");
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "a.md"), "# 标题\n\n第一段有**粗体**和[链接](https://example.com/)。\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n\n![绿色的图](pic.svg)\n\n最后一段。\n");
  await fs.writeFile(path.join(root, "pic.svg"), PICTURE);
  const folder = { root, id: null };
  await allowClipboard(t);
  await openHome(t);
  const added = await addByCommand(t, workbenchPost, folder);
  t.check(added.status === 200, "the folder registered", JSON.stringify(added));
  const row = `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="a.md"]`;
  await t.page.waitForSelector(row, { timeout: 10000 });
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents?.find((each) => each.path === "a.md")?.id ?? null, folder.id);
  await t.page.evaluate((selector) => document.querySelector(selector).click(), row);
  const opened = await waitFor(t, async () => {
    for (const frame of t.page.frames()) if (frame.url().includes(`/~${folder.id}/generated/${doc}.html`) && (await frame.evaluate(() => Boolean(document.querySelector("html[data-ge-editing][data-ge-save]"))).catch(() => false))) return true;
    return false;
  }, 15000);
  t.check(opened, "opened");
  if (!opened) return;
  await inThemes(t, async (scheme) => {
    await t.page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.sleep(250);
    const rows = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((label) => label.textContent));
    await shoot(t, `topbar-markdown-${scheme}`);
    await t.press("Escape");
    t.check(markdownActions.every((label, index) => rows[index] === label), "copy, path, presentation and history before file operations", JSON.stringify(rows));
  });
  await markClipboard(t.page);
  await topbarMenu(t, "复制页面内容");
  const original = await fs.readFile(path.join(root, "a.md"), "utf8");
  t.check(await waitFor(t, async () => (await clipboardNow(t.page)).text.replaceAll("\r\n", "\n") === original, 5000), "Markdown copied without reformatting");
  await topbarMenu(t, "演示视图");
  t.check(await waitFor(t, () => t.page.evaluate(() => {
    const doc = document.querySelector(".present-frame")?.contentDocument;
    return doc?.querySelector("main table") && doc.body.textContent.includes("最后一段") && !doc.querySelector("[data-ge-editing]");
  }), 8000), "Markdown presentation has the rendered table and paragraphs, no editing");
  await t.page.click('.present [aria-label="退出演示"]');
  t.check(await waitFor(t, () => t.page.evaluate(() => !document.fullscreenElement && !document.querySelector(".present") && document.hasFocus()), 5000), "back in the workbench after leaving presentation");
  await markClipboard(t.page);
  await topbarMenu(t, "复制为富文本");
  t.check(await waitFor(t, async () => (await toastText(t)).startsWith("已复制为富文本"), 30000), "已复制为富文本 said", await toastText(t));
  const page = await clipboardNow(t.page);
  t.check(page.html.includes("<strong>粗体</strong>") && page.html.includes("<table") && page.html.includes('href="https://example.com/"') && page.html.includes("data:image/png;base64,") && page.html.includes("最后一段"), "the page with its formats, its table, its link, its picture", shown(page.html).slice(0, 900));
  t.check(page.text.includes("[图片：绿色的图]"), "its text names the picture, in the view's language", page.text);
  t.check(!/\*\*|\|\s*---/.test(page.text) && LOCAL.every((pattern) => !pattern.test(page.html)), "no Markdown in its text, nothing of this computer's", page.text.slice(0, 300));

  // On its page alone: the table, the picture and the paragraph selected, the page in English.
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  await t.page.evaluate(() => document.documentElement.setAttribute("lang", "en"));
  await boxOver(t, "甲", "最后一段");
  const picked = await t.page.evaluate(() => window.__gallerySelected().map((node) => node.outerHTML.slice(0, 160)));
  t.check(picked.length === 3, "the table, the picture and the paragraph selected", JSON.stringify(picked));
  await menuOfBlock(t, "最后一段");
  const rows = await popRows(t);
  t.check(rows.includes("复制为富文本") && rows.indexOf("复制为富文本") === rows.indexOf("删除") - 1, "the blocks' menu: 复制为富文本 right above 删除", JSON.stringify(rows));
  await markClipboard(t.page);
  await clickPopRow(t, "复制为富文本");
  t.check(await waitFor(t, async () => (await pageNotice(t)).startsWith("已复制为富文本"), 30000), "已复制为富文本 said on the page", await pageNotice(t));
  const blocks = await clipboardNow(t.page);
  t.check(blocks.html.includes("<table") && blocks.html.includes("data:image/png;base64,") && blocks.html.includes("最后一段") && !blocks.html.includes("第一段"), "what is selected", shown(blocks.html).slice(0, 600));
  t.check(blocks.text.includes("[Image: 绿色的图]"), "its picture named in the page's language", blocks.text);
  t.check((await fs.readFile(path.join(root, "a.md"), "utf8")).includes("![绿色的图](pic.svg)"), "the file as it was");
}

// richCopySelection: on a document's page, three blocks selected and copied from their menu (复制为富文本 right above 删除; one
// block's right below 复制块链接): the clipboard's HTML their words alone; a whole block (the document's own, which Ctrl+C refuses) its words; half of two blocks' text selected, the format bar's 更多
// (复制为富文本 its first row): the words selected alone; so too in one block, and by Ctrl+Shift+C. Ctrl+C writes what it wrote.
export async function richCopySelection(t, { copiedNow }) {
  await t.agentEdit((text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, more) => `<main${more}>
    <header class="doc-header"><h1 class="doc-title">选区</h1></header>
    <p>甲段落的字。</p>
    <p>乙段落有<strong>粗的字</strong>。</p>
    <ul><li>丙项目的字</li></ul>
    <p>丁段落的字。</p>
    <div class="rich-strip" style="display: flex; gap: 12px; padding: 12px; background: #fde9a8; color: #222"><strong>12</strong><span>个指标</span></div>
    <p>戊段落里有一个要单独选中的词。</p>
  </main>`));
  await allowClipboard(t);
  await t.open();
  const before = await t.read();

  // One block's menu.
  await inThemes(t, async (scheme) => {
    await menuOfBlock(t, "甲段落");
    const rows = await popRows(t);
    await shoot(t, `block-menu-${scheme}`);
    await t.press("Escape");
    t.check(rows.indexOf("复制为富文本") === rows.indexOf("复制块链接") + 1 && rows.indexOf("复制块链接") >= 0, "one block: 复制为富文本 right below 复制块链接", JSON.stringify(rows));
  });

  // Three blocks.
  await boxOver(t, "乙段落", "丁段落");
  const picked = await t.page.evaluate(() => window.__gallerySelected().map((node) => node.textContent.trim()));
  t.check(picked.length === 3 && picked[0].startsWith("乙") && picked[2].startsWith("丁"), "three blocks selected", JSON.stringify(picked));
  const ctrlC = await copiedNow(t.page);
  await menuOfBlock(t, "丙项目");
  const rows = await popRows(t);
  await shoot(t, "block-menu-several");
  t.check(rows.indexOf("复制为富文本") === rows.indexOf("删除") - 1, "several: 复制为富文本 right above 删除", JSON.stringify(rows));
  await markClipboard(t.page);
  await clickPopRow(t, "复制为富文本");
  t.check(await waitFor(t, async () => (await pageNotice(t)).startsWith("已复制为富文本"), 20000), "已复制为富文本 said", await pageNotice(t));
  const three = await clipboardNow(t.page);
  t.check(["乙段落有", "<strong>粗的字</strong>", "<li>", "丙项目的字", "丁段落的字"].every((words) => three.html.includes(words)) && !three.html.includes("甲段落") && !three.html.includes("戊段落") && !three.html.includes("选区"), "the three blocks alone, with their formats", shown(three.html));
  t.check(three.text.includes("乙段落有粗的字") && !three.text.includes("**"), "their text", three.text);
  t.check(JSON.stringify(await copiedNow(t.page)) === JSON.stringify(ctrlC) && ctrlC.own?.length === 3, "Ctrl+C writes what it wrote", JSON.stringify(ctrlC).slice(0, 300));

  // A whole block (the document's own, which Ctrl+C refuses): the words it shows.
  await menuOfBlock(t, "个指标");
  await markClipboard(t.page);
  await clickPopRow(t, "复制为富文本");
  t.check(await waitFor(t, async () => (await clipboardNow(t.page)).text !== "（剪贴板原来的字）", 20000), "a whole block copied");
  const whole = await clipboardNow(t.page);
  t.check(whole.html.includes("12") && whole.html.includes("个指标") && !whole.html.includes("丁段落") && !whole.html.includes("rich-strip") && whole.text.includes("个指标"), "a whole block: its words alone, none of its markup", JSON.stringify({ ...whole, html: shown(whole.html) }));

  // Text across two blocks: the format bar's 更多.
  await dragWords(t, ["甲段落", 1], ["乙段落", 2]);
  await inThemes(t, async (scheme) => {
    await openMore(t);
    const more = await moreRows(t);
    await shoot(t, `format-more-${scheme}`);
    t.check(more[0] === "复制为富文本", "更多: 复制为富文本 its first row (the user's 2026-12-16)", JSON.stringify(more));
    if (scheme === "dark") await t.press("Escape");
    if (scheme === "dark") await dragWords(t, ["甲段落", 1], ["乙段落", 2]);
  });
  await markClipboard(t.page);
  await clickAt(t, '.ge-more .ge-more-item[data-tool="rich"]');
  t.check(await waitFor(t, async () => (await pageNotice(t)).startsWith("已复制为富文本"), 20000), "已复制为富文本 said", await pageNotice(t));
  const across = await clipboardNow(t.page);
  t.check(across.html.includes("段落的字") && across.html.includes("乙段") && !across.html.includes("甲段") && !across.html.includes("落有") && !across.html.includes("丙"), "the words selected across the two blocks alone", shown(across.html));

  // Text in one block.
  await dragWords(t, ["戊段落", 5], ["戊段落", 10]);
  await openMore(t);
  await markClipboard(t.page);
  await clickAt(t, '.ge-more .ge-more-item[data-tool="rich"]');
  t.check(await waitFor(t, async () => (await clipboardNow(t.page)).text !== "（剪贴板原来的字）", 20000), "copied");
  const words = await clipboardNow(t.page);
  t.check(words.text === "一个要单独" && words.html.includes("一个要单独") && !words.html.includes("选中") && !words.html.includes("戊"), "the words selected in one block alone", JSON.stringify({ ...words, html: shown(words.html) }));
  // Ctrl+Shift+C: the same, from the keys (the user's 2026-12-16; the page takes them before the browser's 检查元素).
  await t.page.keyboard.press("Escape");
  await dragWords(t, ["戊段落", 5], ["戊段落", 10]);
  await markClipboard(t.page);
  await t.combo(["Control", "Shift"], "KeyC");
  t.check(await waitFor(t, async () => (await clipboardNow(t.page)).text !== "（剪贴板原来的字）", 20000), "Ctrl+Shift+C copied");
  const keyed = await clipboardNow(t.page);
  t.check(keyed.text === "一个要单独" && keyed.html === words.html, "Ctrl+Shift+C: what 更多's row copies", JSON.stringify({ ...keyed, html: shown(keyed.html) }));
  t.check((await t.read()) === before, "the document's file is not written");
}

// richCopyParity: a page of blocks both read the same (headings, paragraphs with their formats and links, lists, a quote,
// code, a table), every block selected and copied from the block menu: the HTML the whole page's is after its title.
export async function richCopyParity(t) {
  await t.agentEdit((text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, more) => `<main${more}>
    <header class="doc-header"><h1 class="doc-title">两边一样</h1></header>
    <h2>第一节</h2>
    <p>一段有<strong>粗体</strong>、<em>斜体</em>、<code>代码</code>和<a href="https://example.com/a">链接</a>。</p>
    <ul><li>无序一</li><li>无序二</li></ul>
    <ol><li>有序一</li><li>有序二</li></ol>
    <blockquote><p>引用的一段。</p></blockquote>
    <pre><code class="language-js">const a = 1;\n  return a;</code></pre>
    <table><thead><tr><th>项</th><th>数</th></tr></thead><tbody><tr><td>甲</td><td>3</td></tr></tbody></table>
    <h3>第二节</h3>
    <p>最后一段。</p>
  </main>`));
  await allowClipboard(t);
  await t.open();
  const whole = await ask(t, {});
  t.check(whole.status === 200, "the whole page", JSON.stringify(whole).slice(0, 300));
  // Every block: Ctrl+A in the last paragraph until the page's blocks are selected (its text, then its blocks).
  const rect = await blockRect(t, "最后一段");
  await t.page.mouse.click(rect.left + 10, rect.top + rect.height / 2);
  const count = await t.page.evaluate(() => document.querySelectorAll("main [data-ge-unit]").length);
  for (let presses = 0; presses < 4 && (await t.page.evaluate(() => window.__gallerySelected().length)) < 9; presses++) {
    await t.page.keyboard.down("Control");
    await t.page.keyboard.press("a");
    await t.page.keyboard.up("Control");
    await t.sleep(250);
  }
  const picked = await t.page.evaluate(() => window.__gallerySelected().length);
  await menuOfBlock(t, "最后一段");
  await markClipboard(t.page);
  await clickPopRow(t, "复制为富文本");
  const said = await waitFor(t, async () => (await pageNotice(t)).startsWith("已复制为富文本"), 20000);
  t.check(said && picked >= 9, "every block selected and copied", `${picked} of ${count} ${await pageNotice(t)}`);
  const blocks = await clipboardNow(t.page);
  // Both as one fragment: the body's, its title taken off the page's, the space between tags none.
  const body = (html) => {
    const inner = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
    return inner.replace(/<!--[\s\S]*?-->/g, "").replace(/>\s+</g, "><").trim();
  };
  const page = body(whole.html).replace(/^<h1[^>]*>[\s\S]*?<\/h1>/, "");
  const selected = body(blocks.html).replace(/^<h1[^>]*>[\s\S]*?<\/h1>/, ""); // the title among the blocks Ctrl+A takes
  t.check(selected === page, "the blocks' HTML the page's after its title", JSON.stringify({ page: page.slice(0, 600), selected: selected.slice(0, 600) }));
}

// richCopyNoBrowser: the server with no Chrome or Edge (GALLERY_BROWSER a file that is not there): the page with a chart and a
// formula copied from the top bar, the chart its data's table and the formula its TeX, which the notice says.
export async function richCopyNoBrowser(t, { openHome, toastText, topbarMenu }) {
  await t.agentEdit((text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, more) => `<main${more}>
    <header class="doc-header"><h1 class="doc-title">没有浏览器</h1></header>
    <p>公式 <span class="doc-math-inline">\\(E=mc^2\\)</span>。</p>
    ${CHART}
  </main>`));
  try {
    await t.restart({ env: { GALLERY_BROWSER: path.join(t.root, "no-browser.exe") } });
    await allowClipboard(t);
    await openHome(t);
    await markClipboard(t.page);
    await topbarMenu(t, "复制为富文本");
    t.check(await waitFor(t, async () => (await toastText(t)).startsWith("已复制为富文本"), 30000), "已复制为富文本 said", await toastText(t));
    const notice = await toastText(t);
    t.check(notice.includes("1 个图表复制成了表格：电脑上没有 Chrome 或 Edge") && notice.includes("公式复制成了文字：电脑上没有 Chrome 或 Edge"), "the notice says why", notice);
    const copied = await clipboardNow(t.page);
    t.check(copied.html.includes("<table") && copied.html.includes("工时") && copied.html.includes("E=mc^2") && !copied.html.includes("data:image/png"), "the chart its table, the formula its TeX", shown(copied.html).slice(0, 600));
  } finally {
    await t.restart();
  }
}
