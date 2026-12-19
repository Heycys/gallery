import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { KEYS } from "../../../src/shared/renamed-storage.mjs";

// The workbench's polish of 2026-12-13 (block E):
//   polishSidebar   the Markdown icon without the short bar at its top; a page row's gap at its right the same as at its left, in a
//                   browser that draws a scrollbar (a long list: the scrollbar's room used to be the right gap's extra); the sidebar's
//                   新建 menu standing at its button and opening to the right.
//   polishToasts    every toast at the bottom in the middle (none at the bottom left): a file moved to the system's bin, a conversion.
//   polishNetBar    the bar 这个页面要联网…: 文件夹设置 in it a button that opens that folder's card with 允许联网 in focus.
//   polishIsolated  隔离预览 in 更多 only for a document with a script, an inline handler or a javascript: link Gallery does not run;
//                   its page drawn with the page's scrollbar and dark from its first frame.
//   polishExternal  在外部编辑器中打开 not in a Gallery document's 更多 nor its row's menu; a Markdown file's and a CSV's 更多 have it still,
//                   their rows' menus not (the user's 2026-12-17: the sidebar's rows tidied).
// With GALLERY_POLISH_SHOTS=<folder> they save their pictures there (<name>-light.png, <name>-dark.png).

const SHOTS = process.env.GALLERY_POLISH_SHOTS ?? "";
if (SHOTS) await fs.mkdir(SHOTS, { recursive: true });
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const scheme = (page, value) => page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
// A picture of its own for each theme (the workbench follows the system's), `prepare(scheme)` run before each (a menu to open again).
async function shots(t, name, prepare = null, page = t.page, clip = undefined) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const value of ["light", "dark"]) {
    await scheme(page, value);
    await sleep(350);
    if (prepare) await prepare(value);
    await page.screenshot({ path: path.join(SHOTS, `${name}-${value}.png`), ...(clip ? { clip, captureBeyondViewport: false } : {}) });
  }
  await scheme(page, "light");
}
const section = (folder) => `.section[data-folder="${folder.id}"]`;
const docRow = (folder, relative) => `${section(folder)} .row.folder-doc[data-path="${relative}"]`;
async function makeFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  await fs.rm(root, { recursive: true, force: true });
  for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `the folder ${name} registered`);
  await openHome(t);
  await t.page.waitForSelector(section(folder), { timeout: 10000 });
  return folder;
}
const menuLabels = (page) => page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((node) => node.textContent));
const closeMenus = async (t) => {
  for (let i = 0; i < 3 && (await t.page.$(".menu")); i++) {
    await t.press("Escape");
    await sleep(200);
  }
};
// The top bar's 更多操作 of the page open in `page`: its labels (the menu left open).
async function moreLabels(page) {
  await page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
  await page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await sleep(150);
  return menuLabels(page);
}
const toastNow = (t) => t.page.evaluate(() => {
  const node = document.querySelector(".toast.show");
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  return { text: node.querySelector(".toast-text")?.firstChild?.textContent ?? node.querySelector("span")?.textContent ?? "", button: node.querySelector("button")?.textContent ?? null, middle: Math.round(((rect.left + rect.right) / 2 - innerWidth / 2) * 10) / 10, bottom: Math.round(innerHeight - rect.bottom), corner: node.classList.contains("left") };
});
const clickToast = (t, words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === words)?.click(), words);
const exists = (file) => fs.stat(file).then(() => true, () => false);
// A row of a document in a folder, opened, and the top bar saying so.
async function openRow(t, waitFor, folder, file, title) {
  await t.page.click(docRow(folder, file));
  await waitFor(t, () => t.page.evaluate((title) => document.querySelector(".crumb[data-current] .t")?.textContent === title, title), 10000);
  await sleep(900);
}

const MARKDOWN_ICON_BAR = "M10 9H8";

export async function polishSidebar(t, helpers) {
  const names = ["笔记", ...Array.from({ length: 40 }, (_, index) => `第${index + 2}篇`)];
  const folder = await makeFolder(t, helpers, "polish-sidebar", Object.fromEntries(names.map((name) => [`${name}.md`, `# ${name}\n\n正文。\n`])));
  await t.page.waitForSelector(docRow(folder, "笔记.md"), { timeout: 10000 });
  // 1. The Markdown icon: the page, its folded corner and two lines, not the short one at the top.
  const paths = await t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row-icon svg path`)].map((node) => node.getAttribute("d")), docRow(folder, "笔记.md"));
  t.check(paths.length > 0 && !paths.includes(MARKDOWN_ICON_BAR), "a Markdown row's icon has no short bar at its top", JSON.stringify(paths));
  await shots(t, "markdown-icon", async () => { await t.page.hover(docRow(folder, "笔记.md")); await sleep(150); }, t.page, { x: 0, y: 0, width: 280, height: 200 });
  // 2. The sidebar's 新建: its menu stands at the button's left and opens to the right (it moves left only where there is no room).
  await t.page.click(".sb-new");
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await sleep(300);
  const menu = await t.page.evaluate(() => { const popover = document.querySelector(".menu").getBoundingClientRect(); const button = document.querySelector(".sb-new").getBoundingClientRect(); return { menuLeft: Math.round(popover.left), menuRight: Math.round(popover.right), buttonLeft: Math.round(button.left), buttonRight: Math.round(button.right) }; });
  t.check(Math.abs(menu.menuLeft - menu.buttonLeft) <= 2 && menu.menuRight > menu.buttonRight, "新建's menu is left-aligned with its button and opens to the right", JSON.stringify(menu));
  await shots(t, "new-menu", async () => {
    await closeMenus(t);
    await t.page.click(".sb-new");
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    await sleep(300);
  }, t.page, { x: 0, y: 0, width: 520, height: 330 });
  await closeMenus(t);
  // 3. A row's gap at its right: in a browser that draws scrollbars, with a list long enough to scroll, at three widths of the sidebar.
  await t.withScrollbars(async (page) => {
    await page.setViewport({ width: 1280, height: 900 });
    const found = [];
    const measure = () => page.evaluate((selector) => {
      const row = document.querySelector(selector).getBoundingClientRect();
      const side = document.querySelector("#sidebar").getBoundingClientRect();
      const scroll = document.querySelector(".sb-scroll");
      const act = document.querySelector(`${selector} .row-act:last-child`)?.getBoundingClientRect();
      return { sidebar: Math.round(side.width), scrollbar: scroll.offsetWidth - scroll.clientWidth, left: Math.round((row.left - side.left) * 10) / 10, right: Math.round((side.right - row.right) * 10) / 10, actions: act ? Math.round((row.right - act.right) * 10) / 10 : null };
    }, docRow(folder, "笔记.md"));
    for (const width of [270, 340, 232]) {
      await page.evaluateOnNewDocument((key, width) => { try { localStorage.setItem(key, JSON.stringify({ expanded: true, width })); } catch {} }, KEYS.sidebar, width);
      await page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
      await page.reload({ waitUntil: "load" });
      await page.waitForSelector(docRow(folder, "笔记.md"), { timeout: 20000 });
      await sleep(900);
      found.push({ width, ...(await measure()) });
      if (width === 270) {
        for (const value of ["light", "dark"]) {
          await scheme(page, value);
          await page.hover(docRow(folder, "笔记.md"));
          await sleep(350);
          // (the picture and the numbers of the same moment: the theme changed and the pointer on the row, as the user's picture is)
          found.push({ width, scheme: value, ...(await measure()) });
          if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `row-margin-${value}.png`), clip: { x: 0, y: 0, width: 300, height: 220 }, captureBeyondViewport: false });
        }
        await scheme(page, "light");
      }
    }
    t.check(found[0].scrollbar > 0, "the list scrolls and the browser draws its scrollbar (the case of the user's picture)", JSON.stringify(found));
    t.check(found.every((each) => Math.abs(each.left - each.right) <= 1), "a row's gap at its right is the one at its left, at three widths of the sidebar and in each theme", JSON.stringify(found));
    console.log("ROWS", JSON.stringify(found));
  });
}

export async function polishToasts(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeFolder(t, helpers, "polish-toasts", { "a.md": "# A\n\n正文。\n", "b.md": "# B\n\n见 [A](a.md)。\n" });
  await t.page.waitForSelector(docRow(folder, "a.md"), { timeout: 10000 });
  const rowMenu = async (selector) => {
    await t.page.hover(selector);
    await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), selector);
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    await sleep(150);
  };
  const pick = (label) => t.page.evaluate((label) => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label)?.click(), label);
  const bin = path.join(t.root, "system-trash", "files");
  // A file moved to the system's bin: 「「a.md」已移至回收区」, 撤销. (Each theme its own: the toast lasts a few seconds.)
  for (const value of ["light", "dark"]) {
    await scheme(t.page, value);
    await sleep(300);
    await rowMenu(docRow(folder, "a.md"));
    await pick("移到回收区");
    t.check(await waitFor(t, async () => (await toastNow(t))?.text === "「a.md」已移至回收区", 8000), `the bin's toast (${value})`, JSON.stringify(await toastNow(t)));
    const toast = await toastNow(t);
    t.check(toast && !toast.corner && Math.abs(toast.middle) <= 2 && toast.bottom >= 8 && toast.bottom <= 40, `the bin's toast at the bottom in the middle (${value})`, JSON.stringify(toast));
    if (SHOTS) await t.page.screenshot({ path: path.join(SHOTS, `toast-bin-${value}.png`) });
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "a.md"))) && !(await exists(path.join(bin, "a.md"))), 8000), `撤销 puts it back (${value})`);
    await sleep(500);
  }
  // A conversion: 「已转换为文本（TXT）」, 撤销.
  for (const value of ["light", "dark"]) {
    await scheme(t.page, value);
    await sleep(300);
    await rowMenu(docRow(folder, "b.md"));
    await pick("转换为其他格式");
    await t.page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 });
    await sleep(200);
    await pick("文本（TXT）");
    t.check(await waitFor(t, async () => /^已转换为/.test((await toastNow(t))?.text ?? ""), 8000), `the conversion's toast (${value})`, JSON.stringify(await toastNow(t)));
    const toast = await toastNow(t);
    t.check(toast && !toast.corner && Math.abs(toast.middle) <= 2 && toast.bottom >= 8 && toast.bottom <= 40, `the conversion's toast at the bottom in the middle (${value})`, JSON.stringify(toast));
    if (SHOTS) await t.page.screenshot({ path: path.join(SHOTS, `toast-convert-${value}.png`) });
    await clickToast(t, "撤销");
    t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "b.md"))) && !(await exists(path.join(folder.root, "b.txt"))), 8000), `撤销 puts b.md back (${value})`);
    await sleep(500);
  }
  await scheme(t.page, "light");
}

export async function polishNetBar(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeFolder(t, helpers, "polish-net", {
    "report.html": `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>汇率</title></head><body><p id="rate">读取中</p><script>fetch("https://127.0.0.1:9/probe").catch(() => {});</script></body></html>\n`,
  });
  await t.page.waitForSelector(docRow(folder, "report.html"), { timeout: 10000 });
  const doc = await t.page.evaluate((selector) => document.querySelector(selector).dataset.id.split("/")[1], docRow(folder, "report.html"));
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "report.html"));
  const host = () => t.page.frames().find((frame) => frame.url().includes(`/~${folder.id}/generated/${doc}.html`) && !frame.isDetached());
  t.check(await waitFor(t, async () => Boolean(await host()?.evaluate(() => !document.querySelector(".web-bar")?.hidden).catch(() => false)), 20000), "the bar 这个页面要联网… is shown");
  const text = await host().evaluate(() => document.querySelector(".web-bar-text").textContent);
  t.check(text === "这个页面要联网，可以在文件夹设置里打开「允许联网」", "its words as they were", text);
  const link = await host().evaluate(() => { const node = document.querySelector(".web-bar-text button, .web-bar-text a"); return node ? { text: node.textContent, tag: node.tagName } : null; });
  t.check(link?.text === "文件夹设置", "文件夹设置 in it is a link", JSON.stringify(link));
  await shots(t, "net-bar", null, t.page, { x: 270, y: 0, width: 1010, height: 140 });
  if (!link) return;
  // A real press on the link (its place is where the card opens).
  const press = async () => {
    const at = await host().evaluate(() => { const box = document.querySelector(".web-bar-text button, .web-bar-text a").getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; });
    const frame = await (await host().frameElement()).boundingBox();
    await t.page.mouse.click(frame.x + at.x, frame.y + at.y);
  };
  await press();
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector('.folder-settings .comp-opt[data-key="trust"]'))), 8000), "its card opens");
  await sleep(500);
  const where = await t.page.evaluate(() => {
    const trust = document.querySelector('.folder-settings .comp-opt[data-key="trust"]');
    const card = document.querySelector(".folder-settings-pop").getBoundingClientRect();
    return { focused: document.activeElement === trust, label: trust.getAttribute("aria-label"), card: { left: Math.round(card.left), top: Math.round(card.top), right: Math.round(card.right), bottom: Math.round(card.bottom) }, inside: card.left >= 0 && card.top >= 0 && card.right <= innerWidth && card.bottom <= innerHeight };
  });
  t.check(where.focused && where.label === "允许联网" && where.inside, "the card has 允许联网 in focus, inside the window", JSON.stringify(where));
  const near = await t.page.evaluate(() => { const card = document.querySelector(".folder-settings-pop").getBoundingClientRect(); return { left: card.left, top: card.top }; });
  t.check(near.left > 270 && near.top > 20 && near.top < 120, "opened where the link was pressed (under the bar, in the page's own width)", JSON.stringify(near));
  await shots(t, "net-card", async () => {
    await closeMenus(t);
    await press();
    await t.page.waitForSelector(".folder-settings .comp-opt");
    await sleep(450);
  });
  await closeMenus(t);
}

export async function polishIsolated(t, helpers) {
  const { openHome, waitFor } = helpers;
  // The sample (a Gallery document, long) with an inline handler: Gallery runs none, the page says so, 隔离预览 shows it running.
  await t.agentEdit((text) => text.replace("</main>", '<p><button id="handler" onclick="document.title = 1">按钮</button></p></main>'));
  await openHome(t);
  await t.page.waitForSelector('.tb-right [aria-label="操作"]', { timeout: 20000 });
  await sleep(1500);
  const withHandler = await moreLabels(t.page);
  t.check(withHandler.includes("隔离预览"), "a document whose handler Gallery does not run: 隔离预览 in 更多", JSON.stringify(withHandler));
  await closeMenus(t);
  // A Gallery document and a Markdown file with nothing of the kind: none. (A Markdown file shows no script of its own: its page has none to run.)
  t.newReport("quiet", "安静文档");
  await t.page.goto(`${t.home()}#${t.link("quiet")}`, { waitUntil: "load" });
  await t.page.waitForSelector('.tb-right [aria-label="操作"]', { timeout: 20000 });
  await sleep(1800);
  const quiet = await moreLabels(t.page);
  t.check(quiet.includes("历史版本") && !quiet.includes("隔离预览"), "a Gallery document with nothing Gallery does not run: no 隔离预览", JSON.stringify(quiet));
  await closeMenus(t);
  const folder = await makeFolder(t, helpers, "polish-isolated", { "干净.md": "# 干净\n\n只有文字，没有脚本。\n" });
  await openRow(t, waitFor, folder, "干净.md", "干净");
  const plain = await moreLabels(t.page);
  t.check(plain.length > 0 && !plain.includes("隔离预览"), "a Markdown file with no script: no 隔离预览", JSON.stringify(plain));
  await shots(t, "more-markdown", async () => { await closeMenus(t); await moreLabels(t.page); }, t.page, { x: 700, y: 0, width: 580, height: 420 });
  await closeMenus(t);
  // Its page: the scrollbar of the editing page's, no light frame in the dark.
  await t.withScrollbars(async (page) => {
    await page.setViewport({ width: 1280, height: 900 });
    await scheme(page, "dark");
    await page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    await page.waitForSelector('.tb-right [aria-label="操作"]', { timeout: 20000 });
    const editing = () => page.frames().find((frame) => frame !== page.mainFrame() && /\/generated\//.test(frame.url()));
    // The initial kit supports both schemes. Measure the visible page after the
    // workbench has handed it the requested dark theme, as for the preview.
    t.check(await waitFor(t, () => editing()?.evaluate(() =>
      !window.frameElement?.hasAttribute("data-pending") && document.documentElement.hasAttribute("data-doc-ready")
      && getComputedStyle(document.documentElement).colorScheme === "dark"
    ).catch(() => false), 15000), "the editing page received the dark theme");
    const barOf = (frame) => frame.evaluate(() => { const root = document.documentElement; const style = getComputedStyle(root); return { overflow: root.scrollHeight > root.clientHeight, width: innerWidth - root.clientWidth, color: style.scrollbarColor, thin: style.scrollbarWidth, scheme: style.colorScheme }; });
    const edit = await barOf(editing());
    const openPreview = async () => {
      await moreLabels(page);
      await page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "隔离预览").click());
    };
    const shown = () => page.frames().find((frame) => /\/p\/[\w-]+\/doc$/.test(frame.url()));
    const ready = () => waitFor(t, async () => Boolean(await shown()?.evaluate(() => Boolean(document.querySelector("[data-doc-ready]"))).catch(() => false)), 20000);
    const cdp = await page.createCDPSession();
    const frames = [];
    cdp.on("Page.screencastFrame", (event) => { frames.push(event.data); cdp.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => {}); });
    await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
    await openPreview();
    t.check(await ready(), "隔离预览 shows the document");
    await sleep(900);
    await cdp.send("Page.stopScreencast");
    const preview = await barOf(shown());
    t.check(edit.overflow && preview.overflow && preview.width === edit.width && preview.color === edit.color && preview.thin === edit.thin && preview.scheme === edit.scheme, "its page's scrollbar is the editing page's (width, color, thin, color scheme)", JSON.stringify({ edit, preview }));
    // The frames the screencast saw (from the click on): the middle of the window's, none light (the workbench and the page are dark).
    const light = await page.evaluate(async (frames) => {
      let worst = 0;
      let at = -1;
      for (const [index, data] of frames.entries()) {
        const image = await new Promise((resolve, reject) => { const picture = new Image(); picture.onload = () => resolve(picture); picture.onerror = reject; picture.src = `data:image/png;base64,${data}`; });
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const cell = context.getImageData(Math.floor(image.width * 0.55), Math.floor(image.height * 0.6), 1, 1).data;
        const mean = (cell[0] + cell[1] + cell[2]) / 3;
        if (mean > worst) { worst = mean; at = index; }
      }
      return { frames: frames.length, worst: Math.round(worst), at };
    }, frames);
    t.check(light.frames > 0 && light.worst < 120, "no light frame while the preview opens in the dark", JSON.stringify(light));
    // The strip where the page's scrollbar is (the track is transparent: what shows through is the ground behind the frame, which was an opaque white
    // one while the frames' color schemes differed): dark, as the page beside it.
    const strip = await page.screenshot({ clip: { x: 1264, y: 300, width: 14, height: 200 }, encoding: "base64", captureBeyondViewport: false });
    const stripMean = await page.evaluate(async (data) => {
      const image = await new Promise((resolve, reject) => { const picture = new Image(); picture.onload = () => resolve(picture); picture.onerror = reject; picture.src = `data:image/png;base64,${data}`; });
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let worst = 0;
      for (let at = 0; at < pixels.length; at += 4) worst = Math.max(worst, (pixels[at] + pixels[at + 1] + pixels[at + 2]) / 3);
      return Math.round(worst);
    }, strip);
    t.check(stripMean < 120, "where its scrollbar is, no white strip in the dark (the brightest pixel there)", String(stripMean));
    // (the brightest frame of the opening: the white one, where there is one)
    if (SHOTS && light.at >= 0) await fs.writeFile(path.join(SHOTS, "isolated-opening-dark.png"), Buffer.from(frames[light.at], "base64"));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "isolated-dark.png"), captureBeyondViewport: false });
    await page.keyboard.press("Escape");
    await sleep(400);
    await scheme(page, "light");
    await openPreview();
    await ready();
    await sleep(700);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "isolated-light.png"), captureBeyondViewport: false });
    await page.keyboard.press("Escape");
  });
}

export async function polishExternal(t, helpers) {
  const { openHome, waitFor } = helpers;
  await openHome(t);
  await t.page.waitForSelector('.tb-right [aria-label="操作"]', { timeout: 20000 });
  await sleep(1200);
  const gallery = await moreLabels(t.page);
  t.check(gallery.length > 0 && !gallery.includes("在外部编辑器中打开"), "a Gallery document's 更多: no 在外部编辑器中打开", JSON.stringify(gallery));
  await shots(t, "more-gallery", async () => { await closeMenus(t); await moreLabels(t.page); }, t.page, { x: 700, y: 0, width: 580, height: 620 });
  await closeMenus(t);
  // Its row's menu, in the sidebar.
  await t.page.hover(".row.folder-doc.selected");
  await t.page.evaluate(() => document.querySelector('.row.folder-doc.selected .row-act[aria-label="更多操作"]').click());
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await sleep(150);
  const rowMenu = await menuLabels(t.page);
  t.check(rowMenu.length > 0 && !rowMenu.includes("在外部编辑器中打开"), "a Gallery document's row menu: none either", JSON.stringify(rowMenu));
  await closeMenus(t);
  // A Markdown file and a CSV keep it in 更多, not in their rows' menus (the user's 2026-12-17).
  const folder = await makeFolder(t, helpers, "polish-external", { "笔记.md": "# 笔记\n\n一段话。\n", "表.csv": "a,b\n1,2\n" });
  for (const [file, title] of [["笔记.md", "笔记"], ["表.csv", "表"]]) {
    await openRow(t, waitFor, folder, file, title);
    const labels = await moreLabels(t.page);
    t.check(labels.includes("在外部编辑器中打开"), `${file}'s 更多 has it`, JSON.stringify(labels));
    await closeMenus(t);
    await t.page.hover(docRow(folder, file));
    await t.page.evaluate((selector) => document.querySelector(`${selector} .row-act[aria-label="更多操作"]`).click(), docRow(folder, file));
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    await sleep(150);
    t.check(!(await menuLabels(t.page)).includes("在外部编辑器中打开"), `${file}'s row menu: none`);
    await closeMenus(t);
  }
}
