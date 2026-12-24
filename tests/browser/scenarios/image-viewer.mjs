import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { fakeDesktop } from "./file-view.mjs";
import { closeMenus, topbarMore } from "./file-bar.mjs";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";

// The picture view (the media plan's P4; docs/workbench.md "File views", The picture view; src/shared/pan-zoom.mjs), in the real
// browser told it is the desktop app's window (as fileViewShell does, so that its tabs show). imageViewer: a folder of pictures
// (tests/fixtures/media and ones the page's canvas draws), 全部文件 on:
// - a picture wider than the pane opened from its row fills the area under the top bar, fitted (24px around it, never past 1∶1),
//   the top bar's ··· `PNG · W × H · size` at its foot, no tools in the top bar (the user's 2026-12-22), the percentage in the bar at
//   the bottom; 1 shows it 1∶1 (a pixel of it to a pixel of the screen), 0 fitted again;
//   the wheel zooms about the pointer (the pixel under it the same after), a double-click goes fitted ↔ 1∶1 about the point clicked,
//   a drag moves it and never past its edges; the + and − keys (no such buttons), the percentage's menu (适应窗口, 原始大小, 放大, 缩小);
// - the backdrop (one button, a menu of three): the checkerboard first, white and black picked (the stage's colour), kept across a reload (the preference);
// - ←/→ through the level's pictures in its order (a text file passed over), `2 / 5`, ‹ and › greyed at the ends, the same tab
//   and no step of history added;
// - copied: a PNG on the clipboard of the picture's size (an SVG at its own size; a GIF its first frame, said);
// - an SVG naming a picture and a style sheet on the web: drawn, nothing asked of the web;
// - an Agent writing the same picture again at the same size: the new one drawn, the zoom and the place kept; ten writes 200ms
//   apart: never an older one drawn after a newer, the last one drawn at the end; a version cut just after its header (written half,
//   no pixel data yet: Chrome draws a PNG cut inside its data as far as it goes, and says nothing):
//   the last one kept, 新版本读不出来，仍显示上一版 standing on the workbench's toast over the bar, the next whole
//   one drawn and the toast gone; a version of no picture (a page's HTML) the same;
//   at another size: fitted again;
// - full screen (F): the pane's file view over the window, the picture and the bar alone, 退出全屏 at the bar's end, the menu shows over it;
// - what goes wrong: past 8192 × 8192 (its head), a PNG that does not decode (its header whole, no data), a .png of a page, the
//   file deleted while open: each said, the view gone.
// GALLERY_TEST_SHOTS=<folder>: pictures (light and dark, 1280×800, 2x) of the picture fitted, zoomed and moved, the three
// backdrops, the version that did not read, full screen and the troubles.

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const fixture = (relative) => fs.readFile(path.join(MEDIA_DIR, ...relative.split("/")));

// A PNG the page's canvas draws: `width` × `height`, a gradient, a dot and its grid (the pixels a zoom shows), its first pixel `red`.
async function drawn(t, { width, height, red = 40, shade = 0 }) {
  return Buffer.from(await t.page.evaluate(({ width, height, red, shade }) => {
    const canvas = Object.assign(document.createElement("canvas"), { width, height });
    const context = canvas.getContext("2d");
    const fill = context.createLinearGradient(0, 0, width, height);
    fill.addColorStop(0, `rgb(${red}, ${120 + shade}, 200)`);
    fill.addColorStop(1, `rgb(${red}, ${200 - shade}, 120)`);
    context.fillStyle = fill;
    context.fillRect(0, 0, width, height);
    context.fillStyle = "rgba(255, 255, 255, 0.8)";
    for (let x = 0; x < width; x += 100) context.fillRect(x, 0, 2, height);
    for (let y = 0; y < height; y += 100) context.fillRect(0, y, width, 2);
    context.beginPath();
    context.arc(width * 0.6, height * 0.55, Math.min(width, height) / 6, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = `rgb(${red}, 10, 10)`;
    context.fillRect(0, 0, 4, 4);
    return canvas.toDataURL("image/png").split(",")[1];
  }, { width, height, red, shade }), "base64");
}

export async function imageViewer(t, { openHome, waitFor, workbenchPost }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 });
  await t.page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await openHome(t);
  const root = path.join(t.root, "image-viewer");
  const wide = await drawn(t, { width: 2400, height: 1600 });
  await write(path.join(root, "README.md"), "# 图片\n\n放着图片的文件夹。\n");
  await write(path.join(root, "pics", "01-alpha.png"), await fixture("image/alpha.png"));
  await write(path.join(root, "pics", "02-photo.jpg"), await fixture("image/photo.jpg"));
  await write(path.join(root, "pics", "03-wide.png"), wide);
  await write(path.join(root, "pics", "04-anim.gif"), await fixture("image/animated.gif"));
  await write(path.join(root, "pics", "05-outside.svg"), await fixture("image/external-image.svg"));
  await write(path.join(root, "pics", "notes.txt"), "不是图片\n");
  await write(path.join(root, "live", "shot.png"), await drawn(t, { width: 1200, height: 800, red: 10 }));
  await write(path.join(root, "trouble", "bomb.png"), await fixture("image/bomb.png"));
  await write(path.join(root, "trouble", "fake.png"), await fixture("image/not-an-image.png"));
  await write(path.join(root, "trouble", "cut.png"), wide.subarray(0, 40)); // its header whole, no data: it looks a PNG and does not decode
  const folder = { root, id: null };
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  const row = (relative) => `${section} .row[data-path="${relative}"]`;
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  t.check(await waitFor(t, () => has(`${section} .row.folder-doc[data-path="README.md"]`), 15000), "the folder's rows");
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id);
  t.check(await waitFor(t, () => has(row("pics")), 10000), "全部文件: its folders");
  for (const dir of ["pics", "live", "trouble"]) await t.page.click(row(dir));
  t.check(await waitFor(t, () => has(row("pics/03-wide.png")) && has(row("live/shot.png")) && has(row("trouble/cut.png")), 10000), "the levels opened");

  const shoot = async (name) => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    await t.page.mouse.move(1270, 790);
    await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".toast.show")), 8000);
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await t.sleep(400);
      await t.page.screenshot({ path: path.join(shots, `after-${name}-${scheme}.png`), captureBeyondViewport: false });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  };
  const openRow = async (relative) => {
    await t.page.click(row(relative));
    return waitFor(t, () => t.page.evaluate((relative) => decodeURIComponent(location.hash).endsWith(`?file=${relative}`), relative), 8000);
  };
  // The view as the page draws it: the stage's box, the picture's box on the screen, its natural size, its bar's words.
  const state = () => t.page.evaluate(() => {
    const stage = document.querySelector(".report-pane .image-view");
    const img = stage?.querySelector(".image-view-img");
    const body = stage?.closest(".file-view-body")?.getBoundingClientRect();
    const box = stage?.getBoundingClientRect();
    const at = img?.getBoundingClientRect();
    return stage ? {
      file: stage.closest(".file-view")?.dataset.file ?? null,
      box: box && { left: box.left, top: box.top, width: box.width, height: box.height },
      body: body && { width: body.width, height: body.height },
      img: at && img.complete && img.naturalWidth ? { left: at.left, top: at.top, width: at.width, height: at.height, natural: img.naturalWidth, naturalHeight: img.naturalHeight, stamp: img.dataset.stamp, pixelated: img.classList.contains("pixelated") } : null,
      fitted: stage.hasAttribute("data-fitted"),
      backdrop: stage.dataset.backdrop,
      color: getComputedStyle(stage).backgroundColor,
      percent: document.querySelector(".image-bar .image-bar-percent")?.textContent ?? null,
      at: document.querySelector(".image-bar .image-bar-count")?.textContent ?? null,
      // 新版本读不出来: the workbench's toast, standing (components/Toast.tsx standToast); never a line in the top bar or the view
      stale: document.querySelector(".toast.show[data-standing]")?.textContent ?? null,
      staleError: document.querySelector(".toast.show[data-standing]")?.classList.contains("error") ?? null,
      staleHead: Boolean(document.querySelector(".image-view-stale")),
      trouble: document.querySelector(".report-pane .file-trouble")?.dataset.trouble ?? null,
    } : { trouble: document.querySelector(".report-pane .file-trouble")?.dataset.trouble ?? null, file: document.querySelector(".report-pane .file-view")?.dataset.file ?? null };
  });
  const near = (a, b, within = 1.5) => Math.abs(a - b) <= within;
  const ready = (relative) => waitFor(t, async () => { const now = await state(); return now.file === relative && Boolean(now.img); }, 10000);
  // The pixel of the picture under a point of the screen.
  const pixelAt = (view, x, y) => ({ x: ((x - view.img.left) / view.img.width) * view.img.natural, y: ((y - view.img.top) / view.img.height) * view.img.naturalHeight });

  // ---------- a picture larger than the pane: fitted, 1∶1, the wheel, a double-click, a drag ----------
  t.check(await openRow("pics/03-wide.png"), "03-wide.png opened");
  t.check(await ready("pics/03-wide.png"), "…its picture view, the picture drawn");
  // 1∶1 is a pixel of the picture to a pixel of the screen: 1 / devicePixelRatio CSS pixels (2 when GALLERY_TEST_SHOTS).
  const ratio = await t.page.evaluate(() => devicePixelRatio);
  const one = (pixels) => pixels / ratio;
  let view = await state();
  t.check(near(view.box.width, view.body.width, 0.5) && near(view.box.height, view.body.height, 0.5), "the view fills the area under the top bar", JSON.stringify(view));
  const gapX = (view.box.width - view.img.width) / 2;
  const gapY = (view.box.height - view.img.height) / 2;
  t.check(view.fitted && (near(gapX, 24) || near(gapY, 24)) && gapX >= 23.5 && gapY >= 23.5 && view.img.width < 2400, "fitted: 24px left around it the tighter way, smaller than itself", JSON.stringify({ gapX, gapY, img: view.img }));
  const foot = (await topbarMore(t)).foot;
  await closeMenus(t);
  t.check(/^PNG · 2400 × 1600 · \d/.test(foot[0] ?? ""), "the top bar's ···: PNG · 2400 × 1600 · its size at its foot", JSON.stringify(foot));
  t.check(view.percent === `${Math.round((view.img.width / one(2400)) * 100)}%`, "…and the percentage of 1∶1 it is shown at", JSON.stringify(view.percent));
  t.check(view.backdrop === "checker", "the checkerboard behind it first");
  await shoot("fitted");
  const middle = { x: view.box.left + view.box.width / 2, y: view.box.top + view.box.height / 2 };
  await t.page.mouse.click(middle.x, middle.y);
  await t.page.keyboard.press("1");
  await t.sleep(250);
  view = await state();
  t.check(near(view.img.width, one(2400)) && view.percent === "100%" && !view.fitted, "1: 1∶1, a pixel of it to a pixel of the screen (2400 / devicePixelRatio CSS pixels)", JSON.stringify(view.img));
  t.check(!view.img.pixelated, "…not drawn as pixels at 1∶1");
  await t.page.keyboard.press("0");
  await t.sleep(250);
  view = await state();
  t.check(view.fitted && view.img.width < one(2400), "0: fitted again", JSON.stringify(view.img));
  // The wheel about the pointer: the pixel under it is the same pixel after.
  const pointer = { x: middle.x + 180, y: middle.y - 90 };
  await t.page.mouse.move(pointer.x, pointer.y);
  const before = pixelAt(view, pointer.x, pointer.y);
  await t.page.mouse.wheel({ deltaY: -300 });
  await t.sleep(250);
  view = await state();
  const after = pixelAt(view, pointer.x, pointer.y);
  t.check(!view.fitted && near(after.x, before.x, 2) && near(after.y, before.y, 2), "the wheel zooms in about the pointer: the pixel under it the same", JSON.stringify({ before, after }));
  const zoomed = view.img.width;
  await t.page.mouse.wheel({ deltaY: 200 });
  await t.sleep(250);
  view = await state();
  t.check(view.img.width < zoomed, "and out", JSON.stringify({ zoomed, now: view.img.width }));
  // A double-click: to 1∶1 about the point (from wherever the wheel left it: fitted first), and back.
  await t.page.keyboard.press("0");
  await t.sleep(250);
  view = await state();
  const clicked = { x: middle.x - 200, y: middle.y + 100 };
  const under = pixelAt(view, clicked.x, clicked.y);
  await t.page.mouse.click(clicked.x, clicked.y, { count: 2 });
  await t.sleep(300);
  view = await state();
  const kept = pixelAt(view, clicked.x, clicked.y);
  t.check(near(view.img.width, one(2400)) && near(kept.x, under.x, 2) && near(kept.y, under.y, 2), "a double-click: 1∶1 about the point clicked", JSON.stringify({ under, kept, width: view.img.width }));
  // A drag moves it; dragged far, its edge stops at the stage's.
  const moved = { left: view.img.left, top: view.img.top };
  await t.page.mouse.move(middle.x, middle.y);
  await t.page.mouse.down();
  await t.page.mouse.move(middle.x - 40, middle.y + 15, { steps: 6 });
  await t.page.mouse.up();
  await t.sleep(150);
  view = await state();
  t.check(near(view.img.left, moved.left - 40, 1) && near(view.img.top, moved.top + 15, 1), "a drag moves it with the pointer", JSON.stringify({ moved, now: view.img }));
  t.check(await t.page.evaluate(() => getComputedStyle(document.querySelector(".image-view")).cursor === "grab"), "…a hand over a picture that can move");
  await t.page.mouse.move(middle.x, middle.y);
  await t.page.mouse.down();
  await t.page.mouse.move(middle.x + 3000, middle.y + 3000, { steps: 8 });
  await t.page.mouse.up();
  await t.sleep(150);
  view = await state();
  t.check(near(view.img.left, view.box.left, 1) && near(view.img.top, view.box.top, 1), "dragged far: its corner stops at the stage's (never past its edges)", JSON.stringify({ img: view.img, box: view.box }));
  await shoot("moved");
  await t.page.mouse.click(middle.x, middle.y, { count: 2 });
  await t.sleep(300);
  view = await state();
  t.check(view.fitted, "a double-click again: fitted", JSON.stringify(view));
  // + and − (the keys: the bar has no such buttons), the percentage's menu.
  const press = (label) => t.page.evaluate((label) => document.querySelector(`.image-bar button[aria-label="${label}"]`)?.click(), label);
  const tools = await t.page.evaluate(() => ({ top: document.querySelectorAll(".topbar .file-view-tools > *").length, bar: [...document.querySelectorAll(".image-bar > :not(.image-bar-rule)")].map((node) => node.getAttribute("aria-label") ?? node.textContent) }));
  t.check(tools.top === 0 && JSON.stringify(tools.bar) === JSON.stringify(["上一张", "3 / 5", "下一张", "缩放比例", "裁剪", "旋转", "背景", "复制图片"]), "no tools in the top bar; at the bottom ‹ 3 / 5 ›, the percentage, 裁剪, 旋转, 背景, 复制图片", JSON.stringify(tools));
  const fittedWidth = view.img.width;
  await t.page.keyboard.press("+");
  await t.sleep(250);
  view = await state();
  t.check(near(view.img.width, fittedWidth * 1.25, 1.5), "+ zooms in by a quarter", JSON.stringify({ fittedWidth, now: view.img.width }));
  await t.page.keyboard.press("-");
  await t.page.keyboard.press("-");
  await t.sleep(250);
  view = await state();
  t.check(near(view.img.width, fittedWidth / 1.25, 1.5), "− out", JSON.stringify({ fittedWidth, now: view.img.width }));
  await t.page.click(".image-bar .image-bar-percent");
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const zoomItems = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].map((node) => `${node.querySelector(".mi-label")?.textContent}:${node.querySelector(".mi-kbd")?.textContent ?? ""}`));
  t.check(JSON.stringify(zoomItems) === JSON.stringify(["适应窗口:0", "原始大小:1", "放大:+", "缩小:−"]), "the percentage: 适应窗口, 原始大小, 放大, 缩小 with their keys", JSON.stringify(zoomItems));
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "原始大小")?.click());
  await t.sleep(250);
  view = await state();
  t.check(near(view.img.width, one(2400)), "原始大小: 1∶1", JSON.stringify(view.img));
  t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".menu")), 4000), "…the menu closed");
  await t.page.click(".image-bar .image-bar-percent");
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "适应窗口")?.click());
  await t.sleep(250);
  t.check((await state()).fitted, "适应窗口: fitted");
  // Its tools: no border, no background at rest.
  const flat = await t.page.evaluate(() => [...document.querySelectorAll(".image-bar button")].filter((button) => button !== document.activeElement && ( parseFloat(getComputedStyle(button).borderTopWidth) > 0 || getComputedStyle(button).boxShadow !== "none" || (button.getAttribute("aria-pressed") !== "true" && getComputedStyle(button).backgroundColor !== "rgba(0, 0, 0, 0)"))).map((button) => button.getAttribute("aria-label")));
  t.check(flat.length === 0, "the bar's buttons: no border, no background at rest (but the one the focus is on)", JSON.stringify(flat));

  // ---------- the backdrop ----------
  t.check(await openRow("pics/01-alpha.png"), "01-alpha.png (clear corners) opened");
  t.check(await ready("pics/01-alpha.png"), "…drawn");
  view = await state();
  t.check(near(view.img.width, one(96), 0.5) && view.percent === "100%", "a picture smaller than the pane: at its size, never enlarged", JSON.stringify(view.img));
  await shoot("backdrop-checker");
  const backdrops = async () => {
    await press("背景");
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    return t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].map((node) => `${node.querySelector(".mi-label")?.textContent}:${Boolean(node.querySelector(".mi-check"))}`));
  };
  const pick = async (label) => {
    await backdrops();
    await t.page.evaluate((label) => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label)?.click(), label);
    await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".menu")), 4000);
    await t.sleep(150);
    return state();
  };
  view = await pick("白色");
  t.check(view.backdrop === "white" && view.color === "rgb(255, 255, 255)", "白色: a white stage", JSON.stringify(view));
  await shoot("backdrop-white");
  view = await pick("黑色");
  t.check(view.backdrop === "black" && view.color === "rgb(0, 0, 0)", "黑色: a black one", JSON.stringify(view));
  const listed = await backdrops();
  t.check(JSON.stringify(listed) === JSON.stringify(["棋盘格:false", "白色:false", "黑色:true"]), "…the menu's three, the one picked ticked", JSON.stringify(listed));
  await closeMenus(t);
  await shoot("backdrop-black");
  await t.page.reload({ waitUntil: "load" });
  t.check(await ready("pics/01-alpha.png"), "the page loaded again: the picture again");
  t.check((await state()).backdrop === "black", "…on the backdrop picked (the preference kept)");
  t.check(await t.page.evaluate(() => JSON.parse(localStorage.getItem("gallery:preferences") ?? "{}").imageBackdrop === "black"), "…kept as imageBackdrop");
  await pick("棋盘格");
  // A double-click on a picture smaller than the pane: 1∶1 ↔ twice that, drawn as pixels.
  view = await state();
  await t.page.mouse.click(view.box.left + view.box.width / 2, view.box.top + view.box.height / 2, { count: 2 });
  await t.sleep(300);
  view = await state();
  t.check(near(view.img.width, one(192)) && view.img.pixelated && view.percent === "200%", "a small picture double-clicked: twice its size, drawn as pixels", JSON.stringify(view.img));

  // ---------- through the level's pictures ----------
  // The tabs as the workbench keeps them (one tab: the tab row shows none).
  const tabsNow = () => t.page.evaluate(async () => {
    const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
    const state = tabsStore.get();
    return { count: state.tabs.length, slug: state.tabs.find((tab) => tab.id === state.active)?.target.slug ?? null, history: history.length };
  });
  const tabsBefore = await tabsNow();
  t.check((await state()).at === "1 / 5", "1 / 5: the level's five pictures, its text file passed over", (await state()).at);
  const disabled = () => t.page.evaluate(() => [...document.querySelectorAll('.image-bar :is([data-bar="prev"], [data-bar="next"])')].map((node) => node.disabled));
  t.check(JSON.stringify(await disabled()) === JSON.stringify([true, false]), "‹ greyed on the first");
  await t.page.keyboard.press("ArrowLeft");
  await t.sleep(300);
  t.check((await state()).file === "pics/01-alpha.png", "← on the first: nowhere (no going round)");
  await t.page.keyboard.press("ArrowRight");
  t.check(await ready("pics/02-photo.jpg"), "→: the next picture, 02-photo.jpg");
  t.check((await state()).at === "2 / 5", "…2 / 5", (await state()).at);
  t.check(await t.page.evaluate(() => decodeURIComponent(location.hash).endsWith("?file=pics/02-photo.jpg")), "…its address");
  // The focus went with it: the keys go on.
  await t.page.keyboard.press("ArrowRight");
  t.check(await ready("pics/03-wide.png"), "→ again (the keys still the view's): 03-wide.png");
  await press("下一张");
  t.check(await ready("pics/04-anim.gif"), "›: 04-anim.gif");
  await t.page.keyboard.press("ArrowRight");
  t.check(await ready("pics/05-outside.svg"), "→: 05-outside.svg, the last");
  t.check(JSON.stringify(await disabled()) === JSON.stringify([false, true]), "› greyed on the last");
  await t.page.keyboard.press("ArrowRight");
  await t.sleep(300);
  t.check((await state()).file === "pics/05-outside.svg", "→ on the last: nowhere");
  const tabsAfter = await tabsNow();
  t.check(tabsAfter.count === tabsBefore.count && tabsAfter.history === tabsBefore.history && String(tabsAfter.slug).endsWith("/pics/05-outside.svg") && tabsBefore.slug !== tabsAfter.slug, "the same tab, its key the picture's now, no step of history added", JSON.stringify({ tabsBefore, tabsAfter }));

  // ---------- an SVG naming the web ----------
  const outside = [];
  const listen = (request) => { if (/example\.invalid/.test(request.url())) outside.push(request.url()); };
  t.page.on("request", listen);
  await t.page.reload({ waitUntil: "load" });
  t.check(await ready("pics/05-outside.svg"), "05-outside.svg drawn (after a reload, every request seen)");
  view = await state();
  t.check(view.img.natural === 120, "…at its own size", JSON.stringify(view.img));
  await t.sleep(500);
  t.page.off("request", listen);
  t.check(outside.length === 0, "nothing asked of the web (its <image> and its @import)", JSON.stringify(outside));

  // ---------- copying ----------
  await t.page.evaluate(() => {
    window.__copied = null;
    navigator.clipboard.write = async (items) => {
      const item = items[0];
      const blob = await item.getType("image/png");
      const head = [...new Uint8Array(await blob.arrayBuffer()).slice(0, 8)];
      const bitmap = await createImageBitmap(blob);
      window.__copied = { types: [...item.types], head, width: bitmap.width, height: bitmap.height };
    };
  });
  const copied = async () => {
    await t.page.evaluate(() => { window.__copied = null; });
    await press("复制图片");
    await waitFor(t, () => t.page.evaluate(() => window.__copied !== null), 6000);
    await waitFor(t, () => t.page.evaluate(() => /已复制图片/.test(document.querySelector(".toast")?.textContent ?? "")), 4000);
    return t.page.evaluate(() => ({ ...window.__copied, toast: document.querySelector(".toast")?.textContent ?? "" }));
  };
  const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
  let clip = await copied();
  t.check(JSON.stringify(clip.types) === JSON.stringify(["image/png"]) && JSON.stringify(clip.head) === JSON.stringify(PNG) && clip.width === 120 && clip.height === 80, "复制图片 of an SVG: a PNG at its own size", JSON.stringify(clip));
  await t.page.keyboard.press("ArrowLeft");
  t.check(await ready("pics/04-anim.gif"), "← to the GIF");
  clip = await copied();
  t.check(clip.width === 64 && clip.height === 48 && JSON.stringify(clip.head) === JSON.stringify(PNG) && clip.toast.includes("只复制了第一帧"), "…of a GIF: its first frame, said", JSON.stringify(clip));
  await t.page.keyboard.press("ArrowLeft");
  t.check(await ready("pics/03-wide.png"), "← to 03-wide.png");
  clip = await copied();
  t.check(clip.width === 2400 && clip.height === 1600 && !clip.toast.includes("第一帧"), "…of a PNG: the whole of it", JSON.stringify(clip));

  // ---------- full screen ----------
  await t.page.focus(".report-pane .image-view");
  await t.page.keyboard.press("f");
  const fullNow = () => t.page.evaluate(() => ({ full: Boolean(document.fullscreenElement), marked: Boolean(document.querySelector("[data-image-full] .image-view")), box: document.querySelector("[data-image-full] .file-view")?.getBoundingClientRect().toJSON() ?? null, last: document.querySelector(".image-bar > :last-child")?.getAttribute("aria-label") ?? null, parts: [...(document.querySelector("[data-image-full] .file-view")?.querySelectorAll(":scope > *, .file-view-body > *, .image-view-space > *") ?? [])].map((node) => node.className.split(" ")[0]) }));
  t.check(await waitFor(t, async () => (await fullNow()).marked, 5000), "F: the window full screen, the file view over it");
  const full = await fullNow();
  t.check(full.full && full.box && near(full.box.width, 1280, 1) && near(full.box.top, 0, 1) && full.last === "退出全屏" && JSON.stringify(full.parts) === JSON.stringify(["file-view-body", "image-view-space", "image-view", "image-bar-place"]), "…filling it, the picture and the bar alone, 退出全屏 at the bar's end", JSON.stringify(full));
  view = await state();
  t.check(view.fitted && view.box.width > 1200, "…the picture fitted to it", JSON.stringify(view.box));
  await t.page.click(".image-bar .image-bar-percent");
  t.check(await waitFor(t, () => t.page.evaluate(() => { const menu = document.querySelector(".menu"); if (!menu) return false; const at = menu.getBoundingClientRect(); return document.elementFromPoint(at.left + at.width / 2, at.top + 10)?.closest(".menu") === menu; }), 4000), "…a menu shows over it");
  await t.page.keyboard.press("Escape");
  await shoot("full");
  await t.page.focus(".report-pane .image-view");
  await t.page.keyboard.press("ArrowLeft");
  t.check(await ready("pics/02-photo.jpg"), "← in full screen: 02-photo.jpg");
  const stillFull = await fullNow();
  t.check(stillFull.marked && stillFull.full && stillFull.last === "退出全屏", "…still full screen (the next picture's view takes it)", JSON.stringify(stillFull));
  await press("退出全屏");
  t.check(await waitFor(t, async () => !(await fullNow()).marked && !(await fullNow()).full, 5000), "退出全屏: back in the pane");

  // ---------- an Agent writing the picture again ----------
  t.check(await openRow("live/shot.png"), "live/shot.png opened");
  t.check(await ready("live/shot.png"), "…drawn");
  // Every picture the view draws, in order: its first pixel's red (each version's own).
  await t.page.evaluate(() => {
    window.__reds = [];
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const look = () => {
      const img = document.querySelector(".report-pane .image-view-img");
      if (!img || img.dataset.seen === img.dataset.stamp || !img.complete || !img.naturalWidth) return;
      img.dataset.seen = img.dataset.stamp;
      context.clearRect(0, 0, 1, 1);
      context.drawImage(img, 0, 0, 1, 1, 0, 0, 1, 1);
      window.__reds.push(context.getImageData(0, 0, 1, 1).data[0]);
    };
    window.__watch = setInterval(look, 16);
    look();
  });
  const reds = () => t.page.evaluate(() => window.__reds.slice());
  t.check(await waitFor(t, async () => (await reds()).at(-1) === 10, 4000), "the first version seen (its red 10)", JSON.stringify(await reds()));
  // Zoomed to 1∶1 and moved: kept when the same size comes again.
  const centre = await state();
  const stageMiddle = { x: centre.box.left + centre.box.width / 2, y: centre.box.top + centre.box.height / 2 };
  await t.page.mouse.click(stageMiddle.x, stageMiddle.y);
  await t.page.keyboard.press("1");
  await t.page.mouse.move(stageMiddle.x, stageMiddle.y);
  await t.page.mouse.down();
  await t.page.mouse.move(stageMiddle.x - 120, stageMiddle.y - 70, { steps: 5 });
  await t.page.mouse.up();
  await t.sleep(200);
  const placed = await state();
  t.check(near(placed.img.width, one(1200)) && !placed.fitted, "1∶1 (and moved where it can move)", JSON.stringify(placed.img));
  await fs.writeFile(path.join(root, "live", "shot.png"), await drawn(t, { width: 1200, height: 800, red: 30, shade: 30 }));
  t.check(await waitFor(t, async () => (await reds()).at(-1) === 30, 8000), "written again at the same size: the new one drawn, nothing pressed", JSON.stringify(await reds()));
  view = await state();
  t.check(near(view.img.left, placed.img.left, 0.5) && near(view.img.top, placed.img.top, 0.5) && near(view.img.width, placed.img.width, 0.5), "…its zoom and its place kept", JSON.stringify({ placed: placed.img, now: view.img }));
  // Ten writes 200ms apart: never an older one after a newer, the last at the end.
  const versions = [];
  for (let index = 1; index <= 10; index++) versions.push(await drawn(t, { width: 1200, height: 800, red: 40 + index * 10, shade: index * 5 }));
  for (const bytes of versions) {
    await fs.writeFile(path.join(root, "live", "shot.png"), bytes);
    await t.sleep(200);
  }
  t.check(await waitFor(t, async () => (await reds()).at(-1) === 140, 10000), "ten writes 200ms apart: the last drawn at the end", JSON.stringify(await reds()));
  const seen = await reds();
  t.check(seen.every((red, index) => index === 0 || red >= seen[index - 1]), "…never an older one drawn after a newer", JSON.stringify(seen));
  view = await state();
  t.check(near(view.img.left, placed.img.left, 0.5) && near(view.img.top, placed.img.top, 0.5) && near(view.img.width, one(1200), 0.5), "…the zoom and the place kept through them", JSON.stringify(view.img));
  // Written half (its header, the data cut): the last one kept, said; the next whole one drawn.
  const whole = await drawn(t, { width: 1200, height: 800, red: 150 });
  await fs.writeFile(path.join(root, "live", "shot.png"), whole.subarray(0, 40));
  t.check(await waitFor(t, async () => Boolean((await state()).stale), 8000), "a version written half: 新版本读不出来，仍显示上一版", JSON.stringify(await state()));
  view = await state();
  t.check(view.stale.includes("新版本读不出来，仍显示上一版") && view.img && (await reds()).at(-1) === 140 && !view.trouble, "…the last one still drawn, no trouble page", JSON.stringify(view));
  const stood = await t.page.evaluate(async () => {
    const node = document.querySelector(".toast.show[data-standing]");
    // it rises 10 px as it shows (.18 s): measured where it ends
    for (let frames = 0; frames < 60 && node && getComputedStyle(node).transform !== "none"; frames++) await new Promise((resolve) => requestAnimationFrame(resolve));
    const box = node?.getBoundingClientRect();
    return box ? { bottom: Math.round(innerHeight - box.bottom), middle: Math.round(box.left + box.width / 2 - innerWidth / 2) } : null;
  });
  const barTop = await t.page.evaluate(() => Math.round(innerHeight - document.querySelector(".image-bar").getBoundingClientRect().top));
  t.check(view.staleError === true && stood?.bottom === barTop + 8 && Math.abs(stood.middle) <= 2 && !view.staleHead, "…said on the toast in the middle (its red dot), 8px over the bar, nothing in the top bar or the view", JSON.stringify({ view, stood, barTop }));
  await shoot("stale");
  await fs.writeFile(path.join(root, "live", "shot.png"), whole);
  t.check(await waitFor(t, async () => (await reds()).at(-1) === 150 && !(await state()).stale, 8000), "the next whole one: drawn, the line gone", JSON.stringify(await reds()));
  // A version of no picture at all (a page's HTML): the same.
  await fs.writeFile(path.join(root, "live", "shot.png"), await fixture("image/not-an-image.png"));
  t.check(await waitFor(t, async () => Boolean((await state()).stale), 8000), "a version of no picture: the last kept, said", JSON.stringify(await state()));
  t.check(!(await state()).trouble && (await reds()).at(-1) === 150, "…no trouble page");
  // Another size: fitted again.
  await fs.writeFile(path.join(root, "live", "shot.png"), await drawn(t, { width: 900, height: 900, red: 160 }));
  t.check(await waitFor(t, async () => (await reds()).at(-1) === 160, 8000), "another size: drawn", JSON.stringify(await reds()));
  view = await state();
  t.check(view.fitted && !view.stale && view.img.natural === 900, "…fitted again, the line gone", JSON.stringify(view));
  await t.page.evaluate(() => clearInterval(window.__watch));

  // ---------- what goes wrong ----------
  for (const [relative, trouble, said, name] of [["trouble/bomb.png", "large", "50000 × 50000", "large"], ["trouble/cut.png", "broken", "读不出来", "broken"], ["trouble/fake.png", "broken", "读不出来", "fake"]]) {
    t.check(await openRow(relative), `${relative} opened`);
    t.check(await waitFor(t, async () => (await state()).trouble === trouble, 8000), `${relative}: ${trouble}`, JSON.stringify(await state()));
    const words = await t.page.evaluate(() => ({ said: document.querySelector(".file-trouble .file-info-said")?.textContent ?? "", view: Boolean(document.querySelector(".report-pane .image-view")), buttons: [...document.querySelectorAll(".file-trouble .file-info-actions button")].map((node) => node.textContent) }));
    t.check(words.said.includes(said) && !words.view && JSON.stringify(words.buttons) === JSON.stringify(["用默认程序打开", "在文件夹中显示"]), `…said (${said}), the view gone, 用默认程序打开 and 在文件夹中显示`, JSON.stringify(words));
    await shoot(name);
  }
  t.check(await openRow("live/shot.png"), "live/shot.png again");
  t.check(await ready("live/shot.png"), "…drawn");
  await fs.rm(path.join(root, "live", "shot.png"));
  t.check(await waitFor(t, async () => (await state()).trouble === "missing", 8000), "deleted while open: 这个文件已不在原处", JSON.stringify(await state()));
  await shoot("missing");
  // Read while written, a version is replaced before its bytes are sent: entry-file answers 412 (docs/folders.md "Previews"), the view
  // asks its facts again. The browser's word on that answer is the only error here.
  const pinned = t.takeErrors();
  t.check(pinned.every((text) => text.includes("status of 412")), "no error but a version already replaced (412)", JSON.stringify(pinned));
}
