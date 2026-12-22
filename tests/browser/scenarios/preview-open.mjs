import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";
import { closeMenus, topbarMore } from "./file-bar.mjs";

// previewOpen (the media plan's P7; docs/folders.md "A file looked at by itself", docs/workbench.md "File views"), in the real browser
// told it is the desktop app's window (its tabs shown, as scenarios/file-view.mjs does): a Markdown file's relative link to a PDF of its
// folder opens that PDF's file view (its address #~fp-<id>?file=docs/report.pdf), never a tab of the browser's; a picture in no folder
// added, opened by its path (POST workspace/preview-open: a grant of that one file), is listed under 临时文件 (its kind's icon, its
// name, its extension paler, its full path in the tip), opened from its row in its file view (#~pv-<id>, its picture read through the
// grant's own route, its tab's icon its kind's, one top bar and no row in the view, its ··· 复制路径, 在文件夹中显示, 用默认程序打开 (no
// relative path: it is in no folder added) and its facts at the foot), opened again by its address on a reload, and 从侧边栏移除 in its
// row's menu forgets it: the row, then the section gone, its grant's routes 404, the file itself untouched.
// GALLERY_TEST_SHOTS=<folder>: pictures (light and dark, 1280×800, 2x) of the picture's file view with the section in the sidebar.

const WINDOWS_BUTTONS = 137;

async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    window.galleryDesktop = { titleBar: "overlay", platform: "win32", setTitleBar() {}, onCommand() { return () => {}; } };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - buttons, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    const mark = () => {
      document.documentElement.style.setProperty("--frame-left", "0px");
      document.documentElement.style.setProperty("--frame-right", `${buttons}px`);
    };
    if (document.documentElement) mark();
    else new MutationObserver((_, observer) => { if (document.documentElement) { mark(); observer.disconnect(); } }).observe(document, { childList: true });
  }, WINDOWS_BUTTONS);
}

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const fixture = (relative) => fs.readFile(path.join(MEDIA_DIR, ...relative.split("/")));
const LOOSE = '.section[data-section="temp-files"]';

export async function previewOpen(t, { openHome, waitFor, workbenchPost }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 });
  await openHome(t);
  // A picture of some size (a gradient the page's canvas draws), for the pictures.
  const picture = Buffer.from(await t.page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 960, height: 600 });
    const context = canvas.getContext("2d");
    const fill = context.createLinearGradient(0, 0, 960, 600);
    fill.addColorStop(0, "#a8d0c0");
    fill.addColorStop(0.5, "#f3e3b5");
    fill.addColorStop(1, "#e7a98f");
    context.fillStyle = fill;
    context.fillRect(0, 0, 960, 600);
    context.fillStyle = "rgba(255, 255, 255, 0.8)";
    context.fillRect(180, 160, 300, 220);
    return canvas.toDataURL("image/png").split(",")[1];
  }), "base64");
  const root = path.join(t.root, "preview-open", "project");
  await write(path.join(root, "README.md"), "# 说明\n\n季度的数在 [季度报告](docs/report.pdf) 里。\n");
  await write(path.join(root, "docs", "report.pdf"), await fixture("pdf/outline-3pages.pdf"));
  const shot = path.join(t.root, "preview-open", "桌面", "截图 0412.png");
  await write(shot, picture);
  const folder = { root, id: null };
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  await openHome(t);
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  const row = (relative) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${relative}"]`;
  t.check(await waitFor(t, () => has(row("README.md")), 15000), "the folder's rows");
  const icons = await t.page.evaluate(async () => {
    const { ICONS } = await import("/src/workbench/app/components/icons.ts");
    const drawn = document.createElement("div");
    return Object.fromEntries(Object.entries(ICONS).map(([name, svg]) => { drawn.innerHTML = svg; return [name, drawn.innerHTML]; }));
  });
  const iconIs = async (selector, name) => (await t.page.evaluate((selector) => document.querySelector(selector)?.outerHTML ?? null, `${selector} svg`)) === icons[name];
  const hash = () => t.page.evaluate(() => decodeURIComponent(location.hash.slice(1)));

  // ---------- a Markdown link to a PDF of its folder: its file view ----------
  await t.page.click(row("README.md"));
  let page = null;
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (frame.isDetached() || !frame.url().includes("/generated/")) continue;
      if (await frame.evaluate(() => [...document.querySelectorAll("main a")].some((node) => node.textContent === "季度报告")).catch(() => false)) page = frame;
    }
    return Boolean(page);
  }, 15000);
  t.check(Boolean(page), "README.md opened, its link drawn");
  if (page) {
    const box = await page.evaluate(() => {
      const link = [...document.querySelectorAll("main a")].find((node) => node.textContent === "季度报告");
      link.scrollIntoView({ block: "center" });
      const rect = link.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    const offset = await (await page.frameElement()).boundingBox();
    const tabsBefore = t.page.browserContext().pages().length;
    await t.page.mouse.click(offset.x + box.x, offset.y + box.y);
    t.check(await waitFor(t, async () => (await hash()) === `~${folder.id}?file=docs/report.pdf`, 10000), "the link: the PDF's address", await hash());
    t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="docs/report.pdf"][data-kind="pdf"]'), 10000), "its file view");
    t.check(t.page.browserContext().pages().length === tabsBefore, "no tab of the browser's");
  }

  // ---------- a picture in no folder: granted, listed, opened ----------
  const granted = await workbenchPost(t, "preview-open", { path: shot });
  t.check(granted.status === 200 && /^pv-[a-z2-7]{26}$/.test(granted.body?.id ?? ""), "granted", JSON.stringify(granted));
  const id = granted.body?.id;
  const grantRow = `${LOOSE} .row.preview-grant[data-id="~${id}/截图 0412.png"]`;
  await t.page.evaluate(async () => (await import("/src/workbench/app/state/tree.ts")).openSection("temp-files")); // 临时文件 is folded by default (0.5.2)
  if (!(await waitFor(t, () => has(grantRow), 6000))) await openHome(t);
  t.check(await waitFor(t, () => has(grantRow), 10000), "listed under 临时文件");
  t.check(await t.page.evaluate(() => document.querySelector('.section[data-section="temp-files"] .sec-label')?.textContent === "临时文件"), "the section's name");
  t.check(await iconIs(`${grantRow} .row-icon`, "fileImage"), "its row's icon: a picture's");
  const words = await t.page.evaluate((selector) => {
    const title = document.querySelector(`${selector} .row-title`);
    return { text: title?.textContent, ext: title?.querySelector(".row-ext")?.textContent, tip: title?.getAttribute("data-tip") };
  }, grantRow);
  t.check(words.text === "截图 0412.png" && words.ext === ".png" && words.tip === granted.body.file, "its name, its extension paler, its full path in the tip", JSON.stringify(words));
  t.check(!(await has(`${LOOSE} .row.folder-doc:not(.preview-grant)`)), "nothing else of its folder listed");
  // Ctrl+click: in a tab of its own (the desktop app's tabs), the PDF's staying.
  await t.page.keyboard.down("Control");
  await t.page.click(grantRow);
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await hash()) === `~${id}`, 8000), "its address: #~pv-<id>", await hash());
  const view = '.report-pane .file-view[data-file="截图 0412.png"][data-kind="image"]';
  t.check(await waitFor(t, () => has(`${view}[data-state="ready"]`), 10000), "its file view");
  const drawn = () => t.page.evaluate((view) => {
    const image = document.querySelector(`${view} img`);
    return image && image.complete && image.naturalWidth === 960 ? new URL(image.src).pathname + new URL(image.src).search : null;
  }, view);
  t.check(await waitFor(t, async () => Boolean(await drawn()), 10000), "its picture drawn");
  t.check((await drawn())?.startsWith(`/__gallery/preview/${id}/file?v=`), "read through its grant's own route", String(await drawn()));
  t.check(await t.page.evaluate((view) => !document.querySelector(`${view} .file-view-head`) && document.querySelectorAll(".main header.topbar.tb-file").length === 1, view), "one top bar, no row in the view");
  const more = await topbarMore(t);
  await closeMenus(t);
  t.check(JSON.stringify(more.labels) === JSON.stringify(["复制路径", "在文件夹中显示", "用默认程序打开"]) && /^PNG · 960 × 600 · /.test(more.foot[0] ?? ""), "its ···: 复制路径, 在文件夹中显示, 用默认程序打开 (no relative path), its facts at the foot", JSON.stringify(more));
  const tab = `.doc-tab[data-key="~${id}/截图 0412.png"]`;
  t.check(await waitFor(t, () => has(tab), 5000), "its tab");
  t.check(await iconIs(`${tab} .pg-icon`, "fileImage"), "its tab's icon: a picture's");
  t.check(await t.page.evaluate((tab) => document.querySelector(`${tab} .doc-tab-name`)?.textContent === "截图 0412.png" && document.querySelector(`${tab}`)?.dataset.sub === document.querySelector(`.row.preview-grant`)?.dataset.path, tab), "its tab: its name, its path");
  t.check(await t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("selected"), grantRow), "its row the current one");
  if (shots) {
    await fs.mkdir(shots, { recursive: true });
    await t.page.mouse.move(1270, 790);
    await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".toast.show")), 8000);
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await t.sleep(400);
      await t.page.screenshot({ path: path.join(shots, `preview-open-picture-${scheme}.png`), captureBeyondViewport: false });
    }
    // Its row's menu, opened.
    await t.page.click(grantRow, { button: "right" });
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await t.sleep(400);
      await t.page.screenshot({ path: path.join(shots, `preview-open-menu-${scheme}.png`), captureBeyondViewport: false });
    }
    await t.page.keyboard.press("Escape");
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  }

  // ---------- opened again by its address ----------
  await t.page.goto(`${new URL(t.home()).origin}/#~${id}`, { waitUntil: "load" });
  t.check(await waitFor(t, () => has(`${view}[data-state="ready"]`), 15000), "a reload at #~pv-<id>: its file view");
  t.check(await waitFor(t, async () => Boolean(await drawn()), 10000), "its picture drawn again");

  // ---------- 从侧边栏移除: forgotten ----------
  await t.page.waitForSelector(grantRow, { timeout: 10000 });
  await t.page.click(grantRow, { button: "right" });
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu .mi-label")].map((node) => node.textContent));
  for (const label of ["复制路径", "在文件夹中显示", "用默认程序打开", "添加所在的文件夹", "从侧边栏移除"]) t.check(labels.includes(label), `its menu has ${label}`, JSON.stringify(labels));
  for (const label of ["重命名", "删除", "移动到…"]) t.check(!labels.includes(label), `its menu has no ${label}`, JSON.stringify(labels));
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "从侧边栏移除")?.click());
  t.check(await waitFor(t, async () => !(await has(grantRow)), 8000), "its row gone");
  t.check(await waitFor(t, async () => !(await has(LOOSE)), 8000), "临时文件 gone (nothing else opened by itself)");
  const after = await t.page.evaluate(async (id) => [(await fetch(`/__gallery/preview/${id}/facts`)).status, (await fetch(`/__gallery/preview/${id}/file`)).status], id);
  t.check(after[0] === 404 && after[1] === 404, "its grant's routes: 404", JSON.stringify(after));
  t.check(await fs.stat(shot).then((stat) => stat.isFile(), () => false), "the file itself untouched");
  t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".toast")].some((node) => node.textContent.includes("文件没动"))), 6000), "said: the file untouched");
}
