import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { pickLanguage } from "./menu-tidy.mjs";
import { fakeDesktop, move } from "./split-view-nav.mjs";

// Gallery HTML and Markdown offer three size presets. Text and source views use numeric controls.
// Optional GALLERY_LOOK_SIZE_SHOTS and GALLERY_LOOK_SIZE_SHOTS_ONLY capture light and dark menus.
const SHOTS = process.env.GALLERY_LOOK_SIZE_SHOTS ?? "";
const SHOTS_ONLY = process.env.GALLERY_LOOK_SIZE_SHOTS_ONLY === "1";

const DOC = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>季度回顾</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">季度回顾</h1></header>
  <p>这一季做了三件事：把编辑器的保存改快，把文件夹接进侧栏，把导出做成一个离线文件。</p>
  <h2>做得好的</h2>
  <p>保存从十五秒降到两秒多，读者几乎感觉不到它在存。</p>
  <p>侧栏里可以直接添加本地文件夹，Markdown 打开就能改。</p>
</main>
</body>
</html>
`;
const NOTE = "# 读书笔记\n\n这一段写在 Markdown 里，看看字号换了以后读起来怎样。\n\n## 摘要\n\n第二段：好的排版让人愿意读下去。\n";
const TXT = "一篇普通的文字，读起来舒服。\n第二行写着别的事。\n".repeat(20);

const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;
const say = (value) => JSON.stringify(value);

// The page of file `id` shown in the workbench once `ready` is in it, else null.
async function pageOf(t, waitFor, id, ready, timeout = 20000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/generated/${id}.html`) || frame.isDetached()) continue;
      try {
        const element = await frame.frameElement().catch(() => null);
        if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending") && node.getBoundingClientRect().width > 0).catch(() => false))) continue;
        if (await frame.evaluate((ready) => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(ready)), ready).catch(() => false)) found = frame;
      } catch {
        continue;
      }
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const DOC_READY = "html[data-ge-editing][data-ge-save] main p";
const TEXT_READY = "[data-tv-editor] .cm-content";

// The 更多 › 字体与布局 card opened by the pointer (in pane `pane`'s top bar when two show).
async function openLook(t, pane = null) {
  const more = pane ? `.report-pane[data-pane="${pane}"] .topbar :is(.icon-btn[aria-label="操作"], .icon-btn[aria-label="Actions"])` : '.topbar :is(.icon-btn[aria-label="操作"], .icon-btn[aria-label="Actions"])';
  await t.page.mouse.move(5, 600);
  await t.page.click(more);
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.page.hover('.menu-item[data-key="look"]').catch(() => {});
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "字体与布局" || node.querySelector(".mi-label")?.textContent === "Font and layout")?.click());
  await t.page.waitForSelector(".menu.look-menu", { timeout: 5000 });
  await t.sleep(250);
}
async function closeMenus(t) {
  for (let tries = 0; tries < 4 && (await t.page.evaluate(() => Boolean(document.querySelector(".menu")))); tries++) await t.press("Escape");
  await t.sleep(250);
}
// The card's 字体大小 row as drawn.
const rowOf = (t) => t.page.evaluate(() => {
  const card = document.querySelector(".menu.look-menu");
  const buttons = [...card.querySelectorAll('button[data-look="size"]')];
  const box = card.getBoundingClientRect();
  return {
    heads: [...card.querySelectorAll(".menu-head")].map((node) => node.textContent),
    words: buttons.map((node) => node.textContent),
    selected: buttons.filter((node) => node.getAttribute("aria-checked") === "true").map((node) => node.dataset.value),
    fits: buttons.every((node) => {
      const { left, right } = node.getBoundingClientRect();
      return left >= box.left && right <= box.right && node.scrollWidth <= node.clientWidth;
    }),
    numeric: Boolean(card.querySelector("[data-look-step], [data-look-size-number]")),
  };
});

const bodyOf = (frame) => frame.evaluate(() => getComputedStyle(document.querySelector("main p")).fontSize).catch(() => null);
const lookKept = async (t, id) => JSON.parse(await fs.readFile(path.join(t.root, "data", "documents", id, "meta.json"), "utf8").catch(() => "{}")).look ?? null;
async function chooseSize(t, size) {
  await t.page.click(`.menu.look-menu button[data-look="size"][data-value="${size}"]`);
  await t.sleep(300);
}

const footOf = (t) => t.page.evaluate(() => {
  const card = document.querySelector(".menu.look-menu");
  const c = card?.getBoundingClientRect();
  const buttons = card ? [...card.querySelectorAll("[data-look-save], [data-look-apply]")] : [];
  return {
    card: c ? { left: c.left, right: c.right, width: c.width } : null,
    words: buttons.map((node) => node.textContent),
    buttons: buttons.map((node) => {
      const b = node.getBoundingClientRect();
      const words = node.querySelector(".look-apply-words") ?? node;
      const w = words.getBoundingClientRect();
      return {
        left: +(b.left - c.left).toFixed(2), right: +(c.right - b.right).toFixed(2), top: +b.top.toFixed(2), bottom: +b.bottom.toFixed(2), width: +b.width.toFixed(2),
        fits: node.scrollWidth <= node.clientWidth && words.scrollWidth <= words.clientWidth,
        wordsIn: w.left >= b.left - 0.5 && w.right <= b.right + 0.5, wordsLeft: +(w.left - c.left).toFixed(2), wordsRight: +(c.right - w.right).toFixed(2),
      };
    }),
  };
});
// Whether a foot of `count` buttons is drawn as it should: each a row of its own (one under the other, none beside), as wide as the
// card's rows (3px in from its padding each side, the same for each), inside it, its words whole and in it.
function footFits(foot, count) {
  const { buttons } = foot;
  if (!foot.card || buttons.length !== count) return false;
  const wide = buttons.every((b) => b.left >= 0 && b.right >= 0 && Math.abs(b.left - buttons[0].left) < 0.5 && Math.abs(b.width - buttons[0].width) < 0.5 && b.width >= foot.card.width - 20);
  const stacked = buttons.every((b, at) => at === 0 || b.top >= buttons[at - 1].bottom - 0.5);
  return wide && stacked && buttons.every((b) => b.fits && b.wordsIn && b.wordsLeft >= 0 && b.wordsRight >= 0);
}

// The workbench's language by the sidebar's 设置 › 界面语言 ("English" or "中文", named 简体中文), the folder's file listed again.
async function toLanguage(t, folder, to) {
  await t.page.goto(t.home(), { waitUntil: "load" });
  await t.page.waitForSelector(docRow(folder, "季度回顾.html"), { timeout: 15000 });
  await pickLanguage(t, to);
  await t.page.waitForFunction((to) => document.querySelector(".ws-name")?.textContent === (to === "English" ? "Settings" : "设置"), { timeout: 20000 }, to).catch(() => {});
  await t.page.waitForSelector(docRow(folder, "季度回顾.html"), { timeout: 15000 });
}

// The text page's 显示 card opened (its top bar's tool), its frame.
async function openShow(t, frame) {
  const shown = () => frame.evaluate(() => Boolean(document.querySelector(".ge-pop")?.getBoundingClientRect().width)).catch(() => false);
  if (!(await shown())) {
    await t.page.click('.topbar .tb-data-tool[data-tool="view"]');
    await t.sleep(400);
  }
  return shown();
}

// ---------- pictures ----------
const pad = 18;
async function cardClip(t, frame = null) {
  const rect = frame
    ? await (async () => {
      const at = await (await frame.frameElement()).boundingBox();
      const card = await frame.evaluate(() => document.querySelector(".ge-pop")?.getBoundingClientRect().toJSON() ?? null);
      return at && card ? { x: at.x + card.x, y: at.y + card.y, width: card.width, height: card.height } : null;
    })()
    : await t.page.evaluate(() => document.querySelector(".menu.look-menu")?.getBoundingClientRect().toJSON() ?? null);
  if (!rect) return null;
  const view = await t.page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const x = Math.max(0, Math.floor(rect.x - pad));
  const y = Math.max(0, Math.floor(rect.y - pad));
  return { x, y, width: Math.min(view.width - x, Math.ceil(rect.width + 2 * pad)), height: Math.min(view.height - y, Math.ceil(rect.height + 2 * pad)) };
}
async function snap(t, name, frame = null, { full = true } = {}) {
  await fs.mkdir(SHOTS, { recursive: true });
  const clip = await cardClip(t, frame);
  if (clip) await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`), clip, captureBeyondViewport: false });
  if (full) await t.page.screenshot({ path: path.join(SHOTS, `${name}-window.png`), captureBeyondViewport: false });
  return clip ? path.join(SHOTS, `${name}.png`) : null;
}
// Pictures `files` side by side under their names (a page of their own, at the scale they were taken).
async function sideBySide(t, name, files, scheme) {
  const shown = [];
  for (const [label, file] of files) if (file) shown.push([label, `data:image/png;base64,${(await fs.readFile(file)).toString("base64")}`]);
  if (!shown.length) return;
  const sheet = await t.page.browserContext().newPage();
  try {
    await sheet.setViewport({ width: 1600, height: 900, deviceScaleFactor: 1 });
    const dark = scheme === "dark";
    await sheet.setContent(`<!DOCTYPE html><html><body style="margin:0;padding:24px;background:${dark ? "#191919" : "#f7f7f5"};font:600 26px system-ui,sans-serif;color:${dark ? "#ddd" : "#333"}">
      <div style="display:flex;gap:40px;align-items:flex-start">${shown.map(([label, src]) => `<figure style="margin:0"><figcaption style="margin:0 0 12px">${label}</figcaption><img src="${src}" style="display:block"></figure>`).join("")}</div></body></html>`);
    await sheet.evaluate(() => Promise.all([...document.images].map((img) => img.decode())));
    await sheet.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  } finally {
    await sheet.close();
  }
}

async function takeShots(t, waitFor, folder, ids, entries) {
  await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
  const open = async (name, ready) => {
    await closeMenus(t);
    await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, name));
    const frame = await pageOf(t, waitFor, ids[name], ready);
    await t.sleep(600);
    return frame;
  };
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    const cards = {};
    for (const [kind, name] of [["gallery", "季度回顾.html"], ["markdown", "读书笔记.md"]]) {
      if (!(await open(name, DOC_READY))) { t.check(false, `${kind} opened for the pictures`); continue; }
      await openLook(t);
      await chooseSize(t, "default");
      await t.page.mouse.move(140, 860);
      await t.sleep(400);
      cards[kind] = await snap(t, `${kind}-default-${scheme}`);
      for (const size of ["large", "small"]) {
        await chooseSize(t, size);
        await t.page.mouse.move(140, 860);
        await t.sleep(500);
        await snap(t, `${kind}-${size}-${scheme}`, null, { full: kind === "gallery" });
      }
      await chooseSize(t, "default");
      await t.page.hover('.menu.look-menu button[data-look="size"][data-value="large"]');
      await t.sleep(300);
      await snap(t, `${kind}-hover-large-${scheme}`, null, { full: false });
      // Tab to the default preset.
      await t.page.mouse.move(140, 860);
      await t.page.focus(".menu.look-menu [data-menu-focus]").catch(() => {});
      for (let at = 0; at < 8; at++) {
        if (await t.page.evaluate(() => document.activeElement?.matches?.('button[data-look="size"][data-value="default"]'))) break;
        await t.page.keyboard.press("Tab");
        await t.sleep(80);
      }
      await t.sleep(250);
      await snap(t, `${kind}-keys-default-${scheme}`, null, { full: false });
      await closeMenus(t);
    }
    const text = await open("说明.txt", TEXT_READY);
    if (text && (await openShow(t, text))) {
      await t.page.mouse.move(140, 860);
      await t.sleep(400);
      cards.text = await snap(t, `text-default-${scheme}`, text);
    } else t.check(false, "the text page's 显示 for the pictures");
    await closeMenus(t);
    await t.page.keyboard.press("Escape").catch(() => {});
    await sideBySide(t, `side-by-side-${scheme}`, [["Gallery 文档 · 字体与布局", cards.gallery], ["Markdown · 字体与布局", cards.markdown], ["文本文件 · 显示", cards.text]], scheme);
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);

  // A narrow window: the card where it fits.
  await t.page.setViewport({ width: 760, height: 760, deviceScaleFactor: 2 });
  await t.sleep(500);
  if (await open("季度回顾.html", DOC_READY)) {
    await openLook(t);
    await t.page.mouse.move(40, 740);
    await t.sleep(300);
    await snap(t, "gallery-narrow-light");
    await closeMenus(t);
  }
  await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
  await t.sleep(500);

  // The English workbench.
  await toLanguage(t, folder, "English");
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    if (await open("季度回顾.html", DOC_READY)) {
      await openLook(t);
      await t.page.mouse.move(140, 860);
      await t.sleep(300);
      const gallery = await snap(t, `english-gallery-${scheme}`, null, { full: false });
      await closeMenus(t);
      const text = await open("说明.txt", TEXT_READY);
      const shown = text && (await openShow(t, text)) ? await snap(t, `english-text-${scheme}`, text, { full: false }) : null;
      await closeMenus(t);
      await sideBySide(t, `english-side-by-side-${scheme}`, [["Gallery document · Font and layout", gallery], ["Text file · View", shown]], scheme);
    }
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await toLanguage(t, folder, "中文");
  await t.page.setViewport({ width: 1280, height: 900 });
}

// Two panes (a window told it is the desktop app's: split-view-nav.mjs fakeDesktop; the web's workbench has one): the Gallery document
// on the left, the Markdown page opened to its side; the card of the top bar (the focus pane's, the right one), light and dark.
async function splitShots(t, waitFor, folder, ids, entries) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1400, height: 860, deviceScaleFactor: 2 });
  await t.page.goto(t.home(), { waitUntil: "load" });
  await t.page.waitForSelector(docRow(folder, "季度回顾.html"), { timeout: 15000 });
  await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, "季度回顾.html"));
  if (!(await pageOf(t, waitFor, ids["季度回顾.html"], DOC_READY))) return void console.log("  (two panes: the document not opened)");
  await t.sleep(1200);
  const moved = await move(t, "openToSide", { kind: "document", slug: entries["读书笔记.md"] }).catch((error) => error.message);
  if (moved !== true || !(await pageOf(t, waitFor, ids["读书笔记.md"], DOC_READY, 10000))) return void console.log(`  (two panes not opened: ${moved})`);
  await t.sleep(800);
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    await openLook(t);
    await t.page.mouse.move(140, 840);
    await t.sleep(300);
    await snap(t, `split-focus-right-${scheme}`);
    await closeMenus(t);
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.page.setViewport({ width: 1280, height: 900 });
}

export async function lookSizeRow(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "look-size");
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "季度回顾.html"), DOC);
  await fs.writeFile(path.join(root, "读书笔记.md"), NOTE);
  await fs.writeFile(path.join(root, "说明.txt"), TXT);
  const folder = { root, id: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  const ids = {};
  const entries = {};
  for (const name of ["季度回顾.html", "读书笔记.md", "说明.txt"]) {
    await t.page.waitForSelector(docRow(folder, name), { timeout: 10000 });
    ids[name] = await t.page.evaluate(async (id, name) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents?.find((each) => each.path === name)?.id ?? null, folder.id, name);
    entries[name] = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, docRow(folder, name));
  }
  t.check(Object.values(ids).every(Boolean), "the three files have their ids", say(ids));
  const open = async (name, ready = DOC_READY) => {
    await closeMenus(t);
    await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, name));
    const frame = await pageOf(t, waitFor, ids[name], ready);
    await t.sleep(400);
    return frame;
  };

  if (SHOTS) {
    await takeShots(t, waitFor, folder, ids, entries);
    // The pictures left every size as it was (默认).
    if (SHOTS_ONLY) return void (await splitShots(t, waitFor, folder, ids, entries));
    await openHome(t);
    await t.page.waitForSelector(docRow(folder, "季度回顾.html"), { timeout: 10000 });
  }

  for (const [kind, name] of [["a Gallery document", "季度回顾.html"], ["a Markdown page", "读书笔记.md"]]) {
    const id = ids[name];
    const frame = await open(name);
    t.check(Boolean(frame), `${kind} opened`);
    if (!frame) continue;
    await openLook(t);
    const row = await rowOf(t);
    t.check(row.heads.join() === "字体,字体大小,正文宽度,正文间距" && row.words.join() === "偏小,默认,偏大" && row.selected.join() === "default" && !row.numeric && row.fits, `${kind}: three presets in their own section`, say(row));
    await frame.evaluate(() => { window.__lookSizeKept = true; });
    for (const [size, px] of [["small", 15], ["large", 18], ["default", 16]]) {
      await chooseSize(t, size);
      t.check(await waitFor(t, async () => (await bodyOf(frame)) === px + "px" && (await lookKept(t, id))?.size === size && (await rowOf(t)).selected.join() === size, 5000), `${kind}: ${size} selected and saved`, say(await rowOf(t)));
    }
    t.check(await frame.evaluate(() => window.__lookSizeKept === true), `${kind}: no reload`);
    await t.page.focus('.look-card [data-look="size"][data-value="small"]');
    await t.page.keyboard.press("ArrowRight");
    await t.page.keyboard.press("ArrowRight");
    await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await bodyOf(frame)) === "18px", 5000), `${kind}: keyboard selection`);
    await t.page.keyboard.press("ArrowLeft");
    await t.page.keyboard.press("Space");
    t.check(await waitFor(t, async () => (await bodyOf(frame)) === "16px", 5000), `${kind}: back to default`);
    const foot = await footOf(t);
    t.check(footFits(foot, 1) && foot.words.join() === "设置为全局默认", `${kind}: only the global default button`, say(foot));
    await closeMenus(t);
  }

  // Plain text keeps one-pixel controls and the full range.
  {
    const text = await open("说明.txt", TEXT_READY);
    const shown = text && (await openShow(t, text));
    t.check(Boolean(shown), "the text page's 显示 opened");
    if (shown) {
      const said = () => text.evaluate(() => ({ number: document.querySelector(".ge-pop [data-text-size-number]")?.textContent ?? null, up: Boolean(document.querySelector('.ge-pop [data-text-step="up"]')?.disabled), down: Boolean(document.querySelector('.ge-pop [data-text-step="down"]')?.disabled) }));
      const press = async (way) => {
        const before = (await said()).number;
        await text.evaluate((way) => document.querySelector(`.ge-pop [data-text-step="${way}"]`)?.click(), way);
        await waitFor(t, async () => (await said()).number !== before, 3000);
      };
      const count = async (way) => {
        let presses = 0;
        for (; presses < 30 && !(await said())[way]; presses++) await press(way);
        return presses;
      };
      const ups = await count("up");
      const downs = await count("down");
      for (let at = 0; at < 30 && (await said()).number !== "15.5"; at++) await press("up"); // back to its default
      t.check(ups === 15 && downs === 18 && (await said()).number === "15.5", "the text page: fifteen presses up from its default, eighteen from there to its least", say({ ups, downs, now: await said() }));
    }
    await closeMenus(t);
    await t.page.keyboard.press("Escape").catch(() => {});
  }

  // Chinese and English controls still fit at common display scales.
  for (const language of ["English", "中文"]) {
    await toLanguage(t, folder, language);
    const english = language === "English";
    for (const scale of [1, 1.25, 1.5, 2]) {
      await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: scale });
      const name = scale === 1 || scale === 1.5 ? "季度回顾.html" : "读书笔记.md";
      if (!await open(name)) { t.check(false, `${name} opened in ${language}`); continue; }
      await openLook(t);
      const row = await rowOf(t);
      const foot = await footOf(t);
      t.check(row.fits && row.words.join() === (english ? "Smaller,Default,Larger" : "偏小,默认,偏大"), `${name} at ${scale}: labels fit`, say(row));
      t.check(footFits(foot, 1) && foot.words.join() === (english ? "Set as global default" : "设置为全局默认"), `${name} at ${scale}: footer fits`, say(foot));
      await closeMenus(t);
    }
  }
  await t.page.setViewport({ width: 1280, height: 900 });
  if (SHOTS) await splitShots(t, waitFor, folder, ids, entries);
}
