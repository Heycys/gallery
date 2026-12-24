import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { addByCommand } from "./folder-sidebar.mjs";
import { fakeDesktop } from "./file-view.mjs";
import { closeMenus } from "./file-bar.mjs";
import { pickLanguage } from "./menu-tidy.mjs";
import { pictureKind } from "../../../src/shared/picture-bytes.mjs";
import { BAR, barHolds } from "../../../src/shared/picture-edit.mjs";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";
import { pngChunk } from "../../fixtures/media/build.mjs";

// The picture view's bar at the bottom and what it does to the picture (the user's 2026-12-22: 关于图片，顶栏不用塞那么多功能选项，直接在底部居中
// 悬浮有一个圆角矩形的功能bar就好，把前后张切换，缩放比例（不需要显示+-号），裁剪，旋转，背景，复制……放上去; docs/workbench.md "File views" The picture view).
// imageBar, a folder of pictures the page's canvas draws, nothing of it written:
// - the bar in the middle of the pane, 16px off its bottom, 40px high, no border; a small picture in the pane's exact middle, a tall one
//   fitted clear of the bar; each of its buttons as wide as the count of what a pane has room for says (picture-edit.mjs BAR);
// - a pane narrower and narrower: 背景, the count, 旋转, 裁剪 folded in that order as barHolds says, never past the pane's edges; two panes:
//   each picture's bar in its own pane's middle;
// - the picture's menu at the pointer (复制图片, 裁剪, 旋转, 全屏, 背景 ›), by the keyboard in the middle; a press, a double-click, a wheel on the bar: nothing of the picture moves;
// - 旋转: a quarter clockwise at once, the button still under the pointer, the bar 取消 / 另存为副本 / 保存, the file as it was; four times: no change left;
//   the wheel, 复制图片 on the picture turned; another picture and back: as it was;
// - 裁剪: the frame, held to 1:1, dragged and sized, the arrows, Enter, Esc; in full screen Esc leaves the crop first; reduced motion or not.
// imageSaved, the same written:
// - a phone's JPEG (its EXIF turns it): shown upright, turned and saved: its pixels' bytes the same, its direction alone changed; 撤销 on the toast over the bar: byte for byte as it was;
// - a PNG cropped and saved: the pixels of the part, no other; a document with the picture in the other pane shows the new one;
// - a WebP still a WebP; a GIF: 另存为副本 alone, a PNG beside it, gone to; written by another program meanwhile: not drawn over the change,
//   保存 refused and said, the file as that program left it.
// imageCopyBeside (the review of 2026-12-23), two panes, the server slow to write a copy, the reader back in the notes meanwhile: the notes stay
//   where they are with the focus, the picture's pane as its file is, 打开 on the toast opens the copy in the picture's own pane; the same with
//   one pane gone on to the notes. And the notes' two pictures of one name in two folders, both written: each swapped once, nothing after.
// imageOwnSize (the same review): a JPEG whose EXIF says a density and half its size (Chrome gives it as half as large): its own pixels at 1∶1, the
//   part framed is the part copied and saved; a PNG its EXIF turns, turned and cropped as it is shown, its EXIF (upright) and its profile kept.
// GALLERY_TEST_SHOTS=<folder>: pictures of each state (light and dark).

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const fixture = (relative) => fs.readFile(path.join(MEDIA_DIR, ...relative.split("/")));

// A picture the page's canvas draws: `width` × `height`, its four corners each its own colour (red, green, blue, white: clockwise from the
// left top), the rest grey; `part`: a corner's share of each way (2: nothing but the four).
const drawn = async (t, { width, height, type = "image/png", quality = 0.95, grey = 120, part = 4 }) => Buffer.from(await t.page.evaluate(({ width, height, type, quality, grey, part }) => {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const context = canvas.getContext("2d");
  context.fillStyle = `rgb(${grey}, ${grey}, ${grey})`;
  context.fillRect(0, 0, width, height);
  const [w, h] = [Math.round(width / part), Math.round(height / part)];
  for (const [x, y, color] of [[0, 0, "#f00"], [width - w, 0, "#0f0"], [width - w, height - h, "#00f"], [0, height - h, "#fff"]]) { context.fillStyle = color; context.fillRect(x, y, w, h); }
  return canvas.toDataURL(type, quality).split(",")[1];
}, { width, height, type, quality, grey, part }), "base64");
const CORNERS = { "255,0,0": "red", "0,255,0": "green", "0,0,255": "blue", "255,255,255": "white" };

async function setUp(t, { openHome, waitFor, workbenchPost }, name, files) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await openHome(t);
  const root = path.join(t.root, name);
  for (const [relative, data] of Object.entries(await files())) await write(path.join(root, ...relative.split("/")), data);
  const folder = { root, id: null };
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder of pictures");
  await openHome(t);
  await waitFor(t, () => t.page.evaluate((id) => Boolean(document.querySelector(`.section[data-folder="${id}"]`)), folder.id), 15000);
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id);
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  const pane = (at) => (at ? `.report-pane[data-pane="${at}"]` : ".report-pane.focused");
  const helpers = {
    root, id: folder.id,
    has: (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector),
    async open(relative) {
      await t.page.evaluate(async (id, relative) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, relative), folder.id, relative);
      return helpers.ready(relative);
    },
    ready: (relative) => waitFor(t, () => t.page.evaluate((relative) => { const view = [...document.querySelectorAll(".report-pane .file-view")].find((node) => node.dataset.file === relative); const img = view?.querySelector(".image-view-img"); return Boolean(img?.complete && img.naturalWidth); }, relative), 10000),
    // The view as it is drawn (the focused pane's): the stage, the picture, the bar with its parts, what the picture shows at its four corners.
    state: (at) => t.page.evaluate((selector) => {
      const box = (node) => { const r = node?.getBoundingClientRect(); return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } : null; };
      const pane = document.querySelector(selector) ?? document.querySelector(".report-pane");
      const stage = pane.querySelector(".image-view");
      const bar = pane.querySelector(".image-bar");
      const img = pane.querySelector(".image-view-img");
      return {
        stage: box(stage), pic: box(pane.querySelector(".image-view-pic")), bar: box(bar), file: pane.querySelector(".file-view")?.dataset.file ?? null,
        natural: img ? { width: img.naturalWidth, height: img.naturalHeight, stamp: img.dataset.stamp } : null,
        turns: Number(stage?.dataset.turns ?? 0), cropped: stage?.hasAttribute("data-cropped") ?? null, fitted: stage?.hasAttribute("data-fitted") ?? null, scale: Number(stage?.dataset.scale ?? 0),
        mode: bar?.dataset.mode ?? null, parts: bar ? [...bar.children].map((node) => node.dataset.bar ?? node.classList[0]) : [],
        words: bar ? [...bar.querySelectorAll(".dialog-btn")].map((node) => node.textContent) : [],
        frame: pane.querySelector(".image-crop-frame")?.dataset.frame?.split(" ").map(Number) ?? null, frameBox: box(pane.querySelector(".image-crop-frame")),
        full: Boolean(document.querySelector("[data-image-full]")),
        toast: document.querySelector(".toast.show")?.textContent ?? null,
      };
    }, pane(at)),
    // The colour under each corner of the picture as the screen shows it (a screenshot read back: what a reader sees).
    async corners() {
      const now = await helpers.state();
      const shot = await t.page.screenshot({ encoding: "base64", captureBeyondViewport: false });
      const read = await t.page.evaluate(async (shot, pic, stage) => {
        const image = new Image();
        image.src = `data:image/png;base64,${shot}`;
        await image.decode();
        const canvas = Object.assign(document.createElement("canvas"), { width: image.naturalWidth, height: image.naturalHeight });
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        const k = image.naturalWidth / innerWidth;
        const at = (x, y) => [...context.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data.slice(0, 3)].map((value) => (value > 200 ? 255 : value < 60 ? 0 : value)).join(",");
        const [left, top, right, bottom] = [Math.max(pic.left, stage.left) + 6, Math.max(pic.top, stage.top) + 6, Math.min(pic.right, stage.right) - 6, Math.min(pic.bottom, stage.bottom) - 6];
        return [at(left, top), at(right, top), at(right, bottom), at(left, bottom)];
      }, shot, now.pic, now.stage);
      return read.map((value) => CORNERS[value] ?? value).join(" ");
    },
    press: async (part) => { await t.page.click(`${pane()} .image-bar [data-bar="${part}"]`); await t.sleep(220); },
    // The size and the colours of a picture's bytes, decoded by the browser the way it shows them.
    decoded: (bytes, type) => t.page.evaluate(async (data, type, names) => {
      const blob = new Blob([Uint8Array.from(atob(data), (each) => each.charCodeAt(0))], { type });
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      const canvas = Object.assign(document.createElement("canvas"), { width: bitmap.width, height: bitmap.height });
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0);
      const at = (x, y) => { const value = [...context.getImageData(x, y, 1, 1).data.slice(0, 3)].map((each) => (each > 200 ? 255 : each < 60 ? 0 : each)).join(","); return names[value] ?? value; };
      return { width: bitmap.width, height: bitmap.height, corners: [at(2, 2), at(bitmap.width - 3, 2), at(bitmap.width - 3, bitmap.height - 3), at(2, bitmap.height - 3)].join(" ") };
    }, Buffer.from(bytes).toString("base64"), type, CORNERS),
    async shoot(name) {
      if (!shots) return;
      await fs.mkdir(shots, { recursive: true });
      for (const scheme of ["light", "dark"]) {
        await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
        await t.sleep(350);
        await t.page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`), captureBeyondViewport: false });
      }
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    },
  };
  return helpers;
}
const near = (a, b, within = 1) => Math.abs(a - b) <= within;
const middle = (box) => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });

export async function imageBar(t, tools) {
  const { waitFor } = tools;
  const h = await setUp(t, tools, "image-bar", async () => ({
    "01-small.png": await drawn(t, { width: 120, height: 80 }),
    "02-tall.png": await drawn(t, { width: 1200, height: 2000 }),
    "03-wide.png": await drawn(t, { width: 2000, height: 1200 }),
    "04-more.png": await drawn(t, { width: 400, height: 400 }),
  }));
  // ---------- where it stands ----------
  t.check(await h.open("01-small.png"), "a small picture open");
  let now = await h.state();
  const stood = () => near(middle(now.bar).x, middle(now.stage).x) && near(now.stage.bottom - now.bar.bottom, 16) && near(now.bar.height, 40);
  t.check(stood(), "the bar in the pane's middle, 16px off its bottom, 40px high", JSON.stringify(now));
  t.check(JSON.stringify(now.parts) === JSON.stringify(["prev", "image-bar-count", "next", "image-bar-rule", "image-bar-percent", "image-bar-rule", "crop", "turn", "backdrop", "copy"]), "‹ 1 / 4 ›, the scale, 裁剪, 旋转, 背景, 复制图片: no ＋ −", JSON.stringify(now.parts));
  t.check(near(middle(now.pic).x, middle(now.stage).x, 0.6) && near(middle(now.pic).y, middle(now.stage).y, 0.6) && near(now.pic.width, 120), "a small picture at its size in the pane's exact middle", JSON.stringify(now));
  const look = await t.page.evaluate(() => {
    const bar = document.querySelector(".image-bar");
    const style = getComputedStyle(bar);
    const card = document.createElement("div");
    card.className = "menu";
    document.body.append(card);
    const float = getComputedStyle(card).backgroundColor;
    card.remove();
    return {
      border: style.borderTopWidth, ground: style.backgroundColor, float, radius: parseFloat(style.borderTopLeftRadius), shadow: style.boxShadow !== "none",
      buttons: [...bar.querySelectorAll(".icon-btn")].map((node) => node.getBoundingClientRect().width),
      gaps: [...bar.children].slice(1).map((node, at) => { const a = bar.children[at], b = node; const m = (each, side) => parseFloat(getComputedStyle(each)[side]); return b.getBoundingClientRect().left - a.getBoundingClientRect().right - m(a, "marginRight") - m(b, "marginLeft"); }),
      edge: bar.firstElementChild.getBoundingClientRect().left - bar.getBoundingClientRect().left, percent: bar.querySelector(".image-bar-percent").getBoundingClientRect().width,
      count: bar.querySelector(".image-bar-count").getBoundingClientRect().width, letters: bar.querySelector(".image-bar-count").textContent.length, named: [...bar.querySelectorAll("button")].every((node) => node.getAttribute("aria-label")), role: bar.getAttribute("role"),
    };
  });
  t.check(look.border === "0px" && look.radius >= 10 && look.shadow && look.ground === look.float, "a rounded card of the menus' ground and shadow, no border", JSON.stringify(look));
  t.check(look.buttons.every((width) => width === BAR.button) && look.gaps.every((gap) => near(gap, BAR.gap, 0.1)) && near(look.edge, BAR.edge, 0.1) && look.percent <= BAR.percent && look.count <= look.letters * BAR.digit, "its measures no larger than BAR's (what a pane has room for is counted by them)", JSON.stringify(look));
  t.check(look.named && look.role === "toolbar", "a toolbar, each button named", JSON.stringify(look));
  t.check(await h.open("02-tall.png"), "a tall one open");
  now = await h.state();
  t.check(stood() && near(now.pic.top - now.stage.top, 24, 1.5) && near(now.bar.top - now.pic.bottom, 12, 1.5), "fitted: 24px over it, 12px between it and the bar", JSON.stringify(now));
  await h.shoot("tall");

  // ---------- pressing on the bar is not pressing on the picture ----------
  const still = now;
  const point = { x: now.bar.left + 3, y: middle(now.bar).y };
  await t.page.mouse.click(point.x, point.y, { count: 2 });
  await t.page.mouse.move(point.x, point.y);
  await t.page.mouse.wheel({ deltaY: -400 });
  await t.page.mouse.down();
  await t.page.mouse.move(point.x + 60, point.y - 80, { steps: 4 });
  await t.page.mouse.up();
  await t.sleep(250);
  now = await h.state();
  t.check(now.fitted && near(now.pic.left, still.pic.left, 0.1) && near(now.pic.width, still.pic.width, 0.1), "a double-click, the wheel, a drag on the bar: the picture stays", JSON.stringify(now));

  // ---------- its menu ----------
  const menu = () => t.page.evaluate(() => {
    const cards = [...document.querySelectorAll(".menu")];
    const card = cards[0]?.getBoundingClientRect();
    return { cards: cards.length, at: card ? { left: card.left, top: card.top } : null, labels: cards.map((each) => [...each.querySelectorAll(":scope .menu-item")].map((node) => node.querySelector(".mi-label")?.textContent)), active: document.querySelector(".menu .menu-item.active .mi-label")?.textContent ?? null };
  });
  const spot = { x: Math.round(middle(now.pic).x) - 60, y: Math.round(middle(now.pic).y) - 60 };
  await t.page.mouse.click(spot.x, spot.y, { button: "right" });
  t.check(await waitFor(t, async () => (await menu()).cards === 1, 4000), "a right press on the picture: a menu");
  await t.sleep(200);
  let card = await menu();
  t.check(JSON.stringify(card.labels[0]) === JSON.stringify(["复制图片", "裁剪", "旋转", "全屏", "背景"]) && near(card.at.left, spot.x, 2) && near(card.at.top, spot.y, 2), "复制图片, 裁剪, 旋转, 全屏, 背景, at the pointer", JSON.stringify(card));
  const last = await t.page.evaluate(() => { const box = [...document.querySelectorAll(".menu .menu-item")].at(-1).getBoundingClientRect(); return { x: box.left + 30, y: box.top + box.height / 2 }; });
  await t.page.mouse.move(last.x, last.y, { steps: 4 });
  t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".menu-item .mi-label")].filter((node) => ["棋盘格", "白色", "黑色"].includes(node.textContent)).length === 3), 4000), "背景 ›: 棋盘格, 白色, 黑色");
  await h.shoot("menu");
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "黑色").click());
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".image-view").dataset.backdrop === "black" && !document.querySelector(".menu")), 4000), "…黑色 picked: a black stage, the menu gone");
  await t.page.mouse.move(300, 780); // off where the menu comes: its rows follow the pointer
  await t.page.focus(".report-pane .image-view");
  await t.page.keyboard.down("Shift");
  await t.page.keyboard.press("F10");
  await t.page.keyboard.up("Shift");
  if (await waitFor(t, async () => (await menu()).cards === 1, 2000)) {
    card = await menu();
    t.check(await waitFor(t, async () => (card = await menu()).active === "复制图片", 2000), "Shift+F10: the menu on its first row", JSON.stringify(card));
    await closeMenus(t);
  }

  // ---------- turned ----------
  t.check(await h.open("03-wide.png"), "a wide one open");
  const wideFile = path.join(h.root, "03-wide.png");
  const wideBytes = await fs.readFile(wideFile);
  t.check((await h.corners()) === "red green blue white", "as it is in its file", await h.corners());
  const button = await t.page.evaluate(() => { const box = document.querySelector('.image-bar [data-bar="turn"]').getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; });
  await t.page.mouse.move(button.x, button.y);
  const underPointer = () => t.page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[data-bar]")?.dataset.bar ?? null, button);
  const TURNED = ["red green blue white", "white red green blue", "blue white red green", "green blue white red"];
  for (let turn = 1; turn <= 4; turn++) {
    await t.page.mouse.click(button.x, button.y);
    await t.sleep(300);
    now = await h.state();
    const seen = await h.corners();
    t.check(now.turns === turn % 4 && seen === TURNED[turn % 4], `旋转, ${turn}: a quarter clockwise more`, JSON.stringify({ seen, now }));
    t.check((await underPointer()) === "turn", "…the button still under the pointer", JSON.stringify({ under: await underPointer(), bar: now.bar }));
    if (turn < 4) t.check(now.mode === "edited" && JSON.stringify(now.words) === JSON.stringify(["取消", "另存为副本", "保存"]) && near(now.pic.width / now.pic.height, turn % 2 ? 1200 / 2000 : 2000 / 1200, 0.01) && now.fitted, "…fitted as it is now, the bar 取消, 另存为副本, 保存", JSON.stringify(now));
    if (turn === 1) await h.shoot("turned");
  }
  t.check(now.mode === "look" && now.parts.includes("prev"), "four times: nothing changed, the bar as it was", JSON.stringify(now));
  t.check((await fs.readFile(wideFile)).equals(wideBytes), "…the file never written");
  await t.page.mouse.move(20, 780);
  t.check(await waitFor(t, async () => { now = await h.state(); return stood(); }, 3000), "the pointer off the bar: in the middle again", JSON.stringify(now));
  // Turned, then to 取消 by a way that leaves the bar for a moment (a hand's curve): 取消 still where it was, not 保存 slid under
  // the pointer (the acceptance of 0.5.4: the file was written).
  await h.press("turn");
  await t.sleep(300);
  const cancel = await t.page.evaluate(() => {
    const node = [...document.querySelectorAll(".image-bar button")].find((each) => each.textContent.trim() === "取消" || each.getAttribute("aria-label") === "取消");
    const box = node.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  await t.page.mouse.move(cancel.x - 20, cancel.y - 60, { steps: 4 });
  await t.sleep(450);
  await t.page.mouse.move(cancel.x, cancel.y, { steps: 3 });
  await t.page.mouse.click(cancel.x, cancel.y);
  await t.sleep(400);
  now = await h.state();
  t.check(now.mode === "look" && now.turns === 0, "off the bar for half a second and back on 取消: cancelled", JSON.stringify(now));
  t.check((await fs.readFile(wideFile)).equals(wideBytes), "…the file not written");
  await t.page.mouse.move(20, 780);
  t.check(await waitFor(t, async () => { now = await h.state(); return stood(); }, 3000), "…and off it for good: in the middle", JSON.stringify(now));
  // Its own pixels: 1∶1 and the wheel on the picture turned, copied as it is seen.
  await h.press("turn");
  await t.page.mouse.move(middle(now.stage).x + 90, middle(now.stage).y - 60);
  await t.page.focus(".report-pane .image-view");
  await t.page.keyboard.press("1");
  await t.sleep(250);
  now = await h.state();
  t.check(near(now.pic.width, 1200) && near(now.pic.height, 2000), "1: 1∶1 of the picture turned (1200 × 2000)", JSON.stringify(now.pic));
  const under = (view) => ({ x: (middle(view.stage).x + 90 - view.pic.left) / view.pic.width, y: (middle(view.stage).y - 60 - view.pic.top) / view.pic.height });
  const before = under(now);
  await t.page.mouse.wheel({ deltaY: -300 });
  await t.sleep(200);
  now = await h.state();
  t.check(now.pic.width > 1250 && near(under(now).x, before.x, 0.003) && near(under(now).y, before.y, 0.003), "the wheel zooms it about the pointer", JSON.stringify({ before, after: under(now) }));
  await t.page.evaluate(() => {
    navigator.clipboard.write = async (items) => {
      const blob = await items[0].getType("image/png");
      window.__copied = await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(",")[1]); reader.readAsDataURL(blob); });
    };
  });
  const copied = async (run) => {
    await t.page.evaluate(() => { window.__copied = null; });
    await run();
    t.check(await waitFor(t, () => t.page.evaluate(() => window.__copied !== null), 8000), "copied");
    return h.decoded(Buffer.from(await t.page.evaluate(() => window.__copied), "base64"), "image/png");
  };
  await t.page.keyboard.press("0");
  await t.sleep(250);
  const fromMenu = async () => {
    const at = middle((await h.state()).pic);
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.page.waitForSelector(".menu .menu-item", { timeout: 4000 });
    await t.sleep(150);
    await t.page.evaluate(() => document.querySelector(".menu .menu-item").click());
  };
  let clip = await copied(fromMenu);
  t.check(clip.width === 1200 && clip.height === 2000 && clip.corners === TURNED[1], "复制图片 of its menu: the picture as it is seen, whole pixels", JSON.stringify(clip));
  // Another picture and back: nothing kept of it.
  await t.page.focus(".report-pane .image-view");
  await t.page.keyboard.press("ArrowRight");
  t.check(await h.ready("04-more.png"), "→ with the turn not saved: the next picture");
  await t.page.keyboard.press("ArrowLeft");
  t.check(await h.ready("03-wide.png"), "← back");
  now = await h.state();
  t.check(now.turns === 0 && now.mode === "look" && (await h.corners()) === TURNED[0] && (await fs.readFile(wideFile)).equals(wideBytes), "…as its file is, nothing written", JSON.stringify(now));

  // ---------- cropped ----------
  await h.press("crop");
  now = await h.state();
  t.check(now.mode === "crop" && JSON.stringify(now.frame) === JSON.stringify([0, 0, 2000, 1200]) && JSON.stringify(now.words) === JSON.stringify(["取消", "完成"]), "裁剪: a frame over the whole picture, 取消, 完成", JSON.stringify(now));
  t.check(await t.page.evaluate(() => document.activeElement?.classList.contains("image-crop-frame")), "…the focus on it");
  const shape = (label) => t.page.evaluate((label) => [...document.querySelectorAll(".image-bar-shape")].find((node) => node.textContent === label).click(), label);
  const shapes = await t.page.evaluate(() => [...document.querySelectorAll(".image-bar-shape")].map((node) => node.textContent));
  t.check(JSON.stringify(shapes) === JSON.stringify(["自由", "1:1", "4:3", "3:2", "16:9"]), "the image block's shapes", JSON.stringify(shapes));
  await shape("1:1");
  await t.sleep(150);
  now = await h.state();
  t.check(JSON.stringify(now.frame) === JSON.stringify([400, 0, 1200, 1200]), "1:1: a square in the middle", JSON.stringify(now.frame));
  const dragFrom = async (from, by) => { await t.page.mouse.move(from.x, from.y); await t.page.mouse.down(); await t.page.mouse.move(from.x + by.x, from.y + by.y, { steps: 8 }); await t.page.mouse.up(); await t.sleep(120); return h.state(); };
  now = await dragFrom({ x: now.frameBox.right, y: now.frameBox.bottom }, { x: -150, y: -80 });
  t.check(now.frame[0] === 400 && now.frame[1] === 0 && now.frame[2] === now.frame[3] && now.frame[2] < 1100, "its corner dragged: smaller, a square still, the other corner where it was", JSON.stringify(now.frame));
  await h.shoot("crop");
  const side = now.frame[2];
  now = await dragFrom(middle(now.frameBox), { x: -2000, y: 30 });
  t.check(now.frame[0] === 0 && now.frame[1] > 0 && now.frame[2] === side, "dragged far to the left: at the picture's edge, its size kept", JSON.stringify(now.frame));
  const [x, y] = now.frame;
  await t.page.keyboard.press("ArrowRight");
  await t.page.keyboard.press("ArrowDown");
  now = await h.state();
  t.check(now.frame[0] > x && now.frame[1] > y && now.frame[2] === side && now.file === "03-wide.png", "the arrows move it (no other picture)", JSON.stringify(now.frame));
  await t.page.mouse.wheel({ deltaY: -300 });
  await t.sleep(150);
  t.check((await h.state()).pic.width === now.pic.width, "the wheel: nothing while cropping");
  const kept = now.frame;
  await t.page.keyboard.press("Enter");
  await t.sleep(250);
  now = await h.state();
  t.check(now.mode === "edited" && now.cropped && near(now.pic.width, now.pic.height, 0.5) && now.fitted, "Enter: the part alone, fitted", JSON.stringify(now));
  await h.shoot("cropped");
  clip = await copied(fromMenu);
  t.check(clip.width === kept[2] && clip.height === kept[3], "…copied: the part, whole pixels", JSON.stringify({ clip, kept }));
  // Turned, cropped again: the frame where the part is in the picture turned.
  await h.press("turn");
  await h.press("crop");
  now = await h.state();
  t.check(now.frame[2] === kept[2] && now.frame[0] === 1200 - kept[1] - kept[3] && now.frame[1] === kept[0], "turned and 裁剪 again: the whole picture turned, the frame on the same part", JSON.stringify({ now: now.frame, kept }));
  await t.page.keyboard.press("Escape");
  await t.sleep(200);
  now = await h.state();
  t.check(now.mode === "edited" && now.cropped && now.turns === 1, "Esc: out of the crop, the change before it kept", JSON.stringify(now));
  await h.press("cancel");
  now = await h.state();
  t.check(now.mode === "look" && !now.cropped && now.turns === 0 && (await fs.readFile(wideFile)).equals(wideBytes), "取消: the picture as its file is", JSON.stringify(now));
  t.check(await t.page.evaluate(() => document.activeElement?.classList.contains("image-view")), "…the focus on the picture");
  // Full screen: Esc leaves the crop, the next one full screen.
  await t.page.keyboard.press("f");
  t.check(await waitFor(t, async () => (await h.state()).full, 4000), "F: full screen");
  await t.sleep(400);
  await h.press("crop");
  await t.page.keyboard.press("Escape");
  await t.sleep(200);
  now = await h.state();
  t.check(now.full && now.mode === "look", "Esc while cropping: the crop left, full screen still", JSON.stringify(now));
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await h.state()).full, 4000), "Esc again: out of full screen");
  // A tiny picture: larger while it is cropped, whole pixels.
  t.check(await h.open("01-small.png"), "the small one again");
  await h.press("crop");
  now = await h.state();
  t.check(near(now.pic.width, 240) && near(middle(now.pic).x, middle(now.stage).x, 0.6), "a small picture is cropped at twice its size, in the middle", JSON.stringify(now.pic));
  await t.page.keyboard.press("Escape");
  await t.sleep(150);

  // ---------- narrower panes ----------
  const through = { at: 1, of: 4 };
  const order = [];
  for (let width = 420; width >= 190; width -= 10) {
    await t.page.setViewport({ width, height: 640, deviceScaleFactor: 1 });
    // The sidebar slides shut at the first of these: measured once the pane stands still.
    let before = null;
    await waitFor(t, async () => {
      await t.sleep(110);
      now = await h.state();
      const still = before === now.stage.left && now.stage.right <= width;
      before = now.stage.left;
      return still;
    }, 4000);
    const says = barHolds(now.stage.width, { through });
    const has = { backdrop: now.parts.includes("backdrop"), count: now.parts.includes("image-bar-count"), turn: now.parts.includes("turn"), crop: now.parts.includes("crop") };
    for (const [name, there] of Object.entries(has)) if (!there && !order.includes(name)) order.push(name);
    const fits = now.bar.left >= now.stage.left && now.bar.right <= now.stage.right;
    if (JSON.stringify(says) !== JSON.stringify(has) || !fits || !["prev", "next", "image-bar-percent", "copy"].every((part) => now.parts.includes(part))) {
      t.check(false, `${width} wide: what barHolds says, inside the pane, ‹ ›, the scale and 复制图片 there`, JSON.stringify({ now, says, has }));
      break;
    }
  }
  t.check(JSON.stringify(order) === JSON.stringify(["backdrop", "count", "turn", "crop"]), "narrower and narrower: 背景, the count, 旋转, 裁剪 folded in that order, always inside the pane", JSON.stringify(order));
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await t.sleep(300);

  // ---------- two panes ----------
  t.check(await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/splitNav.ts")).openToSide({ kind: "file", slug }), `~${h.id}/03-wide.png`), "another picture beside it");
  t.check(await h.ready("03-wide.png") && await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".report-pane .image-bar").length === 2), 6000), "two pictures, two bars");
  await t.sleep(400);
  for (const at of ["a", "b"]) {
    now = await h.state(at);
    t.check(stood() && now.bar.left >= now.stage.left && now.bar.right <= now.stage.right, `pane ${at}: its bar in its own middle`, JSON.stringify(now));
  }
  await h.shoot("split");
  await t.page.evaluate(async () => (await import("/src/workbench/app/state/splitNav.ts")).unsplit());
  await t.sleep(300);

  // ---------- English ----------
  await pickLanguage(t, "English");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.documentElement.lang === "en"), 8000), "English");
  t.check(await h.open("03-wide.png"), "a picture in English");
  const english = await t.page.evaluate(() => [...document.querySelectorAll(".image-bar button")].map((node) => node.getAttribute("aria-label")));
  t.check(JSON.stringify(english) === JSON.stringify(["Previous", "Next", "Zoom", "Crop", "Rotate", "Background", "Copy image"]), "its buttons' names", JSON.stringify(english));
  await h.press("turn");
  t.check(JSON.stringify((await h.state()).words) === JSON.stringify(["Cancel", "Save a copy", "Save"]), "Cancel, Save a copy, Save", JSON.stringify(await h.state()));
  await h.press("cancel");
  t.check(t.takeErrors().length === 0, "no errors on the page");
}

export async function imageSaved(t, tools) {
  const { waitFor } = tools;
  const h = await setUp(t, tools, "image-saved", async () => ({
    "README.md": "# 图片\n\n![块](02-blocks.png)\n",
    "01-phone.jpg": await fixture("image/photo-rotated.jpg"),
    "02-blocks.png": await drawn(t, { width: 400, height: 240 }),
    "03-web.webp": await drawn(t, { width: 320, height: 200, type: "image/webp" }),
    "04-anim.gif": await fixture("image/animated.gif"),
    "05-agent.png": await drawn(t, { width: 600, height: 400 }),
  }));
  const file = (name) => path.join(h.root, name);
  const toast = (words) => waitFor(t, async () => (await h.state()).toast?.includes(words), 10000);

  // ---------- a phone's photo turned: its direction alone ----------
  t.check(await h.open("01-phone.jpg"), "a phone's photo open");
  let now = await h.state();
  t.check(now.natural.width === 120 && now.natural.height === 160 && near(now.pic.height / now.pic.width, 160 / 120, 0.02), "shown upright (its EXIF turns 160 × 120)", JSON.stringify(now));
  const phone = await fs.readFile(file("01-phone.jpg"));
  const directionOf = (bytes) => pictureKind(new Uint8Array(bytes)).orientation;
  t.check(directionOf(phone) === 6, "its direction 6", String(directionOf(phone)));
  await h.press("turn");
  const seen = await h.state();
  t.check(near(seen.pic.width / seen.pic.height, 160 / 120, 0.02), "旋转: lying");
  await h.press("save");
  t.check(await toast("已保存"), "保存: 已保存", JSON.stringify(await h.state()));
  now = await h.state();
  const turned = await fs.readFile(file("01-phone.jpg"));
  t.check(directionOf(turned) === 3 && turned.length === phone.length && turned.filter((byte, at) => byte !== phone[at]).length <= 2, "its direction 3, every other byte as it was (no pixel encoded again)", JSON.stringify({ direction: directionOf(turned), length: [phone.length, turned.length] }));
  t.check(now.mode === "look" && now.turns === 0 && now.natural.width === 160 && now.natural.height === 120 && near(now.pic.width, seen.pic.width, 0.6) && near(now.pic.left, seen.pic.left, 0.6), "the view: the file's own picture now, in the same place", JSON.stringify({ now, seen }));
  const said = await t.page.evaluate(() => { const box = document.querySelector(".toast.show").getBoundingClientRect(); const bar = document.querySelector(".image-bar").getBoundingClientRect(); return { toast: box.bottom, bar: bar.top, button: document.querySelector(".toast.show button")?.textContent ?? null }; });
  t.check(said.button === "撤销" && said.toast <= said.bar - 7, "…with 撤销, the toast over the bar", JSON.stringify(said));
  await h.shoot("saved");
  await t.page.evaluate(() => document.querySelector(".toast.show button").click());
  t.check(await toast("已撤销"), "撤销: 已撤销", JSON.stringify(await h.state()));
  t.check((await fs.readFile(file("01-phone.jpg"))).equals(phone), "…the file byte for byte as it was");
  t.check(await waitFor(t, async () => (await h.state()).natural.width === 120, 8000), "…and shown so", JSON.stringify(await h.state()));

  // ---------- a PNG cropped, a document with it beside ----------
  await t.page.click(`.section[data-folder="${h.id}"] .row[data-path="README.md"]`);
  const inDocument = () => t.page.evaluate(() => {
    for (const frame of document.querySelectorAll("iframe.report-frame:not([data-pending])")) {
      const img = [...(frame.contentDocument?.querySelectorAll("img") ?? [])].find((node) => decodeURIComponent(node.src).includes("02-blocks.png"));
      if (img?.complete && img.naturalWidth) return `${img.naturalWidth} × ${img.naturalHeight}`;
    }
    return null;
  });
  t.check(await waitFor(t, async () => (await inDocument()) === "400 × 240", 20000), "a document that shows 02-blocks.png", String(await inDocument()));
  await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/splitNav.ts")).openToSide({ kind: "file", slug }), `~${h.id}/02-blocks.png`);
  t.check(await h.ready("02-blocks.png") && await waitFor(t, async () => (await h.state()).file === "02-blocks.png", 5000), "…the picture itself beside it");
  await t.sleep(400);
  await h.press("crop");
  now = await h.state();
  // The left top quarter: the frame's corner dragged to the picture's middle.
  const k = now.frameBox.width / 400;
  await t.page.mouse.move(now.frameBox.right, now.frameBox.bottom);
  await t.page.mouse.down();
  await t.page.mouse.move(now.frameBox.left + 200 * k, now.frameBox.top + 120 * k, { steps: 6 });
  await t.page.mouse.up();
  now = await h.state();
  t.check(JSON.stringify(now.frame) === JSON.stringify([0, 0, 200, 120]), "a frame on its left top quarter", JSON.stringify(now.frame));
  await h.press("done");
  await h.press("save");
  t.check(await toast("已保存"), "saved", JSON.stringify(await h.state()));
  const cropped = await fs.readFile(file("02-blocks.png"));
  const part = await h.decoded(cropped, "image/png");
  t.check(pictureKind(new Uint8Array(cropped)).format === "png" && part.width === 200 && part.height === 120 && part.corners === "red 120,120,120 120,120,120 120,120,120", "the file: that quarter, 200 × 120, its red corner in place", JSON.stringify(part));
  t.check(await waitFor(t, async () => (await inDocument()) === "200 × 120", 10000), "…and the document beside it shows it", JSON.stringify(await t.page.evaluate(() => [...document.querySelectorAll("iframe.report-frame")].map((frame) => ({ heard: frame.contentWindow?.__galleryAssets ?? null, src: [...(frame.contentDocument?.querySelectorAll("img") ?? [])].map((node) => node.getAttribute("src")) })))));
  await t.page.evaluate(async () => (await import("/src/workbench/app/state/splitNav.ts")).unsplit());
  await t.sleep(300);

  // ---------- a WebP ----------
  t.check(await h.open("03-web.webp"), "a WebP open");
  await h.press("turn");
  await h.press("save");
  t.check(await toast("已保存"), "turned and saved", JSON.stringify(await h.state()));
  const web = await fs.readFile(file("03-web.webp"));
  const shown = await h.decoded(web, "image/webp");
  t.check(pictureKind(new Uint8Array(web)).format === "webp" && shown.width === 200 && shown.height === 320 && shown.corners === "white red green blue", "a WebP still, a quarter clockwise", JSON.stringify(shown));

  // ---------- a GIF: a copy alone ----------
  t.check(await h.open("04-anim.gif"), "a GIF open");
  const gif = await fs.readFile(file("04-anim.gif"));
  await h.press("turn");
  t.check(JSON.stringify((await h.state()).words) === JSON.stringify(["取消", "另存为副本"]), "turned: 取消, 另存为副本 alone", JSON.stringify(await h.state()));
  await h.press("save-copy");
  t.check(await h.ready("04-anim 副本.png"), "另存为副本: gone to 04-anim 副本.png", JSON.stringify(await h.state()));
  t.check((await fs.readFile(file("04-anim.gif"))).equals(gif), "…the GIF as it was");
  const copy = await h.decoded(await fs.readFile(file("04-anim 副本.png")), "image/png");
  t.check(copy.width === 48 && copy.height === 64, "…its first frame turned, a PNG", JSON.stringify(copy));
  now = await h.state();
  t.check(now.mode === "look" && now.toast?.includes("04-anim 副本.png"), "…said, nothing left to save", JSON.stringify(now));

  // ---------- written by another program meanwhile ----------
  t.check(await h.open("05-agent.png"), "a picture an Agent writes");
  await h.press("turn");
  const theirs = await drawn(t, { width: 500, height: 500, grey: 60 });
  await fs.writeFile(file("05-agent.png"), theirs);
  await t.sleep(1500);
  now = await h.state();
  t.check(now.mode === "edited" && now.natural.width === 600, "written while the turn is not saved: the picture turned stays", JSON.stringify(now));
  await h.press("save");
  t.check(await toast("这张图刚被别的程序改过，没有保存"), "保存: refused, said", JSON.stringify(await h.state()));
  t.check((await fs.readFile(file("05-agent.png"))).equals(theirs), "…the file as that program left it");
  await h.press("cancel");
  t.check(await waitFor(t, async () => { now = await h.state(); return now.natural?.width === 500 && now.mode === "look"; }, 8000), "取消: the new one drawn", JSON.stringify(now));
  t.takeErrors(); // a request refused with 409 is the browser's own line in the console
}

// The bytes of an EXIF (a TIFF, big-endian): a camera, a time, the way it is turned, 144 dots an inch and a size half its own (what an editor
// that says "twice as fine" writes: Chrome then gives the picture as half as large).
function exif({ orientation = 1, width, height }) {
  const u16 = (value) => { const b = Buffer.alloc(2); b.writeUInt16BE(value); return b; };
  const u32 = (value) => { const b = Buffer.alloc(4); b.writeUInt32BE(value); return b; };
  const [make, time] = [Buffer.from("TESTCAMERA\0\0", "latin1"), Buffer.from("2026:12:01 10:20:30\0", "latin1")];
  const count = 7;
  const makeAt = 8 + 2 + count * 12 + 4;
  const timeAt = makeAt + make.length;
  const densityAt = timeAt + time.length;
  const innerAt = densityAt + 8;
  const entry = (tag, type, n, value) => Buffer.concat([u16(tag), u16(type), u32(n), type === 3 ? Buffer.concat([u16(value), u16(0)]) : u32(value)]);
  return Buffer.concat([
    Buffer.from("MM\0*", "latin1"), u32(8), u16(count),
    entry(0x010f, 2, 11, makeAt), entry(0x0112, 3, 1, orientation), entry(0x011a, 5, 1, densityAt), entry(0x011b, 5, 1, densityAt), entry(0x0128, 3, 1, 2), entry(0x0132, 2, 20, timeAt), entry(0x8769, 4, 1, innerAt),
    u32(0), make, time, u32(144), u32(1),
    u16(2), entry(0xa002, 4, 1, width / 2), entry(0xa003, 4, 1, height / 2), u32(0),
  ]);
}
const inJpeg = (jpeg, tiff) => {
  const at = jpeg[3] === 0xe0 ? 4 + jpeg.readUInt16BE(4) : 2;
  const length = tiff.length + 8;
  return Buffer.concat([jpeg.subarray(0, at), Buffer.from([0xff, 0xe1, length >> 8, length & 255]), Buffer.from("Exif\0\0", "latin1"), tiff, jpeg.subarray(at)]);
};
const PROFILE = pngChunk("iCCP", Buffer.concat([Buffer.from("a profile\0\0", "latin1"), zlib.deflateSync(Buffer.alloc(300, 5))]));
const inPng = (png, tiff) => Buffer.concat([png.subarray(0, 33), PROFILE, pngChunk("eXIf", tiff), png.subarray(33)]);
// The kinds of a PNG's chunks, each once, in their order.
const chunksOf = (png) => {
  const found = [];
  for (let at = 8; at + 8 <= png.length; at += 12 + png.readUInt32BE(at)) { const id = png.toString("latin1", at + 4, at + 8); if (found.at(-1) !== id) found.push(id); }
  return found.join(" ");
};

export async function imageCopyBeside(t, tools) {
  const { waitFor } = tools;
  const h = await setUp(t, tools, "image-beside", async () => ({
    "notes.md": "# 笔记\n\n一段字\n\n![light](light/flow.png)\n\n![dark](dark/flow.png)\n",
    "light/flow.png": await drawn(t, { width: 60, height: 40, grey: 200 }),
    "dark/flow.png": await drawn(t, { width: 60, height: 40, grey: 40 }),
    "copy-me.png": await drawn(t, { width: 400, height: 240 }),
  }));
  const notes = async () => t.page.click(`.section[data-folder="${h.id}"] .row[data-path="notes.md"]`);
  // What each pane shows: the focus pane's id and target, the other's, whether the notes' frame has the keys.
  const panes = () => t.page.evaluate(async () => {
    const { navStore } = await import("/src/workbench/app/state/navigation.ts");
    const { splitStore } = await import("/src/workbench/app/state/split.ts");
    const { workspaceStore } = await import("/src/workbench/app/workspace/store.ts");
    const { focus, other } = splitStore.get();
    const named = (target) => (target?.kind === "document" ? workspaceStore.get().reports[target.slug]?.path ?? target.slug : target?.slug.slice(target.slug.indexOf("/") + 1) ?? null);
    return { focus, shows: named(navStore.get().current), kind: navStore.get().current?.kind ?? null, other: other && { pane: other.pane, shows: named(other.target) }, keys: document.activeElement?.localName ?? null, toast: document.querySelector(".toast.show")?.textContent ?? null };
  });
  const frame = () => t.page.evaluate(() => {
    for (const each of document.querySelectorAll("iframe.report-frame:not([data-pending])")) {
      const pictures = [...(each.contentDocument?.querySelectorAll("main img") ?? [])];
      if (pictures.length >= 2 && pictures.every((node) => node.complete && node.naturalWidth)) {
        const box = each.getBoundingClientRect();
        return { left: box.left, top: box.top, width: box.width, swapped: Number(each.contentDocument.documentElement.getAttribute("data-ge-files-swapped") ?? 0), sizes: pictures.map((node) => `${node.naturalWidth} × ${node.naturalHeight}`), stamps: pictures.map((node) => /[?&]v=([0-9a-f]*)/.exec(node.getAttribute("src"))?.[1] ?? null) };
      }
    }
    return null;
  });
  // The server's answer to a write held back (a large picture's takes seconds) until `letGo`.
  await t.page.evaluate(() => {
    const real = window.fetch;
    window.__held = 0;
    window.fetch = async (input, init) => {
      if (String(input?.url ?? input).includes("/__gallery/folder/picture")) { window.__held += 1; await new Promise((go) => { window.__letGo = go; }); }
      return real(input, init);
    };
  });
  const held = async (count) => t.check(await waitFor(t, () => t.page.evaluate((count) => window.__held === count, count), 10000), "the copy on its way, not answered yet");
  const letGo = () => t.page.evaluate(() => window.__letGo());

  await notes();
  t.check(await waitFor(t, async () => Boolean(await frame()), 20000), "the notes open, their two pictures shown");
  await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/splitNav.ts")).openToSide({ kind: "file", slug }), `~${h.id}/copy-me.png`);
  t.check(await h.ready("copy-me.png"), "the picture beside them");
  await t.sleep(400);
  const beside = (await panes()).focus;
  await h.press("turn");
  await h.press("save-copy");
  await held(1);
  const at = await frame();
  await t.page.mouse.click(at.left + at.width / 2, at.top + 60);
  t.check(await waitFor(t, async () => (await panes()).focus !== beside, 5000), "a press in the notes: they have the focus", JSON.stringify(await panes()));
  await letGo();
  t.check(await waitFor(t, async () => (await panes()).toast?.includes("已另存为「copy-me 副本.png」"), 10000), "said once it is written", JSON.stringify(await panes()));
  await t.sleep(500);
  let now = await panes();
  t.check(now.kind === "document" && now.focus !== beside && now.other?.pane === beside && now.other.shows === "copy-me.png" && now.keys === "iframe", "the notes where they were, the focus still in them; the picture still beside", JSON.stringify(now));
  let view = await h.state(beside);
  t.check(view.file === "copy-me.png" && view.mode === "look" && view.turns === 0, "…as its file is: nothing left to save", JSON.stringify(view));
  const copy = await h.decoded(await fs.readFile(path.join(h.root, "copy-me 副本.png")), "image/png");
  t.check(copy.width === 240 && copy.height === 400 && copy.corners === "white red green blue", "the copy: turned", JSON.stringify(copy));
  await h.shoot("copy-beside");
  t.check(await t.page.evaluate(() => document.querySelector(".toast.show button")?.textContent) === "打开", "打开 on the toast", JSON.stringify(now));
  await t.page.evaluate(() => document.querySelector(".toast.show button").click());
  t.check(await h.ready("copy-me 副本.png"), "打开: the copy shown", JSON.stringify(await panes()));
  now = await panes();
  t.check(now.focus === beside && now.shows === "copy-me 副本.png" && Boolean(now.other) && Boolean(await frame()), "…in the picture's own pane, the notes beside it still", JSON.stringify(now));

  // ---------- one pane, gone on to the notes meanwhile ----------
  await t.page.evaluate(async () => (await import("/src/workbench/app/state/splitNav.ts")).unsplit());
  await t.sleep(400);
  t.check(await h.open("copy-me.png"), "the picture alone");
  await h.press("turn");
  await h.press("save-copy");
  await held(2);
  await notes();
  t.check(await waitFor(t, async () => (await panes()).kind === "document" && Boolean(await frame()), 15000), "the notes opened in its place");
  await letGo();
  t.check(await waitFor(t, async () => (await panes()).toast?.includes("已另存为「copy-me 副本 2.png」"), 10000), "said", JSON.stringify(await panes()));
  await t.sleep(500);
  now = await panes();
  t.check(now.kind === "document" && now.toast?.includes("打开"), "the notes stay, 打开 on the toast", JSON.stringify(now));

  // ---------- the notes' two pictures of one name, written one after the other ----------
  await fs.writeFile(path.join(h.root, "light", "flow.png"), await drawn(t, { width: 90, height: 40, grey: 210 }));
  t.check(await waitFor(t, async () => (await frame())?.sizes.join(", ") === "90 × 40, 60 × 40", 10000), "light/flow.png written: that one alone shows the new picture", JSON.stringify(await frame()));
  await fs.writeFile(path.join(h.root, "dark", "flow.png"), await drawn(t, { width: 60, height: 90, grey: 30 }));
  t.check(await waitFor(t, async () => (await frame())?.sizes.join(", ") === "90 × 40, 60 × 90", 10000), "dark/flow.png written: each its own", JSON.stringify(await frame()));
  const settled = await frame();
  await t.sleep(2500);
  const later = await frame();
  t.check(later.swapped === settled.swapped && later.swapped <= 4 && later.stamps[0] !== later.stamps[1] && JSON.stringify(later.stamps) === JSON.stringify(settled.stamps), "…and nothing swapped after that", JSON.stringify({ settled, later }));
  t.check(t.takeErrors().length === 0, "no errors on the page");
}

export async function imageOwnSize(t, tools) {
  const { waitFor } = tools;
  const stored = { width: 400, height: 240 };
  const h = await setUp(t, tools, "image-own-size", async () => ({
    "01-density.jpg": inJpeg(await drawn(t, { width: 800, height: 480, type: "image/jpeg", part: 2 }), exif({ width: 800, height: 480 })),
    "02-turned.png": inPng(await drawn(t, stored), exif({ orientation: 6, ...stored })),
    "03-cropped.png": inPng(await drawn(t, { ...stored, part: 2 }), exif({ orientation: 6, ...stored })),
  }));
  const file = (name) => path.join(h.root, name);
  const saved = () => waitFor(t, async () => (await h.state()).toast?.includes("已保存"), 10000);
  // The frame's right bottom corner dragged to the picture's middle: its left top quarter.
  const quarter = async () => {
    await h.press("crop");
    const { frameBox: box } = await h.state();
    await t.page.mouse.move(box.right, box.bottom);
    await t.page.mouse.down();
    await t.page.mouse.move((box.left + box.right) / 2, (box.top + box.bottom) / 2, { steps: 6 });
    await t.page.mouse.up();
    await t.sleep(120);
    const { frame } = await h.state();
    await h.press("done");
    return JSON.stringify(frame);
  };

  // ---------- a JPEG that says it is twice as fine ----------
  t.check(await h.open("01-density.jpg"), "a JPEG of 800 × 480 whose EXIF says 144 dots an inch and 400 × 240");
  let now = await h.state();
  t.check(now.natural.width === 400 && now.natural.height === 240, "Chrome gives it as half as large (what this is about)", JSON.stringify(now.natural));
  await t.page.focus(".report-pane .image-view");
  await t.page.keyboard.press("1");
  await t.sleep(250);
  now = await h.state();
  t.check(near(now.pic.width, 800) && near(now.pic.height, 480), "1: its own pixels, 800 × 480", JSON.stringify(now.pic));
  await t.page.keyboard.press("0");
  let frame = await quarter();
  t.check(frame === "[0,0,400,240]", "a frame on its left top quarter, counted in its own pixels", frame);
  t.check((await h.corners()) === "red red red red", "…shown: the red part", await h.corners());
  await t.page.evaluate(() => {
    navigator.clipboard.write = async (items) => {
      const blob = await items[0].getType("image/png");
      window.__copied = await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(",")[1]); reader.readAsDataURL(blob); });
    };
  });
  const spot = middle((await h.state()).pic);
  await t.page.mouse.click(spot.x, spot.y, { button: "right" });
  await t.page.waitForSelector(".menu .menu-item", { timeout: 4000 });
  await t.sleep(150);
  await t.page.evaluate(() => document.querySelector(".menu .menu-item").click());
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(window.__copied)), 8000), "复制图片");
  const clip = await h.decoded(Buffer.from(await t.page.evaluate(() => window.__copied), "base64"), "image/png");
  t.check(clip.width === 400 && clip.height === 240 && clip.corners === "red red red red", "…that part", JSON.stringify(clip));
  await h.press("save");
  t.check(await saved(), "saved", JSON.stringify(await h.state()));
  const jpeg = await fs.readFile(file("01-density.jpg"));
  const part = await h.decoded(jpeg, "image/jpeg");
  t.check(part.width === 400 && part.height === 240 && part.corners === "red red red red" && jpeg.includes("TESTCAMERA"), "the file: the part framed, 400 × 240, its EXIF kept", JSON.stringify(part));
  now = await h.state();
  t.check(now.mode === "look" && now.natural.width === 400 && now.natural.height === 240, "…and shown", JSON.stringify(now));

  // ---------- a PNG its EXIF turns ----------
  t.check(await h.open("02-turned.png"), "a PNG its EXIF turns");
  now = await h.state();
  t.check(near(now.pic.width / now.pic.height, 240 / 400, 0.01) && (await h.corners()) === "white red green blue", "shown upright", JSON.stringify(now));
  await h.press("turn");
  t.check((await h.corners()) === "blue white red green", "旋转: a quarter more", await h.corners());
  await h.press("save");
  t.check(await saved(), "saved", JSON.stringify(await h.state()));
  const png = await fs.readFile(file("02-turned.png"));
  const turned = await h.decoded(png, "image/png");
  t.check(turned.width === 400 && turned.height === 240 && turned.corners === "blue white red green", "the file: as it was seen", JSON.stringify(turned));
  t.check(chunksOf(png) === "IHDR iCCP eXIf IDAT IEND" && png.includes(PROFILE) && png.includes("TESTCAMERA") && png.includes("2026:12:01 10:20:30") && pictureKind(new Uint8Array(png)).orientation === 1, "…its profile, its camera and its time kept, upright now", chunksOf(png));
  t.check((await h.corners()) === "blue white red green", "…and shown so", await h.corners());
  t.check(await h.open("03-cropped.png"), "another");
  frame = await quarter();
  t.check(frame === "[0,0,120,200]" && (await h.corners()) === "white white white white", "cropped: its left top quarter as it is shown (240 × 400)", JSON.stringify({ frame, seen: await h.corners() }));
  await h.press("save");
  t.check(await saved(), "saved", JSON.stringify(await h.state()));
  const cut = await fs.readFile(file("03-cropped.png"));
  const kept = await h.decoded(cut, "image/png");
  t.check(kept.width === 120 && kept.height === 200 && kept.corners === "white white white white" && chunksOf(cut) === "IHDR iCCP eXIf IDAT IEND" && cut.includes("TESTCAMERA"), "the file: that quarter, its profile and its EXIF kept", JSON.stringify({ kept, chunks: chunksOf(cut) }));
  t.check(t.takeErrors().length === 0, "no errors on the page");
}
