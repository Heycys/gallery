import fs from "node:fs/promises";
import path from "node:path";
import { KEYS } from "../../../src/shared/renamed-storage.mjs";
import { decodePng, encodePng, SCALES, SCHEMES } from "../shift-meter.mjs";
import { openFile } from "./format-bar-order.mjs";

// formatBarMoreSteady (the user's 2026-12-18: 选中文字的选项卡，点击更多，出现的二级选项卡，里面的图标会突然往下偏移一两个像素点): what stands
// in 更多's list of the format bar, its icons and their words, stays where it is drawn from the first frame of the list's
// appearance to half a second after it (its gray last line, 拖拽可自定义位置, too), at every screen scale (1, 1.25, 1.5, 2: Chrome's --force-device-scale-factor in a
// window of its own, as a reader's screen is, never an emulated scale) and in either theme, on a Gallery document and on a
// Markdown page. The appearance (ui.mjs appear: from .96 and transparent, 140ms) is frozen at every 10ms of it and let finish;
// in each picture each row's icon and words are found by their ink (the pixels off the card's colour round them, their
// centre weighted by how far off), and where each should be is the finished card's, scaled as the card is at that moment
// (the icon's box as the page lays it out then: its centre, and the ink's offset from it times the scale). A row off by half a
// device pixel or more in any frame fails: the list drawn on a layer of its own while it grows and on the page's once grown
// put its words and icons on other device pixels (0.3 to 1 px), so they jumped as it settled. GALLERY_FORMAT_BAR_STEADY=<folder>
// writes each frame of the list and the numbers measured.

const OUT = process.env.GALLERY_FORMAT_BAR_STEADY ?? "";
const BAR = ".ge-format:not(.ge-cell-bar):not([hidden])";
const LIMIT = 0.5; // device px: no ink moved by this much (0 when rounded to the screen's pixels)
const DOCS = [
  ["gallery", "格式条.html", `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="gallery:format" content="1">
<title>格式条</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">格式条试验</h1></header>
  <p>第一段的话，选中这几个字看格式条。</p>
  <p>第二段的话，后面还有字。</p>
</main>
</body>
</html>
`],
  ["markdown", "格式条.md", "# 格式条试验\n\n第一段的话，选中这几个字看格式条。\n\n第二段的话，后面还有字。\n"],
];

// Where 更多's rows draw their icon and words (CSS px of the viewport, as the page lays them out now, its growth included), the
// list's opacity, and the card round them.
const layout = (BAR) => {
  const list = document.querySelector(`${BAR} .ge-more`);
  const box = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
  const rows = [...list.querySelectorAll(":scope > .ge-more-item")].filter((row) => !row.hidden && row.getClientRects().length > 0).map((row) => {
    const icon = row.querySelector(":scope > svg, :scope > .ge-ink-sample");
    const label = row.querySelector(":scope > span:not(.ge-ink-sample)");
    const range = document.createRange();
    range.selectNodeContents(label);
    return { id: row.dataset.tool ?? "reset", icon: box(icon), words: box(range), row: box(row) };
  });
  // Its last line, words alone.
  const hint = list.querySelector(":scope > .ge-more-hint");
  if (hint) {
    const range = document.createRange();
    range.selectNodeContents(hint);
    rows.push({ id: "hint", icon: null, words: box(range), row: box(hint) });
  }
  return { rows, list: box(list), opacity: Number(getComputedStyle(list).opacity) };
};

// The ink inside `rect` (CSS px) of `image` (device px, `dpr`): the pixels that differ from the colour round it (the median of
// a ring just outside it) by more than `floor`, weighted by how much; their centre (device px) and weight, or null.
function inkOf(image, rect, dpr, floor) {
  const x0 = Math.max(0, Math.floor(rect.left * dpr) - 1), x1 = Math.min(image.width, Math.ceil(rect.right * dpr) + 1);
  const y0 = Math.max(0, Math.floor(rect.top * dpr) - 1), y1 = Math.min(image.height, Math.ceil(rect.bottom * dpr) + 1);
  const at = (x, y) => (y * image.width + x) * 4;
  const ring = [];
  for (let x = x0; x < x1; x++) for (const y of [y0, y1 - 1]) ring.push(at(x, y));
  for (let y = y0; y < y1; y++) for (const x of [x0, x1 - 1]) ring.push(at(x, y));
  const median = (channel) => ring.map((index) => image.data[index + channel]).sort((a, b) => a - b)[ring.length >> 1];
  const ground = [median(0), median(1), median(2)];
  let weight = 0, sx = 0, sy = 0;
  for (let y = y0 + 1; y < y1 - 1; y++) {
    for (let x = x0 + 1; x < x1 - 1; x++) {
      const index = at(x, y);
      const off = (Math.abs(image.data[index] - ground[0]) + Math.abs(image.data[index + 1] - ground[1]) + Math.abs(image.data[index + 2] - ground[2])) / 3;
      if (off <= floor) continue;
      weight += off;
      sx += off * (x + 0.5);
      sy += off * (y + 0.5);
    }
  }
  return weight > 0 ? { x: sx / weight, y: sy / weight, weight } : null;
}

/** The format bar's 更多 opened over the words of `page` (an address), its appearance frozen at each 10ms and let finish: every frame's pictures and layout. */
async function framesOf(page, address) {
  await page.goto(address, { waitUntil: "load" });
  await page.waitForSelector("html[data-ge-editing][data-ge-save]", { timeout: 20000 });
  await page.evaluate(() => document.fonts?.ready.then(() => true));
  await page.mouse.move(2, 2);
  await page.evaluate(() => {
    const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes("第一段的话"));
    host.scrollIntoView({ block: "center" });
    host.focus();
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const at = node.data.indexOf("选中这几个字");
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 6);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return;
    }
  });
  await page.waitForSelector(BAR, { timeout: 5000 });
  await new Promise((resolve) => setTimeout(resolve, 400));
  // 更多 clicked; its list's appearance held at its start.
  const timing = await page.evaluate((BAR) => {
    document.querySelector(`${BAR} .ge-format-row > .ge-tool[data-tool="more"]`).click();
    const animation = document.querySelector(`${BAR} .ge-more`).getAnimations().find((each) => each.id === "ge-appear") ?? null;
    animation?.pause();
    window.__steady = animation;
    return animation ? { duration: animation.effect.getComputedTiming().duration } : null;
  }, BAR);
  const frame = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const shot = async (name) => {
    await frame();
    const look = await page.evaluate(layout, BAR);
    const png = Buffer.from(await page.screenshot({ type: "png", captureBeyondViewport: false }));
    return { name, look, png };
  };
  const frames = [];
  if (timing) {
    const steps = [];
    for (let ms = 0; ms < timing.duration; ms += 10) steps.push(ms);
    steps.push(timing.duration - 1);
    for (const ms of steps) {
      await page.evaluate((ms) => { window.__steady.currentTime = ms; }, ms);
      frames.push(await shot(`${ms}ms`));
    }
    await page.evaluate(() => window.__steady.finish());
  }
  frames.push(await shot("done"));
  await new Promise((resolve) => setTimeout(resolve, 150));
  frames.push(await shot("done+150ms"));
  await new Promise((resolve) => setTimeout(resolve, 350));
  frames.push(await shot("done+500ms"));
  return { frames, animated: Boolean(timing) };
}

/**
 * Each frame's rows measured against the last (`done+500ms`, the list at rest): for its icon and its words, how far (device px)
 * their ink stands from where the card at rest, scaled as the frame's is, puts it. Frames under 35% opaque are passed over
 * (too faint to find ink in). { frames: [{ name, opacity, worst, rows: [{ id, icon: [dx, dy], words: [dx, dy] }] }], worst }.
 */
function measure(frames, dpr) {
  const images = frames.map(({ png }) => decodePng(png));
  const rest = frames.at(-1);
  const restImage = images.at(-1);
  const restInk = rest.look.rows.map((row) => ({ icon: row.icon && inkOf(restImage, row.icon, dpr, 8), words: inkOf(restImage, row.words, dpr, 8) }));
  const centre = (rect) => ({ x: (rect.left + rect.width / 2) * dpr, y: (rect.top + rect.height / 2) * dpr });
  const out = [];
  let worst = 0;
  frames.forEach(({ name, look }, index) => {
    if (look.opacity < 0.35 || look.rows.length !== rest.look.rows.length) return;
    const scale = look.list.width / rest.look.list.width;
    const rows = look.rows.map((row, at) => {
      const off = {};
      for (const part of ["icon", "words"]) {
        if (!row[part]) continue;
        const found = inkOf(images[index], row[part], dpr, 8 * look.opacity);
        const was = restInk[at][part];
        if (!found || !was) { off[part] = null; continue; }
        const [now, then] = [centre(row[part]), centre(rest.look.rows[at][part])];
        off[part] = [found.x - (now.x + scale * (was.x - then.x)), found.y - (now.y + scale * (was.y - then.y))].map((value) => Math.round(value * 100) / 100);
        worst = Math.max(worst, ...off[part].map(Math.abs));
      }
      return { id: row.id, ...off };
    });
    const frameWorst = Math.max(0, ...rows.flatMap((row) => [...(row.icon ?? []), ...(row.words ?? [])].map(Math.abs)));
    out.push({ name, opacity: Math.round(look.opacity * 100) / 100, scale: Math.round(scale * 10000) / 10000, worst: frameWorst, rows });
  });
  return { frames: out, worst };
}

// formatBarMoreSteady: see the top of this file.
export async function formatBarMoreSteady(t, context) {
  const addresses = [];
  for (const [kind, name, text] of DOCS) addresses.push([kind, (await openFile(t, context, `steady-${kind}`, name, text)).address]);
  const origin = new URL(t.home()).origin;
  const report = [];
  for (const scale of SCALES) {
    const args = [`--force-device-scale-factor=${scale}`, "--window-size=1100,760", "--window-position=0,0", "--disable-features=CalculateNativeWinOcclusion"];
    await t.withBrowser({ headless: false, defaultViewport: null, args }, async (browser) => {
      const page = (await browser.pages())[0] ?? (await browser.newPage());
      for (const scheme of SCHEMES) {
        await page.evaluateOnNewDocument((key, scheme, origin) => {
          if (location.origin !== origin) return;
          try {
            localStorage.setItem(key, JSON.stringify(scheme));
            localStorage.setItem("gallery:preferences", JSON.stringify({ editFrame: false, showChanges: false }));
          } catch {}
        }, KEYS.theme, scheme, origin);
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
        for (const [kind, address] of addresses) {
          const { frames, animated } = await framesOf(page, address);
          const dpr = await page.evaluate(() => devicePixelRatio);
          const result = measure(frames, dpr);
          const label = `${kind} ${scale}× ${scheme}`;
          report.push({ label, dpr, animated, worst: result.worst, frames: result.frames.map(({ name, opacity, scale, worst }) => `${name}:${worst}`).join(" ") });
          t.check(animated && result.frames.length >= 10, `${label}: 更多's list grows in, its frames measured`, JSON.stringify({ animated, measured: result.frames.length }));
          t.check(result.worst < LIMIT, `${label}: every icon and word of 更多 where the list at rest puts it, every frame (under ${LIMIT} device px)`, JSON.stringify({ worst: result.worst, frames: result.frames.filter((each) => each.worst >= LIMIT).slice(0, 3) }));
          if (OUT) {
            const dir = path.join(OUT, `${kind}-${String(scale).replace(".", "_")}x-${scheme}`);
            await fs.mkdir(dir, { recursive: true });
            await fs.writeFile(path.join(dir, "measure.json"), JSON.stringify(result, null, 1));
            // Each frame cut round the list, as an animated PNG (frames.png) and one by one.
            const rest = frames.at(-1).look.list;
            const clip = { x: Math.max(0, Math.floor((rest.left - 12) * dpr)), y: Math.max(0, Math.floor((rest.top - 12) * dpr)), width: Math.ceil((rest.width + 24) * dpr), height: Math.ceil((rest.height + 24) * dpr) };
            const cut = frames.map(({ png }) => {
              const image = decodePng(png);
              const data = Buffer.alloc(clip.width * clip.height * 4);
              for (let y = 0; y < clip.height; y++) image.data.copy(data, y * clip.width * 4, ((clip.y + y) * image.width + clip.x) * 4, ((clip.y + y) * image.width + clip.x + clip.width) * 4);
              return { width: clip.width, height: clip.height, data };
            });
            await fs.writeFile(path.join(dir, "frames.png"), encodePng(cut, cut.map(() => 120)));
            for (const [index, image] of cut.entries()) await fs.writeFile(path.join(dir, `${String(index).padStart(2, "0")}-${frames[index].name}.png`), encodePng([image]));
          }
        }
      }
    });
  }
  if (OUT) await fs.writeFile(path.join(OUT, "report.json"), JSON.stringify(report, null, 1));
  console.log(report.map(({ label, worst }) => `${label}: ${worst}`).join("\n"));
}
