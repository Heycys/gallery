import fs from "node:fs/promises";
import { shownFrame, sourceFolder } from "./source-view.mjs";

// A code block's title and its toolbar's "…" (0.5.2, notes 6.4; docs/editor.md "Code blocks", docs/folders.md "Markdown code
// blocks"): 显示标题 (its title row shown or hidden, one undo step, saved) and 全部折叠 / 全部展开 (every code block whose title
// row shows folded or opened: the reader's reading state, never saved).
// folderCodeTitle  a Markdown page of four fences (A, B and C titled, D of no title): B's 显示标题 off writes showtitle=false and
//                  nothing else, Ctrl+Z the fence as it was; A's 全部折叠 folds A and C to their titles alone, B whole, no
//                  commit, the .md and its modified time as they were; another .md of the
//                  same blocks as its file says; 全部展开 opens them; D's 显示标题 on writes title="", its title typed in the
//                  inside of its quotes alone; a backtick typed there refused, said, the file as it was.
// codeTitleMenu    a Gallery document of three code blocks: B's 显示标题 off (doc-code--notitle in the file), Ctrl+Z bringing it
//                  back; A's 全部折叠 folding A and C, B whole (no title row: its code always shown), no commit; another
//                  document as its file says; 全部展开. With GALLERY_CODE_SHOTS=<folder>, pictures of B under the pointer and of
//                  A's menu.

// The "…" of the code block whose title is `title` (or the `index`th) in `doc` (a page or a frame; `offset` where the frame is
// in the window): the pointer over the block, then over the button, a click; its menu's row of `label` clicked.
async function menuRow(t, doc, offset, pick, label) {
  const at = (selector) => doc.evaluate(({ pick, selector }) => {
    const blocks = [...document.querySelectorAll("main .doc-code")];
    const node = typeof pick === "number" ? blocks[pick] : blocks.find((each) => each.querySelector(":scope > .doc-code-title")?.textContent === pick);
    const part = selector ? node.querySelector(selector) : node;
    if (!selector) node.scrollIntoView({ block: "center" });
    const rect = part.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + Math.min(rect.height / 2, 30) };
  }, { pick, selector });
  const block = await at(null);
  await t.page.mouse.move(offset.x + block.x, offset.y + block.y, { steps: 3 });
  await t.sleep(250);
  const more = await at(".doc-code-more");
  await t.page.mouse.move(offset.x + more.x, offset.y + more.y, { steps: 2 });
  await t.sleep(150);
  await t.page.mouse.click(offset.x + more.x, offset.y + more.y);
  await t.sleep(250);
  const rows = await doc.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-row")].map((row) => row.textContent.trim()));
  const row = await doc.evaluate((label) => {
    const node = [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((each) => each.textContent.trim().startsWith(label));
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, checked: node.hasAttribute("data-checked") || node.getAttribute("aria-checked") === "true" };
  }, label);
  if (!row) return { rows, clicked: false };
  await t.page.mouse.click(offset.x + row.x, offset.y + row.y);
  await t.sleep(300);
  return { rows, clicked: true, checked: row.checked };
}

// Each code block of `doc`: its title, whether its title row shows, whether it is folded (its code hidden), the reader's fold.
const blocksOf = (doc) => doc.evaluate(() => [...document.querySelectorAll("main .doc-code")].map((node) => {
  const title = node.querySelector(":scope > .doc-code-title");
  return {
    title: title?.textContent ?? null,
    row: Boolean(title) && getComputedStyle(title).display !== "none",
    code: getComputedStyle(node.querySelector(":scope > pre")).display !== "none",
    fold: node.getAttribute("data-ge-view-fold"),
    classes: node.className,
  };
}));

const FENCES = (b = 'js title="B.js"', d = "python") => `# 代码标题\n\n前文\n\n\`\`\`js title="A.js" {1}\nlet a = 1;\nlet aa = 2;\n\`\`\`\n\n\`\`\`${b}\nlet b = 2;\n\`\`\`\n\n\`\`\`ts title='C.ts' wrap=false\nconst c = 3;\n\`\`\`\n\n\`\`\`${d}\nd = 4\n\`\`\`\n\n尾段\n`;

export async function folderCodeTitle(t, { openHome, waitFor, workbenchPost }) {
  const made = await sourceFolder(t, { openHome, workbenchPost }, "code-title", { "阅读.md": FENCES(), "另一篇.md": FENCES(), ".obsidian/app.json": "{}\n" });
  const file = `${made.root}/阅读.md`;
  await waitFor(t, () => made.idOf("阅读.md"), 10000);
  const open = async (name) => {
    await made.click(name);
    const frame = await shownFrame(t, waitFor, await made.idOf(name));
    t.check(Boolean(frame), `${name} shows`);
    await t.sleep(500);
    return frame;
  };
  const offsetOf = async (frame) => {
    const box = await (await frame.frameElement()).boundingBox();
    return { x: box.x, y: box.y };
  };
  const read = () => fs.readFile(file, "utf8");
  const written = (expected, label) => waitFor(t, async () => (await read()) === expected, 10000).then(async () => t.check((await read()) === expected, label, JSON.stringify(await read())));

  let frame = await open("阅读.md");
  if (!frame) return;
  let offset = await offsetOf(frame);
  let now = await blocksOf(frame);
  t.check(now.map((each) => [each.title, each.row, each.code].join(":")).join(" ") === "A.js:true:true B.js:true:true C.ts:true:true :false:true", "the fences' titles shown, D of none with no title row", JSON.stringify(now));

  // B's 显示标题 off: showtitle=false in its fence, every other byte as it was.
  const off = await menuRow(t, frame, offset, "B.js", "显示标题");
  t.check(off.clicked && off.rows.length === 2 && off.rows[0].startsWith("显示标题") && off.rows[1].startsWith("全部折叠"), "its menu: 显示标题, 全部折叠", JSON.stringify(off));
  await written(FENCES('js title="B.js" showtitle=false'), "B's 显示标题 off: showtitle=false, nothing else of the file changed");
  now = await blocksOf(frame);
  t.check(!now[1].row && now[1].code && now[1].title === "B.js", "B: no title row, its code shown, its title kept", JSON.stringify(now[1]));
  // Ctrl+Z: the fence as it was, byte for byte; then B's 显示标题 off again.
  const tail = await frame.evaluate(() => {
    const node = [...document.querySelectorAll("main p")].find((each) => each.textContent === "尾段");
    node.scrollIntoView({ block: "center" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + 10, y: rect.top + rect.height / 2 };
  });
  await t.page.mouse.click(offset.x + tail.x, offset.y + tail.y);
  await t.sleep(250);
  await t.combo("Control", "z");
  await written(FENCES(), "Ctrl+Z: the fence as it was, byte for byte");
  await menuRow(t, frame, offset, "B.js", "显示标题");
  await written(FENCES('js title="B.js" showtitle=false'), "B's 显示标题 off again");

  // A's 全部折叠: A and C folded to their titles, B whole; no commit, the .md and its time as they were.
  await t.sleep(1200);
  const stamp = await read();
  const mtime = (await fs.stat(file)).mtimeMs;
  const commits = [];
  const listen = (request) => { if (request.url().includes("/__gallery/edit/commit")) commits.push(request.url()); };
  t.page.on("request", listen);
  const fold = await menuRow(t, frame, offset, "A.js", "全部折叠");
  t.check(fold.clicked, "A's 全部折叠", JSON.stringify(fold));
  now = await blocksOf(frame);
  t.check(now[0].row && !now[0].code && now[0].fold === "1" && now[2].row && !now[2].code && now[2].fold === "1" && now[1].code && now[1].fold === null && now[3].code && now[3].fold === null,
    "A and C folded to their titles; B and D (no title row) whole", JSON.stringify(now));
  await t.sleep(1500);
  t.check((await read()) === stamp && (await fs.stat(file)).mtimeMs === mtime && commits.length === 0, "folding writes nothing: no commit, the file and its time as they were", JSON.stringify(commits));
  t.page.off("request", listen);

  // Another .md of the same blocks: as its file says.
  const other = await open("另一篇.md");
  if (other) {
    const there = await blocksOf(other);
    t.check(there.every((each) => each.code && each.fold === null), "another .md: none folded", JSON.stringify(there));
  }
  frame = await open("阅读.md");
  offset = await offsetOf(frame);
  now = await blocksOf(frame);
  t.check(!now[0].code && !now[2].code && now[1].code, "back: A and C still folded (the reader's)", JSON.stringify(now));
  const unfold = await menuRow(t, frame, offset, "A.js", "全部展开");
  t.check(unfold.clicked && unfold.rows[1].startsWith("全部展开"), "the row says 全部展开 once they are folded", JSON.stringify(unfold));
  now = await blocksOf(frame);
  t.check(now.every((each) => each.code), "全部展开: every block's code shown", JSON.stringify(now));

  // D's 显示标题 on: title="" put in; its title typed: the inside of its quotes.
  await menuRow(t, frame, offset, 3, "显示标题");
  await written(FENCES('js title="B.js" showtitle=false', 'python title=""'), "D's 显示标题 on: title=\"\"");
  const title = await frame.evaluate(() => {
    const node = document.querySelectorAll("main .doc-code")[3].querySelector(":scope > .doc-code-title");
    node.scrollIntoView({ block: "center" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + 20, y: rect.top + rect.height / 2 };
  });
  await t.page.mouse.click(offset.x + title.x, offset.y + title.y);
  await t.sleep(250);
  await t.page.keyboard.type("d.py");
  await written(FENCES('js title="B.js" showtitle=false', 'python title="d.py"'), "D's title typed: inside its quotes");
  // A backtick there: refused, said; the file as it was.
  await t.page.keyboard.type("`");
  await t.sleep(300);
  // (A page in the workbench says it in the workbench's toast.)
  const said = `${await frame.evaluate(() => document.querySelector(".ge-toast[data-show]")?.textContent ?? "")}${await t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "")}`;
  const words = await frame.evaluate(() => document.querySelectorAll("main .doc-code")[3].querySelector(":scope > .doc-code-title").textContent);
  t.check(words === "d.py" && said.includes("反引号"), "a backtick in a Markdown code title: refused and said", JSON.stringify({ words, said }));
  await t.sleep(1500);
  t.check((await read()) === FENCES('js title="B.js" showtitle=false', 'python title="d.py"'), "the file as it was");
}

export async function codeTitleMenu(t, { waitFor }) {
  const { page } = t;
  const body = `
    <header class="doc-header"><h1 class="doc-title">代码标题</h1></header>
    <p>前文</p>
    <div class="doc-code" data-language="js"><div class="doc-code-title">a.js</div><pre><code>let a = 1;\nlet aa = 2;</code></pre></div>
    <div class="doc-code" data-language="js"><div class="doc-code-title">b.js</div><pre><code>let b = 2;</code></pre></div>
    <div class="doc-code" data-language="js"><div class="doc-code-title">c.js</div><pre><code>let c = 3;</code></pre></div>
    <p>尾段</p>`;
  const fill = (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>${body}</main>`);
  await t.agentEdit(fill);
  t.newReport("another", "另一篇");
  await t.agentEdit(fill, "another");
  await t.open();
  const commits = [];
  const listen = (request) => { if (request.url().includes("/__gallery/edit/commit")) commits.push(request.url()); };
  const origin = { x: 0, y: 0 };
  const classOf = async (title) => {
    const text = await t.read();
    return new RegExp(`<div class="([^"]*)"[^>]*><div class="doc-code-title">${title}</div>`).exec(text)?.[1] ?? null;
  };

  // B's 显示标题 off: doc-code--notitle in the file; Ctrl+Z: back.
  const off = await menuRow(t, page, origin, "b.js", "显示标题");
  t.check(off.clicked && off.rows[0].startsWith("显示标题") && off.rows[1].startsWith("全部折叠"), "its menu: 显示标题, 全部折叠", JSON.stringify(off));
  await waitFor(t, async () => (await classOf("b.js"))?.includes("doc-code--notitle"), 10000);
  t.check((await classOf("b.js"))?.includes("doc-code--notitle") && !(await classOf("a.js")).includes("notitle") && !(await classOf("c.js")).includes("notitle"), "B: doc-code--notitle in the file, A and C as they were", JSON.stringify([await classOf("a.js"), await classOf("b.js"), await classOf("c.js")]));
  let now = await blocksOf(page);
  t.check(!now[1].row && now[1].code, "B: no title row, its code shown", JSON.stringify(now[1]));
  // With GALLERY_CODE_SHOTS=<folder>: a picture of B, no title row, under the pointer (its toolbar over its code's corner), and of
  // A's "…" menu open.
  const shots = process.env.GALLERY_CODE_SHOTS;
  if (shots) {
    await fs.mkdir(shots, { recursive: true });
    const shoot = async (name, title) => {
      const box = await page.evaluate((title) => {
        const nodes = [...document.querySelectorAll("main .doc-code")];
        const node = nodes.find((each) => each.querySelector(":scope > .doc-code-title")?.textContent === title);
        const rect = node.getBoundingClientRect();
        return { x: Math.max(0, rect.left - 40), y: Math.max(0, rect.top - 40), width: rect.width + 80, height: rect.height + 200 };
      }, title);
      await page.screenshot({ path: `${shots}/${name}.png`, clip: box });
    };
    const b = await page.evaluate(() => { const rect = document.querySelectorAll("main .doc-code")[1].getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
    await page.mouse.move(b.x, b.y, { steps: 3 });
    await t.sleep(400);
    await shoot("2-notitle-hover", "b.js");
    const at = await page.evaluate(() => { const node = document.querySelectorAll("main .doc-code")[0]; const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + 10 }; });
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await t.sleep(300);
    const more = await page.evaluate(() => { const rect = document.querySelectorAll("main .doc-code")[0].querySelector(".doc-code-more").getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
    await page.mouse.click(more.x, more.y);
    await t.sleep(400);
    await shoot("1-menu", "a.js");
    await page.keyboard.press("Escape");
    await t.sleep(200);
  }
  await t.caret("尾段");
  await t.combo("Control", "z");
  await waitFor(t, async () => !(await classOf("b.js"))?.includes("doc-code--notitle"), 10000);
  now = await blocksOf(page);
  t.check(now[1].row && !(await classOf("b.js")).includes("notitle"), "Ctrl+Z: its title row back, in the file too", JSON.stringify(now[1]));
  await menuRow(t, page, origin, "b.js", "显示标题");
  await waitFor(t, async () => (await classOf("b.js"))?.includes("doc-code--notitle"), 10000);

  // A's 全部折叠: A and C folded, B whole; no commit.
  await t.sleep(1200);
  page.on("request", listen);
  const before = await t.read();
  const fold = await menuRow(t, page, origin, "a.js", "全部折叠");
  t.check(fold.clicked, "A's 全部折叠", JSON.stringify(fold));
  now = await blocksOf(page);
  t.check(now[0].row && !now[0].code && now[0].fold === "1" && now[2].row && !now[2].code && now[2].fold === "1" && now[1].code && now[1].fold === null,
    "A and C folded to their titles; B (no title row) whole", JSON.stringify(now));
  await t.sleep(1500);
  t.check(commits.length === 0 && (await t.read()) === before, "folding: no commit, the file as it was", JSON.stringify(commits));
  page.off("request", listen);

  // Another document: as its file says.
  await t.open("another");
  now = await blocksOf(page);
  t.check(now.length === 3 && now.every((each) => each.code && each.row), "another document: none folded", JSON.stringify(now));
  await t.open();
  now = await blocksOf(page);
  t.check(!now[0].code && !now[2].code && now[1].code, "opened again: A and C still folded", JSON.stringify(now));
  const unfold = await menuRow(t, page, origin, "a.js", "全部展开");
  t.check(unfold.clicked && unfold.rows[1].startsWith("全部展开"), "the row says 全部展开", JSON.stringify(unfold));
  now = await blocksOf(page);
  t.check(now.every((each) => each.code), "全部展开: every block's code shown", JSON.stringify(now));
}
