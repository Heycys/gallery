import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";
import { closeMenus, topbarMore } from "./file-bar.mjs";

// The file view's shell (the media plan's P3; docs/workbench.md "File views", docs/folders.md "Previews"), in the real browser told
// it is the desktop app's window (`window.galleryDesktop`, as scenarios/quick-open.mjs does, so that its tabs show):
// fileViewShell: a folder of pictures, PDFs, a sound, a video, a file of no kind and the fixtures that go wrong (tests/fixtures/media),
// 全部文件 on: each preview's row in the sidebar has its kind's icon (fileImage, filePdf, fileAudio, fileVideo; a file of no kind the
// page), and opened it is the file view (never a folder/locate asked: a preview goes straight to its tab), its one top bar (the user's
// 2026-12-16: no head row in the view) its crumbs 「pics / sunset.png」 and its ··· (复制路径 ⇄ 复制相对路径 /
// 在文件夹中显示, 用默认程序打开, the facts at its foot: `PNG · W × H · size`, 修改于 its time; 复制路径 copies the full path, 用默认程序打开 asks the
// server's external-editor of that file, the system's own program, nothing opened by the test; the rest: scenarios/file-bar.mjs); a picture shown (its view, scenarios/image-viewer.mjs: the bytes of entry-file
// pinned to its stamp); an ASCII PDF a PDF (its view, no text page); a PNG past 8192 × 8192 said too large (its size from its head), a
// .png of no picture said unreadable, each with 用默认程序打开 and 在文件夹中显示; a file of no kind the information page as before
// (its facts and two buttons, the sentence that Gallery cannot open it); the quick open in 文档
// (全部文件 off) finds a picture by its name in a level the sidebar never opened, its row with the picture's icon, Ctrl+Enter opens its
// view in a new tab, whose icon is its kind's; that file replaced on the disk: the new picture and facts, nothing pressed (its level
// watched once the view lists it); deleted: 这个文件已不在原处, 关闭标签页 with two tabs; a file of a greyed level (never watched)
// deleted: said by the view's clock; two panes each showing a file view.
// GALLERY_TEST_SHOTS=<folder>: pictures (light and dark, 1280×800, 2x) of a picture, a PDF, a sound, a video, the three troubles
// and the information page. GALLERY_FILE_VIEW_BEFORE=1: the same pictures alone, each file opened however the workbench opens it
// (the pictures before the file view, taken on the code before it).

const WINDOWS_BUTTONS = 137;

export async function fakeDesktop(t) {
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

/**
 * A picture of the fake Windows window (fakeDesktop; split-view.mjs's): the system's three buttons drawn where they stand in the
 * desktop app (the room at the top bar's right, WINDOWS_BUTTONS wide, 44 high, in the symbols' grey of desktop/main/rules.cjs), taken
 * off after it; none in full screen (the system hides them) nor outside the fake window. Without them that room reads as a gap
 * after the ··· in a picture. `options` are page.screenshot's.
 */
export async function windowShot(t, options) {
  await t.page.evaluate((buttons) => {
    document.querySelector("#test-window-buttons")?.remove();
    if (window.galleryDesktop?.platform !== "win32" || document.fullscreenElement || document.querySelector("[data-image-full]")) return;
    const color = matchMedia("(prefers-color-scheme: dark)").matches ? "#a9a69e" : "#5c5a55";
    const glyphs = ['<path d="M0.5 5.5h10"/>', '<rect x="0.5" y="0.5" width="10" height="10" rx="1.5"/>', '<path d="M0.5 0.5l10 10M10.5 0.5l-10 10"/>'];
    const box = document.createElement("div");
    box.id = "test-window-buttons";
    box.style.cssText = `position:fixed;top:0;right:0;width:${buttons}px;height:44px;display:flex;z-index:2147483647;pointer-events:none`;
    box.innerHTML = glyphs.map((glyph) => `<span style="flex:1;display:flex;align-items:center;justify-content:center"><svg viewBox="0 0 11 11" style="flex:none;width:11px;height:11px;fill:none;stroke:${color};stroke-width:1px">${glyph}</svg></span>`).join("");
    document.body.append(box);
  }, WINDOWS_BUTTONS);
  try {
    await t.page.screenshot(options);
  } finally {
    await t.page.evaluate(() => document.querySelector("#test-window-buttons")?.remove()).catch(() => {});
  }
}

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const fixture = (relative) => fs.readFile(path.join(MEDIA_DIR, ...relative.split("/")));

export async function fileViewShell(t, { openHome, waitFor, workbenchPost }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  const before = process.env.GALLERY_FILE_VIEW_BEFORE === "1";
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 });
  await openHome(t);
  // A picture of some size (a gradient the page's canvas draws), for the pictures.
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
  const root = path.join(t.root, "file-view");
  await write(path.join(root, "README.md"), "# 说明\n\n一个放着图片、PDF 和音视频的文件夹。\n");
  await write(path.join(root, "pics", "sunset.png"), sunset);
  await write(path.join(root, "pics", "photo.jpg"), await fixture("image/photo.jpg"));
  await write(path.join(root, "pics", "alpha.png"), await fixture("image/alpha.png"));
  await write(path.join(root, "pics", "bomb.png"), await fixture("image/bomb.png"));
  await write(path.join(root, "pics", "not-an-image.png"), await fixture("image/not-an-image.png"));
  await write(path.join(root, "docs", "report.pdf"), await fixture("pdf/outline-3pages.pdf"));
  await write(path.join(root, "docs", "ascii.pdf"), await fixture("pdf/ascii-minimal.pdf"));
  await write(path.join(root, "media", "tone.mp3"), await fixture("audio/tone.mp3"));
  await write(path.join(root, "media", "clip.mp4"), await fixture("video/h264-aac-faststart.mp4"));
  // A level the sidebar never opens, and one 全部文件 greys (no watch there: the view asks again by the clock).
  await write(path.join(root, "later", "photo-of-a-hill.jpg"), await fixture("image/photo.jpg"));
  await write(path.join(root, "node_modules", "pack", "shot.png"), await fixture("image/alpha.png"));
  await write(path.join(root, "data.bin"), Buffer.from(Array.from({ length: 256 }, (_, at) => at)));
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

  const shoot = async (name) => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    await t.page.mouse.move(1270, 790);
    if (!before) await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".toast.show")), 8000);
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await t.sleep(400);
      await windowShot(t, { path: path.join(shots, `${before ? "before" : "after"}-${name}-${scheme}.png`), captureBeyondViewport: false });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  };
  // A file of the folder opened from its row (the sidebar's click), the address its own.
  const openRow = async (relative) => {
    await t.page.click(row(relative));
    return waitFor(t, () => t.page.evaluate((relative) => decodeURIComponent(location.hash).endsWith(`?file=${relative}`), relative), 8000);
  };
  const shown = (relative) => `.report-pane .file-view[data-file="${relative}"], .report-pane .file-info[data-file="${relative}"]`;

  if (before) {
    for (const [relative, name] of [["pics/sunset.png", "image"], ["docs/report.pdf", "pdf"], ["media/tone.mp3", "audio"], ["media/clip.mp4", "video"], ["pics/bomb.png", "large"], ["pics/not-an-image.png", "broken"], ["data.bin", "unknown"]]) {
      await openRow(relative);
      await waitFor(t, () => has(shown(relative)), 8000);
      await t.sleep(600);
      await shoot(name);
    }
    return;
  }

  // The icons: each preview's row has its kind's (the workbench's own table: components/icons.ts), a file of no kind the page.
  // (Written through the page: the DOM closes each path the table leaves self-closed.)
  const icons = await t.page.evaluate(async () => {
    const { ICONS } = await import("/src/workbench/app/components/icons.ts");
    const drawn = document.createElement("div");
    return Object.fromEntries(Object.entries(ICONS).map(([name, svg]) => { drawn.innerHTML = svg; return [name, drawn.innerHTML]; }));
  });
  const iconAt = (selector) => t.page.evaluate((selector) => document.querySelector(selector)?.outerHTML ?? null, `${selector} svg`);
  const same = (html, name) => typeof html === "string" && html === icons[name];
  for (const [relative, name] of [["pics/sunset.png", "fileImage"], ["pics/photo.jpg", "fileImage"], ["docs/report.pdf", "filePdf"], ["media/tone.mp3", "fileAudio"], ["media/clip.mp4", "fileVideo"], ["data.bin", "page"]]) {
    const html = await iconAt(`${row(relative)} .row-icon`);
    t.check(same(html, name), `${relative}: its row's icon is ${name}`, String(html).slice(0, 160));
  }

  // A picture: its file view, straight from its row (no locate asked), its top bar, the picture drawn.
  const asked = [];
  const listen = (request) => { if (/\/__gallery\/folder\/(locate|entry\?|entries\?)/.test(request.url())) asked.push(new URL(request.url()).pathname.split("/").pop() + new URL(request.url()).search); };
  t.page.on("request", listen);
  t.check(await openRow("pics/sunset.png"), "sunset.png opened: its address");
  t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="pics/sunset.png"][data-kind="image"]'), 8000), "sunset.png: the file view, its kind the picture's");
  t.check(await waitFor(t, () => t.page.evaluate(() => (document.querySelector(".file-view .image-view-img")?.naturalWidth ?? 0) === 960), 8000), "…the picture drawn (its view: entry-file's bytes)");
  const head = await t.page.evaluate(() => {
    const node = document.querySelector(".main .topbar.tb-file");
    return node ? {
      crumbs: [...node.querySelectorAll(".crumbs .crumb .t")].map((crumb) => crumb.textContent),
      rows: document.querySelectorAll(".file-view .file-view-head").length,
      more: node.querySelector('.tb-right > button[aria-haspopup="menu"]')?.dataset.tip ?? null,
      bordered: [...node.querySelectorAll("button")].some((button) => parseFloat(getComputedStyle(button).borderTopWidth) > 0 || getComputedStyle(button).boxShadow !== "none"),
    } : null;
  });
  t.check(JSON.stringify(head?.crumbs) === JSON.stringify(["pics", "sunset.png"]) && head.rows === 0, "its top bar: the crumbs pics / sunset.png, no row in the view", JSON.stringify(head));
  t.check(head?.more === "更多操作" && !head?.bordered, "…a ··· with no border", JSON.stringify(head));
  t.check(!asked.some((each) => each.startsWith("locate")), "no folder/locate asked for a preview", JSON.stringify(asked));
  t.check(!(await has(".file-info")), "no information page");
  t.check((await t.page.evaluate((selector) => document.querySelector(selector)?.className ?? "", row("pics/sunset.png"))).includes("selected"), "its row the open one");
  await shoot("image");

  // Its ···: 复制路径 ⇄ 复制相对路径 / 在文件夹中显示, 用默认程序打开, the facts at its foot.
  const openMore = async () => {
    await t.page.click('.topbar .tb-right > button[aria-haspopup="menu"]');
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    return t.page.evaluate(() => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item .mi-label")].map((node) => node.textContent));
  };
  const pick = (label) => t.page.evaluate((label) => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label)?.click(), label);
  const more = await topbarMore(t);
  t.check(more.head === null && JSON.stringify(more.labels) === JSON.stringify(["复制路径", "在文件夹中显示", "用默认程序打开"]), "its ···: 复制路径 ⇄ 复制相对路径, 在文件夹中显示, 用默认程序打开", JSON.stringify(more));
  t.check(/^PNG · 960 × 600 · \d/.test(more.foot[0] ?? "") && /^修改于 /.test(more.foot[1] ?? ""), "…at its foot: PNG · 960 × 600 · its size, 修改于 its time", JSON.stringify(more.foot));
  // The menu topbarMore left open: its picture (the pointer away from its rows), then closed.
  if (shots) {
    await t.page.mouse.move(700, 600);
    await shoot("image-more");
  }
  await closeMenus(t);
  await openMore();
  await t.page.evaluate(() => {
    window.__copied = null;
    navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
    navigator.clipboard.writeText = async (text) => { window.__copied = text; };
  });
  await pick("复制路径");
  await waitFor(t, () => t.page.evaluate(() => window.__copied !== null), 5000);
  const copied = await t.page.evaluate(() => window.__copied);
  t.check(typeof copied === "string" && path.isAbsolute(copied) && copied.replaceAll("\\", "/").endsWith("file-view/pics/sunset.png"), "复制路径 copies the full path", JSON.stringify(copied));
  await openMore();
  const system = t.page.waitForResponse((response) => response.url().endsWith("/workspace/external-editor"), { timeout: 8000 });
  await pick("用默认程序打开");
  const systemAnswer = await (await system).json().catch(() => null);
  t.check(Boolean(systemAnswer?.ok) && systemAnswer.opened === false && /GALLERY_NO_SYSTEM_OPEN/.test(systemAnswer.why ?? "") && String(systemAnswer.path ?? "").replaceAll("\\", "/").endsWith("pics/sunset.png"), "用默认程序打开: that file to the system's own program, nothing opened by the test", JSON.stringify(systemAnswer));
  await openMore();
  const revealed = t.page.waitForResponse((response) => response.url().endsWith("/workspace/reveal"), { timeout: 8000 });
  await pick("在文件夹中显示");
  const revealAnswer = await (await revealed).json().catch(() => null);
  t.check(Boolean(revealAnswer?.ok) && revealAnswer.opened === false, "在文件夹中显示: asked of the server, nothing opened by the test", JSON.stringify(revealAnswer));

  // A PDF: its reader, its facts at the top bar's ···'s foot.
  for (const [relative, kind, facts, name] of [["docs/report.pdf", "pdf", /^PDF · .*\d/, "pdf"]]) {
    t.check(await openRow(relative), `${relative} opened`);
    t.check(await waitFor(t, () => has(`.report-pane .file-view[data-file="${relative}"][data-kind="${kind}"][data-state="ready"]`), 8000), `${relative}: the file view of a ${kind}, its facts read`);
    const shownHead = await t.page.evaluate(() => ({ card: [...document.querySelectorAll(".file-view .file-view-card button")].map((node) => node.textContent), reader: Boolean(document.querySelector(".file-view .pdf-view")) }));
    const foot = (await topbarMore(t)).foot;
    await closeMenus(t);
    t.check(facts.test(foot[0] ?? ""), "…its facts at the ···'s foot", JSON.stringify(foot));
    if (kind === "pdf") t.check(shownHead.reader && shownHead.card.length === 0, "…the PDF reader (its own scenario: pdfReader), no card", JSON.stringify(shownHead));
    else t.check(JSON.stringify(shownHead.card) === JSON.stringify(["用默认程序打开", "在文件夹中显示"]), "…its card's buttons", JSON.stringify(shownHead.card));
    await t.sleep(300);
    await shoot(name);
  }
  // A sound and a video: the player's view (scenario mediaPlayer: its player, its card), its facts at the ···'s foot.
  for (const [relative, kind, facts, tag] of [["media/tone.mp3", "audio", /^MP3 · \d/, "audio"], ["media/clip.mp4", "video", /^MP4 · \d/, "video"]]) {
    t.check(await openRow(relative), `${relative} opened`);
    t.check(await waitFor(t, () => has(`.report-pane .file-view[data-file="${relative}"][data-kind="${kind}"][data-state="ready"] .file-view-media ${tag}`), 8000), `${relative}: the file view of a ${kind}, its player a native ${tag}`);
    const shownHead = await t.page.evaluate(() => ({ card: document.querySelectorAll(".file-view .file-view-card").length }));
    const foot = (await topbarMore(t)).foot;
    await closeMenus(t);
    t.check(facts.test(foot[0] ?? "") && shownHead.card === 0, "…its facts at the ···'s foot, no placeholder card", JSON.stringify({ foot, shownHead }));
    await t.sleep(300);
    await shoot(kind);
  }
  // An ASCII PDF: a PDF still (never the text page).
  t.check(await openRow("docs/ascii.pdf"), "ascii.pdf opened");
  t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="docs/ascii.pdf"][data-kind="pdf"]'), 8000), "an ASCII PDF: the PDF's view, not its text");

  // Too large (a PNG whose head says 50000 × 50000), unreadable (a .png holding a page): said, with the two buttons.
  t.check(await openRow("pics/bomb.png"), "bomb.png opened");
  t.check(await waitFor(t, () => has('.file-view[data-file="pics/bomb.png"] .file-trouble[data-trouble="large"]'), 8000), "bomb.png: too large");
  const large = await t.page.evaluate(() => ({ said: document.querySelector(".file-trouble .file-info-said")?.textContent ?? "", buttons: [...document.querySelectorAll(".file-trouble .file-info-actions button")].map((node) => node.textContent), facts: [...document.querySelectorAll(".file-trouble .file-facts dt")].map((node) => node.textContent) }));
  t.check(large.said.includes("50000 × 50000") && large.said.includes("8192 × 8192"), "…its size said, and the limit", JSON.stringify(large));
  t.check(JSON.stringify(large.buttons) === JSON.stringify(["用默认程序打开", "在文件夹中显示"]) && JSON.stringify(large.facts) === JSON.stringify(["大小", "修改时间", "位置"]), "…用默认程序打开, 在文件夹中显示, its facts", JSON.stringify(large));
  await shoot("large");
  t.check(await openRow("pics/not-an-image.png"), "not-an-image.png opened");
  t.check(await waitFor(t, () => has('.file-view[data-file="pics/not-an-image.png"] .file-trouble[data-trouble="broken"]'), 8000), "not-an-image.png: unreadable");
  t.check((await t.page.evaluate(() => document.querySelector(".file-trouble .file-info-said")?.textContent ?? "")).includes("读不出来"), "…said so");
  await shoot("broken");

  // A file of no kind: the information page as before.
  t.check(await openRow("data.bin"), "data.bin opened");
  t.check(await waitFor(t, () => has('.report-pane .file-info[data-file="data.bin"]'), 8000), "data.bin: the information page");
  const info = await t.page.evaluate(() => ({ said: document.querySelector(".file-info-said")?.textContent ?? "", facts: [...document.querySelectorAll(".file-info-facts dt")].map((node) => node.textContent), buttons: [...document.querySelectorAll(".file-info-actions button")].map((node) => node.textContent), view: Boolean(document.querySelector(".file-view")) }));
  t.check(info.said.includes("不能打开") && JSON.stringify(info.facts) === JSON.stringify(["大小", "修改时间", "位置"]) && JSON.stringify(info.buttons) === JSON.stringify(["复制路径", "在文件夹中显示"]) && !info.view, "…its sentence, its facts, its two buttons, no file view", JSON.stringify(info));
  await shoot("unknown");

  // The quick open in 文档 (全部文件 off): a picture found by its name, its picture's icon; Enter opens its view.
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, false), folder.id);
  await t.page.mouse.click(700, 500);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("p");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, () => has(".search-panel"), 5000), "the quick open");
  await t.page.type(".search-bar input", "hill");
  // A previous query ("hi", "hil") can already show this row. Enter is ignored until "hill" has its own answer.
  const result = `.search-item[data-folder="${folder.id}"][data-path="later/photo-of-a-hill.jpg"]`;
  t.check(await waitFor(t, () => t.page.evaluate((selector) => {
    const input = document.querySelector(".search-bar input");
    const selected = document.querySelector(`.search-list[aria-busy="false"] ${selector}[aria-selected="true"]`);
    return input?.value === "hill" && document.activeElement === input && !!selected && input.getAttribute("aria-activedescendant") === selected.id;
  }, result), 10000), "文档's quick open finds and selects the picture for the completed query");
  const found = await iconAt(`${result} .pg-icon`);
  t.check(same(found, "fileImage"), "…its row with the picture's icon", String(found).slice(0, 160));
  asked.length = 0;
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="later/photo-of-a-hill.jpg"]'), 8000), "Ctrl+Enter opens its view in a new tab");
  t.check(!asked.some((each) => each.startsWith("locate")), "…no folder/locate asked", JSON.stringify(asked));
  t.page.off("request", listen);
  // Its tab: the picture's icon, as its row's.
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".topbar .doc-tab").length === 2), 5000), "two tabs shown");
  const tabIcon = await iconAt('.topbar .doc-tab.active .pg-icon');
  t.check(same(tabIcon, "fileImage"), "the file's tab: the picture's icon", String(tabIcon).slice(0, 160));

  // The open file replaced: the view's next version, its facts and its picture (its level watched once the view listed it: the
  // sidebar never opened it).
  const drawnWidth = () => t.page.evaluate(() => document.querySelector('.file-view[data-file="later/photo-of-a-hill.jpg"] .image-view-img')?.naturalWidth ?? 0);
  t.check(await waitFor(t, async () => (await drawnWidth()) === 160, 8000), "the original 160 px picture is drawn before replacement");
  const widthBefore = await drawnWidth();
  await fs.writeFile(path.join(root, "later", "photo-of-a-hill.jpg"), sunset);
  t.check(await waitFor(t, async () => (await drawnWidth()) === 960, 10000), "replaced on the disk: the new picture drawn, nothing pressed", `${widthBefore} then ${await drawnWidth()}`);
  const newFoot = (await topbarMore(t)).foot;
  await closeMenus(t);
  t.check(/^JPEG · 960 × 600 · |^PNG · 960 × 600 · /.test(newFoot[0] ?? ""), "…its facts the new ones (the ···'s foot)", JSON.stringify(newFoot));
  // Read while the new bytes were still being written, its stamp is no longer the file's: entry-file answers 412 (docs/folders.md
  // "Previews"), the view asks its facts again and draws the next. The browser's word on that answer is the only error here.
  const pinned = t.takeErrors();
  t.check(pinned.every((text) => text.includes("status of 412")), "no error but a version already replaced (412)", JSON.stringify(pinned));

  // The open file deleted: said gone, 关闭标签页 with two tabs.
  await fs.rm(path.join(root, "later", "photo-of-a-hill.jpg"));
  t.check(await waitFor(t, () => has('.file-view[data-file="later/photo-of-a-hill.jpg"] .file-trouble[data-trouble="missing"]'), 10000), "deleted: the file view says so");
  const gone = await t.page.evaluate(() => ({ said: document.querySelector(".file-trouble .file-info-said")?.textContent ?? "", buttons: [...document.querySelectorAll(".file-trouble .file-info-actions button")].map((node) => node.textContent) }));
  t.check(gone.said.includes("这个文件已不在原处") && JSON.stringify(gone.buttons) === JSON.stringify(["关闭标签页"]), "…这个文件已不在原处, 关闭标签页", JSON.stringify(gone));
  await shoot("missing");
  await t.page.evaluate(() => [...document.querySelectorAll(".file-trouble .file-info-actions button")].find((node) => node.textContent === "关闭标签页")?.click());
  t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector('.file-view[data-file="later/photo-of-a-hill.jpg"]') && !document.querySelector(".topbar .doc-tab")), 8000), "关闭标签页: its tab closed");

  // A file of a greyed level (the server watches none there): its change seen by the clock.
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, "node_modules/pack/shot.png"), folder.id);
  t.check(await waitFor(t, () => has('.file-view[data-file="node_modules/pack/shot.png"] .image-view-img'), 8000), "a picture of a greyed level: its view");
  await fs.rm(path.join(root, "node_modules", "pack", "shot.png"));
  t.check(await waitFor(t, () => has('.file-view[data-file="node_modules/pack/shot.png"] .file-trouble[data-trouble="missing"]'), 10000), "…deleted: said so within its clock");

  // Two panes, each its file view.
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/navigation.ts")).openFileInfo(id, "docs/report.pdf"), folder.id);
  t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="docs/report.pdf"]'), 8000), "the PDF open in the tab left");
  const sideOpened = await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/splitNav.ts")).openToSide({ kind: "file", slug }), `~${folder.id}/media/clip.mp4`);
  t.check(sideOpened, "the video opened beside the open file");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".report-pane .file-view").length === 2), 8000), "two panes, each a file view");
  const panes = await t.page.evaluate(() => [...document.querySelectorAll(".report-pane")].map((pane) => pane.querySelector(".file-view")?.dataset.file ?? null).sort());
  t.check(JSON.stringify(panes) === JSON.stringify(["docs/report.pdf", "media/clip.mp4"]), "…the PDF and the video", JSON.stringify(panes));
  await shoot("split");
}
