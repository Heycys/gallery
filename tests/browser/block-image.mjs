// Browser scenarios of 下载为图片 (the block menu's row for a figure and a whole block: src/editor/page/block-picture.mjs,
// src/transfer/picture.mjs, src/transfer/browser.mjs blockPicture), spread into scenarios.mjs: the row where it
// stands and on which blocks, the PNG downloaded (twice the block's size, not blank, opaque, on the page's ground,
// light and dark), its name, nothing written to the document, and the same in the workbench.
import fs from "node:fs/promises";
import path from "node:path";
import { clickDocOf } from "./scenarios/sidebar-places.mjs";

// GALLERY_TEST_SHOTS=<folder> keeps the pictures downloaded, and the page's own picture of each block beside them.
const SHOTS = process.env.GALLERY_TEST_SHOTS || null;
async function keep(t, target, selector, name, bytes) {
  if (!SHOTS || !bytes) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await fs.writeFile(path.join(SHOTS, `${name}.png`), bytes);
  await (await target.$(selector))?.screenshot({ path: path.join(SHOTS, `${name}-page.png`) });
}

async function waitFor(t, test, timeout = 10000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    try {
      if (await test()) return true;
    } catch (error) {
      if (!/context was destroyed/i.test(error.message)) throw error;
    }
    await t.sleep(150);
  }
  return false;
}

// A document of a paragraph, a figure (a drawing of its own, its title and caption), a block of its own (整体块)
// and a database (多维表格), the page under them.
const DRAWING = '<svg viewBox="0 0 240 48" width="240" height="48" role="img" aria-label="写，然后改"><rect x="4" y="6" width="96" height="36" rx="8" fill="#2f6fe4"/><text x="52" y="29" text-anchor="middle" font-size="14" fill="#ffffff">写</text><rect x="140" y="6" width="96" height="36" rx="8" fill="#e4572f"/><text x="188" y="29" text-anchor="middle" font-size="14" fill="#ffffff">改</text></svg>';
const DATABASE = `<div class="doc-database" id="pic-db">
      <script type="application/json">{"columns":[{"id":"t","name":"任务","type":"title","width":240},{"id":"s","name":"状态","type":"select","width":140,"options":[{"name":"待开始","color":"gray"},{"name":"进行中","color":"blue"}]}],"views":[{"id":"v1","name":"全部","layout":"table"},{"id":"v2","name":"看板","layout":"board","boardBy":"s"}]}</script>
      <table><thead><tr><th data-column="t">任务</th><th data-column="s">状态</th></tr></thead>
      <tbody><tr><td>写方案</td><td>进行中</td></tr><tr><td>做评审</td><td>待开始</td></tr></tbody></table>
    </div>`;
const writeDocument = (t) => t.agentEdit((text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">图片</h1></header>
    <p>前面一段</p>
    <figure class="doc-figure" id="pic-figure"><h3>写和改</h3>${DRAWING}<p class="doc-figure-caption">一张示意图</p></figure>
    <div class="pic-strip" id="pic-widget" style="display: flex; gap: 12px; padding: 12px; border-radius: 8px; background: #fde9a8; color: #222"><strong>12</strong><span>个指标</span></div>
    ${DATABASE}
    <p>后面一段</p>
  </main>`));

// The rows of the block menu open now, as they read.
const rowsOf = (target) => target.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].filter((row) => row.getClientRects().length > 0).map((row) => row.querySelector(".ge-pop-label")?.textContent ?? ""));

// The block menu of the block `selector` finds, from its handle, in `target` (the page, or a workbench's frame, whose
// place in the window `offset` says).
async function openMenu(t, target, selector, offset = { x: 0, y: 0 }) {
  const at = await target.evaluate((selector) => {
    const block = document.querySelector(selector);
    block.scrollIntoView({ block: "center" });
    const rect = block.getBoundingClientRect();
    return { x: rect.left + Math.min(30, rect.width / 4), y: rect.top + 12 };
  }, selector);
  await t.page.mouse.move(offset.x + at.x, offset.y + at.y, { steps: 3 });
  await t.sleep(300);
  await target.waitForSelector(".ge-handle .ge-grip", { visible: true, timeout: 5000 });
  const grip = await target.$eval(".ge-handle .ge-grip", (node) => { const rect = node.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; });
  await t.page.mouse.click(offset.x + grip.x, offset.y + grip.y);
  await target.waitForSelector(".ge-pop-row", { visible: true, timeout: 5000 });
}

// A row of the open block menu clicked.
async function clickRow(t, target, label, offset = { x: 0, y: 0 }) {
  const at = await target.evaluate((label) => {
    const row = [...document.querySelectorAll(".ge-pop-row")].find((node) => node.querySelector(".ge-pop-label")?.textContent === label);
    const rect = row.getBoundingClientRect();
    return { x: rect.left + 20, y: rect.top + rect.height / 2 };
  }, label);
  await t.page.mouse.click(offset.x + at.x, offset.y + at.y);
}

// The downloads folder emptied (before a click, so that the file it brings is the one there).
async function clearDownloads(t) {
  const directory = path.join(t.root, "downloads");
  for (const name of await fs.readdir(directory).catch(() => [])) await fs.rm(path.join(directory, name), { force: true });
}

// The file downloaded, waited for.
async function downloaded(t) {
  const directory = path.join(t.root, "downloads");
  let name = null;
  await waitFor(t, async () => {
    const names = (await fs.readdir(directory).catch(() => [])).filter((each) => !each.endsWith(".crdownload"));
    name = names[0] ?? null;
    return name !== null;
  }, 30000);
  return name === null ? null : { name, bytes: await fs.readFile(path.join(directory, name)) };
}

// What a PNG holds: its size (its header), whether every pixel is opaque, how many colors a sample of its pixels
// has, the color at its top left corner and its brightness (0–255), read in a page of its own.
async function pictureFacts(t, bytes) {
  const isPng = bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47;
  if (!isPng) return { png: false };
  const page = await t.page.browserContext().newPage();
  try {
    const read = await page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const colors = new Set();
      let opaque = true;
      for (let at = 0; at < pixels.length; at += 4 * 13) {
        colors.add((pixels[at] << 16) | (pixels[at + 1] << 8) | pixels[at + 2]);
        if (pixels[at + 3] !== 255) opaque = false;
      }
      const corner = [pixels[0], pixels[1], pixels[2]];
      return { colors: colors.size, opaque, corner, bright: Math.round((corner[0] + corner[1] + corner[2]) / 3) };
    }, bytes.toString("base64"));
    return { png: true, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), ...read };
  } finally {
    await page.close().catch(() => {});
  }
}

// The block's size on the page (CSS px), and the page's ground (the body's background) as rgb numbers.
const sizeOf = (target, selector) => target.evaluate((selector) => {
  const rect = document.querySelector(selector).getBoundingClientRect();
  const ground = getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
  return { width: rect.width, height: rect.height, ground };
}, selector);

// Whether a picture is the block at twice its size (a pixel either way for its edges' rounding).
const twice = (facts, size) => Math.abs(facts.width - 2 * size.width) <= 3 && Math.abs(facts.height - 2 * size.height) <= 3;

export const blockImageScenarios = {
  // 下载为图片: in the block menu of a figure and of a whole block (a block of the document's own, a database), right
  // below 复制块链接 and 复制为富文本, with the download icon; none for a paragraph. Clicked, the page saves what waits, the server's
  // browser takes the block as a reader sees it and the browser downloads it: "<the document's title>-<the figure's
  // title>.png" (a block with no title by its kind's name), a PNG twice the block's size in pixels, opaque, not
  // blank, its corner the page's ground; in the dark theme dark. The document's file is not written.
  async blockImage(t) {
    const { page } = t;
    await writeDocument(t);
    await t.open();
    // Light first, as the workbench asks a theme (the browser's own may be dark, as the system's).
    await page.evaluate(() => dispatchEvent(new CustomEvent("doc-theme-request", { detail: { theme: "light" } })));
    await t.sleep(300);
    const before = await t.read();
    const title = (await t.readJson()).title || "sample";

    await openMenu(t, page, "main p");
    const plain = await rowsOf(page);
    t.check(plain.length > 0 && !plain.includes("下载为图片"), "a paragraph's menu has no 下载为图片", JSON.stringify(plain));
    await t.press("Escape");

    await openMenu(t, page, "#pic-figure");
    const rows = await rowsOf(page);
    const icon = await page.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.textContent.includes("下载为图片"))?.querySelector(".ge-pop-icon svg")?.innerHTML ?? "");
    t.check(rows.indexOf("复制块链接") >= 0 && rows.indexOf("复制为富文本") === rows.indexOf("复制块链接") + 1 && rows.indexOf("下载为图片") === rows.indexOf("复制为富文本") + 1 && rows.at(-1) === "删除", "a figure: 复制块链接, 复制为富文本 (R3), 下载为图片, 删除 after it", JSON.stringify(rows));
    t.check(icon.includes("M10 3.75v9"), "with the download icon", icon);
    await clearDownloads(t);
    await clickRow(t, page, "下载为图片");
    const figure = await downloaded(t);
    const figureSize = await sizeOf(page, "#pic-figure");
    const figureFacts = figure ? await pictureFacts(t, figure.bytes) : null;
    await keep(t, page, "#pic-figure", "figure", figure?.bytes);
    t.check(figure?.name === `${title}-写和改.png`, "named by the document's title and the figure's", figure?.name ?? "none downloaded");
    t.check(figureFacts?.png && twice(figureFacts, figureSize), "a PNG twice the figure's size", JSON.stringify({ figureFacts, figureSize }));
    t.check(figureFacts?.opaque && figureFacts.colors >= 4, "opaque and not blank: its drawing in it", JSON.stringify(figureFacts));
    t.check(figureFacts && figureFacts.corner.every((value, at) => Math.abs(value - figureSize.ground[at]) <= 3), "its corner the page's ground", JSON.stringify({ corner: figureFacts?.corner, ground: figureSize.ground }));
    t.check(await waitFor(t, async () => (await t.status()).includes("已下载图片"), 3000), "the page says it", await t.status());

    await openMenu(t, page, "#pic-widget");
    t.check((await rowsOf(page)).includes("下载为图片"), "a block of the document's own has it too");
    await t.press("Escape");

    await openMenu(t, page, "#pic-db");
    t.check((await rowsOf(page)).includes("下载为图片"), "a database has it too");
    await clearDownloads(t);
    await clickRow(t, page, "下载为图片");
    const database = await downloaded(t);
    const databaseSize = await sizeOf(page, "#pic-db");
    const databaseFacts = database ? await pictureFacts(t, database.bytes) : null;
    await keep(t, page, "#pic-db", "database", database?.bytes);
    t.check(database?.name === `${title}-多维表格.png`, "a block with no title of its own by its kind's name", database?.name ?? "none downloaded");
    t.check(databaseFacts?.png && twice(databaseFacts, databaseSize) && databaseFacts.opaque && databaseFacts.colors >= 4, "a PNG twice the database's size, its records in it", JSON.stringify({ databaseFacts, databaseSize }));

    // The reader's view of it (its board, kept in their browser): the picture of the board.
    await page.evaluate(() => [...document.querySelectorAll("#pic-db .doc-database-app .tab")][1].click());
    await t.sleep(500);
    await openMenu(t, page, "#pic-db");
    await clearDownloads(t);
    await clickRow(t, page, "下载为图片");
    const board = await downloaded(t);
    // The reader's board has no 新建 at the end of its columns (an editor's alone): measured without it.
    await page.evaluate(() => document.querySelectorAll("#pic-db .board-add").forEach((node) => { node.style.display = "none"; }));
    const boardSize = await sizeOf(page, "#pic-db");
    await page.evaluate(() => document.querySelectorAll("#pic-db .board-add").forEach((node) => { node.style.removeProperty("display"); }));
    const boardFacts = board ? await pictureFacts(t, board.bytes) : null;
    await keep(t, page, "#pic-db", "database-board", board?.bytes);
    t.check(Math.abs(boardSize.height - databaseSize.height) > 4 && boardFacts?.png && twice(boardFacts, boardSize), "the view the reader shows (its board): its picture the board's size", JSON.stringify({ boardFacts, boardSize, databaseSize }));

    // Dark, as the workbench asks it: the picture dark too.
    await page.evaluate(() => dispatchEvent(new CustomEvent("doc-theme-request", { detail: { theme: "dark" } })));
    await t.sleep(400);
    await openMenu(t, page, "#pic-figure");
    await clearDownloads(t);
    await clickRow(t, page, "下载为图片");
    const dark = await downloaded(t);
    const darkSize = await sizeOf(page, "#pic-figure");
    const darkFacts = dark ? await pictureFacts(t, dark.bytes) : null;
    await keep(t, page, "#pic-figure", "figure-dark", dark?.bytes);
    t.check(darkFacts?.png && twice(darkFacts, darkSize) && darkFacts.opaque && darkFacts.colors >= 4, "dark: a PNG twice the figure's size, not blank", JSON.stringify({ darkFacts, darkSize }));
    t.check(darkFacts && darkFacts.bright < 80 && darkFacts.corner.every((value, at) => Math.abs(value - darkSize.ground[at]) <= 3), "dark: on the dark page's ground", JSON.stringify({ corner: darkFacts?.corner, ground: darkSize.ground }));
    t.check(figureFacts && figureFacts.bright > 200, "light: on the light page's ground", JSON.stringify(figureFacts?.corner));

    // A narrow window, where the editor's rooms beside the column narrow it more than a reader's page does: the
    // picture as wide as the block on this page all the same.
    await page.setViewport({ width: 700, height: 900 });
    await t.sleep(600);
    await openMenu(t, page, "#pic-figure");
    await clearDownloads(t);
    await clickRow(t, page, "下载为图片");
    const narrow = await downloaded(t);
    const narrowSize = await sizeOf(page, "#pic-figure");
    const narrowFacts = narrow ? await pictureFacts(t, narrow.bytes) : null;
    await keep(t, page, "#pic-figure", "figure-narrow", narrow?.bytes);
    t.check(narrowSize.width < 712 && narrowFacts?.png && twice(narrowFacts, narrowSize), "a narrow window: the picture as wide as the block shows there", JSON.stringify({ narrowFacts, narrowSize }));
    await page.setViewport({ width: 1280, height: 900 });

    await t.settle();
    t.check((await t.read()) === before, "the document's file is not written");
  },

  // 下载为图片 of a chart (the sample's, drawn by the document's own script): a chart of the Sheet tab shown at
  // first, and one drawn from a table in a tab the reader switched to; each twice its size, its drawing in it.
  async blockImageChart(t) {
    const { page } = t;
    await t.open();
    await page.evaluate(() => dispatchEvent(new CustomEvent("doc-theme-request", { detail: { theme: "light" } })));
    await t.sleep(300);
    const before = await t.read();
    for (const [name, selector, tab] of [["chart", "figure:has(#own-trend)", null], ["chart-of-a-table", "figure:has(#linked-chart)", "#sheet-workspace-tab"]]) {
      if (tab) {
        await page.evaluate((tab) => document.querySelector(tab).click(), tab);
        await t.sleep(500);
      }
      await openMenu(t, page, selector);
      await clearDownloads(t);
      await clickRow(t, page, "下载为图片");
      const file = await downloaded(t);
      const size = await sizeOf(page, selector);
      const facts = file ? await pictureFacts(t, file.bytes) : null;
      await keep(t, page, selector, name, file?.bytes);
      const title = await page.evaluate((selector) => document.querySelector(selector).querySelector("h3")?.textContent.trim(), selector);
      t.check(file?.name === `${(await t.readJson()).title}-${title}.png`, `${name}: named by its title`, file?.name ?? "none downloaded");
      t.check(facts?.png && twice(facts, size) && facts.opaque && facts.colors >= 8, `${name}: twice its size, its drawing in it`, JSON.stringify({ facts, size }));
    }
    await t.settle();
    t.check((await t.read()) === before, "the document's file is not written");
  },

  // 下载为图片 in the workbench: the document's frame downloads the picture as the page alone does.
  async blockImageWorkbench(t) {
    const { page } = t;
    await writeDocument(t);
    const title = (await t.readJson()).title || "sample";
    await page.goto(t.home(), { waitUntil: "load" });
    // the row is its folder's column's (scenarios/sidebar-places.mjs clickDocOf).
    await page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
    await clickDocOf(t, "sample", title);
    await page.waitForFunction(() => {
      const frame = document.querySelector("iframe.report-frame");
      return frame?.contentDocument?.querySelector("[data-doc-ready]") && frame.contentDocument.querySelector("html[data-ge-save]") && frame.contentDocument.querySelector("#pic-figure");
    }, { timeout: 30000 });
    await t.sleep(500);
    const frame = page.frames().find((each) => each !== page.mainFrame() && each.url().includes("/generated/"));
    const box = await (await frame.frameElement()).boundingBox();
    const offset = { x: box.x, y: box.y };
    await openMenu(t, frame, "#pic-figure", offset);
    await clickRow(t, frame, "下载为图片", offset);
    const figure = await downloaded(t);
    const size = await sizeOf(frame, "#pic-figure");
    const facts = figure ? await pictureFacts(t, figure.bytes) : null;
    t.check(figure?.name === `${title}-写和改.png`, "in the workbench: downloaded, by its name", figure?.name ?? "none downloaded");
    t.check(facts?.png && twice(facts, size) && facts.opaque && facts.colors >= 4, "in the workbench: twice the figure's size, not blank", JSON.stringify({ facts, size }));
  },
};
