import fs from "node:fs/promises";
import path from "node:path";
import { SAMPLE as DATABASE } from "../../fixtures/database/sample.mjs";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";
import { book, inl, num, row, ws } from "../../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { toggle } from "./source-view.mjs";
import { openSettingsSection, openWriting } from "../settings-window.mjs";

// The scrollbar down the right of every view (the user's 2026-12-18 item 87: “除了gallery文档的右侧滚动条是正常的好看的，但是其他格式
// 的右侧的滚动条怎么还是原来的那个丑的，这个要对齐一下”; docs/workbench.md "One scrollbar"): each view's main scroller found as it
// stands (the largest thing that scrolls down in the window's main part, in whatever frame it is), in a browser that draws the
// system's scrollbars at a true screen scale (Chrome's --force-device-scale-factor, as a reader's 125%, 150%, 200% screen is),
// its bar read from the window's pixels: the room it takes, its thumb's width, colour and round ends, its track, its arrows,
// whether it shows with the pointer elsewhere, its thumb under the pointer; light and dark. Each is checked against the Gallery
// document's own (the one the user called good): the same in all of them. A plain web page that says nothing of its scrollbars
// gets the Gallery document's (the content source's frame script, src/server/web-scrollbar-frame.mjs), one that says its own keeps
// it, and the page's words do not move by a pixel either way.
// GALLERY_SCROLL_LOOK_OUT=<folder>: the table of what was read (looks.json) and the pictures (<view>-light.png, -dark.png, at 2x)
// written there. GALLERY_SCROLL_LOOK_ONLY=<key,key>: those views alone. GALLERY_SCROLL_LOOK_SCALES=<2,1.25>: those scales (else 2,
// 1.25 and 1.5).

const OUT = process.env.GALLERY_SCROLL_LOOK_OUT ?? "";
const ONLY = (process.env.GALLERY_SCROLL_LOOK_ONLY ?? "").split(",").map((key) => key.trim()).filter(Boolean);
const SCALES = (process.env.GALLERY_SCROLL_LOOK_SCALES ?? "2,1.25,1.5").split(",").map(Number).filter((scale) => scale > 0);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const lines = (count, line) => Array.from({ length: count }, (_, at) => line(at + 1)).join("\n");

// A folder of one long file of every kind Gallery shows.
async function makeFolder(t) {
  const root = path.join(t.root, "looks");
  await write(path.join(root, "长文.md"), `# 长文\n\n${lines(160, (at) => `第 ${at} 段：一段写来滚动的文字，够长才出现滚动条。`).split("\n").join("\n\n")}\n`);
  await write(path.join(root, "代码.js"), `${lines(400, (at) => `const value${at} = compute(${at}, "第 ${at} 行"); // 注释 ${at}`)}\n`);
  await write(path.join(root, "笔记.txt"), `${lines(400, (at) => `第 ${at} 行：纯文本笔记。`)}\n`);
  await write(path.join(root, "配置.yaml"), `${lines(300, (at) => `key${at}: "值 ${at}"`)}\n`);
  await write(path.join(root, "论文.tex"), `\\documentclass{article}\n\\begin{document}\n${lines(300, (at) => `第 ${at} 行的正文 $x_{${at}}$。\\\\`)}\n\\end{document}\n`);
  await write(path.join(root, "数据.json"), `${JSON.stringify(Array.from({ length: 200 }, (_, at) => ({ id: at + 1, name: `项目 ${at + 1}`, done: at % 3 === 0 })), null, 2)}\n`);
  await write(path.join(root, "表.csv"), `编号,名称,数量,备注\n${lines(300, (at) => `${at},名称${at},${at * 3},备注 ${at}`)}\n`);
  await write(path.join(root, "记录.jsonl"), `${lines(300, (at) => JSON.stringify({ id: at, name: `记录 ${at}`, value: at * 7 }))}\n`);
  const cells = Array.from({ length: 200 }, (_, at) => row(at + 1, Array.from({ length: 4 }, (_, col) => {
    const ref = `${String.fromCharCode(65 + col)}${at + 1}`;
    return at === 0 ? inl(ref, `列 ${col + 1}`) : col === 0 ? inl(ref, `第 ${at} 项`) : num(ref, at * 10 + col);
  }))).join("");
  await write(path.join(root, "表格.xlsx"), zipBuffer(book({ sheets: [{ name: "表一", xml: ws(cells) }] })));
  await write(path.join(root, "文档.pdf"), await fs.readFile(path.join(MEDIA_DIR, "pdf", "outline-3pages.pdf")));
  await write(path.join(root, "照片.jpg"), await fs.readFile(path.join(MEDIA_DIR, "image", "photo.jpg")));
  await write(path.join(root, "声音.mp3"), await fs.readFile(path.join(MEDIA_DIR, "audio", "tone.mp3")));
  await write(path.join(root, "视频.mp4"), await fs.readFile(path.join(MEDIA_DIR, "video", "h264-aac-faststart.mp4")));
  const page = (head, body) => `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<title>网页</title>\n${head}</head>\n<body>\n${body}\n</body>\n</html>\n`;
  const paragraphs = lines(120, (at) => `<p id="p${at}">第 ${at} 段网页文字。</p>`);
  await write(path.join(root, "网页.html"), page("<style>body { font: 16px/1.6 sans-serif; margin: 24px 40px; }</style>\n", paragraphs));
  await write(path.join(root, "自定滚动条.html"), page("<style>body { font: 16px/1.6 sans-serif; margin: 24px 40px; } ::-webkit-scrollbar { width: 8px; } ::-webkit-scrollbar-thumb { background: rgb(220 60 60); border-radius: 4px; }</style>\n", paragraphs));
  await write(path.join(root, "custom.css"), "::-webkit-scrollbar { width: 8px; } ::-webkit-scrollbar-thumb { background: rgb(220 60 60); }");
  await write(path.join(root, "引入滚动条.html"), page('<style>@import "./custom.css";</style>\n', paragraphs));
  await write(path.join(root, "自定颜色.html"), page("<style>html { scrollbar-color: rgb(60 120 220) rgb(240 240 240); } body { font: 16px/1.6 sans-serif; margin: 24px 40px; }</style>\n", paragraphs));
  await write(path.join(root, "深底网页.html"), page("<style>body { font: 16px/1.6 sans-serif; margin: 24px 40px; background: #1e1e1e; color: #dddddd; }</style>\n", paragraphs));
  await write(path.join(root, "暗色网页.html"), page("<style>:root { color-scheme: light dark; } body { font: 16px/1.6 sans-serif; margin: 24px 40px; }</style>\n", paragraphs));
  // Rows enough that the sidebar scrolls with the folder open.
  for (let at = 1; at <= 30; at++) await write(path.join(root, "更多", `第${String(at).padStart(2, "0")}篇.md`), `# 第 ${at} 篇\n`);
  return { root, id: null };
}

// A custom page of the asset folder, long (its own view: #@<slug>).
async function makePage(t) {
  const folder = path.join(t.root, "assets", "pages", "longpage");
  await write(path.join(folder, "page.json"), JSON.stringify({ title: "长页" }));
  await write(path.join(folder, "page.html"), `<!doctype html><html><head><meta charset="utf-8"><title>长页</title></head><body><main class="gallery-page" data-page-id="longpage">${lines(120, (at) => `<p>第 ${at} 段自定义页的文字。</p>`)}</main></body></html>`);
}

// Every candidate for a view's main scroller in `frame`'s document (CSS pixels of that frame): the root where its page scrolls,
// each element that scrolls down past 120 px high; what it says of its scrollbar (scrollbar-width, -color, the ::-webkit-scrollbar
// rules that select it) and the room its bar takes.
const candidatesIn = (frame) => frame.evaluate(() => {
  const rules = [];
  const walk = (list) => {
    for (const rule of list ?? []) {
      if (rule.selectorText?.includes("::-webkit-scrollbar")) rules.push(rule.selectorText);
      if (rule.cssRules && !(rule.media && !matchMedia(rule.media.mediaText).matches) && !(rule.conditionText && rule.constructor.name === "CSSSupportsRule" && !CSS.supports(rule.conditionText))) walk(rule.cssRules);
    }
  };
  for (const sheet of [...document.styleSheets, ...(document.adoptedStyleSheets ?? [])]) {
    try { walk(sheet.cssRules); } catch {}
  }
  const webkitOf = (node) => {
    const found = new Set();
    for (const selector of rules) {
      for (const part of selector.split(",")) {
        if (!part.includes("::-webkit-scrollbar")) continue;
        let base = part.replace(/::-webkit-scrollbar[\w-]*(:[\w-]+(\([^)]*\))?)*/g, "");
        base = /[\s>+~]$/.test(base) || !base.trim() ? `${base}*` : base;
        try { if (node.matches(base.trim())) found.add(part.trim()); } catch {}
      }
    }
    return [...found].slice(0, 6);
  };
  const out = [];
  const say = (node, root) => {
    const style = getComputedStyle(node);
    const box = root ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : node.getBoundingClientRect();
    const room = root ? innerWidth - document.documentElement.clientWidth : node.offsetWidth - node.clientWidth - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
    const name = root ? "html (the page)" : `${node.localName}${node.id ? `#${node.id}` : ""}${[...node.classList].slice(0, 3).map((each) => `.${each}`).join("")}`;
    out.push({
      name, root, left: box.left, top: box.top + (root ? 0 : parseFloat(style.borderTopWidth)), width: box.width, height: box.height,
      right: box.left + box.width - (root ? 0 : parseFloat(style.borderRightWidth)), clientHeight: root ? document.documentElement.clientHeight : node.clientHeight,
      room, scrollbarWidth: style.scrollbarWidth, scrollbarColor: style.scrollbarColor, webkit: webkitOf(node),
      scrolls: (root ? document.scrollingElement : node).scrollHeight - (root ? document.scrollingElement : node).clientHeight,
    });
  };
  const page = document.scrollingElement;
  const rootStyle = getComputedStyle(document.documentElement);
  const bodyStyle = document.body ? getComputedStyle(document.body) : null;
  if (page && page.scrollHeight > page.clientHeight + 2 && rootStyle.overflowY !== "hidden" && !(bodyStyle && bodyStyle.overflowY === "hidden" && rootStyle.overflowY === "visible")) say(document.documentElement, true);
  for (const node of document.querySelectorAll("body *")) {
    if (node.clientHeight < 120 || node.scrollHeight <= node.clientHeight + 2) continue;
    const overflow = getComputedStyle(node).overflowY;
    if (!/auto|scroll|overlay/.test(overflow)) continue;
    const box = node.getBoundingClientRect();
    if (box.width < 100 || box.height < 120 || box.bottom < 0 || box.top > innerHeight) continue;
    say(node, false);
  }
  return out;
}).catch(() => []);

// Where frame `frame`'s viewport is in the window, CSS pixels (the main frame at 0, 0); null for one not shown.
async function frameOffset(page, frame) {
  if (frame === page.mainFrame()) return { x: 0, y: 0 };
  const element = await frame.frameElement().catch(() => null);
  if (!element) return null;
  const box = await element.boundingBox().catch(() => null);
  if (!box || box.width < 2 || box.height < 2) return null;
  const inset = await element.evaluate((node) => { const style = getComputedStyle(node); return { x: node.clientLeft + parseFloat(style.paddingLeft), y: node.clientTop + parseFloat(style.paddingTop) }; }).catch(() => ({ x: 0, y: 0 }));
  return { x: box.x + inset.x, y: box.y + inset.y };
}

// Whether frame `frame` and every one it is in are drawn: the workbench keeps the pages just left in their place, unseen (0.5.4,
// iframe[data-warm]: visibility hidden, its box as ever), and their scrollers are nobody's.
async function drawn(page, frame) {
  for (let at = frame; at && at !== page.mainFrame(); at = at.parentFrame()) {
    const element = await at.frameElement().catch(() => null);
    if (!(await element?.evaluate((node) => getComputedStyle(node).visibility !== "hidden").catch(() => false))) return false;
  }
  return true;
}

// Every scroller in the window (each frame's, placed in the window), and where the sidebar ends.
async function scrollersOf(page) {
  const all = [];
  for (const frame of page.frames()) {
    if (frame.isDetached() || !(await drawn(page, frame))) continue;
    const at = await frameOffset(page, frame);
    if (!at) continue;
    const frameClass = frame === page.mainFrame() ? "" : await frame.frameElement().then((element) => element?.evaluate((node) => String(node.className))).catch(() => "");
    for (const each of await candidatesIn(frame)) all.push({ ...each, frame, frameClass: frameClass ?? "", x: at.x + each.left, y: at.y + each.top, xRight: at.x + each.right });
  }
  const sidebar = await page.evaluate(() => {
    const bar = document.querySelector(".sidebar, .sb");
    const box = bar && bar.getClientRects().length ? bar.getBoundingClientRect() : null;
    const top = document.querySelector(".topbar")?.getBoundingClientRect();
    return { right: box && box.width > 0 ? box.right : 0, top: top ? top.bottom : 0 };
  });
  return { all, sidebar };
}
// The view's main scroller: the largest one right of the sidebar (a dialog's over everything when `dialog`).
function mainOf({ all, sidebar }, { inside = null } = {}) {
  const fits = all.filter((each) => inside ? inside(each) : each.x >= sidebar.right - 1 && !/sb-scroll/.test(each.name));
  return fits.sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null;
}

// A page of the same browser that reads pictures (its canvas): the bar in `region` (device pixels of `shot`, a PNG's base64).
async function openDecoder(browser) {
  const decoder = await browser.newPage();
  await decoder.goto("about:blank");
  return decoder;
}
const barOf = (decoder, shot, region, scale) => decoder.evaluate(async (shot, region, scale) => {
  const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot}`)).blob());
  const x0 = Math.max(0, Math.round(region.x * scale)), y0 = Math.max(0, Math.round(region.y * scale));
  const w = Math.min(bitmap.width, Math.round((region.x + region.w) * scale)) - x0;
  const h = Math.min(bitmap.height, Math.round((region.y + region.h) * scale)) - y0;
  if (w < 2 || h < 8) return null;
  const canvas = new OffscreenCanvas(w, h);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, x0, y0, w, h, 0, 0, w, h);
  bitmap.close();
  const data = context.getImageData(0, 0, w, h).data;
  const at = (x, y) => { const i = (y * w + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
  const counts = new Map();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const key = at(x, y).join(","); counts.set(key, (counts.get(key) ?? 0) + 1); }
  const track = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number);
  const ink = (x, y) => { const c = at(x, y); return Math.abs(c[0] - track[0]) + Math.abs(c[1] - track[1]) + Math.abs(c[2] - track[2]) > 18; };
  const rows = [];
  for (let y = 0; y < h; y++) {
    let first = -1, last = -1;
    for (let x = 0; x < w; x++) if (ink(x, y)) { if (first < 0) first = x; last = x; }
    rows.push(first < 0 ? null : [first, last]);
  }
  const end = Math.min(Math.round(h / 4), Math.round(18 * scale));
  const arrows = { top: rows.slice(0, end).some(Boolean), bottom: rows.slice(h - end).some(Boolean) };
  // The thumb: the longest run of rows with ink between the ends.
  let best = null;
  for (let y = end; y < h - end;) {
    if (!rows[y]) { y++; continue; }
    let to = y;
    while (to + 1 < h - end && rows[to + 1]) to++;
    if (!best || to - y > best.bottom - best.top) best = { top: y, bottom: to };
    y = to + 1;
  }
  if (!best || best.bottom - best.top < 4 * scale) return { track, arrows, thumb: null, width: w / scale };
  let widest = 0, left = w, right = 0;
  for (let y = best.top; y <= best.bottom; y++) { const [a, b] = rows[y]; widest = Math.max(widest, b - a + 1); left = Math.min(left, a); right = Math.max(right, b); }
  const middle = Math.round((best.top + best.bottom) / 2);
  const centre = at(Math.round((left + right) / 2), middle);
  const firstRow = rows[best.top];
  return {
    track, arrows, width: w / scale,
    thumb: {
      top: best.top / scale, bottom: (best.bottom + 1) / scale, width: Math.round((widest / scale) * 100) / 100, color: centre,
      fromRight: Math.round(((w - 1 - right) / scale) * 100) / 100, rounded: firstRow[1] - firstRow[0] + 1 < widest - 1,
    },
  };
}, shot, region, scale);

// A plain page's words with Gallery's scrollbar rule and without it (web-scrollbar-frame.mjs: a stylesheet the document adopts,
// no element put in): where the first paragraphs lie, the room across, the page's elements' count.
function shiftOf() {
  const ours = [...document.adoptedStyleSheets].find((sheet) => [...sheet.cssRules].some((rule) => /scrollbar-color/.test(rule.cssText)));
  if (!ours) return { ours: false };
  const where = () => ({
    boxes: [...document.querySelectorAll("p")].slice(0, 40).map((node) => { const box = node.getBoundingClientRect(); return [box.left, box.top, box.width, box.height]; }),
    across: document.documentElement.clientWidth, down: document.scrollingElement.scrollTop,
  });
  const nodes = document.getElementsByTagName("*").length;
  const kept = where();
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== ours);
  const bare = where();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, ours];
  const most = Math.max(Math.abs(kept.across - bare.across), Math.abs(kept.down - bare.down), ...kept.boxes.flatMap((box, at) => box.map((value, k) => Math.abs(value - bare.boxes[at][k]))));
  return { ours: true, most, paragraphs: kept.boxes.length, nodes, rule: ours.cssRules[0].cssText };
}

// One view's bar as the window draws it: scrolled to the middle, with the pointer away (over the sidebar's top), over the view and
// on the thumb; light and dark; `shots` the pictures' name (the pointer away) when pictures are wanted.
async function readBar(page, decoder, scale, main, shots, checkCanvas) {
  await main.frame.evaluate((root, name) => {
    const nodes = root ? [document.scrollingElement] : [...document.querySelectorAll("body *")].filter((node) => node.clientHeight >= 120 && node.scrollHeight > node.clientHeight + 2);
    const node = root ? nodes[0] : nodes.find((each) => `${each.localName}${each.id ? `#${each.id}` : ""}${[...each.classList].slice(0, 3).map((c) => `.${c}`).join("")}` === name) ?? nodes[0];
    node.scrollTop = (node.scrollHeight - node.clientHeight) / 2;
  }, main.root, main.name).catch(() => {});
  const region = main.room > 0
    ? { x: main.xRight - main.room, y: main.y, w: main.room, h: main.clientHeight }
    : { x: main.xRight - 14, y: main.y, w: 14, h: main.clientHeight };
  const out = {};
  for (const scheme of ["light", "dark"]) {
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    // Over the view first, then away: a frame of another process keeps its thumb lit until the pointer moves in it again.
    await page.mouse.move(main.x + Math.min(main.width / 2, 300), main.y + main.clientHeight / 2);
    await pause(120);
    await page.mouse.move(4, 4);
    await pause(420);
    const away = await page.screenshot({ encoding: "base64" });
    if (shots && OUT) await fs.writeFile(path.join(OUT, `${shots}-${scheme}.png`), Buffer.from(away, "base64"));
    const rest = await barOf(decoder, away, region, scale);
    await page.mouse.move(main.x + Math.min(main.width / 2, 300), main.y + main.clientHeight / 2);
    await pause(220);
    const over = await barOf(decoder, await page.screenshot({ encoding: "base64" }), region, scale);
    let hover = null;
    const thumb = (over ?? rest)?.thumb;
    if (thumb) {
      await page.mouse.move(region.x + region.w - thumb.fromRight - thumb.width / 2, region.y + (thumb.top + thumb.bottom) / 2);
      await pause(280);
      hover = await barOf(decoder, await page.screenshot({ encoding: "base64" }), region, scale);
    }
    out[scheme] = { rest, over, hover };
    if (checkCanvas) {
      // Sample the actual margin beside the text. A dark scrollbar on a white page would still hide the white words.
      const margin = await barOf(decoder, away, { x: main.x + 8, y: main.y + 12, w: 10, h: 40 }, scale);
      const text = await main.frame.evaluate(() => getComputedStyle(document.querySelector("p")).color.match(/\d+/g).slice(0, 3).map(Number));
      out[scheme].canvas = { background: margin.track, text };
    }
  }
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await page.mouse.move(4, 4);
  return out;
}

async function checkPageBackground(t, page, frame, scale, bar) {
  for (const [scheme, dark] of [["light", false], ["dark", true]]) {
    const { background, text } = bar[scheme].canvas;
    t.check(background.every((v) => dark ? v < 50 : v > 220) && text.every((v) => dark ? v > 220 : v < 50)
      && close(background, bar[scheme].rest.track), `${scale}x web-dark: ${scheme} text contrasts with its canvas, track matches it`, JSON.stringify({ background, text, track: bar[scheme].rest.track }));
  }
  if (scale !== 2) return;
  const element = await frame.frameElement();
  const backdrop = () => element.evaluate((node) => getComputedStyle(node).backgroundColor);
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await pause(500);
  const dark = await backdrop();
  for (const [root, background] of [[false, "#212529"], [true, "linear-gradient(#135, #357)"]]) {
    const apply = (value) => frame.evaluate((root, value) => {
      (root ? document.documentElement : document.body).style.background = value;
    }, root, value);
    await apply(background);
    await pause(300);
    const painted = await backdrop();
    await apply("");
    await pause(300);
    const cleared = await backdrop();
    t.check(painted === "rgb(255, 255, 255)" && dark !== painted && cleared === dark,
      `web-dark: an author's ${background} disables the dark backdrop until cleared`, JSON.stringify({ dark, painted, cleared }));
  }
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

// What a reading says, shortly (the table in the progress file).
const colorOf = (rgb) => (rgb ? `#${rgb.map((value) => value.toString(16).padStart(2, "0")).join("")}` : "—");
const brief = (bar) => {
  if (!bar) return "none";
  const thumb = bar.thumb;
  return `${thumb ? `thumb ${thumb.width}px ${colorOf(thumb.color)}${thumb.rounded ? " round" : ""} ${thumb.fromRight}px in` : "no thumb"}, track ${colorOf(bar.track)}, arrows ${bar.arrows.top || bar.arrows.bottom ? "yes" : "no"}`;
};
const close = (a, b, by = 8) => Boolean(a && b) && a.every((value, at) => Math.abs(value - b[at]) <= by);

// The views (`key`, what it is, how it is reached in the window: `open(page, ctx)`, then the main scroller found as `pick` says).
function views(folder) {
  const row = (name) => `.section[data-folder="${folder.id}"] .row[data-path="${name}"]`;
  const press = (name) => async (page) => {
    await page.waitForSelector(row(name), { timeout: 15000 });
    await page.evaluate((selector) => document.querySelector(selector).click(), row(name));
  };
  const source = async (page) => {
    if (!await toggle({ page }, "source", false)) throw new Error(await page.evaluate(() => window.__toggleSaid));
    await page.waitForSelector('.tb-source-chip[aria-pressed="true"]', { timeout: 10000 });
  };
  const file = (key, what, name, more = {}) => ({ key, what, open: async (page) => { await press(name)(page); if (more.then) { await pause(1500); await more.then(page); } }, ...more });
  const gallery = async (page, ctx) => { await page.goto(`${ctx.home}#${ctx.link}`, { waitUntil: "load" }); };
  return [
    { key: "gallery", what: "Gallery 文档", open: gallery },
    { key: "gallery-source", what: "Gallery 文档的源码视图", open: async (page, ctx) => { await gallery(page, ctx); await pause(1500); await source(page); } },
    {
      // Before the database over the whole page, which hides the top bar and stays while only the address's hash changes.
      key: "history", what: "历史版本", open: async (page, ctx) => {
        await gallery(page, ctx);
        await pause(1500);
        await page.mouse.move(5, 600);
        await page.waitForSelector('.tb-right [aria-label="操作"]', { timeout: 10000 });
        await page.click('.tb-right [aria-label="操作"]');
        await page.waitForSelector(".menu .menu-item", { timeout: 5000 });
        await page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "历史版本")?.click());
      },
      pick: (found) => mainOf(found, { inside: (each) => /hist-frame/.test(each.frameClass) }),
      wait: (page) => page.waitForSelector(".hist-frame:not([data-pending])", { timeout: 15000 }).then(() => pause(1500)),
    },
    {
      key: "gallery-database-full", what: "多维表格整页", open: async (page, ctx) => {
        await gallery(page, ctx);
        await pause(1500);
        const frame = await ctx.reportFrame(page);
        await frame.click(".doc-database-app .tool-full");
        await frame.waitForSelector(".doc-database-app.is-full .tbl-wrap", { timeout: 10000 });
      },
      pick: (found) => mainOf(found, { inside: (each) => /tbl-wrap/.test(each.name) }),
    },
    file("md", "Markdown 文档视图", "长文.md"),
    file("md-source", "Markdown 源码视图", "长文.md", { then: source }),
    file("js", "代码（.js）", "代码.js"),
    file("txt", "纯文本（.txt）", "笔记.txt"),
    file("yaml", "YAML", "配置.yaml"),
    file("tex", "LaTeX", "论文.tex"),
    file("json", "JSON 树", "数据.json"),
    file("json-text", "JSON 源码视图", "数据.json", { then: source }),
    file("csv", "CSV", "表.csv"),
    file("csv-source", "CSV 源码视图", "表.csv", { then: source }),
    file("jsonl", "JSONL", "记录.jsonl"),
    file("xlsx", "Excel", "表格.xlsx"),
    file("pdf", "PDF", "文档.pdf"),
    file("image", "图片", "照片.jpg", { media: true }),
    file("audio", "音频", "声音.mp3", { media: true }),
    file("video", "视频", "视频.mp4", { media: true }),
    file("web", "普通网页（没定滚动条）", "网页.html", { shift: true }),
    file("web-dark", "普通网页（color-scheme: light dark，没定滚动条）", "暗色网页.html", { shift: true }),
    file("web-deep", "普通网页（深色底，没定滚动条）", "深底网页.html", { shift: true }),
    file("web-own", "普通网页（自己定了 ::-webkit-scrollbar）", "自定滚动条.html", { own: true, shift: true }),
    file("web-import", "普通网页（@import 里的 ::-webkit-scrollbar）", "引入滚动条.html", { own: true, shift: true }),
    file("web-own-color", "普通网页（自己定了 scrollbar-color）", "自定颜色.html", { own: true, shift: true }),
    file("web-source", "普通网页的源码视图", "网页.html", { then: source }),
    { key: "home", what: "自定义页（首页那样的）", open: async (page, ctx) => { await page.goto(`${ctx.home}#@longpage`, { waitUntil: "load" }); } },
    {
      // A dialog card of the workbench's: its thin bar as its menus' and lists' (read, not checked: docs/workbench.md "Scrollbars").
      key: "components", what: "设置 › 组件列表（对话框）", card: true, open: async (page, ctx) => {
        await gallery(page, ctx);
        await pause(1200);
        await openSettingsSection({ page }, "components");
      },
      pick: (found) => mainOf(found, { inside: (each) => /settings-scroll/.test(each.name) }),
    },
    {
      key: "writing", what: "设置 › 写作偏好", open: async (page, ctx) => {
        await gallery(page, ctx);
        await pause(1200);
        await openWriting({ page });
        await page.waitForSelector(".wp-editor:not([hidden]) iframe.pref-frame:not([data-pending])", { timeout: 10000 });
      },
      pick: (found) => mainOf(found, { inside: (each) => /pref-frame/.test(each.frameClass) }),
    },
  ];
}

export async function scrollLookFormats(t, { openHome, waitFor, workbenchPost }) {
  if (OUT) await fs.mkdir(OUT, { recursive: true });
  await t.agentEdit((text) => text.replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">滚动条</h1></header>
    ${DATABASE}
    ${lines(80, (at) => `<p>Gallery 文档的第 ${at} 段。</p>`)}
  </main>`));
  await t.agentEdit((text) => text.replace("Gallery 文档的第 1 段。", "Gallery 文档的第一段。"));
  await makePage(t);
  const folder = await makeFolder(t);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  t.check(await waitFor(t, () => t.page.evaluate((id) => Boolean(document.querySelector(`.section[data-folder="${id}"] .row`)), folder.id), 15000), "its rows");
  // 全部文件 on and its folder open: the pictures, the PDF, the sound and the video listed (and rows enough that the sidebar scrolls).
  const all = await t.page.evaluate(async (id) => { try { (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true); return true; } catch { return false; } }, folder.id);
  t.check(all, "全部文件 on");
  const list = views(folder).filter((view) => !ONLY.length || view.key === "gallery" || ONLY.includes(view.key));
  const ctx = {
    home: t.home(), link: t.link(),
    reportFrame: async (page) => {
      for (let round = 0; round < 60; round++) {
        for (const frame of page.frames()) if (!frame.isDetached() && frame.url().includes("/generated/") && (await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready")).catch(() => false))) return frame;
        await pause(150);
      }
      return null;
    },
  };
  const table = {};
  for (const scale of SCALES) {
    await t.withBrowser({ ignoreDefaultArgs: ["--hide-scrollbars"], defaultViewport: null, args: [`--force-device-scale-factor=${scale}`, "--window-size=1280,800"] }, async (browser) => {
      const page = await browser.newPage();
      page.on("pageerror", (error) => t.fail(String(error)));
      const decoder = await openDecoder(browser);
      await page.bringToFront();
      await page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
      await page.waitForSelector(`.section[data-folder="${folder.id}"] .row`, { timeout: 20000 });
      await page.evaluate(async (id) => { (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true); }, folder.id);
      await pause(800);
      await page.evaluate((selector) => document.querySelector(selector)?.click(), `.section[data-folder="${folder.id}"] .row[data-path="更多"]`);
      await pause(600);
      for (const view of list) {
        const seen = { what: view.what };
        try {
          await view.open(page, ctx);
          if (view.wait) await view.wait(page);
          let found = null;
          let main = null;
          for (let round = 0; round < (view.media ? 1 : 24) && !main; round++) {
            await pause(round ? 250 : 1200);
            found = await scrollersOf(page);
            main = view.pick ? view.pick(found) : mainOf(found);
          }
          const sidebar = mainOf(found, { inside: (each) => /sb-scroll/.test(each.name) });
          if (!main) seen.main = null;
          else {
            seen.main = { name: main.name, frame: main.frame === page.mainFrame() ? "workbench" : main.frame.url().replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "").slice(0, 60), room: main.room, scrollbarWidth: main.scrollbarWidth, scrollbarColor: main.scrollbarColor, webkit: main.webkit };
            seen.bar = await readBar(page, decoder, scale, main, scale === 2 && OUT ? view.key : null, view.key === "web-dark");
            if (view.key === "web-dark") await checkPageBackground(t, page, main.frame, scale, seen.bar);
            if (view.shift) seen.shift = await main.frame.evaluate(shiftOf);
            if (view.key === "web") {
              await main.frame.evaluate(() => {
                const style = document.createElement("style");
                style.textContent = "::-webkit-scrollbar { width: 8px; }";
                document.head.append(style);
              });
              await main.frame.waitForFunction(() => innerWidth - document.documentElement.clientWidth === 8, { timeout: 5000 });
              t.check(!(await main.frame.evaluate(shiftOf)).ours, `${scale}x web: a stylesheet added later takes over`);
            }
          }
          if (scale === 2 && view.key === "gallery" && sidebar) seen.sidebar = { name: sidebar.name, room: sidebar.room, scrollbarWidth: sidebar.scrollbarWidth, scrollbarColor: sidebar.scrollbarColor, webkit: sidebar.webkit };
          if (!main && OUT && scale === 2) for (const scheme of ["light", "dark"]) {
            await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
            await pause(500);
            await page.screenshot({ path: path.join(OUT, `${view.key}-${scheme}.png`) });
          }
          await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
        } catch (error) {
          seen.error = String(error?.message ?? error).split("\n")[0];
        }
        if (seen.error || (!seen.main && !view.media && !view.card)) t.fail(`${scale}x ${view.key}: ${seen.error ?? "main scroller not found"}`);
        if (view.media) t.check(!seen.main, `${scale}x ${view.key}: no scrolling`);
        await page.keyboard.press("Escape").catch(() => {});
        await page.keyboard.press("Escape").catch(() => {});
        (table[view.key] ??= {})[scale] = seen;
        console.log(`  ${scale}x ${view.key}: ${seen.error ?? (seen.main ? `${seen.main.name} in ${seen.main.frame}, room ${seen.main.room}, ${seen.main.scrollbarWidth}/${seen.main.scrollbarColor}${seen.main.webkit.length ? `, ${seen.main.webkit.join(" ")}` : ""}; light ${brief(seen.bar?.light?.rest)}; dark ${brief(seen.bar?.dark?.rest)}; hover ${brief(seen.bar?.light?.hover)}` : "nothing scrolls")}`);
      }
      await decoder.close().catch(() => {});
    });
  }
  if (OUT) await fs.writeFile(path.join(OUT, "looks.json"), `${JSON.stringify(table, (key, value) => (key === "frame" && typeof value === "object" ? undefined : value), 2)}\n`);

  // Each view's bar the Gallery document's, at each scale, light and dark: the room it takes, its thumb's width, colour (the track
  // its own page's background, the thumb within 8 of the document's over it), round ends and place, the arrows, shown at rest. The
  // document's of the ground under it: a page that is light in Gallery's dark too (a plain page's, the frame's white under it)
  // has the light one.
  for (const scale of SCALES) {
    const ours = table.gallery?.[scale]?.bar;
    if (!ours) { t.fail(`${scale}x: the Gallery document's bar not read`); continue; }
    for (const [key, byScale] of Object.entries(table)) {
      if (key === "gallery") continue;
      const seen = byScale[scale];
      if (!seen?.main || seen.error) continue; // nothing scrolls there (a picture, a sound, a video)
      const own = list.find((view) => view.key === key)?.own;
      if (list.find((view) => view.key === key)?.card) continue;
      const same = ["light", "dark"].every((scheme) => {
        const b = seen.bar?.[scheme]?.rest;
        const a = ours[b?.track && 0.2126 * b.track[0] + 0.7152 * b.track[1] + 0.0722 * b.track[2] >= 128 ? "light" : "dark"].rest;
        // Within a device pixel: at 1.5 the bar's 22.5 device pixels end on a whole one either way, a page's root and a frame's
        // element snapping it differently (its track is no color: the same to the eye).
        const near = Math.max(0.6, 1 / Number(scale) + 0.01);
        return a && b && a.thumb && b.thumb && Math.abs(a.width - b.width) <= near && Math.abs(a.thumb.width - b.thumb.width) <= near
          && Math.abs(a.thumb.fromRight - b.thumb.fromRight) <= near && close(a.thumb.color, b.thumb.color) && a.thumb.rounded === b.thumb.rounded
          && (a.arrows.top || a.arrows.bottom) === (b.arrows.top || b.arrows.bottom);
      });
      if (own && seen.shift) t.check(!seen.shift.ours, `${scale}x ${key}: Gallery's rule taken back from a page that says its own`, JSON.stringify(seen.shift));
      if (!own && seen.shift) t.check(seen.shift.ours && seen.shift.most === 0 && seen.shift.paragraphs > 10, `${scale}x ${key}: Gallery's scrollbar on the page moves none of its words (0px)`, JSON.stringify(seen.shift));
      if (own) {
        const expected = key === "web-own-color" ? [60, 120, 220] : [220, 60, 60];
        t.check(!same && ["light", "dark"].every((scheme) => close(seen.bar?.[scheme]?.rest?.thumb?.color, expected)),
          `${scale}x ${key}: a page that says its own scrollbar keeps it`, `${brief(seen.bar?.light?.rest)} | ${brief(seen.bar?.dark?.rest)}`);
      }
      else t.check(same, `${scale}x ${key} (${seen.what}): its bar the Gallery document's, light and dark`, `${brief(seen.bar?.light?.rest)} | ${brief(seen.bar?.dark?.rest)} — the document's: ${brief(ours.light.rest)} | ${brief(ours.dark.rest)}`);
    }
  }
}
