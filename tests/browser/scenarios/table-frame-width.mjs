// A table's frame as wide as the table it holds where motion is reduced (prefers-reduced-motion: reduce, emulated here as the
// system's setting is read; src/render/kit/styles/table.css: the frame, the table and its columns take no transition). The
// layout (src/render/kit/tables/layout.js) measures a frame's room by putting it at 100% and reading its width back at once;
// where motion is reduced the kit gives every property of every element a .01ms transition (styles/base.css), which answered
// that read with the width the frame had: a narrow table's frame went to the text's width (100%), its header's fill and its
// lines stopping where the table did, and the frame and the table took turns every second (seen on 2026-12-15 in screenshots
// of the desktop app's top bar). For a Markdown document's table and a Gallery document's alike:
// - opened, settled: the frame as wide as the table, which is narrower than the text;
// - nothing written on the frame or the table any more (no layout taking turns);
// - laid out again at once (DocTables.layout, as a word typed or a font loaded asks): the frame left at the table's width;
// - the window narrower (the table fills the text) and wide again: the frame back at the table's width, and still.
import { shownFrame, sourceFolder } from "./source-view.mjs";

const ROWS = [
  ["`docs/`", "架构、计划、决定记录", "6"],
  ["`docs/meetings/`", "每周的会议记录", "3"],
  ["`notes/`", "零散的想法和书单", "2"],
  ["`big/`", "一份很长的手册（约 4.5 MB，超过 Gallery 块编辑的 2 MB 界限）", "1"],
];
const PARAGRAPH = "这是一个普通的 Markdown 项目：一个文件夹，几十篇文档。Gallery 直接读、直接改里面原来的文件，不复制、不转换，也不搬走它们。";
const MARKDOWN = `# 产品笔记库

${PARAGRAPH}

## 里面有什么

| 文件夹 | 放什么 | 篇数 |
| --- | --- | --- |
${ROWS.map((row) => `| ${row.join(" | ")} |`).join("\n")}

表格下面的一段。
`;
const code = (text) => text.replace(/`([^`]+)`/g, "<code>$1</code>");
const GALLERY = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="3f3f3f3f-0000-4000-8000-0000000000fb">
<title>表格文档</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">表格文档</h1></header>
  <p>${PARAGRAPH}</p>
  <div class="doc-table-wrap"><table class="doc-table"><thead><tr><th>文件夹</th><th>放什么</th><th>篇数</th></tr></thead><tbody>
${ROWS.map((row) => `    <tr>${row.map((cell) => `<td>${code(cell)}</td>`).join("")}</tr>`).join("\n")}
  </tbody></table></div>
  <p>表格下面的一段。</p>
</main>
</body>
</html>
`;

// The page's first table: its frame's width, the table's, what the frame stands in (the text's width), the right edge of the
// header row's fill (from the frame's left), and the frame's width as written on it.
const frameNow = (frame) => frame.evaluate(() => {
  const wrapper = document.querySelector(".doc-table-wrap");
  const table = wrapper?.querySelector("table");
  if (!table) return null;
  const box = wrapper.getBoundingClientRect();
  const width = (node) => Math.round(node.getBoundingClientRect().width * 10) / 10;
  return {
    frame: width(wrapper), table: width(table), text: width(wrapper.parentElement),
    head: Math.round((table.tHead.rows[0].lastElementChild.getBoundingClientRect().right - box.left) * 10) / 10,
    written: wrapper.style.width,
  };
});
// How often the frame's or the table's style was written in `ms` (a layout taking turns writes them again and again).
const writesDuring = (frame, ms) => frame.evaluate(async (ms) => {
  let writes = 0;
  const observer = new MutationObserver((records) => { writes += records.length; });
  for (const node of document.querySelectorAll(".doc-table-wrap, .doc-table")) observer.observe(node, { attributes: true, attributeFilter: ["style"] });
  await new Promise((resolve) => setTimeout(resolve, ms));
  observer.disconnect();
  return writes;
}, ms);
// The first table laid out again at once (DocTables.layout): the frame's width as the layout leaves it, then two frames later
// the frame's and the table's.
const layOutNow = (frame) => frame.evaluate(async () => {
  const wrapper = document.querySelector(".doc-table-wrap");
  const table = wrapper.querySelector("table");
  globalThis.DocTables.layout(table);
  const written = wrapper.style.width;
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const width = (node) => Math.round(node.getBoundingClientRect().width * 10) / 10;
  return { written, frame: width(wrapper), table: width(table) };
});
const same = (a, b) => Math.abs(a - b) <= 1;

export async function tableFrameWidth(t, { openHome, waitFor, workbenchPost }) {
  await t.page.setViewport({ width: 1280, height: 800 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "frames", { "README.md": MARKDOWN, "表格文档.html": GALLERY });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  for (const [file, label] of [["README.md", "Markdown"], ["表格文档.html", "Gallery"]]) {
    const id = await made.idOf(file);
    await made.click(file);
    let doc = await shownFrame(t, waitFor, id);
    t.check(Boolean(doc), `${label}: the document shown`);
    if (!doc) continue;
    t.check(await doc.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), `${label}: motion reduced in its page`);
    await t.sleep(1500);
    doc = (await shownFrame(t, waitFor, id, null, 3000)) ?? doc;
    let now = await frameNow(doc);
    t.check(now && same(now.frame, now.table) && same(now.head, now.table) && now.table < now.text - 40,
      `${label}: opened, the frame as wide as the table (narrower than the text), the header's fill to its edge`, JSON.stringify(now));
    const writes = await writesDuring(doc, 2500);
    t.check(writes === 0, `${label}: nothing written on the frame or the table once settled (no layout taking turns)`, `${writes} writes`);
    const again = await layOutNow(doc);
    t.check(again.written !== "100%" && same(again.frame, again.table), `${label}: laid out again at once, the frame left at the table's width`, JSON.stringify(again));

    // The window narrower (the table fills the text) and wide again.
    await t.page.setViewport({ width: 900, height: 800 });
    await t.sleep(1200);
    now = await frameNow(doc);
    t.check(now && same(now.frame, now.table) && same(now.frame, now.text), `${label}: a narrow window, the table filling the text in its frame`, JSON.stringify(now));
    await t.page.setViewport({ width: 1280, height: 800 });
    await t.sleep(1500);
    now = await frameNow(doc);
    t.check(now && same(now.frame, now.table) && same(now.head, now.table) && now.table < now.text - 40, `${label}: wide again, the frame back at the table's width`, JSON.stringify(now));
    const later = await writesDuring(doc, 2500);
    now = await frameNow(doc);
    t.check(later === 0 && same(now.frame, now.table), `${label}: and still`, `${later} writes, ${JSON.stringify(now)}`);
  }
}
