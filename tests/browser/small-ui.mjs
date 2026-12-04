// Browser scenarios of small interface fixes (spread into scenarios.mjs; docs/testing.md names each).

// The report's page written anew: its title and `body`, no script of its own.
const pageOf = (title, body) => (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
    ${body}
  </main>`);

export const smallUiScenarios = {
  // A level-four heading stands under its text as far as a paragraph does (styles/flow.css; a reader found its gap smaller
  // than a paragraph's, and a paragraph turned into one jumped): the h4 has the paragraph's gap under it (12px, was 8) and its
  // 18px above, so that a paragraph turned into one, as the editor does on "#### ", never pulls the block after it up,
  // whatever the blocks around it are. Read in the editor's page, the turn made as a reader types it.
  async headingFourGap(t) {
    const { page } = t;
    const contexts = [
      { name: "p-p-p", html: "<p>甲前</p><p>甲中</p><p>甲后</p>", mid: "甲中", next: "甲后" },
      { name: "ul-p-p", html: "<ul><li>乙前</li></ul><p>乙中</p><p>乙后</p>", mid: "乙中", next: "乙后" },
      { name: "h2-p-p", html: "<h2>丙前</h2><p>丙中</p><p>丙后</p>", mid: "丙中", next: "丙后" },
      { name: "p-p-ul", html: "<p>丁前</p><p>丁中</p><ul><li>丁后</li></ul>", mid: "丁中", next: "丁后" },
      { name: "p-p-h2", html: "<p>戊前</p><p>戊中</p><h2>戊后</h2>", mid: "戊中", next: "戊后" },
    ];
    await t.agentEdit(pageOf("四级", contexts.map((each) => each.html).join("<hr>")));
    await t.open();
    // A block's box by its words (a list item's list: the box the next block's gap is taken from), in the page's coordinates.
    const probe = (words) => page.evaluate((words) => {
      const node = [...document.querySelectorAll("main > p, main > h1, main > h2, main > h3, main > h4, main > ul")].find((each) => each.textContent.trim() === words);
      const rect = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      return { tag: node.localName, top: rect.top + scrollY, bottom: rect.bottom + scrollY, height: rect.height, marginTop: style.marginTop, marginBottom: style.marginBottom };
    }, words);
    const shifts = {};
    let paragraphGap = null;
    for (const each of contexts) {
      const before = await probe(each.mid);
      const nextBefore = await probe(each.next);
      if (each.name === "p-p-p") paragraphGap = nextBefore.top - before.bottom;
      await t.caret(each.mid, { where: "start" });
      await t.type("#### ");
      await t.sleep(300);
      const heading = await probe(each.mid);
      const nextAfter = await probe(each.next);
      shifts[each.name] = { tag: heading.tag, moved: nextAfter.top - nextBefore.top, gapUnder: nextAfter.top - heading.bottom, above: heading.marginTop, under: heading.marginBottom };
    }
    t.check(paragraphGap === 12, "a paragraph stands 12px from the next block", String(paragraphGap));
    for (const [name, each] of Object.entries(shifts)) {
      t.check(each.tag === "h4", `${name}: "#### " turned the paragraph into a level-four heading`, JSON.stringify(each));
      t.check(each.under === "12px", `${name}: the level-four heading has a paragraph's gap under it`, JSON.stringify(each));
      t.check(each.moved >= 0, `${name}: the block after it did not move up (moved ${each.moved}px)`, JSON.stringify(each));
      t.check(each.gapUnder >= paragraphGap, `${name}: the next block stands no closer to it than to a paragraph (${each.gapUnder}px against ${paragraphGap}px)`, JSON.stringify(each));
    }
    t.check(Object.values(shifts).every((each) => each.tag !== "h4" || each.above === "18px" || each.above === "12px"), "its room above is the 18px of the heading scale (12px right under a heading above it)", JSON.stringify(shifts));
  },

  // A plain <section> in the page is drawn as the kit's section (natural.mjs: it is made section.doc-section as the
  // preview and the export read the file; a reader's 2026-12-04: its lists had the browser's black bullets, 40px of
  // indent and 16px gaps, its heading and text the browser's too, while the same section with the class was right):
  // the same lists, headings and text in a bare section and in section.doc-section, in the editor's page and in the
  // exported file (each element's styles, its place in its section and its size), one list inside another and a numbered
  // one; a Sheet area's tabs and the opening summary as before.
  async plainSectionFlow(t) {
    const { page } = t;
    const content = (id, open) => `<section id="${id}"${open}><h2>实验结果</h2><p>先说结论。</p><ul><li><strong>代码单科排第一：</strong>得 67.31 分，比第二名高出一截，这一行写得足够长，窄的页面里也要折行，折行后的第二行要和第一行的字对齐。<ul><li>二级甲</li><li>二级乙<ul><li>三级</li></ul></li></ul></li><li><strong>盲测真值训练中：</strong>正在产出真实榜单成绩。</li></ul><ol><li>第一步<ol><li>子步骤</li></ol></li><li>第二步</li></ol><section><h3>里面的节</h3><ul><li>里面的列表</li></ul></section></section>`;
    await t.agentEdit(pageOf("普通节", [
      '<section class="doc-summary" aria-label="概括"><p><strong>要点</strong></p><ul><li>摘要里的列表</li></ul></section>',
      content("bare", ""),
      content("kit", ' class="doc-section"'),
      '<section data-doc-sheets="views"><section><h2>甲页</h2><p>甲的字</p></section><section><h2>乙页</h2><p>乙的字</p></section></section>',
    ].join("\n    ")));
    await t.open();
    // Each element of a section: its styles (and those of its marker), its place in the section and its size.
    const measure = (target) => target.evaluate(() => {
      const round = (n) => Math.round(n * 10) / 10;
      const rows = (id) => {
        const section = document.getElementById(id);
        const base = section.getBoundingClientRect();
        const sig = (node, pseudo) => {
          const style = getComputedStyle(node, pseudo);
          return [style.listStyleType, style.paddingInlineStart, style.marginTop, style.marginBottom, style.fontSize, style.lineHeight, style.fontWeight, style.position, style.content].join("|");
        };
        return [...section.querySelectorAll("h2, h3, p, ul, ol, li")].map((node) => {
          const rect = node.getBoundingClientRect();
          return `${node.localName} ${sig(node)} ${sig(node, "::before")} x${round(rect.left - base.left)} y${round(rect.top - base.top)} w${round(rect.width)} h${round(rect.height)}`;
        });
      };
      const facts = (id) => {
        const section = document.getElementById(id);
        const list = section.querySelector("ul");
        const item = list.querySelector("li");
        return { bullets: getComputedStyle(list).listStyleType, indent: getComputedStyle(list).paddingInlineStart, marker: getComputedStyle(item, "::before").content, heading: getComputedStyle(section.querySelector("h2")).fontSize, lines: Math.round(item.getBoundingClientRect().height / 26) };
      };
      return { bare: rows("bare"), kit: rows("kit"), factsBare: facts("bare"), factsKit: facts("kit"), summary: facts("bare").marker, tabs: document.querySelectorAll(".doc-sheet-tab").length, bareClass: document.getElementById("bare").className };
    });
    const check = (where, got) => {
      t.check(got.bare.length > 15 && got.bare.join("\n") === got.kit.join("\n"), `${where}: a bare section's lists, headings and text are drawn as the kit's section's (each element's styles, place and size)`, JSON.stringify(got.bare.filter((row, index) => row !== got.kit[index]).slice(0, 3)) + " | " + JSON.stringify(got.kit.filter((row, index) => row !== got.bare[index]).slice(0, 3)));
      t.check(got.factsBare.bullets === "none" && got.factsBare.indent === "26px" && got.factsBare.marker === '""' && got.factsBare.heading === "22px", `${where}: the kit's bullets (none of the browser's, 26px of indent, its own marker) and heading size in a bare section`, JSON.stringify(got.factsBare));
      t.check(got.factsBare.lines >= 2, `${where}: the long item wraps, so that the alignment of its lines is read`, JSON.stringify(got.factsBare));
      t.check(got.tabs === 2, `${where}: a Sheet area's tabs are still its tabs`, String(got.tabs));
    };
    const editing = await measure(page);
    check("editor", editing);
    t.check(editing.bareClass === "doc-section", "the preview shows a bare section as the kit's before any edit (the file is read as the kit's)", editing.bareClass);
    // The exported offline file: the same.
    const url = t.exportReport();
    await page.goto(url, { waitUntil: "load" });
    await page.waitForSelector("[data-doc-ready]", { timeout: 15000 });
    await t.sleep(400);
    const exported = await measure(page);
    check("export", exported);
    t.check(exported.bare.join("\n") === editing.bare.join("\n"), "export: the same as the editor's page, element by element", "");
    t.check(/<section class="doc-section" id="bare"/.test(await t.read()) && /<section class="doc-sheet-shell"/.test(await t.read()), "the export wrote the file as the kit's: the section's class, the Sheet area's shell", "");
  },

  // A chart's card says nothing of what the page draws (the reader's 2026-12-04: the hint, "图是页面画出来的；要改它的数据或画法，
  // 请让 Agent 修改。", came up over the card each time the pointer rested on it, covering it, and a press said it again): the
  // pointer resting 700ms on the card's own box, on its title and on its chart, and pressed on each (and on a word drawn in it), shows no hint and no
  // notice; text of the page that stays read-only still says why (a button's).
  async figureHintGone(t) {
    const { page } = t;
    await t.agentEdit(pageOf("图卡", [
      '<figure class="doc-figure"><h3>各系列请求量</h3><svg viewBox="0 0 300 120" width="300" height="120" role="img" aria-label="柱"><rect x="20" y="40" width="40" height="70" fill="currentColor" opacity=".4"/><rect x="90" y="20" width="40" height="90" fill="currentColor" opacity=".4"/><text x="150" y="60">合计</text></svg><p class="doc-note">一行小字。</p></figure>',
      '<p>正文一行。</p>',
    ].join("\n    ")));
    await t.open();
    await t.sleep(600);
    const spots = await page.evaluate(() => {
      const figure = document.querySelector("figure.doc-figure");
      figure.scrollIntoView({ block: "center" });
      const box = figure.getBoundingClientRect();
      const title = figure.querySelector("h3").getBoundingClientRect();
      const svg = figure.querySelector("svg")?.getBoundingClientRect();
      const word = figure.querySelector("svg text")?.getBoundingClientRect();
      return { word: word ? { x: word.left + word.width / 2, y: word.top + word.height / 2 } : null, card: { x: box.left + 3, y: box.top + 3 }, title: { x: title.left + 8, y: title.top + title.height / 2 }, chart: svg ? { x: svg.left + svg.width / 2, y: svg.top + svg.height / 2 } : null, hasChart: Boolean(svg) };
    });
    t.check(spots.hasChart, "the card draws its chart", JSON.stringify(spots));
    const seen = async () => page.evaluate(() => ({ hint: document.querySelector(".ge-hint")?.textContent ?? null, notice: document.querySelector(".ge-toast")?.textContent ?? null }));
    for (const [where, at] of Object.entries({ card: spots.card, title: spots.title, chart: spots.chart, word: spots.word }).filter(([, at]) => at)) {
      await page.mouse.move(1, 1);
      await t.sleep(200);
      await page.mouse.move(at.x, at.y, { steps: 3 });
      await t.sleep(900);
      const hovered = await seen();
      await page.mouse.down();
      await page.mouse.up();
      await t.sleep(300);
      const pressed = await seen();
      t.check(hovered.hint === null, `the pointer resting on the card's ${where} shows no hint`, JSON.stringify(hovered));
      t.check(!String(pressed.notice).includes("图是页面画出来的") && pressed.hint === null, `a press on the card's ${where} says nothing of what the page draws`, JSON.stringify(pressed));
    }
  },

  // The 小字 corner of 文本's cell in the types grid (type-grid.mjs; a block's menu, the format bar's 转换为): a
  // reader found its click area far past its triangle, "almost half of the text button" (the button of 13 × 13 was a
  // square, the drawn triangle half of it): the corner takes a press only where its triangle is drawn, as
  // the clip-path of its button says (a pointer's hit follows it), and everywhere else on the cell is 文本's.
  // Measured by the browser's own hit test over every pixel of the cell, then pressed in and just outside the triangle.
  async typeCornerHit(t) {
    const { page } = t;
    await t.agentEdit(pageOf("小字角", '<h2>一个标题</h2><p>一行普通的段落。</p>'));
    await t.open();
    const openMenu = async (selector) => {
      const at = await page.evaluate((selector) => {
        const node = document.querySelector(selector);
        node.scrollIntoView({ block: "center" });
        const rect = node.getBoundingClientRect();
        return { x: rect.left + 20, y: rect.top + 14 };
      }, selector);
      await page.mouse.move(at.x, at.y);
      await t.sleep(300);
      const grip = await page.evaluate(() => { const rect = document.querySelector(".ge-handle .ge-grip").getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
      await page.mouse.click(grip.x, grip.y);
      await page.waitForSelector(".ge-type-pair", { visible: true, timeout: 5000 });
      await t.sleep(300);
    };
    // Every pixel of 文本's cell: what the browser's hit test finds there.
    const scan = () => page.evaluate(() => {
      const cell = document.querySelector(".ge-type-pair").getBoundingClientRect();
      const counts = { corner: 0, main: 0, other: 0 };
      let reach = { left: Infinity, top: Infinity };
      for (let y = Math.ceil(cell.top); y < cell.bottom; y++) for (let x = Math.ceil(cell.left); x < cell.right; x++) {
        const hit = document.elementFromPoint(x + 0.5, y + 0.5);
        const kind = hit?.closest(".ge-type-corner") ? "corner" : hit?.closest(".ge-type") ? "main" : "other";
        counts[kind]++;
        if (kind === "corner") reach = { left: Math.min(reach.left, x - cell.left), top: Math.min(reach.top, y - cell.top) };
      }
      return { cell: { width: cell.width, height: cell.height, left: cell.left, top: cell.top, right: cell.right, bottom: cell.bottom }, counts, reach, box: (() => { const box = document.querySelector(".ge-type-corner").getBoundingClientRect(); return { width: box.width, height: box.height }; })() };
    });
    await openMenu("main h2");
    const found = await scan();
    const area = found.cell.width * found.cell.height;
    t.check(found.box.width === 13 && found.box.height === 13, "the corner's button is 13 × 13", JSON.stringify(found.box));
    t.check(found.counts.corner >= 70 && found.counts.corner <= 100, `the corner takes a press on ${found.counts.corner} px² of the cell: its triangle (13 × 13 / 2, about 85), not its square (169)`, JSON.stringify(found));
    t.check(found.counts.main >= area * 0.88, `文本's own button keeps ${found.counts.main} of ${area} px² (at least 88%)`, JSON.stringify(found));
    // Pressed in the corner's square but off its triangle (its upper left half): 文本's. In the triangle: 小字's.
    const outside = { x: found.cell.right - 11, y: found.cell.bottom - 11 };
    const inside = { x: found.cell.right - 3, y: found.cell.bottom - 3 };
    await page.mouse.move(outside.x, outside.y, { steps: 3 });
    await t.sleep(250);
    const over = await page.evaluate(() => ({ corner: Boolean(document.querySelector(".ge-type-corner:hover")), main: Boolean(document.querySelector(".ge-type:not(.ge-type-corner):hover")) }));
    t.check(!over.corner && over.main, "resting in the square off the triangle is on 文本's button", JSON.stringify(over));
    await page.mouse.click(outside.x, outside.y);
    await t.settle();
    t.check(/<p[^>]*>一个标题<\/p>/.test(await t.read()) && !/doc-note/.test(await t.read()), "pressed there, the heading becomes text, not 小字", await t.read());
    await openMenu("main p");
    const again = await scan();
    await page.mouse.click(again.cell.right - 3, again.cell.bottom - 3);
    await t.settle();
    t.check(/<p class="doc-note"[^>]*>一个标题<\/p>/.test(await t.read()), "pressed in its triangle, the text becomes 小字", await t.read());
  },
};
