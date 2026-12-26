import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The icon picker opening and closing with nothing flashing (the user's 2026-12-26: 页面的图标按钮点开选项卡后，图标会多闪一下;
// docs/editor.md "The page's icon", **Drawn once**). Told frame by frame in the page: a picture an element had and has no more, a cell
// or the page's icon made anew under the reader.
// iconPickerSteady: 添加图标 and the icon it puts there pressed, the reader's own emojis answered late; its list scrolled, then a press
// outside; the icon pressed again, one of their own picked, and pressed once more.
// iconPickerSteadyRow: a sidebar row's icon, whose picker is in a frame of its own and asks for those emojis at every opening.

// What each frame shows from now on, noted where it is another than the frame before: the page's icon (which element, whether its
// picture is in) and the picker's list (its first cell, how many of the cells in view have no picture yet).
const watch = (frame) => frame.evaluate(() => {
  const seen = window.__steady = { frames: [], on: true };
  const names = new Map();
  const nameOf = (node) => { if (!node) return null; if (!names.has(node)) names.set(node, names.size + 1); return names.get(node); };
  const empty = (image) => !image.complete || image.naturalWidth === 0 || image.src.startsWith("data:image/gif");
  const look = () => {
    if (!seen.on) return;
    const icon = document.querySelector("main .doc-header > .doc-icon");
    const list = document.querySelector(".ge-picker-scroller");
    const box = list?.getBoundingClientRect();
    const cells = !list ? [] : [...list.querySelectorAll(".ge-picker-cell[data-emoji]")].slice(0, 140).filter((cell) => { const at = cell.getBoundingClientRect(); return at.bottom > box.top && at.top < box.bottom; });
    const now = JSON.stringify({
      icon: icon && { node: nameOf(icon), empty: [...icon.querySelectorAll("img")].some(empty) },
      list: cells.length > 0 && { first: nameOf(cells[0]), cells: cells.length, empty: cells.filter((cell) => [...cell.querySelectorAll("img")].some(empty)).length },
    });
    if (seen.frames.at(-1) !== now) seen.frames.push(now);
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
});
const seen = async (frame) => (await frame.evaluate(() => { window.__steady.on = false; return window.__steady.frames; })).map((each) => JSON.parse(each));

// The list came whole and once: from its first frame its first cell the same element, no cell in view without its picture.
function checkList(t, frames, what) {
  const lists = frames.map((each) => each.list).filter(Boolean);
  t.check(lists.length > 0 && lists[0].cells >= 60, `${what}: the emojis are there`, JSON.stringify(lists));
  t.check(new Set(lists.map((each) => each.first)).size === 1, `${what}: no cell made anew under the reader`, JSON.stringify(lists));
  t.check(lists.every((each) => each.empty === 0), `${what}: every emoji in view with its picture, in every frame`, JSON.stringify(lists));
}

// An emoji of the reader's own in their library (gallery emoji add), 4 by 4 and red.
const OWN = "红块";
async function addOwn(t) {
  const image = path.join(t.root, "own.svg");
  await fs.writeFile(image, '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><path fill="#e03e3e" d="M0 0h4v4H0z"/></svg>');
  t.gallery("emoji", "add", OWN, image);
}
// A group's cell of it: scrolled to by the bar below the list, its picture comes and is the library's.
async function checkOwn(t, frame, group, what) {
  await frame.click(`.ge-picker-category[data-category="${group}"]`);
  const read = () => frame.evaluate((group, name) => {
    const image = document.querySelector(`.ge-picker-section[data-section="${group}"] .ge-picker-cell[aria-label="${name}"] img`);
    return image && { src: image.src.slice(0, 90), size: image.complete ? image.naturalWidth : 0 };
  }, group, OWN);
  let image = null;
  for (let turn = 0; turn < 50; turn += 1) {
    image = await read();
    if (image?.size === 4) break;
    await t.sleep(100);
  }
  t.check(image?.size === 4 && image.src.includes("/emoji-library/"), what, JSON.stringify(image));
}

const listIn = (frame) => frame.waitForFunction(() => document.querySelectorAll(".ge-picker-cell[data-emoji]").length > 1000, { timeout: 15000, polling: 50 });

export async function iconPickerSteady(t) {
  const { page } = t;
  await t.agentEdit((text) => text.replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header">
      <h1 class="doc-title">图标</h1>
    </header>
    <p>正文</p>
  </main>`));
  await addOwn(t);
  await t.open();
  // The reader's own emojis held back until the list has stood a while; the picture of a card that closes one this can look into.
  await page.evaluate(() => {
    const send = window.fetch;
    window.__asked = 0;
    window.fetch = async (url, init) => {
      if (String(url).includes("/__gallery/edit/emoji-library")) { window.__asked += 1; await new Promise((resolve) => setTimeout(resolve, 1200)); }
      return send(url, init);
    };
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (options) { const root = attach.call(this, { ...options, mode: "open" }); (window.__shadows ??= []).push(root); return root; };
  });
  // 添加图标 (which reads the emojis' data, so that the picker has its list to draw at once), then the icon it put there.
  const title = await page.evaluate(() => { const box = document.querySelector("main h1").getBoundingClientRect(); return { x: box.left + 20, y: box.top + box.height / 2 }; });
  await page.mouse.move(title.x, title.y, { steps: 3 });
  await page.waitForSelector(".ge-add-icon[data-shown]");
  await t.sleep(250);
  await page.click(".ge-add-icon");
  await page.waitForFunction(() => document.querySelector("main .doc-header > .doc-icon img")?.naturalWidth > 0, { timeout: 10000, polling: 50 });
  await t.settle();
  const at = await page.evaluate(() => { const box = document.querySelector("main .doc-header > .doc-icon").getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; });
  const press = async (what, stay) => {
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await t.sleep(200);
    await watch(page);
    await page.mouse.click(at.x, at.y);
    await listIn(page);
    await t.sleep(stay);
    const frames = await seen(page);
    checkList(t, frames, what);
    const icons = frames.map((each) => each.icon);
    t.check(icons.every((each) => each && each.node === icons[0].node && !each.empty), `${what}: the page's icon the same element, its picture in every frame`, JSON.stringify(icons));
  };
  await press("the first opening", 1800);
  t.check(await page.evaluate(() => window.__asked) === 1, "the reader's own emojis asked for once, their answer in after the list");
  await checkOwn(t, page, "custom", "自定义: their own emoji with its picture");

  // Scrolled, then a press outside: what fades is the card as it stood.
  await page.evaluate(() => { document.querySelector(".ge-picker-scroller").scrollTop = 640; });
  await t.sleep(400);
  // Read in the press itself: the card fades in less time than a round trip to the page may take.
  await page.evaluate(() => {
    window.__shadows = [];
    window.addEventListener("mousedown", () => {
      const card = window.__shadows.map((root) => root.querySelector(".ge-picker")).find(Boolean);
      const drawn = (node) => { const style = getComputedStyle(node); return `${style.fill}, ${style.stroke === "none" ? "no line" : "a line"}`; };
      window.__leaving = card && {
        top: card.querySelector(".ge-picker-scroller").scrollTop, drawings: [...new Set([...card.querySelectorAll("svg:not(.ge-glyph)")].map(drawn))], gone: !document.querySelector(".ge-picker"),
      };
    }, { once: true });
  });
  await page.mouse.click(at.x + 620, at.y + 420);
  const leaving = await page.evaluate(() => window.__leaving ?? null);
  t.check(leaving?.gone && leaving.top === 640, "closed: the card fading out shows the list where it was scrolled to", JSON.stringify(leaving));
  t.check(JSON.stringify(leaving?.drawings) === '["none, a line"]', "its drawings are lines still, none filled", JSON.stringify(leaving));
  await t.sleep(400);

  await press("opened again", 600);
  await checkOwn(t, page, "custom", "opened again: their own emoji with its picture");
  await page.click(`.ge-picker-section[data-section="custom"] .ge-picker-cell[aria-label="${OWN}"]`);
  t.check(await page.waitForFunction(() => document.querySelector("main .doc-header > .doc-icon img")?.naturalWidth === 4, { timeout: 10000, polling: 50 }).then(() => true, () => false), "picked: it is the page's icon", await page.evaluate(() => document.querySelector("main .doc-header > .doc-icon")?.outerHTML.slice(0, 400)));
  await t.settle();
  // One just picked is in 最近 as well, at the top: both show it.
  await press("opened with their own in 最近", 600);
  await checkOwn(t, page, "recent", "最近: their own emoji with its picture");
  await checkOwn(t, page, "custom", "自定义: it has its picture there too");
  await page.keyboard.press("Escape");
}

export async function iconPickerSteadyRow(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "steady-icons");
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(path.join(root, "项目"), { recursive: true });
  await fs.writeFile(path.join(root, "项目", "计划.md"), "# 计划\n");
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  const icon = `.section[data-folder="${folder.id}"] .row.folder-dir[data-path="项目"] .row-icon`;
  await t.page.waitForSelector(icon, { timeout: 10000 });
  const open = () => t.page.evaluate(() => Boolean(document.querySelector(".icon-picker-frame.open")));
  // The first opening makes the frame; from then on it stays, and each is watched in it.
  await t.page.click(icon);
  t.check(await waitFor(t, open, 15000), "the picker opens");
  const frame = t.page.frames().find((each) => each.url().includes("/__gallery/edit/icon-picker"));
  await listIn(frame);
  for (const what of ["the second opening", "the third"]) {
    await t.page.keyboard.press("Escape");
    t.check(await waitFor(t, async () => !(await open()), 5000), "Esc closes it");
    await watch(frame);
    await t.page.click(icon);
    await waitFor(t, open, 5000);
    await listIn(frame);
    await t.sleep(700);
    checkList(t, await seen(frame), what);
  }
  await t.page.keyboard.press("Escape");
}
