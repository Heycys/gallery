// A tab's right-click menu and the sidebar's drag line (the user's 2026-12-22: 顶部标签页右键……放一个复制路径选项，不用隔下划线;
// 左侧栏的灰色线拖拽线，缺了顶栏的那一段; docs/workbench.md "The tab bar" and "The title bar of the desktop app").
// - tabCopyPath: in a browser, a folder of a Markdown file, a Gallery document, a CSV, a picture and a file to be deleted, a
//   document opened by itself, a picture looked at by itself, an extension's web page and the home page, each in a tab of its own.
//   A tab's menu ends with 复制路径, after a line, under 关闭其他标签页, and what it copies is what the sidebar's row of the same
//   file copies (the Markdown file's row, the home page's tab in the sidebar's head, the loose document's and the picture's rows in
//   临时文件; the other documents and files of the folder: their full path); no 复制路径 for the extension's page (no path) and, once
//   its file is deleted, for the tab of the deleted one (as the sidebar lists no row of it). Then the same page told it is the desktop
//   app's window: 在新窗口中打开 and 复制路径 side by side under one line, no line between them.
// - sidebarLineFull: the desktop app's window (as on Windows): the drag line's strip from the top of the window to the bottom,
//   4px across the sidebar's edge, not a place that drags the window (nor the 2px of the top bar it covers); the pointer in the top
//   bar's height is on it, its cursor that of a width, the line shows over the whole height, a press there drags the width; the
//   sidebar collapsed: no strip.
// GALLERY_TEST_SHOTS=<folder>: pictures (light and dark) of the tab's menu and of the line shown, at GALLERY_TEST_SHOT_SCALE.
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The pictures' device pixels a pixel (GALLERY_TEST_SHOT_SCALE, say 1.25 or 2.25).
const SCALE = Number(process.env.GALLERY_TEST_SHOT_SCALE) || (process.env.GALLERY_TEST_SHOTS ? 2 : 1);

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };

// The page told it is the desktop app's window on `platform`, its window's buttons' room as Window Controls Overlay gives it
// (scenarios/doc-tabs-bar.mjs does the same). Before its first script runs.
export async function fakeDesktop(t, platform = "win32") {
  await t.page.evaluateOnNewDocument((platform) => {
    if (window !== window.top) return;
    window.galleryDesktop = { titleBar: "overlay", platform, setTitleBar() {}, onCommand() { return () => {}; } };
    const left = platform === "darwin" ? 86 : 0;
    const right = platform === "darwin" ? 0 : 137;
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(left, 0, innerWidth - left - right, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
    const mark = () => {
      document.documentElement.style.setProperty("--frame-left", `${left}px`);
      document.documentElement.style.setProperty("--frame-right", `${right}px`);
    };
    if (document.documentElement) mark();
    else new MutationObserver((_, observer) => { if (document.documentElement) { mark(); observer.disconnect(); } }).observe(document, { childList: true });
  }, platform);
}

// One of the workbench's navigation functions (state/navigation.ts), as Vite serves it.
const call = (t, name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);

// What a command writes to the clipboard from here on: window.__copied (the page's own clipboard, stubbed).
const catchCopies = (t) => t.page.evaluate(() => {
  window.__copied = null;
  navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
  navigator.clipboard.writeText = async (text) => { window.__copied = text; };
});

// The menu as drawn: each item's label, a line as "—".
const menuShape = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item, .menu .menu-sep")].map((node) => (node.classList.contains("menu-sep") ? "—" : node.querySelector(".mi-label")?.textContent ?? "")));

const pick = (t, label) => t.page.evaluate((label) => {
  const item = [...document.querySelectorAll(".menu .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label);
  item?.click();
  return Boolean(item);
}, label);

async function closeMenu(t, waitFor) {
  await t.page.keyboard.press("Escape");
  await waitFor(t, async () => (await menuShape(t)).length === 0, 3000);
}

// A right click in the middle of the element `selector` finds: the menu it opens, as drawn ([] when none).
async function rightClick(t, waitFor, selector) {
  const at = await t.page.evaluate((selector) => {
    const node = document.querySelector(selector);
    node?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const rect = node?.getBoundingClientRect();
    return rect && rect.width ? { x: rect.left + Math.min(rect.width / 2, 60), y: rect.top + rect.height / 2 } : null;
  }, selector);
  if (!at) return [];
  await t.page.mouse.click(at.x, at.y, { button: "right" });
  await waitFor(t, async () => (await menuShape(t)).length > 0, 4000);
  await t.sleep(150);
  return menuShape(t);
}

// 复制路径 of the menu `selector` opens: what it writes (null when the menu has none).
async function copyFrom(t, waitFor, selector) {
  await catchCopies(t);
  const shape = await rightClick(t, waitFor, selector);
  if (!shape.includes("复制路径")) {
    if (shape.length) await closeMenu(t, waitFor);
    return null;
  }
  await pick(t, "复制路径");
  await waitFor(t, () => t.page.evaluate(() => window.__copied !== null), 4000);
  return t.page.evaluate(() => window.__copied);
}

const tabOf = (key) => `.topbar .doc-tab[data-key="${key}"]`;

// The pictures of the window, light and dark (the pointer on `hover` again after each change of the theme).
async function shoot(t, name, hover) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(400);
    if (hover) {
      await t.page.mouse.move(hover.x, hover.y + 1);
      await t.page.mouse.move(hover.x, hover.y);
      await t.sleep(500);
    }
    await t.page.screenshot({ path: path.join(shots, `${name}-${scheme}.png`), captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
}

export async function tabCopyPath(t, { openHome, waitFor, workbenchPost }) {
  const site = http.createServer((_request, response) => response.end("<!doctype html><title>站点</title><p>一个网页</p>"));
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  try {
    const extension = path.join(t.places.extensions, "tabsite");
    await write(path.join(extension, "sidebar.json"), JSON.stringify({ title: "标签站点", entries: [{ id: "site", title: "站点", url: `http://127.0.0.1:${site.address().port}/` }] }));
    t.gallery("page", "new", "home", "首页");
    await t.page.setViewport({ width: 1400, height: 820, deviceScaleFactor: SCALE });
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await openHome(t);

    const root = path.join(t.root, "tab-copy-path", "项目");
    const gallery = `<!doctype html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="gallery-doc-1">\n<title>访谈记录</title>\n</head>\n<body>\n<main>\n<p>访谈的第一段。</p>\n</main>\n</body>\n</html>\n`;
    const picture = Buffer.from(await t.page.evaluate(() => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 96, height: 64 });
      const context = canvas.getContext("2d");
      context.fillStyle = "#a8d0c0";
      context.fillRect(0, 0, 96, 64);
      return canvas.toDataURL("image/png").split(",")[1];
    }), "base64");
    await write(path.join(root, "会议纪要.md"), "# 会议纪要\n\n周一的会。\n");
    await write(path.join(root, "访谈记录.html"), gallery);
    await write(path.join(root, "数据.csv"), "name,n\n甲,1\n");
    await write(path.join(root, "pics", "sunset.png"), picture);
    await write(path.join(root, "要删的.md"), "# 要删的\n\n这一篇等下删掉。\n");
    const folder = { root, id: null };
    t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");

    const alone = path.join(t.root, "tab-copy-path", "桌面");
    const loose = path.join(alone, "单独的.html");
    await write(loose, gallery.replace("访谈记录", "单独的"));
    t.gallery("open", loose, "--no-browser");
    const shot = path.join(alone, "截图.png");
    await write(shot, picture);
    const granted = await workbenchPost(t, "preview-open", { path: shot });
    t.check(granted.status === 200, "a picture looked at by itself", JSON.stringify(granted));
    await openHome(t);
    await t.page.evaluate(async () => (await import("/src/workbench/app/state/tree.ts")).openSection("temp-files"));

    const docRow = (relative) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${relative}"]`;
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow("数据.csv")), 15000), "the folder's rows");
    const slugOf = (relative) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, docRow(relative));
    const looseRow = `.section[data-section="temp-files"] .row.folder-doc:not(.preview-grant)`;
    const grantRow = `.section[data-section="temp-files"] .row.preview-grant`;
    t.check(await waitFor(t, () => t.page.evaluate((a, b) => Boolean(document.querySelector(a)) && Boolean(document.querySelector(b)), looseRow, grantRow), 10000), "临时文件 lists the document and the picture");

    const slugs = {
      markdown: await slugOf("会议纪要.md"), gallery: await slugOf("访谈记录.html"), csv: await slugOf("数据.csv"), gone: await slugOf("要删的.md"),
      loose: await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, looseRow),
      image: `~${folder.id}/pics/sunset.png`, grant: `~${granted.body.id}/截图.png`,
    };
    for (const [name, value] of Object.entries(slugs)) t.check(Boolean(value), `${name}: its key`, String(value));

    // Each in a tab of its own (the first replaces what is open).
    await call(t, "openReport", slugs.markdown);
    await call(t, "openReport", slugs.gallery, { intent: "new" });
    await call(t, "openReport", slugs.csv, { intent: "new" });
    await call(t, "openFileInfo", folder.id, "pics/sunset.png", { intent: "new" });
    await call(t, "openReport", slugs.gone, { intent: "new" });
    await call(t, "openReport", slugs.loose, { intent: "new" });
    await call(t, "openGrant", granted.body.id, { intent: "new" });
    await call(t, "openExtensionEntry", "~tabsite/site", { intent: "new" });
    await call(t, "openCustomPage", "home", { intent: "new" });
    const keys = () => t.page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab")].map((node) => node.dataset.key));
    t.check(await waitFor(t, async () => (await keys()).length === 9, 10000), "nine tabs", JSON.stringify(await keys()));
    await t.page.mouse.move(900, 500);
    await t.sleep(600);

    const tail = ["—", "关闭标签页", "关闭其他标签页", "—", "复制路径"];
    const ends = (shape, tail_) => JSON.stringify(shape.slice(-tail_.length)) === JSON.stringify(tail_) || JSON.stringify(shape) === JSON.stringify(tail_.slice(1));
    const full = (relative) => path.join(root, ...relative.split("/"));
    const cases = [
      ["a Markdown file", slugs.markdown, full("会议纪要.md")],
      ["a Gallery document", slugs.gallery, full("访谈记录.html")],
      ["a CSV", slugs.csv, full("数据.csv")],
      ["a picture of the folder", slugs.image, full("pics/sunset.png")],
      ["a document opened by itself", slugs.loose, loose],
      ["a picture looked at by itself", slugs.grant, granted.body.file],
    ];
    for (const [what, slug, expected] of cases) {
      const shape = await rightClick(t, waitFor, tabOf(slug));
      t.check(ends(shape, tail), `${what}: its tab's menu ends with 复制路径, after a line`, JSON.stringify(shape));
      await closeMenu(t, waitFor);
      const copied = await copyFrom(t, waitFor, tabOf(slug));
      t.check(copied !== null && path.normalize(copied) === path.normalize(expected), `${what}: 复制路径 copies its full path`, JSON.stringify({ copied, expected }));
    }
    // The same text the sidebar's own item copies (the rows the sidebar lists).
    for (const [what, row, slug] of [["a Markdown file", docRow("会议纪要.md"), slugs.markdown], ["the document opened by itself", looseRow, slugs.loose], ["the picture looked at by itself", grantRow, slugs.grant]]) {
      const bySidebar = await copyFrom(t, waitFor, row);
      const byTab = await copyFrom(t, waitFor, tabOf(slug));
      t.check(bySidebar !== null && byTab === bySidebar, `${what}: the same text as the sidebar row's 复制路径`, JSON.stringify({ byTab, bySidebar }));
    }
    const homeSelector = tabOf("@home");
    const homeShape = await rightClick(t, waitFor, homeSelector);
    t.check(ends(homeShape, tail), "the home page's tab: a custom page has a path, 复制路径 last", JSON.stringify(homeShape));
    await closeMenu(t, waitFor);
    const homeByTab = await copyFrom(t, waitFor, homeSelector);
    const homeBySidebar = await copyFrom(t, waitFor, ".sb-tabs .sb-page");
    t.check(homeByTab !== null && homeByTab === homeBySidebar && /page\.html$/.test(homeByTab), "…and the same text as the sidebar's tab of the page", JSON.stringify({ homeByTab, homeBySidebar }));

    // An extension's page has no path: no 复制路径, no line after 关闭其他标签页.
    const extensionTab = `.topbar .doc-tab[data-key="~tabsite/site"]`;
    const extensionShape = await rightClick(t, waitFor, extensionTab);
    t.check(extensionShape.length > 0 && !extensionShape.includes("复制路径") && extensionShape.at(-1) === "关闭其他标签页", "an extension's page: no 复制路径", JSON.stringify(extensionShape));
    await closeMenu(t, waitFor);

    // The picture of the menu, of the Markdown tab.
    if (process.env.GALLERY_TEST_SHOTS) {
      await call(t, "openReport", slugs.markdown);
      await t.sleep(1200);
      await rightClick(t, waitFor, tabOf(slugs.markdown));
      await shoot(t, "tab-menu-web");
      await closeMenu(t, waitFor);
    }

    // A file deleted while its tab is open: the tab greyed, its menu without 复制路径 (the sidebar lists no row of it).
    await fs.rm(path.join(root, "要删的.md"));
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("missing") ?? false, tabOf(slugs.gone)), 15000), "the deleted file's tab greyed");
    const goneShape = await rightClick(t, waitFor, tabOf(slugs.gone));
    t.check(goneShape.length > 0 && !goneShape.includes("复制路径"), "a file no longer there: no 复制路径", JSON.stringify(goneShape));
    await closeMenu(t, waitFor);

    // The desktop app's window: 在新窗口中打开 and 复制路径 side by side.
    await fakeDesktop(t);
    await openHome(t);
    await call(t, "openReport", slugs.markdown);
    await call(t, "openReport", slugs.gallery, { intent: "new" });
    t.check(await waitFor(t, async () => (await keys()).length >= 2, 10000), "the desktop app's window: two tabs");
    const desktopShape = await rightClick(t, waitFor, tabOf(slugs.gallery));
    t.check(JSON.stringify(desktopShape.slice(-4)) === JSON.stringify(["关闭其他标签页", "—", "在新窗口中打开", "复制路径"]), "the desktop app: 在新窗口中打开, then 复制路径, no line between", JSON.stringify(desktopShape));
    await shoot(t, "tab-menu-desktop");
    await closeMenu(t, waitFor);
  } finally {
    await new Promise((resolve) => site.close(resolve));
  }
}

export async function sidebarLineFull(t, { openHome, waitFor }) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: SCALE });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await openHome(t);
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".sb-resizer") && document.querySelector(".topbar"))), 10000), "the sidebar docked, its drag strip");

  const measure = () => t.page.evaluate(() => {
    const resizer = document.querySelector(".sb-resizer");
    const sidebar = document.querySelector(".sidebar").getBoundingClientRect();
    const rect = resizer.getBoundingClientRect();
    const region = (style) => style.getPropertyValue("app-region") || style.getPropertyValue("-webkit-app-region") || "none";
    const main = document.querySelector(".main");
    const after = getComputedStyle(main, "::after");
    const at = (x, y) => document.elementFromPoint(x, y);
    const edge = sidebar.right;
    return {
      top: rect.top, bottom: rect.bottom, window: innerHeight, left: rect.left, right: rect.right, edge,
      region: region(getComputedStyle(resizer)), cursor: getComputedStyle(resizer).cursor,
      topbarRegion: region(getComputedStyle(document.querySelector(".topbar"))), headRegion: region(getComputedStyle(document.querySelector(".sb-head"))),
      strip: after.content !== "none" ? { region: region(after), width: parseFloat(after.width), height: parseFloat(after.height), left: main.getBoundingClientRect().left } : null,
      over: [2, 22, 43, 200, 700].map((y) => [edge - 1, edge + 1].map((x) => at(x, y) === resizer)).flat(),
      line: getComputedStyle(resizer, "::after").backgroundColor,
    };
  });
  let now = await measure();
  t.check(now.top === 0 && Math.abs(now.bottom - now.window) < 0.5, "the drag strip from the top of the window to the bottom", JSON.stringify({ top: now.top, bottom: now.bottom, window: now.window }));
  t.check(Math.abs(now.right - now.left - 4) < 0.5 && Math.abs(now.left - (now.edge - 2)) < 0.5, "4px across the sidebar's edge", JSON.stringify({ left: now.left, right: now.right, edge: now.edge }));
  t.check(now.region === "no-drag" && now.topbarRegion === "drag" && now.headRegion === "drag", "the strip does not drag the window; the top bar and the sidebar's head do", JSON.stringify(now));
  t.check(now.strip && now.strip.region === "no-drag" && now.strip.width === 2 && now.strip.height >= 43 && Math.abs(now.strip.left - now.edge) < 0.5, "…nor the 2px of the top bar it covers", JSON.stringify(now.strip));
  t.check(now.over.every(Boolean), "the pointer at the edge is on it at every height, the top bar's too", JSON.stringify(now.over));
  t.check(now.cursor === "col-resize", "its cursor that of a width", now.cursor);
  t.check(now.line === "rgba(0, 0, 0, 0)", "no line until the pointer is on it", now.line);

  await t.page.mouse.move(now.edge + 1, 20);
  await t.sleep(400);
  now = await measure();
  t.check(now.line !== "rgba(0, 0, 0, 0)", "the pointer in the top bar's height: the line shows", now.line);
  await shoot(t, "sidebar-line-top", { x: now.edge + 1, y: 20 });
  await shoot(t, "sidebar-line-mid", { x: now.edge + 1, y: 400 });
  await t.page.mouse.move(now.edge + 1, 20);
  await t.sleep(300);

  // A press there drags the width.
  const before = await t.page.evaluate(() => document.querySelector(".sidebar").getBoundingClientRect().width);
  await t.page.mouse.down();
  await t.page.mouse.move(now.edge + 61, 20, { steps: 6 });
  await t.page.mouse.up();
  await t.sleep(400);
  const after = await t.page.evaluate(() => document.querySelector(".sidebar").getBoundingClientRect().width);
  t.check(Math.abs(after - before - 60) <= 2, "dragged from the top bar's height: the sidebar 60px wider", JSON.stringify({ before, after }));
  now = await measure();
  t.check(now.top === 0 && Math.abs(now.left - (now.edge - 2)) < 0.5, "…and the strip with it", JSON.stringify(now));

  // Collapsed: no strip, the top bar drags the window where it was.
  await t.page.evaluate(async () => (await import("/src/workbench/app/state/sidebar.ts")).setExpanded(false));
  await t.sleep(500);
  const collapsed = await t.page.evaluate(() => ({ resizer: Boolean(document.querySelector(".sb-resizer")), strip: getComputedStyle(document.querySelector(".main"), "::after").content }));
  t.check(!collapsed.resizer && collapsed.strip === "none", "collapsed: no drag strip", JSON.stringify(collapsed));
}
