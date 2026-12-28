import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { jsonView } from "./source-view.mjs";

// The preview strip of a text (docs/folders.md "Plain text" "The preview strip"; src/editor/page/text-view/strip.mjs).
//   folderTextStrip   a .log of 2,000 lines: the strip at the right edge, left of the scrollbar, over no word, the window's part marked
//                     (at its top, then at its bottom), hidden from a screen reader, never focused; a press takes the line under it to the
//                     window's middle, a drag of the mark goes to the text's end and back, the wheel over it scrolls the text; a line
//                     typed drawn in it a pause later; the find bar over it, its matches marked. A .json's text in its colors (its tree has
//                     none). A text the window holds whole has none and gives no room for one. 显示 › 预览条 off: gone from this
//                     page and the next, its room the text's again; on again. A narrow pane: none, and no switch. A .log past 20 MB
//                     (./folder-text-tiers.mjs: read in pieces): a press far down it, its lines there drawn once they come.
// GALLERY_TEXT_STRIP_SHOTS=<folder> takes the pictures, light and dark.

const SHOTS = process.env.GALLERY_TEXT_STRIP_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["dark", "light"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(500);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
};
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;
async function pageFrame(t, waitFor, folder, name, timeout = 20000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      if (await each.evaluate((name) => document.title === name && document.documentElement.hasAttribute("data-doc-ready"), name).catch(() => false)) found = each;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
// The strip as it stands (null: none shown): its box, the window's mark in it, the text's right edge, the room kept free, what is on
// the screen of the text (line numbers), and how many colors its characters have.
const stripOf = (frame) => frame.evaluate(() => {
  const node = document.querySelector(".tv-strip");
  const room = parseFloat(getComputedStyle(document.querySelector(".tv")).getPropertyValue("--tv-strip")) || 0;
  if (!node || node.hidden) return { shown: false, room };
  const box = node.getBoundingClientRect();
  const mark = node.querySelector(".tv-strip-view").getBoundingClientRect();
  const scroller = document.querySelector(".tvs-scroll");
  const seen = [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement, .tvs-num")].filter((each) => {
    const rect = each.getBoundingClientRect();
    return rect.height > 0 && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;
  }).map((each) => Number(each.textContent)).filter(Boolean).sort((a, b) => a - b);
  return {
    shown: true,
    room,
    left: box.left, right: box.right, top: box.top, height: box.height,
    edge: scroller ? scroller.getBoundingClientRect().left + scroller.clientWidth : document.documentElement.clientWidth,
    text: document.querySelector(".cm-scroller")?.getBoundingClientRect().right ?? null,
    mark: { top: mark.top - box.top, height: mark.height },
    first: seen[0], middle: seen[Math.floor(seen.length / 2)], last: seen[seen.length - 1],
    scroll: scroller ? scroller.scrollTop : scrollY,
    most: scroller ? scroller.scrollHeight - scroller.clientHeight : document.documentElement.scrollHeight - document.documentElement.clientHeight,
    silent: node.getAttribute("aria-hidden") === "true" && !node.matches("[tabindex]") && !node.querySelector("[tabindex], button, a, input"),
  };
});
// What its canvases hold in the row at `y` px of it: [the characters' pixels inked, the marks' (`marks`)], the colors in all of it.
const inkOf = (frame, y) => frame.evaluate((y) => {
  const node = document.querySelector(".tv-strip");
  const [marks, ink] = node.querySelectorAll("canvas");
  const box = node.getBoundingClientRect();
  const ratio = ink.width / ink.getBoundingClientRect().width;
  const row = (canvas) => {
    const from = Math.round((box.top + y - canvas.getBoundingClientRect().top) * ratio);
    if (from < 0 || from >= canvas.height) return -1;
    const { data } = canvas.getContext("2d").getImageData(0, from, canvas.width, 2);
    let count = 0;
    for (let at = 3; at < data.length; at += 4) if (data[at]) count++;
    return count;
  };
  const { data } = ink.getContext("2d").getImageData(0, 0, ink.width, ink.height);
  const colors = new Set();
  for (let at = 0; at < data.length; at += 4) if (data[at + 3] > 100) colors.add(`${data[at] >> 5} ${data[at + 1] >> 5} ${data[at + 2] >> 5}`);
  return { ink: row(ink), marks: row(marks), colors: colors.size };
}, y);

export async function folderTextStrip(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "strips");
  await fs.mkdir(root, { recursive: true });
  const row = (at) => `2026-12-27 10:${String(at % 60).padStart(2, "0")}:00 ${at % 17 ? "INFO" : "ERROR"} 第 ${at} 条：服务正常`;
  const rows = (from, count) => `${Array.from({ length: count }, (_, at) => row(from + at)).join("\n")}\n`;
  await fs.writeFile(path.join(root, "笔记.md"), "# 说明\n\n正文。\n");
  await fs.writeFile(path.join(root, "运行.log"), `${rows(1, 1999)}`);
  await fs.writeFile(path.join(root, "短.txt"), "三行字。\n窗口放得下。\n不要预览条。\n");
  await fs.writeFile(path.join(root, "配置.json"), JSON.stringify({ rows: Array.from({ length: 300 }, (_, at) => ({ id: at, name: `第 ${at} 行`, ok: at % 2 === 0 })) }, null, 2));
  const large = `${"一条很长的记录 ".repeat(20)}\n`;
  const lines = Math.ceil((21 * 1024 * 1024) / Buffer.byteLength(large));
  await fs.writeFile(path.join(root, "很大.log"), large.repeat(lines));
  const folder = { root, id: null, state: null };
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1.25 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "运行.log"), { timeout: 10000 });
  const open = async (name) => {
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
    const frame = await pageFrame(t, waitFor, folder, name);
    t.check(Boolean(frame), `${name}'s page shows`);
    return frame;
  };
  const until = (frame, test, timeout = 8000) => waitFor(t, async () => {
    const now = await stripOf(frame).catch(() => null);
    return Boolean(now) && test(now);
  }, timeout);
  // The place of the strip's (x, y) in the page of the workbench, for the mouse.
  const spot = async (frame, now, y) => {
    const outer = await (await frame.frameElement()).boundingBox();
    return [outer.x + (now.left + now.right) / 2, outer.y + now.top + y];
  };
  const press = async (frame, now, y) => t.page.mouse.click(...await spot(frame, now, y));

  // ---------- where it is ----------
  const log = await open("运行.log");
  if (!log) return;
  t.check(await until(log, (now) => now.shown), "a long text has its strip", JSON.stringify(await stripOf(log)));
  let now = await stripOf(log);
  t.check(Math.abs(now.right - now.edge) < 1 && now.room > 60 && Math.abs(now.right - now.left - now.room) < 1, "at the right edge, left of the scrollbar, as wide as the room kept free", JSON.stringify(now));
  t.check(now.text <= now.left + 0.5, "over no word of the text", `${now.text} ${now.left}`);
  t.check(now.mark.top === 0 && now.mark.height > 20 && now.first === 1, "the window's part marked at its top", JSON.stringify(now));
  t.check(now.silent, "hidden from a screen reader, nothing in it to focus");
  t.check((await inkOf(log, 4)).ink > 10, "its characters drawn", JSON.stringify(await inkOf(log, 4)));
  await shot(t, "log");

  // ---------- pressed, dragged, the wheel ----------
  const pitch = 2 / 1.25; // px a row: two of the screen's pixels at 125 %
  await press(log, now, 480);
  const target = Math.round(480 / pitch) + 1;
  t.check(await until(log, (next) => Math.abs(next.middle - target) <= 2), `a press takes the line under it (${target}) to the window's middle`, JSON.stringify(await stripOf(log)));
  await until(log, (next) => next.mark.top > 20); // (the mark goes there with the next frame)
  now = await stripOf(log);
  await t.page.mouse.move(...await spot(log, now, now.mark.top + 10));
  await t.page.mouse.down();
  await t.page.mouse.move(...await spot(log, now, now.height + 200), { steps: 8 });
  t.check(await until(log, (next) => next.last === 2000 && Math.abs(next.mark.top + next.mark.height - next.height) < 2), "the mark dragged down: the text's end, the mark at the strip's bottom", JSON.stringify(await stripOf(log)));
  await t.page.mouse.move(...await spot(log, now, now.height / 2), { steps: 8 });
  await until(log, (next) => next.scroll < next.most * 0.65);
  const half = await stripOf(log);
  t.check(half.scroll > half.most * 0.35 && half.scroll < half.most * 0.65, "dragged to the middle: the text's middle", JSON.stringify(half));
  await t.page.mouse.move(...await spot(log, now, -100), { steps: 8 });
  t.check(await until(log, (next) => next.first === 1 && next.mark.top === 0), "and back to its start");
  await t.page.mouse.up();
  // Pressed off the mark and moved on before the next frame: the mark goes on from where the press took it, not from where it was.
  await press(log, now, 500);
  await until(log, (next) => next.mark.top > 20);
  const pressed = (await stripOf(log)).mark.top;
  await log.evaluate(() => scrollTo(0, 0));
  await until(log, (next) => next.mark.top === 0);
  const [x, y] = await spot(log, now, 500);
  await t.page.mouse.move(x, y);
  await Promise.all([t.page.mouse.down(), t.page.mouse.move(x, y + 40)]);
  t.check(await until(log, (next) => Math.abs(next.mark.top - pressed - 40) < 2, 3000), "a press off it dragged on at once: as far as the pointer went", JSON.stringify([pressed, (await stripOf(log)).mark]));
  await t.page.mouse.up();
  await log.evaluate(() => scrollTo(0, 0));
  await until(log, (next) => next.mark.top === 0);
  await t.page.mouse.move(...await spot(log, now, 300));
  await t.page.mouse.wheel({ deltaY: 700 });
  t.check(await until(log, (next) => Math.abs(next.scroll - 700) < 2), "the wheel over it scrolls the text", String((await stripOf(log)).scroll));

  // ---------- typed, found ----------
  await log.evaluate(() => scrollTo(0, 0));
  await until(log, (next) => next.first === 1);
  const words = (await inkOf(log, 0)).ink;
  await log.evaluate(() => {
    document.querySelector(".cm-content").focus();
    getSelection().collapse(document.querySelector(".cm-line"), 0);
  });
  await t.sleep(200);
  await t.page.keyboard.press("Enter");
  t.check(words > 10 && await waitFor(t, async () => (await inkOf(log, 0)).ink === 0 && (await inkOf(log, 2)).ink > 10, 6000), "a line typed before the first: the strip drawn again a pause later", JSON.stringify([words, await inkOf(log, 0), await inkOf(log, 2)]));
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("KeyF");
  await t.page.keyboard.up("Control");
  await log.waitForSelector(".cm-panels-top input", { timeout: 5000 });
  await t.page.keyboard.type("ERROR");
  const bar = await log.evaluate(() => document.querySelector(".cm-panels-top").getBoundingClientRect().toJSON());
  t.check(await until(log, (next) => Math.abs(next.top - bar.bottom) < 1), "the find bar open: the strip under it", JSON.stringify([bar, await stripOf(log)]));
  t.check(Math.abs(bar.right - now.right) < 1, "the find bar as wide as before", `${bar.right} ${now.right}`);
  const found = (17 + 1 - 1) * pitch; // the first ERROR: record 17, on line 18 since the line typed
  t.check(await waitFor(t, async () => (await inkOf(log, found)).marks > 60 && (await inkOf(log, found + 5)).marks === 0, 6000), "its matches marked", JSON.stringify([await inkOf(log, found), await inkOf(log, found + 5)]));
  await shot(t, "find");
  await t.page.keyboard.press("Escape");

  // ---------- a .json: its tree has none, its text in its colors ----------
  const json = await open("配置.json");
  if (!json) return;
  await t.sleep(400);
  t.check(!(await stripOf(json)).shown, "a .json's tree has no strip");
  await jsonView(t, "text");
  t.check(await until(json, (next) => next.shown), "its text has one");
  t.check(await waitFor(t, async () => (await inkOf(json, 4)).colors >= 3, 6000), "in the text's colors", String((await inkOf(json, 4)).colors));

  // ---------- a short text, the switch ----------
  const short = await open("短.txt");
  if (!short) return;
  await t.sleep(600);
  const none = await stripOf(short);
  t.check(!none.shown && none.room === 0, "a text the window holds whole has none, and no room kept for one", JSON.stringify(none));
  const again = await open("运行.log");
  if (!again) return;
  await until(again, (next) => next.shown);
  const card = async (frame) => {
    await t.page.evaluate(() => document.querySelector('.topbar .tb-data-tool[data-tool="view"]').click());
    await frame.waitForSelector(".ge-pop [data-text-size-apply]", { timeout: 5000 });
    return frame.$(".ge-pop [data-text-strip]");
  };
  const button = await card(again);
  t.check(await button?.evaluate((node) => node.getAttribute("aria-checked")) === "true", "显示 › 预览条 is on");
  await shot(t, "card");
  await button?.click();
  t.check(await until(again, (next) => !next.shown && next.room === 0), "off: the strip gone, its room the text's again", JSON.stringify(await stripOf(again)));
  t.check(await button?.evaluate((node) => node.isConnected && node.getAttribute("aria-checked")) === "false", "the card left open, its switch off");
  await t.page.keyboard.press("Escape");
  const other = await open("配置.json");
  if (!other) return;
  await jsonView(t, "text");
  await t.sleep(600);
  t.check(!(await stripOf(other)).shown, "off in the next text too");
  await (await card(other))?.click();
  t.check(await until(other, (next) => next.shown), "on again");
  await t.page.keyboard.press("Escape");

  // ---------- a narrow pane ----------
  const back = await open("运行.log");
  if (!back) return;
  await until(back, (next) => next.shown);
  await t.page.setViewport({ width: 820, height: 800, deviceScaleFactor: 1.25 });
  t.check(await until(back, (next) => !next.shown && next.room === 0), "a pane narrower than 600px has none", JSON.stringify([await stripOf(back), await back.evaluate(() => innerWidth)]));
  t.check((await card(back)) === null, "nor a switch for it");
  await t.page.keyboard.press("Escape");
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1.25 });
  t.check(await until(back, (next) => next.shown), "wide again: there again");

  // ---------- a file read in pieces ----------
  const stream = await open("很大.log");
  if (!stream) return;
  t.check(await until(stream, (next) => next.shown && Math.abs(next.right - next.edge) < 1), "a .log past 20 MB has its strip, left of its scrollbar", JSON.stringify(await stripOf(stream)));
  await waitFor(t, () => stream.evaluate(() => Boolean(document.querySelector(".tvs-status")?.hidden)), 30000);
  now = await stripOf(stream);
  await t.page.mouse.move(...await spot(stream, now, now.mark.top + 10));
  await t.page.mouse.down();
  await t.page.mouse.move(...await spot(stream, now, now.height / 2 + 10 - now.mark.height / 2), { steps: 8 });
  await t.page.mouse.up();
  t.check(await until(stream, (next) => Math.abs(next.middle - lines / 2) < lines * 0.02), "its mark dragged to the middle: the lines there", JSON.stringify([lines, await stripOf(stream)]));
  t.check(await waitFor(t, async () => (await inkOf(stream, 30)).ink > 10 && (await inkOf(stream, now.height - 30)).ink > 10, 10000), "the lines about them drawn once they come", JSON.stringify([await inkOf(stream, 30), await inkOf(stream, now.height - 30)]));
  now = await stripOf(stream);
  await press(stream, now, now.mark.top - 100);
  t.check(await until(stream, (next) => Math.abs(next.middle - (now.first - 100 / pitch)) <= 3), "a press over the mark: the line under it to the middle", JSON.stringify([now.first, await stripOf(stream)]));
  await t.page.mouse.move(...await spot(stream, now, 300));
  const from = (await stripOf(stream)).scroll;
  await t.page.mouse.wheel({ deltaY: 500 });
  // (The page hears 400 of these 500 px: a wheel's delta in the page's own pixels, this screen's 1.25 emulated as a zoom.)
  t.check(await until(stream, (next) => next.scroll - from > 390 && next.scroll - from < 510), "the wheel over it scrolls the lines", String((await stripOf(stream)).scroll - from));
  await shot(t, "stream");
}
