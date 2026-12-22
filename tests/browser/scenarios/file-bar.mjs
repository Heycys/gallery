import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { pickLanguage } from "./menu-tidy.mjs";
import { clickDocRow } from "./studio-places.mjs";
import { fakeDesktop, windowShot } from "./file-view.mjs";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";
import { sizeSaid } from "../../../src/shared/media.mjs";

// The file view's one top bar (the user's 2026-12-16: 不管单标签还是多标签都统一成「一行顶栏」，不要在下面再搞一个顶栏; the facts
// 放到右上角更多按钮的选项卡的底部; no thick grey line over one of two panes side by side; docs/workbench.md "File views" The top
// bar, "Split view, the panes"). In the real browser told it is the desktop app's window (fileViewShell's fakeDesktop), a folder of a
// picture, a PDF, a sound, a video and a Markdown file, 全部文件 on. fileBarOneRow:
// - one tab, then two, each kind: one header in the main area and no head row in the view; the view's content starts at the top
//   bar's bottom (the first thing under it, at pixel ratios 1.25, 1.5 and 2 too); the picture's and the PDF's tools in the top bar,
//   a sound's and a video's none; one tab: the crumbs 「pics / sunset.png」, two: the tab bar;
// - the top bar's ···: 复制路径 ⇄ 复制相对路径 / 在文件夹中显示, 用默认程序打开 / (a PDF's 导入为文档) / at its foot the facts in the look of a
//   CSV's (`.tb-data-facts`): `PNG · 960 × 600 · size`, `PDF · 3 页 · size`, `MP3 · 0:02 · size`, `MP4 · W × H · 0:03 · size`, then
//   修改于 its time; the size said as a CSV's and a Markdown's are (KB, MB: shared/media.mjs sizeSaid, the 2026-12-17 look check: it
//   was KiB here, KB beside it), and the same on the file's information page (大小);
// - full screen: the view's own row over the window (the tools moved there), none after it, the tools back in the top bar;
// - two panes (a picture and a PDF): each pane its own top bar (the user's 2026-12-18 item 88), each its strip of its own tabs, the
//   PDF's one tab too with its name and × (0.5.2, the report's 5.3: no crumbs in a split pane's bar), both bars' bottoms at one height, each
//   pane's top at its bar's bottom, no line drawn over either (no ::before); each bar the tools of its own pane's file, both at once;
//   a press in the other pane, Ctrl+2 and Ctrl+1, the divider dragged: the focus moves, the tools stay on their bars, still no line;
//   a 360px PDF pane: its tab's name, its page and zoom clear of the window's buttons;
//   a Markdown document in the focus pane: its bar a document's (no file tools), the file pane's bar still the PDF's;
// - a narrow window: the picture's tools fold (the backdrops, − and ＋ gone), nothing of the top bar past its edge;
// - a long name at 960 and 700 wide (the visual check of 2026-12-16): the folder's crumb whole, the file's name cut with its ellipsis;
//   a long folder's crumb cut with its ellipsis at 40% of the bar's left part at most, the short name whole;
// - English: the ···'s foot `PDF · 3 pages · …`, `Modified …`.
// GALLERY_TEST_SHOTS=<folder>: pictures (light and dark, 1280×800 at a pixel ratio of 2) of each state, the window's three buttons
// drawn where the desktop app has them (file-view.mjs windowShot); with GALLERY_TEST_SANDBOX_INPROCESS=1 too, the PDF's frame is
// drawn whole (a sandboxed frame of a process of its own is drawn at a pixel ratio of 1 in such a picture, a quarter of it shown).
// GALLERY_FILE_BAR_BEFORE=1: the same pictures alone, nothing checked (taken on the code before this).

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const fixture = (relative) => fs.readFile(path.join(MEDIA_DIR, ...relative.split("/")));

/** The top bar's ··· opened: its head, its items, its foot's lines (the menu closed again) */
export async function topbarMore(t) {
  await t.page.click('.topbar .tb-right > button[aria-haspopup="menu"]');
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.sleep(150);
  const menu = await t.page.evaluate(() => {
    const card = [...document.querySelectorAll(".menu")].at(-1);
    const foot = card.querySelector(".menu-foot");
    const facts = foot?.querySelector(".tb-data-facts");
    return {
      head: card.querySelector(".menu-head")?.textContent ?? null,
      labels: [...card.querySelectorAll(".menu-item .mi-label")].map((node) => node.textContent),
      foot: facts ? [...facts.children].map((node) => node.textContent) : [],
      footLast: Boolean(foot) && card.lastElementChild === foot,
      footLook: facts ? { size: getComputedStyle(facts).fontSize, color: getComputedStyle(facts).color } : null,
    };
  });
  return menu;
}
export async function closeMenus(t) {
  for (let round = 0; round < 3 && (await t.page.evaluate(() => Boolean(document.querySelector(".menu")))); round++) {
    await t.page.keyboard.press("Escape");
    await t.sleep(150);
  }
  // The focus back on the ··· after Esc draws its ring of the keyboard: taken off, as a press elsewhere would.
  await t.page.evaluate(() => { if (document.activeElement?.closest?.(".topbar, .file-view-head")) document.activeElement.blur(); });
}

/**
 * How the area under the top bars is laid out: the bars shown, a head row in a view, the focus pane's bar's box (each pane has its own
 * since the user's 2026-12-18 item 88; with one pane the one shown), each pane's top under its bar and its content's, its bar's bottom
 * and tools; the focus pane's bar's tools, crumbs and tabs
 */
const layout = (t, content) => t.page.evaluate((content) => {
  const shownBars = [...document.querySelectorAll(".main header.topbar")].filter((node) => getComputedStyle(node).display !== "none");
  const bar = document.querySelector(".report-pane.focused > header.topbar") ?? shownBars[0] ?? null;
  const box = bar?.getBoundingClientRect();
  const panes = [...document.querySelectorAll(".report-panes > .report-pane")].filter((pane) => getComputedStyle(pane).visibility !== "hidden");
  return {
    headers: shownBars.length,
    heads: document.querySelectorAll(".file-view-head").length,
    file: Boolean(bar?.classList.contains("tb-file")),
    bar: box ? { top: box.top, bottom: box.bottom, height: box.height, right: box.right, scroll: bar.scrollWidth, client: bar.clientWidth } : null,
    panes: panes.map((pane) => {
      const view = pane.querySelector(".file-view");
      const shown = view?.querySelector(content);
      const firstShown = view?.firstElementChild?.classList.contains("file-view-body") ? view.firstElementChild.firstElementChild : null;
      const own = pane.querySelector(":scope > header.topbar");
      const under = [...pane.children].find((child) => child.localName !== "header");
      return {
        pane: pane.dataset.pane, focused: pane.classList.contains("focused"), top: (under ?? pane).getBoundingClientRect().top,
        tabs: [...pane.querySelectorAll(".doc-tab")].map(node => node.dataset.key),
        barBottom: own ? own.getBoundingClientRect().bottom : null, tools: [...(own?.querySelector(".tb-file-tools")?.children ?? [])].map((node) => node.className),
        file: view?.dataset.file ?? null, content: shown ? shown.getBoundingClientRect().top : null,
        first: firstShown ? firstShown.className : null,
        line: getComputedStyle(pane, "::before").content,
      };
    }),
    tools: [...(bar?.querySelector(".tb-file-tools")?.children ?? [])].map((node) => node.className),
    crumbs: [...(bar?.querySelectorAll(".crumbs .crumb .t") ?? [])].map((node) => node.textContent),
    tabs: bar?.querySelectorAll(".doc-tab").length ?? 0,
    active: bar?.querySelector(".doc-tab.active")?.dataset.key ?? null,
    right: bar?.querySelector(".tb-right")?.getBoundingClientRect().right ?? null,
  };
}, content);

export async function fileBarOneRow(t, { openHome, waitFor, workbenchPost }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  const before = process.env.GALLERY_FILE_BAR_BEFORE === "1";
  await fakeDesktop(t);
  const viewport = { width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 };
  await t.page.setViewport(viewport);
  await openHome(t);
  const sunset = Buffer.from(await t.page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 960, height: 600 });
    const context = canvas.getContext("2d");
    const fill = context.createLinearGradient(0, 0, 960, 600);
    fill.addColorStop(0, "#9cc3e6");
    fill.addColorStop(0.55, "#f6d7a7");
    fill.addColorStop(1, "#e79b7a");
    context.fillStyle = fill;
    context.fillRect(0, 0, 960, 600);
    context.fillStyle = "rgba(255, 255, 255, 0.85)";
    context.beginPath();
    context.arc(640, 360, 90, 0, Math.PI * 2);
    context.fill();
    return canvas.toDataURL("image/png").split(",")[1];
  }), "base64");
  const root = path.join(t.root, "file-bar");
  await write(path.join(root, "README.md"), "# 说明\n\n一个放着图片、PDF 和音视频的文件夹。\n");
  await write(path.join(root, "pics", "sunset.png"), sunset);
  await write(path.join(root, "pics", "photo.jpg"), await fixture("image/photo.jpg"));
  await write(path.join(root, "docs", "report.pdf"), await fixture("pdf/outline-3pages.pdf"));
  await write(path.join(root, "media", "tone.mp3"), await fixture("audio/tone.mp3"));
  await write(path.join(root, "media", "clip.mp4"), await fixture("video/h264-aac-faststart.mp4"));
  const folder = { root, id: null };
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  const row = (relative) => `${section} .row[data-path="${relative}"]`;
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  t.check(await waitFor(t, () => has(`${section} .row.folder-doc[data-path="README.md"]`), 15000), "the folder's rows");
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id);
  t.check(await waitFor(t, () => has(row("pics")), 10000), "全部文件: its folders");
  for (const dir of ["pics", "docs", "media"]) await t.page.click(row(dir));
  t.check(await waitFor(t, () => has(row("pics/sunset.png")) && has(row("docs/report.pdf")) && has(row("media/clip.mp4")), 10000), "the levels opened");
  const slug = (relative) => `~${folder.id}/${relative}`;

  const shoot = async (name, { pointer = true } = {}) => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    // The pointer away from the rows and the bar (it stays where the last press was: a row's hover look in the picture otherwise).
    if (pointer) await t.page.mouse.move(viewport.width - 40, viewport.height - 40);
    await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".toast.show")), 8000);
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await t.sleep(400);
      await windowShot(t, { path: path.join(shots, `${before ? "before" : "after"}-${name}-${scheme}.png`), captureBeyondViewport: false });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  };
  // The menu open in a picture: the pointer away first (no hover on a row), the menu kept open while shot.
  const shootMore = async (name) => {
    if (!shots) return;
    await t.page.click('.topbar .tb-right > button[aria-haspopup="menu"], .file-view-head > button[aria-haspopup="menu"]').catch(() => {});
    await t.page.waitForSelector(".menu", { timeout: 5000 }).catch(() => {});
    await t.page.mouse.move(700, 600);
    await shoot(name, { pointer: false });
    await closeMenus(t);
  };
  // In a tab of its own: what quick open's Ctrl+Enter asks (navigation.ts openFileInfo with the intent new).
  const openRow = async (relative, { tab = false } = {}) => {
    if (tab) await t.page.evaluate(async (id, relative) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, relative, { intent: "new" }), folder.id, relative);
    else await t.page.click(row(relative));
    return waitFor(t, () => t.page.evaluate((relative) => decodeURIComponent(location.hash).endsWith(`?file=${relative}`), relative), 8000);
  };
  // Each kind: its file, what its content is, when it is ready, the foot's first line.
  const kinds = [
    { relative: "pics/sunset.png", name: "image", content: ".image-view", ready: ".image-view-img", tools: true, foot: /^PNG · 960 × 600 · \d/ },
    { relative: "docs/report.pdf", name: "pdf", content: ".pdf-view", ready: '.pdf-view[data-pages="3"]', tools: true, foot: /^PDF · 3 页 · \d/ },
    { relative: "media/tone.mp3", name: "audio", content: ".file-view-media", ready: ".file-view-media[data-ready]", tools: false, foot: /^MP3 · \d+:\d\d · \d/ },
    { relative: "media/clip.mp4", name: "video", content: ".file-view-media", ready: ".file-view-media[data-ready]", tools: false, foot: /^MP4 · \d+ × \d+ · \d+:\d\d · \d/ },
  ];
  const readyIn = (kind) => waitFor(t, () => has(`.report-pane .file-view[data-file="${kind.relative}"] ${kind.ready}`), 15000);
  const near = (a, b, within = 0.01) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= within;
  const oneRow = (now, kind) => now.headers === 1 && now.heads === 0 && now.file && near(now.bar?.height, 44, 0.5)
    && now.panes.every((pane) => near(pane.top, now.bar.bottom) && (pane.file !== kind.relative || (near(pane.content, now.bar.bottom) && pane.first?.split(" ").includes(kind.content.slice(1)))));
  const shownTools = (now) => now.tools.join(" ");
  // A long name in a narrow window (the visual check of 2026-12-16: at 960 and 700 the folder's crumb was squeezed to one letter,
  // no ellipsis, beside the picture's tools): the files written then (the pictures before stay as they were), each opened in the tab.
  const LONG_NAME = "long/这是一张名字非常非常长的图片用来看顶栏的面包屑会不会被截断或者撑出容器-final-version-2026-12-16.png";
  const LONG_FOLDER = "一个名字特别特别特别特别长的文件夹用来看面包屑的上一级会不会被截断/sunset.png";
  const openLong = async (relative) => {
    await t.page.evaluate(async (id, relative) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, relative), folder.id, relative);
    return waitFor(t, () => has(`.report-pane .file-view[data-file="${relative}"] .image-view-img`), 15000);
  };
  // The crumbs as drawn: each one's text (its scroll and shown width, its overflow), its box; the left part's right, the tools' left.
  const crumbFit = () => t.page.evaluate(() => {
    const crumbs = document.querySelector(".topbar .crumbs");
    const parts = [...(crumbs?.querySelectorAll(".crumb") ?? [])].map((node) => {
      const text = node.querySelector(".t");
      return { text: text.textContent, scroll: text.scrollWidth, client: text.clientWidth, width: node.getBoundingClientRect().width, cut: getComputedStyle(text).textOverflow };
    });
    const left = document.querySelector(".topbar .tb-left").getBoundingClientRect();
    return { left: left.width, leftRight: left.right, toolsLeft: document.querySelector(".topbar .tb-right").getBoundingClientRect().left, parts };
  });
  const longNames = async (check) => {
    // One tab (the crumbs; the tab bar otherwise): the others closed.
    await t.page.evaluate(async () => { const { docTabs } = await import("/src/workbench/app/state/tabs.ts"); const { closeOtherTabs } = await import("/src/workbench/app/state/navigation.ts"); await closeOtherTabs(docTabs.store.get().active); });
    if (check) t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".topbar .doc-tab").length === 0), 5000), "the other tabs closed: the crumbs again");
    await write(path.join(root, ...LONG_NAME.split("/")), sunset);
    await write(path.join(root, ...LONG_FOLDER.split("/")), sunset);
    for (const width of [960, 700]) {
      await t.page.setViewport({ ...viewport, width });
      await t.sleep(600);
      const opened = await openLong(LONG_NAME);
      await t.sleep(300);
      if (check) {
        const fit = await crumbFit();
        const [dir, name] = fit.parts;
        t.check(opened && fit.parts.length === 2 && dir.text === "long" && dir.scroll <= dir.client + 0.5 && name.scroll > name.client && name.cut === "ellipsis" && name.client >= 60 && fit.leftRight <= fit.toolsLeft + 0.5,
          `${width} wide, a long name beside the picture's tools: the folder's crumb whole, the name cut with its ellipsis`, JSON.stringify(fit));
      }
      await shoot(`long-name-${width}`);
      const openedFolder = await openLong(LONG_FOLDER);
      await t.sleep(300);
      if (check) {
        const fit = await crumbFit();
        const [dir, name] = fit.parts;
        t.check(openedFolder && fit.parts.length === 2 && dir.scroll > dir.client && dir.cut === "ellipsis" && dir.width <= Math.min(220, fit.left * 0.4) + 0.5 && dir.client >= 30 && name.scroll <= name.client + 0.5 && fit.leftRight <= fit.toolsLeft + 0.5,
          `${width} wide, a long folder: its crumb cut with its ellipsis at 40% of the left part at most, the name whole`, JSON.stringify(fit));
      }
      await shoot(`long-folder-${width}`);
    }
    await t.page.setViewport(viewport);
    await t.sleep(400);
  };

  if (before) {
    for (const kind of kinds) { await openRow(kind.relative); await readyIn(kind); await t.sleep(500); await shoot(`one-tab-${kind.name}`); }
    await openRow("pics/sunset.png");
    await readyIn(kinds[0]);
    await openRow("docs/report.pdf", { tab: true });
    await readyIn(kinds[1]);
    await t.sleep(500);
    await shoot("two-tabs-pdf");
    await t.page.evaluate(async (target) => (await import("/src/workbench/app/state/splitNav.ts")).openToSide(target), { kind: "file", slug: slug("pics/sunset.png") });
    await t.sleep(1500);
    await shoot("split-focus-right");
    await t.page.setViewport({ ...viewport, width: 860 });
    await t.sleep(800);
    await shoot("narrow");
    await longNames(false);
    return;
  }

  // ---------- one tab ----------
  for (const kind of kinds) {
    t.check(await openRow(kind.relative), `${kind.relative} opened`);
    t.check(await readyIn(kind), `…its view ready`);
    const now = await layout(t, kind.content);
    t.check(oneRow(now, kind), `${kind.name}, one tab: one top bar, no row under it, the view's ${kind.content} its first thing at the bar's bottom`, JSON.stringify(now));
    t.check(now.tabs === 0 && JSON.stringify(now.crumbs) === JSON.stringify([kind.relative.split("/")[0], kind.relative.split("/")[1]]), "…the crumbs: its folder / its name", JSON.stringify(now.crumbs));
    t.check(kind.tools ? now.tools.length > 0 : now.tools.length === 0, kind.tools ? "…its tools in the top bar" : "…no tools in the top bar", JSON.stringify(now.tools));
    t.check(now.right !== null && now.right <= now.bar.right + 0.5 && now.bar.scroll <= now.bar.client + 1, "…nothing past the bar's edge", JSON.stringify(now.bar));
    const more = await topbarMore(t);
    const pdf = kind.name === "pdf";
    const labels = ["复制路径", "在文件夹中显示", "用默认程序打开", ...(pdf ? ["导入为文档"] : [])];
    t.check(more.head === null && JSON.stringify(more.labels) === JSON.stringify(labels), `…its ···: ${labels.join(", ")}`, JSON.stringify(more));
    t.check(more.foot.length === 2 && kind.foot.test(more.foot[0]) && /^修改于 /.test(more.foot[1]) && more.footLast, `…the facts at its foot: ${kind.foot}, 修改于`, JSON.stringify(more.foot));
    t.check(more.footLook?.size === "12px", "…in the look of a CSV's facts (12px, the tertiary grey)", JSON.stringify(more.footLook));
    const bytes = (await fs.stat(path.join(root, ...kind.relative.split("/")))).size;
    t.check((more.foot[0] ?? "").endsWith(` · ${sizeSaid(bytes)}`) && / (B|KB|MB)$/.test(more.foot[0] ?? ""), `…its size said as a CSV's and a Markdown's (${sizeSaid(bytes)}, no KiB)`, JSON.stringify({ foot: more.foot, bytes }));
    await t.page.mouse.move(700, 600);
    if (kind.name === "image" || kind.name === "pdf") await shoot(`one-tab-${kind.name}-more`, { pointer: false });
    await closeMenus(t);
    t.check(await t.page.evaluate(() => !document.querySelector(".menu") && !document.querySelector('.topbar .tb-right > button[aria-haspopup="menu"]').classList.contains("menu-open")), "…closed, the ··· not left pressed");
    if (kind.name === "pdf") {
      const frame = await t.page.evaluate(() => { const body = document.querySelector(".file-view-body").getBoundingClientRect(); const box = document.querySelector(".file-view-body iframe")?.getBoundingClientRect(); return box ? { body: body.toJSON(), box: box.toJSON() } : null; });
      t.check(frame && Math.abs(frame.box.top - frame.body.top) < 1 && Math.abs(frame.box.height - frame.body.height) < 1 && Math.abs(frame.box.width - frame.body.width) < 1, "…the reader's frame fills the area under the bar", JSON.stringify(frame));
    }
    await shoot(`one-tab-${kind.name}`);
  }

  // The same at pixel ratios 1.25, 1.5 and 2: the view's top on the bar's bottom, no gap.
  await openRow("pics/sunset.png");
  await readyIn(kinds[0]);
  for (const ratio of [1.25, 1.5, 2]) {
    await t.page.setViewport({ ...viewport, deviceScaleFactor: ratio });
    await t.sleep(400);
    const now = await layout(t, ".image-view");
    t.check(oneRow(now, kinds[0]) && near(now.bar.height * ratio, Math.round(now.bar.height * ratio)), `at ${ratio}: the picture's top on the bar's bottom, the bar whole device pixels`, JSON.stringify({ bar: now.bar, panes: now.panes }));
  }
  await t.page.setViewport(viewport);
  await t.sleep(300);

  // ---------- full screen: the view's own row over the window, the tools in it ----------
  await t.page.click('.topbar .tb-file-tools button[aria-label="全屏"]');
  t.check(await waitFor(t, () => has("[data-image-full] .file-view .file-view-head .image-view-zoom"), 5000), "全屏: the view's own row, the tools in it");
  const inFull = await t.page.evaluate(() => ({ topbar: document.querySelector(".topbar .tb-file-tools")?.childElementCount ?? null, head: document.querySelector(".file-view-head")?.getBoundingClientRect().toJSON() ?? null, name: document.querySelector(".file-view-head .file-view-name")?.textContent ?? "" }));
  t.check(inFull.topbar === 0 && inFull.head && Math.round(inFull.head.top) === 0 && inFull.name === "sunset.png", "…none left in the top bar under it; its row at the window's top, the name", JSON.stringify(inFull));
  await shoot("full-screen");
  await t.page.click('.file-view-head button[aria-label="退出全屏"]');
  t.check(await waitFor(t, async () => { const now = await layout(t, ".image-view"); return oneRow(now, kinds[0]) && now.tools.length > 0; }, 5000), "退出全屏: no row in the view, the tools back in the top bar", JSON.stringify(await layout(t, ".image-view")));

  // ---------- two tabs ----------
  t.check(await openRow("docs/report.pdf", { tab: true }), "report.pdf opened in a second tab");
  t.check(await readyIn(kinds[1]), "…ready");
  let now = await layout(t, ".pdf-view");
  t.check(oneRow(now, kinds[1]) && now.tabs === 2 && now.crumbs.length === 0 && shownTools(now).includes("pdf-page"), "two tabs: still one top bar, the tab bar in it, the PDF's tools at its right, the pages right under it", JSON.stringify(now));
  const moreTwo = await topbarMore(t);
  t.check(/^PDF · 3 页 · /.test(moreTwo.foot[0] ?? ""), "…the facts at the ···'s foot with two tabs", JSON.stringify(moreTwo.foot));
  await closeMenus(t);
  await shoot("two-tabs-pdf");
  for (const kind of [kinds[2], kinds[3], kinds[0]]) {
    t.check(await openRow(kind.relative, { tab: true }), `${kind.relative} in another tab`);
    t.check(await readyIn(kind), "…ready");
    now = await layout(t, kind.content);
    t.check(oneRow(now, kind) && now.tabs >= 3, `${kind.name}, tabs: one top bar`, JSON.stringify(now));
  }
  await shoot("tabs-image");

  // ---------- two panes: the picture and the PDF ----------
  await openRow("pics/sunset.png");
  await readyIn(kinds[0]);
  t.check(await t.page.evaluate(async (target) => (await import("/src/workbench/app/state/splitNav.ts")).openToSide(target), { kind: "file", slug: slug("docs/report.pdf") }), "the PDF beside the picture");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".report-pane .file-view").length === 2), 8000) && await readyIn(kinds[1]), "two panes, each a file view");
  const paneOf = (relative) => t.page.evaluate((relative) => document.querySelector(`.report-pane .file-view[data-file="${relative}"]`)?.closest(".report-pane")?.dataset.pane ?? null, relative);
  // The pane of `relative` focused; each bar its own pane's tools (the picture's and the PDF's at once), the picture with the other media tabs, the PDF's strip its
  // one tab (since 0.5.2 a pane's bar is its strip of tabs however many, with the ×, no crumbs), each pane's top at its bar's bottom, the two bottoms one, no line
  // over either.
  const followed = async (relative, toolsClass) => {
    const pane = await paneOf(relative);
    const at = await layout(t, ".image-view, .pdf-view");
    const image = at.panes.find(each => each.file === "pics/sunset.png");
    const pdf = at.panes.find(each => each.file === "docs/report.pdf");
    return {
      ok: at.panes.find((each) => each.pane === pane)?.focused === true && shownTools(at).includes(toolsClass)
        && image?.tools.join(" ").includes("image-view-zoom") && pdf?.tools.join(" ").includes("pdf-page")
        && image.tabs.join() === ["pics/sunset.png", "media/tone.mp3", "media/clip.mp4"].map(slug).join()
        && pdf.tabs.join() === slug("docs/report.pdf") && at.crumbs.length === 0
        && at.panes.every((each) => each.line === "none" && near(each.top, each.barBottom) && near(each.barBottom, at.bar.bottom)) && at.headers === 2 && at.heads === 0,
      at,
    };
  };
  let split = await followed("docs/report.pdf", "pdf-page");
  t.check(split.ok, "split, the PDF's pane focused: each pane its own bar with its own file's tools and its own tabs (the PDF's one too), both tops at their bars' bottoms, no line over either", JSON.stringify(split.at));
  const lastTab = await t.page.evaluate(() => {
    const tab = document.querySelector('.report-pane:has(.pdf-view) > header.topbar .doc-tab');
    return tab ? { active: tab.classList.contains("active"), name: tab.querySelector(".doc-tab-name")?.textContent ?? null, close: Boolean(tab.querySelector(".doc-tab-close")) } : null;
  });
  t.check(lastTab?.active && lastTab.name === "report.pdf" && lastTab.close, "…the PDF's one tab its name and its ×", JSON.stringify(lastTab));
  await shoot("split-focus-pdf");
  // A press in the picture's pane.
  const middleOf = (relative) => t.page.evaluate((relative) => { const box = document.querySelector(`.report-pane .file-view[data-file="${relative}"] .file-view-body`).getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }, relative);
  let point = await middleOf("pics/sunset.png");
  await t.page.mouse.click(point.x, point.y);
  t.check(await waitFor(t, async () => (await followed("pics/sunset.png", "image-view-zoom")).ok, 5000), "a press in the picture's pane: the focus there, each bar's tools still its own, still no line", JSON.stringify((await followed("pics/sunset.png", "image-view-zoom")).at));
  await shoot("split-focus-image");
  const sideOfPdf = await t.page.evaluate(async () => { const { splitStore } = await import("/src/workbench/app/state/split.ts"); return splitStore.get().left; });
  const pdfPane = await paneOf("docs/report.pdf");
  const pdfKey = pdfPane === sideOfPdf ? "1" : "2";
  const imageKey = pdfKey === "1" ? "2" : "1";
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press(pdfKey);
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await followed("docs/report.pdf", "pdf-page")).ok, 5000), `Ctrl+${pdfKey}: the PDF's pane focused, the tools where they were`, JSON.stringify((await followed("docs/report.pdf", "pdf-page")).at));
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press(imageKey);
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await followed("pics/sunset.png", "image-view-zoom")).ok, 5000), `Ctrl+${imageKey}: the picture's pane again`, JSON.stringify((await followed("pics/sunset.png", "image-view-zoom")).at));
  // The divider dragged: the tools stay the focus pane's, no line comes.
  const divider = await t.page.evaluate(() => { const box = document.querySelector(".split-divider").getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + 120 }; });
  await t.page.mouse.move(divider.x, divider.y);
  await t.page.mouse.down();
  await t.page.mouse.move(divider.x - 60, divider.y, { steps: 6 });
  const dragging = await followed("pics/sunset.png", "image-view-zoom");
  await t.page.mouse.up();
  await t.sleep(200);
  const dragged = await followed("pics/sunset.png", "image-view-zoom");
  t.check(dragging.ok && dragged.ok, "the divider dragged: each bar's tools still its own, no line while and after", JSON.stringify({ dragging: dragging.at, dragged: dragged.at }));
  // A 360px PDF pane on Windows has to leave room for the three system buttons as well. Its name is its one tab's (the pane's strip, 0.5.2):
  // the tab keeps its icon and its ×, so the name is cut to its first letter and the ellipsis (about 15px; the crumb's was 40 and more
  // before 0.5.2), its whole name in the tab's tip; the tab whole inside the bar, clear of the page and the zoom.
  const resize = ratio => t.page.evaluate(async ratio => (await import("/src/workbench/app/state/splitNav.ts")).setRatio(ratio), ratio);
  await resize(0.95);
  const pdfRoom = () => t.page.evaluate(() => {
    const bar = document.querySelector('.report-pane:has(.pdf-view) > header.topbar');
    const right = bar.querySelector('.tb-right').getBoundingClientRect();
    const tab = bar.querySelector('.doc-tab.active');
    if (!tab) return null;
    const box = tab.getBoundingClientRect();
    const name = tab.querySelector('.doc-tab-name').getBoundingClientRect();
    const close = tab.querySelector('.doc-tab-close');
    const left = bar.getBoundingClientRect().left;
    return {
      space: innerWidth - right.right, clear: box.right <= right.left + 0.5, inside: box.left >= left - 0.5, width: name.width, pane: innerWidth - left,
      close: Boolean(close?.getClientRects().length) && getComputedStyle(close).visibility === "visible", tip: tab.dataset.tip ?? null,
    };
  });
  t.check(await waitFor(t, async () => {
    const box = await pdfRoom();
    return box && near(box.pane, 360, 2) && box.space >= 137 && box.width >= 12 && box.clear && box.inside && box.close && box.tip === "report.pdf";
  }, 3000), "360px: the PDF's tab (its first letter, its ×, its whole name in its tip), page and zoom beside the window buttons", JSON.stringify(await pdfRoom()));
  await t.page.click('.report-pane:has(.pdf-view) > header.topbar .tb-right > button[aria-haspopup="menu"]');
  await t.page.waitForSelector(".menu .menu-item");
  const folded = await t.page.evaluate(() => [...document.querySelectorAll(".menu .mi-label")].map(label => label.textContent));
  t.check(["目录", "缩略图", "缩小", "放大", "查找"].every((label, i) => folded[i] === label), "the PDF's compact tools at the start of its own ···", JSON.stringify(folded));
  await shoot("split-pdf-narrow");
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find(node => node.querySelector(".mi-label")?.textContent === "查找")?.click());
  t.check(await waitFor(t, () => has(".report-pane.focused .pdf-find-field"), 3000), "查找 there opens the PDF's search in its own pane");
  await t.page.keyboard.press("Escape");
  await closeMenus(t);
  await resize(0.5);
  point = await middleOf("pics/sunset.png");
  await t.page.mouse.click(point.x, point.y);
  t.check(await waitFor(t, async () => (await followed("pics/sunset.png", "image-view-zoom")).ok, 5000), "the picture focused again, the PDF's tools in their own pane");

  // A Markdown document in the focus pane: its bar a document's, no file tools, the PDF's pane's bar still the PDF's; the PDF's pane focused again.
  const fileMore = await t.page.evaluate(() => { const box = document.querySelector('.report-pane.focused > .topbar .tb-right > button[aria-haspopup="menu"]')?.getBoundingClientRect(); return box ? { right: box.right, top: box.top, height: box.height } : null; });
  await t.page.click(row("README.md"));
  t.check(await waitFor(t, () => t.page.evaluate(() => {
    const focused = document.querySelector(".report-pane.focused > header.topbar");
    const other = document.querySelector(".report-pane:not(.focused) > header.topbar");
    return Boolean(focused) && !focused.classList.contains("tb-file") && !focused.querySelector(".tb-file-tools") && Boolean(other?.querySelector(".tb-file-tools .pdf-page"));
  }), 8000), "README.md in the focus pane: its bar a document's, no file tools; the PDF's bar still the PDF's");
  // Its ··· where the file's was (the same right edge): the two bars line up.
  const docMore = await t.page.evaluate(() => { const box = document.querySelector('.report-pane.focused > .topbar .tb-right > button[aria-haspopup="menu"]')?.getBoundingClientRect(); return box ? { right: box.right, top: box.top, height: box.height } : null; });
  t.check(docMore && fileMore && near(docMore.right, fileMore.right, 0.5) && near(docMore.top, fileMore.top, 0.5) && near(docMore.height, fileMore.height, 0.5), "…its ··· where the file bar's was (the same box)", JSON.stringify({ docMore, fileMore }));
  // Its page drawn before the picture (a frame of its own: its words in it).
  if (shots) await waitFor(t, async () => (await Promise.all(t.page.frames().map((frame) => frame.evaluate(() => document.body?.textContent.includes("一个放着图片")).catch(() => false)))).some(Boolean), 10000);
  await shoot("split-focus-markdown");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press(pdfKey);
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => {
    const at = await layout(t, ".pdf-view");
    return at.panes.find(each => each.pane === pdfPane)?.focused && at.headers === 2 && shownTools(at).includes("pdf-page") && at.tabs === 1 && at.active === slug("docs/report.pdf");
  }, 5000), "the PDF's pane focused again: its tools on its bar, its one tab", JSON.stringify(await layout(t, ".pdf-view")));
  await t.page.evaluate(async () => (await import("/src/workbench/app/state/splitNav.ts")).unsplit());
  await t.sleep(500);

  // ---------- a narrow window ----------
  await openRow("pics/sunset.png");
  await readyIn(kinds[0]);
  // 860 wide, the sidebar shown: the top bar about 590 (the backdrops and − ＋ folded under 640, the count kept above 480).
  await t.page.setViewport({ ...viewport, width: 860 });
  await t.sleep(600);
  const narrow = await t.page.evaluate(() => {
    const bar = document.querySelector(".main .topbar");
    const shown = (selector) => { const node = document.querySelector(selector); return node ? getComputedStyle(node).display !== "none" : null; };
    const left = document.querySelector(".topbar .tb-left")?.getBoundingClientRect();
    const tools = document.querySelector(".topbar .tb-right")?.getBoundingClientRect();
    return { width: bar.clientWidth, scroll: bar.scrollWidth, backdrops: shown(".tb-file-tools .image-view-backdrops"), percent: shown(".tb-file-tools .image-view-percent"), overlap: left && tools ? left.right > tools.left + 0.5 : null, tabs: document.querySelectorAll(".topbar .doc-tab").length, right: tools?.right ?? null, edge: bar.getBoundingClientRect().right };
  });
  t.check(narrow.width < 640 && narrow.width > 480 && narrow.backdrops === false && narrow.percent === true && narrow.overlap === false && narrow.scroll <= narrow.width + 1 && narrow.right <= narrow.edge + 0.5, "a narrow window: the backdrops folded, the percent kept, the tabs clear of the tools, nothing past the edge", JSON.stringify(narrow));
  await shoot("narrow");
  // Narrower still (the sidebar gives way): the count folded too, nothing past the edge.
  await t.page.setViewport({ ...viewport, width: 560 });
  await t.sleep(600);
  const narrower = await t.page.evaluate(() => {
    const bar = document.querySelector(".main .topbar");
    const shown = (selector) => { const node = document.querySelector(selector); return node ? getComputedStyle(node).display !== "none" : null; };
    const style = getComputedStyle(bar);
    return { width: bar.clientWidth, inner: bar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight), scroll: bar.scrollWidth, at: shown(".tb-file-tools .image-view-at"), through: shown(".tb-file-tools .image-view-through"), percent: shown(".tb-file-tools .image-view-percent"), right: document.querySelector(".topbar .tb-right")?.getBoundingClientRect().right ?? null, edge: bar.getBoundingClientRect().right };
  });
  t.check(narrower.scroll <= narrower.width + 1 && narrower.right <= narrower.edge + 0.5 && narrower.percent === true && narrower.through === (narrower.inner > 420) && narrower.at === (narrower.inner > 480 && narrower.through), "narrower: nothing past the edge, the percent still there, the count and then ‹ › folded by the bar's width", JSON.stringify(narrower));
  await shoot("narrower");
  await t.page.setViewport(viewport);
  await t.sleep(400);
  await longNames(true);

  // ---------- English ----------
  await pickLanguage(t, "English"); // 设置 › 界面语言 › English
  t.check(await waitFor(t, () => t.page.evaluate(() => document.documentElement.lang === "en"), 8000), "English");
  await t.sleep(500);
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, "docs/report.pdf"), folder.id);
  t.check(await readyIn(kinds[1]), "…the PDF open");
  await t.sleep(300);
  const english = await topbarMore(t);
  t.check(english.head === null && english.labels.includes("Copy path") && /^PDF · 3 pages · /.test(english.foot[0] ?? "") && /^Modified /.test(english.foot[1] ?? ""), "the ··· in English: no heading, 3 pages, Modified", JSON.stringify(english));
  await t.page.mouse.move(700, 600);
  await shoot("english-more", { pointer: false });
  await closeMenus(t);
}

// fileBarSqueeze (the user's 2026-12-17, as recommended: 桌面版标签放不下时，图片的工具先收起背景和 − ＋; the browser's tab bar the same, web-split):
// a folder of pictures opened one tab after another in the desktop app's window (`desktop`) or a browser's, 1280 wide: while the tabs
// fit, the picture's tools whole; once they do not, first the backdrops, − ＋ and the percent between them fold (data-squeeze 1: a percent
// left alone beside the tabs read as a stray label, the user's 2026-12-17 look check, as recommended), then the count (2), then ‹ › (3),
// each step only while the tabs still do not fit at the one before (each level the least that fits, or 3), fullscreen and copy always
// there, nothing of the top bar past its edge; the tabs closed again one by one, the tools come back step by step, whole at the end
// (the percent with the backdrops and − ＋); a wider window gives room back at once.
export async function fileBarSqueeze(t, { openHome, waitFor, workbenchPost }, { desktop = true } = {}) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  const kind = desktop ? "desktop" : "web";
  if (desktop) await fakeDesktop(t);
  const viewport = { width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 };
  await t.page.setViewport(viewport);
  await openHome(t);
  const png = Buffer.from(await t.page.evaluate(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 480, height: 300 });
    const context = canvas.getContext("2d");
    const fill = context.createLinearGradient(0, 0, 480, 300);
    fill.addColorStop(0, "#a8c8e8");
    fill.addColorStop(1, "#e8b48a");
    context.fillStyle = fill;
    context.fillRect(0, 0, 480, 300);
    return canvas.toDataURL("image/png").split(",")[1];
  }), "base64");
  const root = path.join(t.root, `squeeze-${kind}`);
  const NAMES = Array.from({ length: 10 }, (_, at) => `风景照片第${String(at + 1).padStart(2, "0")}张.png`);
  for (const name of NAMES) await write(path.join(root, "pics", name), png);
  const folder = { root, id: null };
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder of pictures");
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  t.check(await waitFor(t, () => has(section), 15000), "its column");
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id); // pictures alone: listed once all files are
  t.check(await waitFor(t, () => has(`${section} .row`), 15000), "its rows");
  const open = async (name, tab) => {
    const relative = `pics/${name}`;
    await t.page.evaluate(async (id, relative, tab) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, relative, tab ? { intent: "new" } : {}), folder.id, relative, tab);
    return waitFor(t, () => has(`.report-pane .file-view[data-file="${relative}"] .image-view-img`), 15000);
  };
  const look = () => t.page.evaluate(() => {
    const bar = document.querySelector(".main .topbar");
    const strip = bar?.querySelector(".tb-left .doc-tabs");
    const shown = (selector) => { const node = bar?.querySelector(`.tb-file-tools ${selector}`); return node ? node.getClientRects().length > 0 : null; }; // drawn at all (a folded group takes its buttons with it)
    const right = bar?.querySelector(".tb-right")?.getBoundingClientRect();
    return {
      level: Number(bar?.getAttribute("data-squeeze") ?? 0), tabs: bar?.querySelectorAll(".doc-tab").length ?? 0,
      over: Boolean(bar?.querySelector(".tb-tabs.over")), fits: strip ? strip.scrollWidth <= strip.clientWidth + 1 : true,
      backdrops: shown(".image-view-backdrops"), step: shown(".image-view-step"), at: shown(".image-view-at"), through: shown(".image-view-through"),
      percent: shown(".image-view-percent"), full: shown('button[aria-label="全屏"]'), copy: shown('button[aria-label="复制图片"]'),
      edge: bar ? bar.getBoundingClientRect().right : null, right: right?.right ?? null, scroll: bar?.scrollWidth ?? 0, client: bar?.clientWidth ?? 0,
    };
  });
  // The tools as each level folds them (image-view.css: 1 the backdrops, − ＋ and the percent, 2 the count too, 3 ‹ › too), the rest always there.
  const folded = (now) => now.backdrops === (now.level < 1) && now.step === (now.level < 1) && now.percent === (now.level < 1) && now.at === (now.level < 2) && now.through === (now.level < 3)
    && now.full !== false && now.edge !== null && now.right <= now.edge + 0.5 && now.scroll <= now.client + 1;
  const shoot = async (name) => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    await t.page.mouse.move(viewport.width - 40, viewport.height - 40);
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await t.sleep(400);
      await windowShot(t, { path: path.join(shots, `squeeze-${kind}-${name}-${scheme}.png`), captureBeyondViewport: false });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  };

  t.check(await open(NAMES[0], false), "the first picture");
  await t.sleep(300);
  let now = await look();
  t.check(now.tabs === 0 && now.level === 0 && folded(now), "one tab (the crumbs): the tools whole, nothing folded", JSON.stringify(now));
  const seen = [];
  for (let at = 1; at < NAMES.length; at++) {
    t.check(await open(NAMES[at], true), `${NAMES[at]} in a tab of its own`);
    await t.sleep(250);
    now = await look();
    seen.push(now);
    if (now.level > 0 && !seen.slice(0, -1).some((was) => was.level === now.level)) await shoot(`level-${now.level}`);
  }
  await shoot(`most-tabs`); // ten tabs (before 2026-12-17 every tool still there, the tabs scrolling)
  const levels = seen.map((each) => each.level);
  t.check(levels.every((level, at) => at === 0 || level >= levels[at - 1]), "more tabs: the tools fold step by step, never back while tabs come", JSON.stringify(levels));
  t.check(seen.every((each) => folded(each) && (each.fits || each.level === 3)), "each time: the tools folded as its level says, the tabs fitting (or all folded that fold), nothing past the bar's edge", JSON.stringify(seen));
  t.check(seen.some((each) => each.tabs >= 2 && each.level === 0 && each.fits), "a few tabs that fit: nothing folded", JSON.stringify(levels));
  t.check(levels.at(-1) === 3, "ten tabs: all three folded", JSON.stringify(levels));
  t.check(seen.filter((each) => each.level === 3).some((each) => !each.fits && each.over), "past all that folds: the strip scrolls (its fades)", JSON.stringify(seen.map((each) => [each.level, each.fits])));
  // Each level the least that fits: at the level before, the tabs did not fit (taken back one step on the bar, measured, put back).
  const least = await t.page.evaluate(() => {
    const bar = document.querySelector(".main .topbar");
    const strip = bar.querySelector(".tb-left .doc-tabs");
    const level = Number(bar.getAttribute("data-squeeze") ?? 0);
    if (!level) return { level, before: null };
    bar.setAttribute("data-squeeze", String(level - 1));
    if (level - 1 === 0) bar.removeAttribute("data-squeeze");
    const before = strip.scrollWidth <= strip.clientWidth + 1;
    bar.setAttribute("data-squeeze", String(level));
    return { level, before };
  });
  t.check(least.level === 0 || least.before === false, "at the level before the one written the tabs did not fit (the least that fits)", JSON.stringify(least));
  // Wider: room back at once (the bar's width watched).
  const wide = now.level;
  await t.page.setViewport({ ...viewport, width: 1920 });
  await t.sleep(500);
  const wider = await look();
  t.check(wider.level <= wide && folded(wider) && (wider.fits || wider.level === 3), "a wider window: as much back as fits", JSON.stringify({ wide, wider }));
  await t.page.setViewport(viewport);
  await t.sleep(500);
  // Closed one by one (the active tab's ×): the tools back step by step, whole at the end.
  const back = [];
  for (let count = (await look()).tabs; count > 2; count--) {
    await t.page.evaluate(async () => { const { docTabs } = await import("/src/workbench/app/state/tabs.ts"); const { closeTab } = await import("/src/workbench/app/state/navigation.ts"); await closeTab(docTabs.store.get().active); });
    await waitFor(t, async () => (await look()).tabs === count - 1, 5000);
    await waitFor(t, () => has(".report-pane .file-view .image-view-img"), 8000);
    await t.sleep(250);
    back.push(await look());
  }
  const after = back.map((each) => each.level);
  t.check(after.every((level, at) => at === 0 || level <= after[at - 1]) && after.at(-1) === 0 && back.every((each) => folded(each) && (each.fits || each.level === 3)), "tabs closed: the tools back step by step, whole once the tabs fit", JSON.stringify(back));
  await shoot("level-0-two-tabs");
  // The order, a window narrowed 8px at a time with four tabs (from 1920, where they fit, to 1000, where the bar is still past
  // the widths at which its container folds the tools of itself, 640): the levels one after another, each a step up from the one
  // before (each fold gives back more than 8px), the backdrops, − ＋ and the percent first, then the count, then ‹ ›; widened again, back the same way.
  for (const name of NAMES.slice(2, 4)) t.check(await open(name, true), `${name} in a tab again`);
  const sweep = async (from, to) => {
    const steps = [];
    for (let width = from; from > to ? width >= to : width <= to; width += from > to ? -8 : 8) {
      await t.page.setViewport({ ...viewport, width });
      await t.sleep(90);
      steps.push({ width, ...(await look()) });
    }
    return steps;
  };
  const narrowing = await sweep(1920, 1000);
  const down = narrowing.map((each) => each.level);
  t.check(narrowing.every((each) => each.tabs === 4 && folded(each) && (each.fits || each.level === 3)), "narrowed: at every width the tools folded as the level says, the tabs fitting (or all folded), nothing past the edge", JSON.stringify(narrowing.filter((each) => !(folded(each) && (each.fits || each.level === 3)))));
  t.check(down[0] === 0 && down.at(-1) === 3 && down.every((level, at) => at === 0 || level === down[at - 1] || level === down[at - 1] + 1), "narrowed: from nothing folded to all three, a step at a time (the backdrops, − ＋ and the percent, then the count, then ‹ ›)", JSON.stringify(down));
  const widening = await sweep(1000, 1920);
  const up = widening.map((each) => each.level);
  t.check(up[0] === 3 && up.at(-1) === 0 && up.every((level, at) => at === 0 || level === up[at - 1] || level === up[at - 1] - 1) && widening.every((each) => folded(each) && (each.fits || each.level === 3)), "widened again: back a step at a time, whole at the end", JSON.stringify(up));
  await t.page.setViewport(viewport);
  t.check(t.takeErrors().length === 0, "no errors on the page");
}

// docMenuFacts (the user's 2026-12-17, as recommended: Gallery 文档和 Markdown 的「···」底部也加一块元信息（大小、修改时间、字数），样子照 CSV 那一块):
// the top bar's ··· of a Gallery document and of a Markdown file ends with the facts in the look of a CSV's (.menu-foot .tb-data-facts, 12px,
// the tertiary grey): `Gallery 文档 · N 字 · size` / `Markdown · N 字 · size`, then 修改于 (a Gallery document says what it is, not HTML: the 2026-12-17
// look check, as recommended); N the server's count (the cards' document query:
// shared/words.mjs countWords), the size the file's; the menu at once on a large Markdown (about 1 MB: no wait for its words), its words
// there a moment later and at once when opened again; a write of the file says the new size and words next time; English.
export async function docMenuFacts(t, { openHome, waitFor, workbenchPost }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  const viewport = { width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 };
  await t.page.setViewport(viewport);
  const root = path.join(t.root, "doc-facts");
  await write(path.join(root, "说明.md"), "# 说明\n\n甲乙丙丁戊 alpha beta。\n");
  const paragraph = "这一段是用来把文件撑大的文字，里面有中文也有 some English words 和数字 2026。";
  await write(path.join(root, "大文件.md"), `# 大文件\n\n${Array.from({ length: 370 }, (_, at) => `## 第 ${at + 1} 节\n\n${Array.from({ length: 24 }, () => paragraph).join("\n\n")}\n\n- 要点一：${paragraph}\n- 要点二：${paragraph}`).join("\n\n")}\n`);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder of Markdown files");
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  const row = (relative) => `${section} .row[data-path="${relative}"]`;
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  t.check(await waitFor(t, () => has(row("说明.md")), 15000), "its rows");
  // The ··· opened, how long its menu took, its foot once it says words (or `wait` passes).
  // `until`: what its first line should say (by default any words: what was kept of the file is drawn at once, then what is asked).
  const more = async ({ wait = 8000, until = (line) => /字|words?/.test(line) } = {}) => {
    const pressed = Date.now();
    // How long the menu took, in the page: from the press to its first frame with the menu's rows.
    const shown = await t.page.evaluate(() => new Promise((done) => {
      const started = performance.now();
      document.querySelector('.topbar .tb-right > button[aria-haspopup="menu"]').click();
      const look = () => (document.querySelector(".menu .menu-item") ? done(Math.round(performance.now() - started)) : requestAnimationFrame(look));
      look();
    }));
    const foot = () => t.page.evaluate(() => {
      const card = [...document.querySelectorAll(".menu")].at(-1);
      const footNode = card?.querySelector(".menu-foot");
      const facts = footNode?.querySelector(".tb-data-facts");
      return {
        lines: facts ? [...facts.children].map((node) => node.textContent) : [],
        last: Boolean(footNode) && card.lastElementChild === footNode,
        sep: footNode?.previousElementSibling?.classList.contains("menu-sep") ?? false,
        look: facts ? { size: getComputedStyle(facts).fontSize, color: getComputedStyle(facts).color, lineHeight: getComputedStyle(facts).lineHeight } : null,
      };
    });
    const first = await foot();
    let said = first;
    await waitFor(t, async () => { said = await foot(); return until(said.lines[0] ?? ""); }, wait);
    return { shown, first, ...said, words: Date.now() - pressed };
  };
  const wordsOf = (line) => Number((/([\d,]+) (?:字|words?)/.exec(line ?? "")?.[1] ?? "").replace(/,/g, ""));
  const serverWords = (relative) => t.page.evaluate(async (id, relative) => {
    const { fileOfEntry } = await import("/src/shared/project-id.mjs");
    const { navStore } = await import("/src/workbench/app/state/navigation.ts");
    const slug = navStore.get().current?.slug ?? "";
    const answer = await fetch(`/~${id}/__gallery/workspace/query?kind=document&options=${encodeURIComponent(JSON.stringify({ slug: fileOfEntry(slug) }))}`).then((response) => response.json());
    return { slug, words: answer.data?.words ?? null, relative };
  }, folder.id, relative);
  const shoot = async (name) => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    await t.page.mouse.move(700, 600);
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await t.sleep(400);
      await t.page.screenshot({ path: path.join(shots, `doc-facts-${name}-${scheme}.png`), captureBeyondViewport: false });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  };
  const openDoc = async (selector) => {
    await t.page.click(selector);
    return waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.documentElement.hasAttribute("data-doc-ready"))), 20000);
  };

  // A Markdown file.
  t.check(await openDoc(row("说明.md")), "说明.md open");
  await t.sleep(500);
  let menu = await more();
  let server = await serverWords("说明.md");
  const small = (await fs.stat(path.join(root, "说明.md"))).size;
  t.check(menu.lines.length === 2 && menu.lines[0] === `Markdown · ${server.words} 字 · ${small} B` && /^修改于 /.test(menu.lines[1]) && menu.last && menu.sep, "Markdown: at the ···'s foot `Markdown · N 字 · size`, then 修改于, after a line", JSON.stringify({ menu, server, small }));
  t.check(server.words >= 7, "…its words the server's count (甲乙丙丁戊 alpha beta and the title)", JSON.stringify(server));
  t.check(menu.look?.size === "12px" && menu.look.lineHeight === "16px", "…in the look of a CSV's facts (12px on 16px lines)", JSON.stringify(menu.look));
  await shoot("markdown");
  await closeMenus(t);
  // The same file's information page (全部文件's page of a file: FileFacts) says its 大小 as the ···'s foot does (the 2026-12-17 look
  // check: `16.4 KB` in the menu, `16.4 KiB` there). A file of more than a kilobyte, so that the unit shows.
  await write(path.join(root, "说明.md"), `# 说明\n\n${Array.from({ length: 60 }, () => "甲乙丙丁戊 alpha beta。").join("\n\n")}\n`);
  await t.sleep(1500);
  const kilo = (await fs.stat(path.join(root, "说明.md"))).size;
  menu = await more({ until: (line) => line.endsWith(` ${sizeSaid(kilo)}`) });
  t.check(kilo > 1024 && menu.lines[0]?.endsWith(` · ${sizeSaid(kilo)}`) && / KB$/.test(menu.lines[0]), "a kilobyte or more: the ···'s foot says KB", JSON.stringify({ menu: menu.lines, kilo }));
  await closeMenus(t);
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, "说明.md"), folder.id);
  const infoSize = async () => t.page.evaluate(() => {
    const facts = [...document.querySelectorAll(".file-info-facts")].find((node) => node.getClientRects().length);
    const terms = facts ? [...facts.querySelectorAll("dt")] : [];
    const at = terms.findIndex((node) => node.textContent === "大小");
    return at < 0 ? null : terms[at].nextElementSibling?.textContent ?? null;
  });
  let info = null;
  await waitFor(t, async () => (info = await infoSize()) !== null, 8000);
  t.check(info === sizeSaid(kilo) && menu.lines[0]?.endsWith(` · ${info}`), "…and its information page's 大小 the same words", JSON.stringify({ info, menu: menu.lines[0] }));
  if (shots) {
    await t.page.mouse.move(700, 600);
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await t.sleep(400);
      await t.page.screenshot({ path: path.join(shots, `doc-facts-info-page-${scheme}.png`), captureBeyondViewport: false });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  }
  t.check(await openDoc(row("说明.md")), "说明.md open again");
  await t.sleep(500);
  // Written again (more words): the next opening says them.
  await write(path.join(root, "说明.md"), "# 说明\n\n甲乙丙丁戊 alpha beta。\n\n又写了一句：己庚辛壬癸 gamma delta。\n");
  await t.sleep(1500);
  server = await serverWords("说明.md");
  const written = (await fs.stat(path.join(root, "说明.md"))).size;
  // The menu drawn at once from what was kept (the file before), then what is asked: the new words and size a moment later.
  menu = await more({ until: (line) => wordsOf(line) === server.words && line.endsWith(` ${written} B`) });
  t.check(wordsOf(menu.lines[0]) === server.words && server.words >= 14 && menu.lines[0].endsWith(` ${written} B`), "written again: the new words and size", JSON.stringify({ menu, server }));
  await closeMenus(t);

  // A large Markdown (about 1 MB of sections, paragraphs and short lists): the menu at once, its words a moment later, the server
  // answering meanwhile (a cheap request every 100ms, the longest wait kept: its words are counted on the file's text as the cards'
  // query reads it, once per version), at once the next time.
  t.check(await openDoc(row("大文件.md")), "大文件.md open");
  const ping = () => t.page.evaluate(async (id) => { const started = performance.now(); await fetch(`/~${id}/__gallery/folder/entry?path=${encodeURIComponent("说明.md")}`, { cache: "no-store" }).catch(() => null); return performance.now() - started; }, folder.id);
  // The page's main thread quiet too (the workbench's and the page's, one thread: no timer of 50ms late by more than 60ms in half a second).
  const quiet = () => t.page.evaluate(() => new Promise((done) => {
    let last = performance.now(), worst = 0, count = 0;
    const tick = () => { const now = performance.now(); worst = Math.max(worst, now - last - 50); last = now; if (++count < 10) setTimeout(tick, 50); else done(worst); };
    setTimeout(tick, 50);
  }));
  const idle = await waitFor(t, async () => (await ping()) < 300 && (await quiet()) < 60, 60000);
  t.check(idle, "the server and the page idle again once the large file is open");
  const pings = [];
  let pinging = true;
  const pinger = (async () => { while (pinging) { pings.push(await ping()); await t.sleep(100); } })();
  menu = await more({ wait: 30000 });
  pinging = false;
  await pinger;
  const longest = Math.round(Math.max(0, ...pings));
  t.check(menu.shown < 1500, "a Markdown of about 1 MB: its menu at once", JSON.stringify({ shown: menu.shown }));
  t.check(wordsOf(menu.lines[0]) > 100000 && / (MB|KB)$/.test(menu.lines[0]), "…its words there once counted, its size", JSON.stringify(menu.lines));
  t.check(longest < 1500, "…the server answering meanwhile (no request waited 1.5s)", JSON.stringify({ longest, pings: pings.length }));
  if (shots) await fs.writeFile(path.join(shots, "doc-facts-large.json"), JSON.stringify({ bytes: (await fs.stat(path.join(root, "大文件.md"))).size, menu: menu.shown, words: menu.words, longest, pings: pings.length, line: menu.lines[0] }, null, 2));
  await closeMenus(t);
  menu = await more({ wait: 0 });
  t.check(wordsOf(menu.first.lines[0]) > 100000, "…opened again: its facts there at once (kept)", JSON.stringify(menu.first));
  await closeMenus(t);

  // A Gallery document (the studio's sample).
  await clickDocRow(t, "sample");
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.documentElement.hasAttribute("data-ge-editing"))), 20000);
  await t.sleep(500);
  menu = await more();
  const sampleSize = (await fs.stat(t.path("sample"))).size;
  const sampleServer = await t.page.evaluate(async () => {
    const { fileOfEntry } = await import("/src/shared/project-id.mjs");
    const { navStore } = await import("/src/workbench/app/state/navigation.ts");
    const slug = navStore.get().current?.slug ?? "";
    const base = slug.startsWith("~") ? `/${slug.slice(0, slug.indexOf("/"))}` : "";
    const answer = await fetch(`${base}/__gallery/workspace/query?kind=document&options=${encodeURIComponent(JSON.stringify({ slug: fileOfEntry(slug) }))}`).then((response) => response.json());
    return answer.data?.words ?? null;
  });
  const sizeWords = sampleSize < 1024 ? `${sampleSize} B` : `${(sampleSize / 1024).toFixed(sampleSize / 1024 >= 100 ? 0 : sampleSize / 1024 >= 10 ? 1 : 2)} KB`;
  t.check(menu.lines[0] === `Gallery 文档 · ${Number(sampleServer).toLocaleString()} 字 · ${sizeWords}` && /^修改于 /.test(menu.lines[1] ?? "") && menu.last, "a Gallery document: `Gallery 文档 · N 字 · size`, then 修改于, at the foot", JSON.stringify({ menu, sampleServer, sampleSize }));
  await shoot("gallery");
  await closeMenus(t);

  // English.
  await pickLanguage(t, "English"); // 设置 › 界面语言 › English
  t.check(await waitFor(t, () => t.page.evaluate(() => document.documentElement.lang === "en"), 8000), "English");
  await t.sleep(500);
  t.check(await openDoc(row("说明.md")), "说明.md open again");
  await t.sleep(500);
  menu = await more();
  t.check(/^Markdown · \d+ words · \d+ B$/.test(menu.lines[0] ?? "") && /^Modified /.test(menu.lines[1] ?? ""), "in English: `Markdown · N words · size`, Modified", JSON.stringify(menu.lines));
  await shoot("markdown-english");
  await closeMenus(t);
  // A Gallery document in English: `Gallery document` (the same words as its 转换为 and the conversion messages), not HTML.
  await clickDocRow(t, "sample");
  await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.documentElement.hasAttribute("data-ge-editing"))), 20000);
  await t.sleep(500);
  menu = await more();
  t.check(/^Gallery document · [\d,]+ words · \d/.test(menu.lines[0] ?? "") && /^Modified /.test(menu.lines[1] ?? ""), "a Gallery document in English: `Gallery document · N words · size`, Modified", JSON.stringify(menu.lines));
  await closeMenus(t);
  t.check(t.takeErrors().length === 0, "no errors on the page");
}
