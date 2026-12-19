// Browser scenarios of a document's text on a phone (360px), spread into scenarios.mjs: nothing a text block can hold
// widens the page, in the preview and in the export, so that an Agent that changed only text needs no browser to look
// (gallery check is its whole check then, 2026-12-04): a long path, URL or word, inline code, a link's words and long
// numbers break where their line ends (page.css, base.css .doc-long-run); a display formula outside a formula block
// (amid a paragraph's words, in a list item, a quote, a highlight panel, a disclosure, a cell) and a piece of an inline
// formula wider than its line (one of KaTeX's boxes: a \left( … \right), a \text{…}) scroll within the width they have
// (styles/math.css), the closing marks a tie holds still on the line; a picture amid the words is at most as wide as its
// block (flow.css); a paragraph of one display formula with a bare < or > in its TeX is a formula block, which scrolls in
// its own frame (source/natural.mjs). Each case fails on 0226001b (the page 816px wide in the export, 864px in the
// preview) but the words, which broke already. A formula block made of one with a bare < or > edits as any: its TeX in
// the formula editor as written, written back as the editor writes one (&lt; and &gt;).
import fs from "node:fs/promises";
import { STARTER_AREA } from "./scenarios/sidebar-places.mjs";
import path from "node:path";

// A picture 900px wide.
const WIDE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="60" viewBox="0 0 900 60"><rect width="900" height="60" fill="#cde"/></svg>';
const Y = String.raw`Y_{ij} = \mu_i + \varepsilon_{ij}, \qquad \mathbb{E}[\varepsilon_{ij}] = 0,\quad \mathrm{Var}(\varepsilon_{ij}) = \sigma_i^2`;
const LONG = String.raw`\left(a_1+a_2+a_3+a_4+a_5+a_6+a_7+a_8+a_9+a_{10}+a_{11}+a_{12}+a_{13}\right)`;
// Every text-kind way to be too wide at 360px, each block led by its label (A01…).
const CASES = String.raw`<section>
      <h2>A04 标题里的长路径 /usr/local/share/gallery/kit/styles/really-long-file-name.css</h2>
      <p>A01 段落里的长网址 https://example.com/a/very/long/path/that/never/breaks/anywhere/at/all/index.html?query=parameters</p>
      <p>A03 长英文词 Pneumonoultramicroscopicsilicovolcanoconiosis_and_more_words_joined_together</p>
      <p>A26 长链接 <a href="https://example.com/">https://example.com/a/very/long/link/text/that/never/breaks/anywhere/at/all</a></p>
      <p>A27 带单位的长数字 1234567890123456789012345km 和 3.14159265358979323846264338327950288kg/m³</p>
      <p>A12 行内代码 <code>org.example.gallery.kit.render.styles.SomeVeryLongClassNameWithoutSpaces</code></p>
      <ul>
        <li>A06 列表项里的长网址 https://example.com/list/item/url/that/is/very/long/indeed/and/more</li>
        <li>A18 列表项里的行间公式 \[ ${Y} \]</li>
      </ul>
      <p>A14 长行内公式 \(L(\theta)=\sum_{i=1}^{n}\ell(f_\theta(x_i),y_i)+\lambda\lVert\theta\rVert^2+\mu\sum_{j=1}^{m}\lvert w_j\rvert\)。</p>
      <p>A16 括号里的长行内公式 \(${LONG}\) 后面</p>
      <p>A17 带标点 \(${LONG}\)。</p>
      <p>A38 公式里的长文字 \(\text{averylongtextinsideformulawithoutanyspacesatallwhatsoever}\)</p>
      <p>A19 段落中的行间公式 \[ ${Y} \] 后面还有字</p>
      <p>\[ \text{A20 这一对排对} \iff \lvert \bar Y_A - \bar Y_B \rvert > 1.96\,\sqrt{\sigma_{Y,A}^2 + \sigma_{Y,B}^2} \]</p>
      <blockquote>A28 引用里的行间公式 \[ ${Y} \]</blockquote>
      <aside>A29 高亮块里的行间公式 \[ ${Y} \]</aside>
      <details><summary>A30 折叠标题 https://example.com/summary/url/that/is/long/and/longer/still</summary><p>A31 内容 \[ ${Y} \]</p></details>
      <table>
        <caption>A09 表格标题 https://example.com/caption/url/that/is/long/and/longer/still/more</caption>
        <tr><th>名</th><th>值</th></tr>
        <tr><td>A10 单元格</td><td>https://example.com/cell/url/that/is/long/and/longer/still/more/and/more</td></tr>
      </table>
      <h3>A05 标题里的公式 \(${LONG}\)</h3>
      <p>A35 按键 <kbd>Ctrl+Shift+Alt+SomeVeryLongKeyNameThatNeverBreaksAnywhereAtAllForSure</kbd></p>
      <figure><img src="assets/wide.svg" alt=""><figcaption>A11 图片说明 https://example.com/figcaption/url/that/is/long/and/longer</figcaption></figure>
      <p>A21 宽图片在段落里 <img src="assets/wide.svg" alt="" width="800"> 后面的字</p>
      <pre>A23 手写的 pre: const x = someVeryLongFunctionName(argumentNumberOne, argumentNumberTwo, argumentNumberThree);</pre>
    </section>`;

// The page in `t.page` as it stands: how wide it is, and each labelled block reaching past the window outside anything
// that scrolls or clips (an element's box, or the words of a text).
const measure = (t) => t.page.evaluate(() => {
  const view = document.documentElement.clientWidth;
  const free = (node) => {
    for (let up = node.parentElement; up && up !== document.body; up = up.parentElement) if (getComputedStyle(up).overflowX !== "visible") return false;
    return true;
  };
  const labelOf = (node) => {
    const block = (node.nodeType === 1 ? node : node.parentElement).closest("p, li, h1, h2, h3, h4, blockquote, figure, pre, .doc-code, .doc-math-block, .doc-panel, .doc-details, .doc-table-wrap");
    return /A\d\d/.exec(block?.textContent ?? "")?.[0] ?? "?";
  };
  const past = new Map();
  const note = (node, right) => past.set(labelOf(node), Math.max(past.get(labelOf(node)) ?? 0, Math.round(right)));
  const main = document.querySelector("main");
  for (const node of main.querySelectorAll("*")) {
    const rect = node.getBoundingClientRect();
    if ((rect.width || rect.height) && rect.right > view + 1 && free(node)) note(node, rect.right);
  }
  const range = document.createRange();
  const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!text.nodeValue.trim() || !free(text)) continue;
    range.selectNodeContents(text);
    const right = Math.max(0, ...[...range.getClientRects()].map((rect) => rect.right));
    if (right > view + 1) note(text, right);
  }
  return { view, wide: document.documentElement.scrollWidth, past: Object.fromEntries([...past].sort()) };
});

// What scrolls within its room: each labelled formula's own frame (the display formula of A18, the piece of A16),
// as wide as its room, wider inside; and the picture of A21 inside its paragraph.
const frames = (t) => t.page.evaluate(() => {
  const block = (label) => [...document.querySelectorAll("main p, main li")].find((node) => node.textContent.includes(label));
  const scroller = (node) => node && { inside: node.scrollWidth, room: node.clientWidth, scrolls: getComputedStyle(node).overflowX === "auto" };
  const piece = [...(block("A16")?.querySelectorAll(".katex-base") ?? [])].sort((a, b) => b.scrollWidth - a.scrollWidth)[0];
  const picture = block("A21")?.querySelector("img");
  return {
    display: scroller(block("A18")?.querySelector(".katex-display")),
    piece: scroller(piece),
    picture: picture && Math.round(picture.getBoundingClientRect().width) <= Math.round(picture.parentElement.getBoundingClientRect().width),
    // The closing mark A17's tie holds: on the line, inside the window.
    mark: (() => {
      const tie = block("A17")?.querySelector(".doc-math-tie");
      if (!tie) return null;
      const range = document.createRange();
      range.selectNodeContents(tie.lastChild);
      return Math.round(range.getBoundingClientRect().right) <= document.documentElement.clientWidth;
    })(),
  };
});

async function writeCases(t, slug) {
  t.newReport(slug, "窄屏");
  // (Beside the document: <studio>/<slug>/assets/.)
  await fs.mkdir(path.join(t.dir(slug), "assets"), { recursive: true });
  await fs.writeFile(path.join(t.dir(slug), "assets", "wide.svg"), WIDE_SVG);
  await t.agentEdit((html) => html.replace(STARTER_AREA, CASES), slug);
}

export const phoneWidthScenarios = {
  // Every text-kind way to be too wide at 360px, in the preview and in the export: the page no wider than the window;
  // what is wider scrolls in its own frame (a display formula, a formula's piece), the picture fits its paragraph, a
  // tie's closing mark stays inside the window; at 1024px no formula scrolls.
  async textFitsPhone(t) {
    const { page } = t;
    await writeCases(t, "narrow");
    await page.setViewport({ width: 360, height: 800 });
    await t.open("narrow");
    await t.sleep(400);
    const preview = await measure(t);
    t.check(preview.wide <= preview.view && Object.keys(preview.past).length === 0, "the preview at 360px: the page no wider than the window, nothing past it", JSON.stringify(preview));
    const previewFrames = await frames(t);
    t.check(previewFrames.display?.scrolls && previewFrames.display.inside > previewFrames.display.room && previewFrames.piece?.scrolls && previewFrames.piece.inside > previewFrames.piece.room && previewFrames.picture,
      "the preview: a display formula in an item and a formula's wide piece scroll in their room, the picture fits", JSON.stringify(previewFrames));
    t.check(await page.evaluate(() => [...document.querySelectorAll("main .doc-math-block")].some((node) => node.getAttribute("data-ge-kind") === "tex" && node.textContent.includes("A20"))),
      "the paragraph of one display formula with a bare > is a formula block of the page");

    const before = await t.read("narrow");
    const url = t.exportReport("narrow");
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector("[data-doc-drawn]", { timeout: 15000 });
    await t.sleep(300);
    const exported = await measure(t);
    t.check(exported.wide <= exported.view && Object.keys(exported.past).length === 0, "the export at 360px: the page no wider than the window, nothing past it", JSON.stringify(exported));
    const exportedFrames = await frames(t);
    t.check(exportedFrames.display?.scrolls && exportedFrames.display.inside > exportedFrames.display.room && exportedFrames.piece?.scrolls && exportedFrames.piece.inside > exportedFrames.piece.room && exportedFrames.picture && exportedFrames.mark,
      "the export: a display formula in an item and a formula's wide piece scroll in their room, the picture fits, a tie's mark on the line", JSON.stringify(exportedFrames));
    const file = await t.read("narrow");
    // An export writes nothing back into the file (2a: written back in place, by an edit alone); the old check (the export wrote
    // it a formula block) is no more.
    t.check(file === before, "the export wrote nothing back into the file (2a)", file.match(/[^\n]*A20[^\n]*/)?.[0]);

    await page.setViewport({ width: 1024, height: 800 });
    await t.sleep(300);
    const wide = await page.evaluate(() => [...document.querySelectorAll("main .katex-base, main .katex-display")].filter((node) => node.scrollWidth > node.clientWidth && getComputedStyle(node).overflowX !== "visible").map((node) => node.closest("p, li")?.textContent.slice(0, 12)));
    t.check(wide.length === 0, "at 1024px no formula and no piece of one scrolls", JSON.stringify(wide));
  },

  // A paragraph of one display formula with a bare < or > in its TeX (p < 0.05, a > b): the preview shows a formula
  // block (no read-only text, gallery check says nothing of it), the file as the Agent wrote it until the first edit,
  // which writes the block with the two as &lt; and &gt;; the formula editor holds its TeX as written, and what it keeps
  // is written back the same way.
  async angledFormula(t) {
    const { page } = t;
    t.newReport("angled", "尖括号");
    await t.agentEdit((html) => html.replace(STARTER_AREA, String.raw`<section class="doc-section">
      <h2>判定</h2>
      <p>前面的话。</p>
      <p>\[ \text{排对} \iff \lvert \bar Y_A - \bar Y_B \rvert > 1.96\,\sqrt{\sigma_A^2 + \sigma_B^2} \]</p>
      <p>\[ p < 0.05 \]</p>
    </section>`), "angled");
    const checked = t.checkReport("angled");
    t.check(!/opens a tag|bare <|amid the words/.test(checked), "gallery check says nothing of them", checked);
    const written = await t.read("angled");
    await t.open("angled");
    t.check((await t.read("angled")) === written, "opening it leaves the file as the Agent wrote it");
    const blocks = () => page.evaluate(() => [...document.querySelectorAll("main .doc-math-block")].map((node) => {
      node.scrollIntoView({ block: "center" });
      const rect = node.getBoundingClientRect();
      return { tex: node.getAttribute("data-ge-kind") === "tex", katex: Boolean(node.querySelector(".katex-display")), x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }));
    const shown = await blocks();
    const locked = await page.evaluate(() => document.querySelectorAll("main [data-ge-lock]").length);
    t.check(shown.length === 2 && shown.every((each) => each.tex && each.katex) && locked === 0, "two formula blocks, drawn, nothing read-only", JSON.stringify({ shown, locked }));
    await t.caret("前面的话。");
    await t.type("新");
    await t.settle();
    let file = await t.read("angled");
    // Written back in place (2a): the typing alone, the two paragraphs of a formula as the Agent wrote them (the preview reads them
    // as formula blocks each time). The first edit used to write the whole page anew, the formulas as blocks.
    const formulas = written.split("\n").filter((line) => line.includes("<p>\\[")).map((line) => line.trim());
    t.check(formulas.length === 2 && formulas.every((line) => file.includes(line)) && /<p[^>]*>前面的话。新<\/p>/.test(file), "the first edit writes the typing alone, the formulas as written (2a)", file.match(/<main[\s\S]*<\/main>/)?.[0]);
    const [, second] = await blocks();
    await page.mouse.click(second.x, second.y);
    await t.sleep(300);
    const field = await page.evaluate(() => document.querySelector(".ge-fx-input")?.value);
    t.check(field === "p < 0.05", "the formula editor holds its TeX as written", JSON.stringify(field));
    await t.press("End");
    await t.type(" > q");
    await t.combo("Control", "a"); // Enter with all of it selected keeps it (with none, a new line)
    await t.press("Enter");
    await t.sleep(200);
    await t.settle();
    file = await t.read("angled");
    t.check(/<div class="doc-math-block"[^>]*>\\\[ p &lt; 0\.05 &gt; q \\\]<\/div>/.test(file), "what it keeps is written the same way", file.match(/[^\n]*p &lt; 0\.05[^\n]*/)?.[0]);
  },
};
