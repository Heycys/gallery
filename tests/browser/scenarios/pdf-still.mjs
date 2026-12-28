import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { asciiPdf } from "../../fixtures/media/build.mjs";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";

// The PDF reader's pages stand still (docs/render.md "The PDF reader", Their scale; the user's 2026-12-27: a PDF of one page
// flickered without end at 适合宽度), in a browser that draws the system's scrollbars (harness.mjs withScrollbars): a page fitted to
// the width is as tall as the pane is wide, so at the sizes where its height is the pane's own the scrollbar and the scale called
// each other up, a page drawn again every frame. Nothing here goes by the clock: over so many frames, how many canvases were put
// in and how many times the width the pages have changed.
// pdfStill: one page of Letter at 适合宽度 with the pane's width stepped through those sizes (the first look at the very size of the
// report's, 1203 × 1229): not a canvas put in, not a width changed, the page whole and in the middle of the room left of the
// scrollbar, the same room with the scrollbar and without; at the size in the middle of them the room taken away flips at least every
// other frame (so that the sizes stepped through are those), and given back is still again. The same for a page on its side at
// 适合页面 and for three pages at 适合宽度; at 100% the page keeps its size as the pane changes; with the contents beside the pages; after the
// sidebar's edge is dragged a pixel at a time; a split view, a document on the other side. Where scrollbars take no room (a Mac's,
// Chrome's OverlayScrollbar here) none is kept: the pages have the pane whole.
// GALLERY_TEST_SHOTS=<folder>: pictures of the reader, light and dark, and of the two frames it went between.

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const READER = /\/pdf\/[0-9a-f]{16}\/reader\.html$/;

// What the reader's `frame` does over `frames` frames, nothing done to it, and where its first page stands then.
const look = (frame, frames) => frame.evaluate(async (frames) => {
  const pdf = document.getElementById("pdf");
  let canvases = 0;
  let turns = 0;
  let width = pdf.clientWidth;
  const watch = new MutationObserver((records) => { for (const { addedNodes } of records) for (const node of addedNodes) if (node.nodeName === "CANVAS" || node.querySelector?.("canvas")) canvases++; });
  watch.observe(pdf, { childList: true, subtree: true });
  for (let at = 0; at < frames; at++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (pdf.clientWidth !== width) { width = pdf.clientWidth; turns++; }
  }
  watch.disconnect();
  const box = document.querySelector(".page").getBoundingClientRect();
  const pane = pdf.getBoundingClientRect();
  return { canvases, turns, pane: pdf.offsetWidth, height: pdf.offsetHeight, inner: pdf.clientWidth, scrolls: pdf.scrollHeight > pdf.clientHeight, left: box.left - pane.left, right: pdf.clientWidth - (box.right - pane.left), page: [box.width, box.height] };
}, frames);
const still = (said) => said.canvases === 0 && said.turns === 0;
const middle = (said) => said.left >= 0 && said.right >= 0 && Math.abs(said.left - said.right) <= 1;
const isBar = (said, bar) => Math.abs(said.pane - said.inner - bar) < 0.5;

export async function pdfStill(t, { openHome, waitFor, workbenchPost }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  const root = path.join(t.root, "pdf-still");
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "one.pdf"), asciiPdf("One page of Letter", { width: 612, height: 792 }));
  await fs.writeFile(path.join(root, "side.pdf"), asciiPdf("A page on its side", { width: 792, height: 612 }));
  await fs.writeFile(path.join(root, "three.pdf"), await fs.readFile(path.join(MEDIA_DIR, "pdf", "outline-3pages.pdf")));
  await fs.writeFile(path.join(root, "说明.md"), "# 说明\n\n几个 PDF。\n");
  await openHome(t);
  const folder = { root, id: null };
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder of PDFs");
  const row = (name) => `.section[data-folder="${folder.id}"] .row[data-path="${name}"]`;
  const enter = async (page) => {
    await page.goto(t.home(), { waitUntil: "load" });
    await page.waitForSelector(`.section[data-folder="${folder.id}"]`, { timeout: 20000 });
    await page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id);
    await page.waitForSelector(row("three.pdf"), { timeout: 20000 });
  };
  const readers = (page) => page.frames().filter((frame) => READER.test(frame.url()));
  const drawn = (frame) => frame.waitForFunction(() => document.querySelector(".page canvas")?.width > 0, { timeout: 15000 });
  const open = async (page, name, pages) => {
    await page.click(row(name));
    await page.waitForSelector(`.file-view[data-file="${name}"][data-state="ready"] .pdf-view[data-pages="${pages}"]`, { timeout: 20000 });
    const frame = readers(page).at(-1);
    await drawn(frame);
    return frame;
  };
  const scaled = async (page, label, mode) => {
    await page.click(".pdf-zoom");
    await page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    await page.evaluate((label) => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label)?.click(), label);
    await page.waitForFunction((mode) => (document.querySelector(".pdf-view").dataset.mode ?? "") === mode, { timeout: 5000 }, mode);
  };

  await t.withScrollbars(async (page) => {
    page.on("pageerror", (error) => t.fail(String(error)));
    const size = { width: 1203, height: 1229 };
    await page.setViewport(size);
    await enter(page);
    const bar = await page.evaluate(() => { const node = document.createElement("div"); node.style.cssText = "position:fixed;width:80px;height:80px;overflow:scroll;scrollbar-width:auto"; document.body.append(node); const width = node.offsetWidth - node.clientWidth; node.remove(); return width; });
    t.check(bar > 0, `the system's scrollbars, ${bar}px`);
    const shoot = async (name) => {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      await page.mouse.move(size.width / 2, size.height / 2);
      for (const scheme of ["light", "dark"]) {
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
        await pause(700);
        await page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`) });
      }
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
      await pause(300);
    };

    // The pane's width stepped through the sizes where the page's height is the pane's: `ratio` the page's width over its height.
    const stepped = async (frame, ratio, what) => {
      const now = await look(frame, 10);
      const critical = (now.height - 40) * ratio + 40; // (16 px over the pages, 14 under each and 10 more: its room; 20 at either side)
      const from = Math.round(size.width + critical - now.pane);
      const seen = [];
      for (let by = -8; by <= bar + 8; by += 3) {
        await page.setViewport({ width: from + by, height: size.height });
        await pause(250);
        seen.push({ by, ...await look(frame, 30) });
      }
      t.check(seen.every(still), `${what}: still at ${seen.length} widths through those sizes`, JSON.stringify(seen.filter((said) => !still(said))));
      t.check(seen.every(middle) && seen.every((said) => isBar(said, bar)), `${what}: whole, in the middle of the room left of the scrollbar's`, JSON.stringify(seen.map(({ by, left, right, pane, inner }) => [by, left, right, pane - inner])));
      return { seen, middle: from + Math.round(bar / 2) };
    };

    const one = await open(page, "one.pdf", 1);
    const first = await look(one, 60);
    t.check(still(first), "one page at 适合宽度, 1203 × 1229: still for 60 frames", JSON.stringify(first));
    await shoot("after");
    const { seen, middle: critical } = await stepped(one, 612 / 792, "one page at 适合宽度");
    t.check(seen.some((said) => said.scrolls) && seen.some((said) => !said.scrolls), "the widths go from no scrolling to scrolling", JSON.stringify(seen.map((said) => said.scrolls)));
    await page.setViewport({ width: critical, height: size.height });
    await one.evaluate(() => { document.getElementById("pdf").style.scrollbarGutter = "auto"; });
    await pause(300);
    const loose = await look(one, 60);
    t.check(loose.turns >= 30 && loose.canvases >= 30, "without the scrollbar's room it flickers there", JSON.stringify(loose));
    if (shots) for (let at = 0, last = null; at < 40; at++) { // two frames it goes between
      const width = await one.evaluate(() => document.getElementById("pdf").clientWidth);
      const file = path.join(shots, `before-frame-${width}.png`);
      if (width !== last) await page.screenshot({ path: file });
      last = width;
    }
    await one.evaluate(() => { document.getElementById("pdf").style.scrollbarGutter = ""; });
    await pause(300);
    const held = await look(one, 60);
    t.check(still(held), "with it, still again", JSON.stringify(held));

    // Of a size of its own: the pane changes, the page does not.
    await scaled(page, "100%", "");
    const own = [];
    for (const by of [0, 5, 10, 15]) { await page.setViewport({ width: critical + by, height: size.height }); await pause(250); own.push(await look(one, 20)); }
    t.check(own.every((said) => still(said) && middle(said) && said.page.join() === own[0].page.join()), "at 100%: still, in the middle, its size kept", JSON.stringify(own));
    await scaled(page, "适合宽度", "page-width");

    // The sidebar's edge dragged a pixel at a time.
    await page.setViewport({ width: critical, height: size.height });
    await pause(400);
    const edge = await page.evaluate(() => { const box = document.querySelector(".sb-resizer").getBoundingClientRect(); return { x: box.left + box.width / 2, y: 600 }; });
    await page.mouse.move(edge.x, edge.y);
    await page.mouse.down();
    const dragged = [];
    for (let by = 4; by <= 24; by++) {
      await page.mouse.move(edge.x + by, edge.y);
      if (by % 4 === 0) { await pause(150); dragged.push(await look(one, 20)); }
    }
    await page.mouse.up();
    await pause(300);
    dragged.push(await look(one, 30));
    t.check(new Set(dragged.map((said) => said.pane)).size > 3 && dragged.every((said) => still(said) && middle(said)), "the sidebar's edge dragged: still wherever it stops", JSON.stringify(dragged));

    // On its side at 适合页面 (the pane's width holds it there), and three pages at 适合宽度.
    await page.setViewport({ width: 1000, height: 640 });
    size.width = 1000;
    size.height = 640;
    const side = await open(page, "side.pdf", 1);
    await scaled(page, "适合页面", "page-fit");
    await stepped(side, 792 / 612, "a page on its side at 适合页面");
    await page.setViewport(size);
    const three = await open(page, "three.pdf", 3);
    await pause(300);
    const pages = await look(three, 60);
    t.check(still(pages) && pages.scrolls && middle(pages) && isBar(pages, bar), "three pages at 适合宽度: still, scrolling", JSON.stringify(pages));
    await page.evaluate(() => document.querySelector('.pdf-panels [data-file-fold="outline"]').click());
    await three.waitForFunction(() => document.body.classList.contains("with-side"), { timeout: 5000 });
    await pause(300);
    const beside = await look(three, 60);
    t.check(still(beside) && middle(beside) && isBar(beside, bar), "with the contents beside them", JSON.stringify(beside));

    // Beside a document (a split view), the pane half as wide: through its sizes too.
    await page.setViewport({ width: 1500, height: 900 });
    const left = await open(page, "one.pdf", 1);
    await page.click(row("说明.md"), { button: "right" });
    await page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    await page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "在右侧打开")?.click());
    t.check(await waitFor(t, () => page.evaluate(() => document.querySelectorAll(".report-pane[data-pane]").length === 2), 15000), "a document beside it");
    await pause(800);
    const half = await look(left, 10);
    const tall = Math.round((half.pane - bar / 2 - 40) * 792 / 612 + 40) + 900 - half.height;
    const split = [];
    for (let by = -16; by <= bar * 2 + 16; by += 6) {
      await page.setViewport({ width: 1500 + by - bar, height: tall });
      await pause(300);
      split.push(await look(left, 30));
    }
    t.check(split.every((said) => still(said) && middle(said)) && split.some((said) => said.scrolls) && split.some((said) => !said.scrolls), "in a split view: still at every width", JSON.stringify(split));
  });

  // Scrollbars that take no room, a Mac's: they lie over the pages.
  await t.withBrowser({ ignoreDefaultArgs: ["--hide-scrollbars"], args: ["--enable-features=OverlayScrollbar"] }, async (browser) => {
    const page = await browser.newPage();
    await page.setViewport({ width: 1203, height: 1229 });
    await enter(page);
    const lying = await open(page, "one.pdf", 1);
    await pause(400);
    const over = await look(lying, 60);
    t.check(still(over) && middle(over) && over.pane === over.inner, "scrollbars that lie over the pages: none of the pane kept for one", JSON.stringify(over));
  });
}
