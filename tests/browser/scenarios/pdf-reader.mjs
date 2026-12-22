import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { MEDIA_DIR, PASSWORD } from "../../fixtures/media/index.mjs";
import { asciiPdf, writeBigPdf } from "../../fixtures/media/build.mjs";

// The PDF reader in the workbench's file view (docs/workbench.md "File views", docs/render.md "The PDF reader"), in the real browser:
// pdfReader: a folder of PDFs (tests/fixtures/media, one of 100 pages and 96 MiB made here). A PDF opened from its row: its pages
// drawn in a frame of the chart sandbox's origin (another port than the workbench's, `sandbox="allow-scripts"`, an opaque origin:
// no storage, the workbench not reached, Gallery not fetched, nothing its policy stops of its own), the head row's page field
// (`1 / 3`, Enter goes there), − and ＋ and the percent's menu (适合宽度, 适合页面, 实际大小, 50%–400%), Ctrl+wheel; find (Ctrl+F in the
// page and in the workbench: `1 / 3`, Enter and Shift+Enter, 没有找到, Esc), every match marked and the current one apart; words
// selected with the mouse and copied; a link out asked first with its whole address, the focus on 取消, opened only on 打开; one the
// reader says on its own (a key, a link while its reader types in the workbench, a link while another question is asked) not
// taken; a link inside goes to its page; Chinese in a font the file does not carry read through the character maps; a page 200
// in wide and one of 24 pt, whose fit is past pdf.js's own least and most, shown with their tools. The large one by ranges: its first page under a
// tenth of its bytes, page 80 a little more; replaced on the disk, opened again on the same page (文件已更新 · 刷新 on the workbench's
// toast at the bottom, in the middle of the window, not counted down). The contents' rows as the sidebar's file tree draws its rows:
// the grey of the reader's place over the chevron from the row's left edge, the row's edge, its height, its rounding and the
// chevron's size, place and grey the tree's. Told why where nothing is shown: a damaged one, one with a password, a reader that went
// away (it left its page, which the workbench's policy stops; the browser's own reader in its place said once on the toast, no line
// over it). Put away with its tab.
// Pictures with GALLERY_TEST_SHOTS=<folder> (light and dark; GALLERY_PDF_BEFORE=1: of the view before this, nothing checked).

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const fixture = (name) => fs.readFile(path.join(MEDIA_DIR, "pdf", name));
const MiB = 1024 * 1024;
// A file put in another's place, as an editor saves: on Windows the server or the virus scanner may hold the old one open a moment.
const replace = async (from, to) => {
  for (let tries = 0; ; tries++) {
    try { return await fs.rename(from, to); } catch (error) { if (error.code !== "EPERM" || tries >= 20) throw error; await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
};

// A press on the top bar's empty part, left of its buttons: the focus taken out of the reader's frame, into the workbench.
async function clickBar(t) {
  const at = await t.page.evaluate(() => { const box = document.querySelector(".topbar .tb-right").getBoundingClientRect(); return { x: box.left - 24, y: box.top + box.height / 2 }; });
  await t.page.mouse.click(at.x, at.y);
}

export async function pdfReader(t, { openHome, waitFor, workbenchPost }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  const before = process.env.GALLERY_PDF_BEFORE === "1";
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 });
  const root = path.join(t.root, "pdf-reader");
  await write(path.join(root, "README.md"), "# 说明\n\n一个放着 PDF 的文件夹。\n");
  for (const [name, from] of [["report", "outline-3pages"], ["ascii", "ascii-minimal"], ["cjk", "cjk-nonembedded"], ["scanned", "scanned"], ["locked", "encrypted-r2"], ["damaged", "truncated"]]) await write(path.join(root, "docs", `${name}.pdf`), await fixture(`${from}.pdf`));
  await write(path.join(root, "docs", "wide.pdf"), asciiPdf("A timeline on one long page", { width: 14400, height: 600 })); // 200 in, the most a page may be
  await write(path.join(root, "docs", "icon.pdf"), asciiPdf("i", { width: 24, height: 24 })); // an icon of an asset catalog's
  const big = path.join(root, "docs", "big.pdf");
  const { size } = await writeBigPdf(big, { pages: 100, bytes: 96 * MiB });
  await openHome(t);
  const folder = { root, id: null };
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  await openHome(t);
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  // 文件已更新 · 刷新: the workbench's toast, standing (not counted down), and where it stands in the window.
  const UPDATE = ".toast.show[data-standing]";
  const SCANNED = "这个 PDF 没有文字层（可能是扫描件），不能查找和选字";
  const toastAt = () => t.page.evaluate(async () => {
    const node = document.querySelector(".toast.show");
    // it rises 10 px as it shows (.18 s): measured where it ends
    for (let frames = 0; frames < 60 && node && getComputedStyle(node).transform !== "none"; frames++) await new Promise((resolve) => requestAnimationFrame(resolve));
    const box = node?.getBoundingClientRect();
    return box?.width ? { text: node.textContent, standing: node.hasAttribute("data-standing"), top: Math.round(box.top), bottom: Math.round(innerHeight - box.bottom), middle: Math.round(box.left + box.width / 2), width: innerWidth, height: innerHeight, ring: getComputedStyle(node).boxShadow.includes("rgba(255, 255, 255, 0.1) 0px 0px 0px 1px inset") } : null;
  });
  const section = `.section[data-folder="${folder.id}"]`;
  const row = (relative) => `${section} .row[data-path="${relative}"]`;
  t.check(await waitFor(t, () => has(`${section} .row.folder-doc[data-path="README.md"]`), 15000), "the folder's rows");
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id);
  t.check(await waitFor(t, () => has(row("docs")), 10000), "全部文件: its folder");
  await t.page.click(row("docs"));
  t.check(await waitFor(t, () => has(row("docs/report.pdf")), 10000), "the PDFs' rows");

  const shoot = async (name) => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    await t.page.mouse.move(700, 20); // no row, no button under the pointer
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await t.sleep(700);
      await t.page.screenshot({ path: path.join(shots, `${before ? "before" : "after"}-${name}-${scheme}.png`), captureBeyondViewport: false });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(200);
  };
  const openRow = async (name) => {
    await t.page.click(row(`docs/${name}.pdf`));
    return waitFor(t, () => has(`.report-pane .file-view[data-file="docs/${name}.pdf"][data-state="ready"]`), 15000);
  };
  if (before) {
    for (const name of ["report", "damaged", "locked"]) { await openRow(name); await t.sleep(500); await shoot(name); }
    return;
  }

  const view = () => t.page.evaluate(() => {
    const node = document.querySelector(".file-view .pdf-view");
    return node ? { page: Number(node.dataset.page), pages: Number(node.dataset.pages), mode: node.dataset.mode ?? null, field: document.querySelector(".pdf-page-field")?.value ?? null, of: document.querySelector(".pdf-pages")?.textContent ?? null, percent: document.querySelector(".pdf-zoom")?.textContent ?? null } : null;
  });
  const viewing = (test, ms = 10000) => waitFor(t, async () => { const now = await view(); return Boolean(now) && test(now); }, ms);
  const trouble = () => t.page.evaluate(() => document.querySelector(".file-view .file-trouble")?.dataset.trouble ?? null);
  // The reader's frame, as puppeteer sees it (a process of its own).
  const reader = () => t.page.frames().find((frame) => /\/pdf\/[0-9a-f]{16}\/reader\.html$/.test(frame.url())) ?? null;
  const inReader = async (read, ...args) => { const frame = reader(); return frame ? frame.evaluate(read, ...args).catch(() => null) : null; };
  // The frame where it is drawn now: Chrome sends a click to the reader's frame (a process of its own) by where the frame was a moment
  // ago, so a click just after the frame moved (the find bar closed above it) is the workbench page's, the iframe element its target,
  // and the reader hears nothing; two frames and a little later it is the reader's. (Not the afterimage of a menu, a tooltip or a
  // dialog just closed, lib/afterimage.ts, as was thought: a click on the frame right after one of those closes is the reader's.)
  const settled = async () => { await t.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))); await t.sleep(150); };
  const textOf = (page) => inReader((page) => document.querySelector(`.page[data-page-number="${page}"] .textLayer`)?.textContent ?? "", page);

  // Open: the pages, the count, the head row's tools.
  t.check(await openRow("report"), "report.pdf opened");
  t.check(await viewing((now) => now.pages === 3), "its three pages", JSON.stringify(await view()));
  const first = await view();
  t.check(first?.field === "1" && first.of === "/ 3" && first.mode === "page-width" && /^\d+%$/.test(first.percent ?? ""), "the head row: 1 / 3, its scale the width's", JSON.stringify(first));
  t.check(await waitFor(t, async () => ((await textOf(1)) ?? "").length > 20, 10000), "the first page's text laid over it");
  t.check(await waitFor(t, () => inReader(() => {
    const canvas = document.querySelector('.page[data-page-number="1"] canvas');
    if (!canvas?.width) return false;
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    let dark = 0;
    for (let at = 0; at < data.length; at += 4) if (data[at] < 128 && data[at + 3] > 0) dark++;
    return dark > 200;
  }), 10000), "…and drawn");
  t.check((await inReader(() => document.querySelector(".page").getAttribute("aria-label"))) === "第 1 页", "a page named in the workbench's language");

  // Where it stands: the chart sandbox's origin, opaque, with nothing to reach out by.
  const origin = new URL(t.page.url()).origin;
  t.check(new URL(reader().url()).origin !== origin && new URL(reader().url()).hostname === "127.0.0.1", "the reader is at the chart sandbox's origin", reader().url());
  t.check((await t.page.evaluate(() => document.querySelector("iframe.pdf-frame").getAttribute("sandbox"))) === "allow-scripts", "…in a sandbox of scripts alone");
  const reach = await inReader(async (origin) => {
    const attempt = async (run) => { try { return await run(); } catch (error) { return error.name; } };
    const stopped = [];
    document.addEventListener("securitypolicyviolation", (event) => stopped.push(event.effectiveDirective));
    await new Promise((resolve) => setTimeout(resolve, 0)); // out of the evaluation itself, in which the browser's tools may evaluate
    const said = {
      origin: self.origin,
      parent: await attempt(() => String(parent.document.title)),
      storage: await attempt(() => String(localStorage.length)),
      gallery: await attempt(async () => String((await fetch(`${origin}/__gallery/workspace/info`)).status)),
      window: await attempt(() => String(window.open("about:blank"))),
      peer: typeof RTCPeerConnection,
      evaluated: await attempt(() => String(Function("return 1")())),
    };
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { ...said, stopped };
  }, origin);
  t.check(reach?.origin === "null" && reach.parent === "SecurityError" && reach.storage === "SecurityError" && reach.gallery === "TypeError" && reach.window === "null" && reach.peer === "undefined" && reach.evaluated === "EvalError", "an opaque origin: no workbench, no storage, no Gallery, no window, no eval", JSON.stringify(reach));
  // Framed by a page of the sandbox's own origin (where a document's code runs, in an isolated preview): refused there.
  const stranger = await t.page.browser().newPage();
  try {
    const address = reader().url();
    await stranger.goto(`${new URL(address).origin}/nothing`).catch(() => {});
    const framed = await stranger.evaluate(async (address) => {
      const frame = document.createElement("iframe");
      const loaded = new Promise((resolve) => { frame.addEventListener("load", resolve, { once: true }); setTimeout(resolve, 4000); });
      frame.src = address;
      document.documentElement.append(frame);
      await loaded;
      return { origin: location.origin, host: new URL(address).origin };
    }, address);
    // The refused frame's error page is told to puppeteer a moment after its load (later on a machine at work).
    const refused = () => !stranger.frames().some((frame) => frame.url() === address) && stranger.frames().some((frame) => frame.url().startsWith("chrome-error:"));
    await waitFor(t, async () => refused(), 6000);
    t.check(framed.origin === framed.host && refused(), "a page of the sandbox's own origin may not frame it", JSON.stringify({ framed, frames: stranger.frames().map((frame) => frame.url()) }));
  } finally {
    await stranger.close();
  }
  await t.page.bringToFront();
  t.takeErrors(); // Chrome's words on what was just tried
  await shoot("pdf");

  // Pages: the field, the keys in the page.
  const field = async (words) => { await t.page.click(".pdf-page-field"); await t.page.keyboard.type(words); await t.page.keyboard.press("Enter"); };
  await field("3");
  t.check(await viewing((now) => now.page === 3 && now.field === "3"), "3 and Enter: the third page", JSON.stringify(await view()));
  await field("99");
  t.check(await viewing((now) => now.page === 3), "a page past the last: the last", JSON.stringify(await view()));
  await field("1");
  t.check(await viewing((now) => now.page === 1), "back to the first");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.activeElement?.className === "pdf-frame"), 3000), "the keys are the page's after a jump");
  await t.page.keyboard.press("End");
  t.check(await viewing((now) => now.page === 3), "End: the last page", JSON.stringify(await view()));
  await t.page.keyboard.press("Home");
  t.check(await viewing((now) => now.page === 1), "Home: the first");

  // Scale: the menu, the buttons, the wheel with Ctrl.
  const zoomMenu = async (label, picture = null) => {
    await t.page.click(".pdf-zoom");
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    if (picture) await shoot(picture);
    const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((node) => node.textContent));
    await t.page.evaluate((label) => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label)?.click(), label);
    await t.page.waitForFunction(() => !document.querySelector(".menu"), { timeout: 3000 }).catch(() => {});
    return labels;
  };
  const labels = await zoomMenu("适合页面", "pdf-zoom-menu");
  t.check(JSON.stringify(labels) === JSON.stringify(["适合宽度", "适合页面", "实际大小", "50%", "75%", "100%", "125%", "150%", "200%", "300%", "400%"]), "the percent's menu", JSON.stringify(labels));
  t.check(await viewing((now) => now.mode === "page-fit"), "适合页面");
  t.check(await waitFor(t, () => inReader(() => { const page = document.querySelector(".page").getBoundingClientRect(); return page.height <= innerHeight; }), 5000), "…a whole page in sight");
  await shoot("pdf-zoom");
  await zoomMenu("200%");
  t.check(await viewing((now) => now.mode === null && now.percent === "200%"), "200%", JSON.stringify(await view()));
  await t.page.click('.file-view-tools button[aria-label="缩小"]');
  t.check(await viewing((now) => now.percent === "175%"), "−: the step under", JSON.stringify(await view()));
  await t.page.click('.file-view-tools button[aria-label="放大"]');
  t.check(await viewing((now) => now.percent === "200%"), "＋: the step over", JSON.stringify(await view()));
  const box = await t.page.evaluate(() => { const rect = document.querySelector("iframe.pdf-frame").getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }; });
  await t.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await t.page.keyboard.down("Control");
  await t.page.mouse.wheel({ deltaY: 100 });
  await t.page.keyboard.up("Control");
  t.check(await viewing((now) => Number.parseInt(now.percent, 10) < 200 && Number.parseInt(now.percent, 10) > 100), "Ctrl and the wheel: smaller", JSON.stringify(await view()));
  await zoomMenu("适合宽度");
  t.check(await viewing((now) => now.mode === "page-width"), "适合宽度");

  // Find: from the page's own keys, then the workbench's.
  const press = async (key, modifier = null) => { if (modifier) await t.page.keyboard.down(modifier); await t.page.keyboard.press(key); if (modifier) await t.page.keyboard.up(modifier); };
  const count = () => t.page.evaluate(() => document.querySelector(".pdf-find-count")?.textContent ?? null);
  const counted = (words) => waitFor(t, async () => (await count()) === words, 8000);
  // The percent's menu just closed, its afterimage still fading over the frame: the click is the reader's all the same.
  await t.page.mouse.click(box.x + box.width - 60, box.y + 60);
  const frameFocused = () => t.page.evaluate(() => document.activeElement?.classList.contains("pdf-frame") && document.hasFocus());
  t.check(await waitFor(t, frameFocused, 3000), "…the click the reader's: its frame holds the focus");
  await press("f", "Control");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.activeElement?.className === "pdf-find-field"), 4000), "Ctrl+F in the page: the find bar, its field the focus's");
  await t.page.keyboard.type("needle");
  t.check(await counted("1 / 3"), "needle: 1 / 3", JSON.stringify(await count()));
  const marks = () => inReader(() => ({ all: document.querySelectorAll(".textLayer .highlight").length, now: document.querySelectorAll(".textLayer .highlight.selected").length }));
  t.check(await waitFor(t, async () => { const now = await marks(); return now?.now === 1 && now.all >= 1; }, 5000), "…marked in the page, the current one apart", JSON.stringify(await marks()));
  await shoot("pdf-find");
  const startedOn = (await view()).page;
  await press("Enter");
  t.check(await counted("2 / 3"), "Enter: the next", JSON.stringify(await count()));
  await press("Enter");
  t.check(await counted("3 / 3"), "…and the next");
  t.check((await view()).page >= startedOn, "the page it is on is shown");
  await press("Enter", "Shift");
  t.check(await counted("2 / 3"), "Shift+Enter: the one before");
  await t.page.click('.pdf-find button[aria-label="下一个"]');
  t.check(await counted("3 / 3"), "the arrow: the next");
  await t.page.click(".pdf-find-field", { count: 3 });
  await t.page.keyboard.type("no such word");
  t.check(await counted("没有找到"), "没有找到", JSON.stringify(await count()));
  await press("Escape");
  t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".pdf-find")), 3000), "Esc: the bar closed");
  t.check(await waitFor(t, async () => (await marks())?.all === 0, 5000), "…nothing marked");
  await clickBar(t);
  await press("f", "Control");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.activeElement?.className === "pdf-find-field" && document.activeElement.value === "no such word"), 4000), "Ctrl+F in the workbench opens it too, with the words last sought", JSON.stringify(await t.page.evaluate(() => ({ active: document.activeElement?.className, bar: document.querySelector(".pdf-find-field")?.value ?? null }))));
  await press("Escape");

  // Words selected with the mouse, copied.
  await field("1");
  await viewing((now) => now.page === 1);
  const line = await inReader(() => {
    const { setData } = DataTransfer.prototype; // the text layer writes the copy itself (pdf.js: its ligatures and the like as plain letters)
    DataTransfer.prototype.setData = function (type, words) { if (type === "text/plain") window.__copied = words; return setData.call(this, type, words); };
    const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')].find((node) => node.textContent.trim().length > 12 && node.getBoundingClientRect().top > 0 && node.getBoundingClientRect().bottom < innerHeight);
    if (!span) return null;
    const rect = span.getBoundingClientRect();
    return { text: span.textContent, left: rect.left, right: rect.right, middle: (rect.top + rect.bottom) / 2 };
  });
  t.check(Boolean(line), "a line of text in sight");
  const frameTop = await t.page.evaluate(() => { const rect = document.querySelector("iframe.pdf-frame").getBoundingClientRect(); return { x: rect.x, y: rect.y }; });
  await t.page.mouse.move(frameTop.x + line.left + 1, frameTop.y + line.middle);
  await t.page.mouse.down();
  await t.page.mouse.move(frameTop.x + (line.left + line.right) / 2, frameTop.y + line.middle, { steps: 6 });
  await t.page.mouse.move(frameTop.x + line.right - 1, frameTop.y + line.middle, { steps: 6 });
  await t.page.mouse.up();
  const chosen = await inReader(() => getSelection().toString());
  t.check((chosen ?? "").trim().length > 8 && line.text.includes((chosen ?? "").trim().slice(0, 8)), "words selected with the mouse", JSON.stringify({ chosen, line: line.text }));
  await press("c", "Control");
  t.check(await waitFor(t, async () => (await inReader(() => window.__copied)) === chosen, 3000), "Ctrl+C copies them", JSON.stringify(await inReader(() => window.__copied)));

  // A link out: its address asked about, opened only when the reader says so; a link inside goes to its place.
  await t.page.evaluate(() => { window.__opened = []; window.open = (url) => { window.__opened.push(String(url)); return null; }; });
  const linkAt = (kind) => inReader((kind) => {
    const link = [...document.querySelectorAll(".annotationLayer .linkAnnotation > a")].find((node) => (kind === "out") === /^https?:/.test(node.title));
    if (!link) return null;
    link.scrollIntoView({ block: "center" });
    const rect = link.getBoundingClientRect();
    return { page: Number(link.closest(".page").dataset.pageNumber), x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2, title: link.title };
  }, kind);
  // Where the frame is now (the find bar over it moves it down).
  const clickLink = async (link) => {
    await settled();
    const at = await t.page.evaluate(() => { const rect = document.querySelector("iframe.pdf-frame").getBoundingClientRect(); return { x: rect.x, y: rect.y }; });
    await t.page.mouse.click(at.x + link.x, at.y + link.y);
  };
  let out = await linkAt("out");
  t.check(out?.title === "https://example.com/", "a link out, its address on it", JSON.stringify(out));
  await clickLink(out);
  t.check(await waitFor(t, () => has(".dialog-message"), 4000), "pressed: asked first");
  const asked = await t.page.evaluate(() => ({ message: document.querySelector(".dialog-message")?.textContent, buttons: [...document.querySelectorAll(".dialog-overlay .dialog-btn")].map((node) => node.textContent) }));
  t.check(asked.message === "https://example.com/" && JSON.stringify(asked.buttons) === JSON.stringify(["取消", "打开"]), "…the whole address, 取消 and 打开", JSON.stringify(asked));
  await shoot("pdf-link");
  const dialogPick = (label) => t.page.evaluate((label) => [...document.querySelectorAll(".dialog-overlay .dialog-btn")].find((node) => node.textContent === label)?.click(), label);
  // The focus on 取消, not on 打开: a key pressed on (an Enter meant for something else) opens nothing.
  const focused = await t.page.evaluate(() => document.activeElement?.textContent ?? null);
  t.check(focused === "取消", "…the focus on 取消", JSON.stringify(focused));
  await press("Enter");
  await waitFor(t, async () => !(await has(".dialog-message")), 3000);
  t.check((await t.page.evaluate(() => window.__opened.length)) === 0, "Enter: 取消, nothing opened");
  out = await linkAt("out");
  await clickLink(out);
  await waitFor(t, () => has(".dialog-message"), 4000);
  await dialogPick("打开");
  t.check(await waitFor(t, () => t.page.evaluate(() => JSON.stringify(window.__opened) === JSON.stringify(["https://example.com/"])), 3000), "打开: that address opened");
  await waitFor(t, async () => !(await has(".dialog-message")), 3000);
  // What a reader broken into could say on its own: a key with the focus elsewhere; a link nobody pressed, said every 150 ms, while
  // its reader types in the workbench (which gives the page an activation: not the frame's doing) and presses Enter there, and while
  // another question is asked with the frame holding the focus. None is taken.
  // (puppeteer's evaluation is a gesture of its own, which Chrome keeps 5 s: the links are said past that, nothing asked meanwhile.)
  await t.page.evaluate(() => { window.__opened = []; });
  await clickBar(t);
  await inReader(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, bubbles: true }));
    const link = [...document.querySelectorAll(".annotationLayer .linkAnnotation > a")].find((node) => /^https?:/.test(node.title));
    setTimeout(() => { window.__saying = setInterval(() => link?.onclick(), 150); }, 5600);
  });
  await t.sleep(6400);
  t.check(!(await has(".search-panel")) && !(await has(".dialog-message")), "a key the reader says while the focus is the workbench's, a link pressed by no one: dropped", JSON.stringify({ search: await has(".search-panel"), dialog: await has(".dialog-message") }));
  await press("f", "Control");
  await waitFor(t, () => t.page.evaluate(() => document.activeElement?.className === "pdf-find-field"), 4000);
  await t.page.keyboard.type("needle", { delay: 60 });
  await t.sleep(300);
  const typing = await t.page.evaluate(() => ({ dialog: document.querySelector(".dialog-message")?.textContent ?? null, focus: document.activeElement?.className ?? null }));
  await press("Enter");
  await t.sleep(400);
  const typed = { ...typing, opened: await t.page.evaluate(() => window.__opened), after: await has(".dialog-message") };
  t.check(typed.dialog === null && typed.focus === "pdf-find-field" && typed.opened.length === 0 && !typed.after, "…nor while its reader types in the workbench and presses Enter there: no question, nothing opened", JSON.stringify(typed));
  if (typed.after) await dialogPick("取消");
  await t.page.evaluate(async () => {
    const { choose } = await import("/src/workbench/app/components/Dialog.tsx");
    void choose({ title: "别的问句", message: "别的", actions: [{ id: "no", label: "好", primary: true }], cancelId: "no" });
  });
  await waitFor(t, async () => (await t.page.evaluate(() => document.querySelector(".dialog-message")?.textContent)) === "别的", 3000);
  await t.page.evaluate(() => document.querySelector("iframe.pdf-frame").focus());
  await t.sleep(700);
  const other = await t.page.evaluate(() => ({ message: document.querySelector(".dialog-message")?.textContent ?? null, focus: document.activeElement?.className ?? null, opened: window.__opened }));
  t.check(other.message === "别的" && other.focus === "pdf-frame" && other.opened.length === 0, "…nor while another question is asked, the frame holding the focus: that one kept", JSON.stringify(other));
  await inReader(() => clearInterval(window.__saying));
  await t.sleep(400); // what it said before it stopped, still on its way
  await dialogPick(other.message === "别的" ? "好" : "取消");
  await waitFor(t, async () => !(await has(".dialog-message")), 3000);
  await t.page.click(".pdf-find-field");
  await press("Escape");
  t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".pdf-find")), 3000), "…the find bar closed again", JSON.stringify(await t.page.evaluate(() => ({ bar: Boolean(document.querySelector(".pdf-find")), focus: document.activeElement?.className ?? null }))));
  const inside = await linkAt("in");
  if (t.check(Boolean(inside), "a link to a place in the PDF") !== false && inside) {
    const from = (await view()).page;
    await clickLink(inside);
    t.check(await viewing((now) => now.page !== from), "…pressed: its page", JSON.stringify({ from, now: await view() }));
  }

  // Beside the pages: the contents (the file's outline) and the pages' pictures, in the frame, switched from the head row.
  const panelButton = (label) => `.file-view-tools .pdf-panels button[aria-label="${label}"]`;
  const side = () => inReader(() => {
    const node = document.getElementById("side");
    const rect = document.getElementById("pdf").getBoundingClientRect();
    return node ? { hidden: node.hidden, panel: node.hidden ? "" : node.querySelector(".outline") ? "outline" : node.querySelector(".thumbs") ? "thumbs" : "", left: rect.left, rows: [...node.querySelectorAll(".ol-title")].filter((row) => row.offsetParent).map((row) => row.textContent), current: node.querySelector(".ol-row.current .ol-title")?.textContent ?? null, fill: node.querySelector(".ol-row.current") ? getComputedStyle(node.querySelector(".ol-row.current")).backgroundColor : null, thumbs: node.querySelectorAll(".th").length, drawn: [...node.querySelectorAll(".th-pic canvas")].filter((canvas) => canvas.width > 0).length, ringed: node.querySelector(".th.current")?.value ?? null } : null;
  });
  t.check(await has(`${panelButton("目录")}:not(:disabled)`) && await has(`${panelButton("缩略图")}:not(:disabled)`), "the head row: 目录 and 缩略图");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".pdf-view")?.dataset.text === "true"), 5000), "…its pages have text: nothing said of a scan", await t.page.evaluate(() => document.querySelector(".pdf-view")?.dataset.text ?? null));
  t.check(!(await has(".pdf-note")) && (await toastAt())?.text !== SCANNED, "…no line under the head row, nothing on the toast", JSON.stringify(await toastAt()));
  await field("1");
  await viewing((now) => now.page === 1);
  await t.page.click(panelButton("目录"));
  t.check(await waitFor(t, async () => (await side())?.panel === "outline", 5000), "目录: the contents beside the pages", JSON.stringify(await side()));
  let shown = await side();
  t.check(JSON.stringify(shown.rows) === JSON.stringify(["Chapter one", "Section 1.1", "Chapter two", "Section 2.1", "Chapter three", "Section 3.1"]) && shown.left >= 200, "…its two levels, the pages to the right of it", JSON.stringify(shown));
  t.check(await t.page.evaluate((selector) => document.querySelector(selector)?.getAttribute("aria-pressed") === "true", panelButton("目录")), "…its switch pressed");
  t.check(await waitFor(t, async () => (await side())?.current === "Chapter one", 5000), "…where the reader is marked: Chapter one", JSON.stringify(await side()));
  t.check(["rgba(42, 28, 0, 0.07)", "rgba(255, 255, 243, 0.082)"].includes((await side()).fill), "…the sidebar's fill of the open row (the light theme's or the dark one's)", JSON.stringify(await side()));
  // The row as the sidebar's file tree draws one: the fill from the row's left edge, over the chevron; the same edge, height, rounding,
  // and the chevron's size, place in the row and grey (the light theme). The sidebar's: the folder's row with its chevron, 全部文件's docs.
  const treeRow = await t.page.evaluate((selector) => {
    const row = document.querySelector(selector);
    const column = row?.closest(".sb-scroll") ?? row?.parentElement;
    const chevron = row?.querySelector(".row-chevron svg");
    if (!row || !column || !chevron) return null;
    const [box, edge, mark] = [row.getBoundingClientRect(), column.getBoundingClientRect(), chevron.getBoundingClientRect()];
    const look = getComputedStyle(row);
    return { inset: Math.round((box.left - edge.left) * 100) / 100, height: box.height, gap: parseFloat(look.marginBottom), radius: look.borderTopLeftRadius, chevronAt: Math.round((mark.left - box.left) * 100) / 100, chevron: mark.width, grey: getComputedStyle(row.querySelector(".row-chevron")).color };
  }, row("docs"));
  const outlineRow = await inReader(() => {
    const row = document.querySelector(".ol-row.current");
    const chevron = row?.querySelector(".ol-twist svg");
    if (!row || !chevron) return null;
    const [box, edge, mark] = [row.getBoundingClientRect(), document.getElementById("side").getBoundingClientRect(), chevron.getBoundingClientRect()];
    const look = getComputedStyle(row);
    return { inset: Math.round((box.left - edge.left) * 100) / 100, height: box.height, gap: parseFloat(look.marginBottom), radius: look.borderTopLeftRadius, chevronAt: Math.round((mark.left - box.left) * 100) / 100, chevron: mark.width, grey: getComputedStyle(row.querySelector(".ol-twist")).color, fillLeft: Math.round(box.left), chevronLeft: Math.round(mark.left), text: Math.round(row.querySelector(".ol-title").getBoundingClientRect().left - box.left) };
  });
  t.check(Boolean(treeRow && outlineRow) && outlineRow.chevronLeft > outlineRow.fillLeft, "the place's grey holds the chevron (it begins at the row's left edge, left of the chevron)", JSON.stringify({ treeRow, outlineRow }));
  t.check(Boolean(treeRow && outlineRow) && ["inset", "height", "gap", "radius", "chevronAt", "chevron", "grey"].every((key) => treeRow[key] === outlineRow[key]), "…the row as the sidebar's file tree: its edge, height, gap, rounding, the chevron's place, size and grey", JSON.stringify({ treeRow, outlineRow }));
  // …and its words (the visual check of 2026-12-16): the size, weight and ink of the tree's, the reader's place as the open row's
  // (report.pdf's, selected), another entry as a row not open (docs'); no heavier weight on the place, its grey box marks it.
  const treeWords = await t.page.evaluate((open, other) => {
    const read = (node) => { const look = getComputedStyle(node); return { size: look.fontSize, weight: look.fontWeight, ink: look.color }; };
    const [a, b] = [document.querySelector(`${open} .row-title`), document.querySelector(`${other} .row-title`)];
    return a && b ? { open: read(a), other: read(b), selected: a.closest(".row").classList.contains("selected") } : null;
  }, row("docs/report.pdf"), row("docs"));
  const outlineWords = await inReader(() => {
    const read = (node) => { const look = getComputedStyle(node); return { size: look.fontSize, weight: look.fontWeight, ink: look.color }; };
    const [a, b] = [document.querySelector(".ol-row.current .ol-title"), [...document.querySelectorAll(".ol-row:not(.current) .ol-title")].find((node) => node.offsetParent)];
    return a && b ? { open: read(a), other: read(b) } : null;
  });
  t.check(Boolean(treeWords?.selected && outlineWords) && JSON.stringify(treeWords.open) === JSON.stringify(outlineWords.open) && JSON.stringify(treeWords.other) === JSON.stringify(outlineWords.other) && outlineWords.open.weight === "400" && outlineWords.open.ink !== outlineWords.other.ink, "…its words the tree's: the place as the open row (full ink, weight 400), another as a row not open (the quieter ink)", JSON.stringify({ treeWords, outlineWords }));
  // The same at the screen densities a reader's display has (125%, 150%, 200%): the chevron's offset in the row and the row's inset from its
  // column, in device pixels, the sidebar's and the contents' alike (the frame is drawn by the same compositor, but rounds by its own box).
  const dense = [];
  for (const ratio of [1.25, 1.5, 2]) {
    await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: ratio });
    await t.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const tree = await t.page.evaluate((selector) => {
      const row = document.querySelector(selector);
      const [box, edge, mark] = [row.getBoundingClientRect(), row.closest(".sb-scroll").getBoundingClientRect(), row.querySelector(".row-chevron svg").getBoundingClientRect()];
      return { inset: Math.round((box.left - edge.left) * devicePixelRatio), chevronAt: Math.round((mark.left - box.left) * devicePixelRatio), chevron: Math.round(mark.width * devicePixelRatio), height: Math.round(box.height * devicePixelRatio) };
    }, row("docs"));
    const contents = await inReader(() => {
      const row = document.querySelector(".ol-row.current");
      const [box, edge, mark] = [row.getBoundingClientRect(), document.getElementById("side").getBoundingClientRect(), row.querySelector(".ol-twist svg").getBoundingClientRect()];
      return { inset: Math.round((box.left - edge.left) * devicePixelRatio), chevronAt: Math.round((mark.left - box.left) * devicePixelRatio), chevron: Math.round(mark.width * devicePixelRatio), height: Math.round(box.height * devicePixelRatio) };
    });
    dense.push({ ratio, tree, contents });
  }
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 });
  await t.sleep(800); // the pages drawn again at the density they are at, before the next press goes to a place
  t.check(dense.every(({ tree, contents }) => JSON.stringify(tree) === JSON.stringify(contents)), "…at 125%, 150% and 200%: the same in device pixels", JSON.stringify(dense));
  await shoot("pdf-outline");
  const pressIn = (selector, text) => inReader((selector, text) => [...document.querySelectorAll(selector)].find((node) => node.textContent === text)?.click(), selector, text);
  await pressIn(".ol-title", "Chapter three");
  t.check(await viewing((now) => now.page === 3), "Chapter three: its page", JSON.stringify(await view()));
  t.check(await waitFor(t, async () => (await side())?.current === "Chapter three", 5000), "…marked", JSON.stringify(await side()));
  await inReader(() => document.querySelector(".ol-twist:not(:disabled)")?.click());
  t.check(!(await side()).rows.includes("Section 1.1") && (await side()).rows.includes("Chapter two"), "the twist: a chapter's sections folded", JSON.stringify(await side()));
  await t.page.click(panelButton("缩略图"));
  t.check(await waitFor(t, async () => { const now = await side(); return now?.panel === "thumbs" && now.thumbs === 3 && now.drawn === 3; }, 10000), "缩略图: the three pages' pictures, drawn", JSON.stringify(await side()));
  t.check((await side()).ringed === "3", "…the reader's page ringed", JSON.stringify(await side()));
  const thumbInk = await inReader(() => {
    const canvas = document.querySelector('.th[value="1"] canvas');
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    let dark = 0;
    for (let at = 0; at < data.length; at += 4) if (data[at] < 160) dark++;
    return dark;
  });
  t.check(thumbInk > 20, "…a page's words in its picture", String(thumbInk));
  await shoot("pdf-thumbs");
  await inReader(() => document.querySelector('.th[value="2"]').click());
  t.check(await viewing((now) => now.page === 2), "a picture pressed: its page", JSON.stringify(await view()));
  t.check(await waitFor(t, async () => (await side())?.ringed === "2", 5000), "…ringed");
  // The place kept: the page, the scale, the panel, as it was when another file was opened; back to it when this one is again.
  await zoomMenu("150%");
  await viewing((now) => now.percent === "150%");
  await t.page.click(`${section} .row.folder-doc[data-path="README.md"]`);
  t.check(await waitFor(t, async () => !(await has("iframe.pdf-frame")), 10000), "another file opened");
  const kept = await t.page.evaluate(() => JSON.parse(localStorage.getItem("gallery:pdf-places") ?? "{}"));
  const keptHere = Object.entries(kept).find(([key]) => key.endsWith(":docs/report.pdf"))?.[1];
  t.check(keptHere?.page === 2 && keptHere.scale === 1.5 && keptHere.panel === "thumbs", "where it was kept in this browser: page 2, 150%, the pictures", JSON.stringify(kept));
  t.check(await openRow("report") && await viewing((now) => now.pages === 3 && now.page === 2 && now.percent === "150%", 15000), "opened again: page 2, at 150%", JSON.stringify(await view()));
  t.check(await waitFor(t, async () => (await side())?.panel === "thumbs", 5000), "…its pictures beside it", JSON.stringify(await side()));
  await t.page.click(panelButton("缩略图"));
  t.check(await waitFor(t, async () => (await side())?.panel === "", 5000) && (await side()).left < 10, "缩略图 again: the column gone, the pages back to the left", JSON.stringify(await side()));
  await zoomMenu("适合宽度");
  await viewing((now) => now.mode === "page-width");

  // The other kinds: text in a font the file does not carry, a picture of a page, ASCII bytes.
  t.check(await openRow("cjk") && await viewing((now) => now.pages === 1), "cjk.pdf opened");
  t.check(await waitFor(t, async () => ((await textOf(1)) ?? "").includes("图片音频视频"), 10000), "Chinese read through the character maps", JSON.stringify(await textOf(1)));
  t.check(await openRow("ascii") && await viewing((now) => now.pages === 1), "a PDF of ASCII bytes alone: the reader, not its text");
  t.check(await has(`${panelButton("目录")}:disabled`) && await has(`${panelButton("缩略图")}:not(:disabled)`), "…no contents: 目录 grey, 缩略图 there");
  t.check(await openRow("scanned") && await viewing((now) => now.pages === 1), "a scanned one: its page shown");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".pdf-view")?.dataset.text === "false"), 8000), "…no text layer", await t.page.evaluate(() => document.querySelector(".pdf-view")?.dataset.text ?? null));
  t.check(await waitFor(t, async () => (await toastAt())?.text === SCANNED, 5000), "…said on the toast at the bottom (a one-line notice, the user's 2026-12-16)", JSON.stringify(await toastAt()));
  const scanSaid = await toastAt();
  t.check(!scanSaid.standing && scanSaid.bottom === 24 && Math.abs(scanSaid.middle - scanSaid.width / 2) <= 2 && !(await has(".pdf-note, .file-view [role=\"note\"]")), "…counted down as any, in the window's middle, no line under the head row", JSON.stringify(scanSaid));
  await shoot("pdf-scanned");
  t.check(await waitFor(t, async () => (await toastAt())?.text !== SCANNED, 8000), "…gone in its 5 s, said once", JSON.stringify(await toastAt()));
  // Pages of any size: fit to the width, a timeline on one long page is under a tenth, an icon of 24 pt over twenty-five times,
  // neither held to pdf.js's own least and most. Shown with their tools all the same, − and ＋ by the scale they are at.
  const sized = () => t.page.evaluate(() => ({ shown: document.querySelector("iframe.pdf-frame")?.style.opacity === "", smaller: document.querySelector('.file-view-tools button[aria-label="缩小"]')?.disabled ?? null, larger: document.querySelector('.file-view-tools button[aria-label="放大"]')?.disabled ?? null }));
  t.check(await openRow("wide") && await viewing((now) => now.pages === 1 && now.mode === "page-width"), "a page 200 in wide opened", JSON.stringify(await view()));
  const wide = { ...(await view()), ...(await sized()) };
  if (t.check(Number.parseInt(wide.percent, 10) < 10 && wide.shown && wide.smaller === true && wide.larger === false, "…its width's scale under 10%, shown, ＋ alone", JSON.stringify(wide))) {
    await shoot("pdf-wide");
    await t.page.click('.file-view-tools button[aria-label="放大"]');
    t.check(await viewing((now) => now.percent === "25%"), "…＋: 25%", JSON.stringify(await view()));
  }
  t.check(await openRow("icon") && await viewing((now) => now.pages === 1 && now.mode === "page-width"), "a page of 24 pt opened", JSON.stringify(await view()));
  const icon = { ...(await view()), ...(await sized()) };
  if (t.check(Number.parseInt(icon.percent, 10) > 1000 && icon.shown && icon.smaller === false && icon.larger === true, "…its width's scale over 1000%, shown, − alone", JSON.stringify(icon))) {
    await shoot("pdf-icon");
    await t.page.click('.file-view-tools button[aria-label="缩小"]');
    t.check(await viewing((now) => now.percent === "400%"), "…−: 400%", JSON.stringify(await view()));
  }

  // The large one: by ranges, pinned to its version.
  const taken = { bytes: 0, whole: 0, ranges: 0 };
  const listen = (response) => {
    if (!/\/__gallery\/folder\/entry-file\?/.test(response.url()) || !response.url().includes("big.pdf")) return;
    if (response.status() === 206) { taken.ranges++; taken.bytes += Number(response.headers()["content-length"] ?? 0); } else if (response.status() === 200) taken.whole++;
  };
  t.page.on("response", listen);
  t.check(await openRow("big") && await viewing((now) => now.pages === 100, 20000), "big.pdf opened: 100 pages", JSON.stringify(await view()));
  t.check(await waitFor(t, async () => (await textOf(1)) === "Page 1 of 100", 10000), "its first page");
  await t.sleep(500);
  t.check(taken.whole === 0 && taken.ranges > 0 && taken.bytes <= size * 0.1, "under a tenth of its bytes read, by ranges", JSON.stringify({ ...taken, size }));
  await field("80");
  t.check(await viewing((now) => now.page === 80), "80: that page", JSON.stringify(await view()));
  t.check(await waitFor(t, async () => (await textOf(80)) === "Page 80 of 100", 10000), "…read and drawn");
  t.check(taken.whole === 0 && taken.bytes <= size * 0.1, "…a little more read", JSON.stringify({ ...taken, size }));
  // Its pages' pictures: drawn as they come into sight, not all of them.
  await t.page.click(panelButton("缩略图"));
  t.check(await waitFor(t, async () => { const now = await side(); return now?.thumbs === 100 && now.drawn >= 2; }, 15000), "a hundred pages' pictures, the ones in sight drawn", JSON.stringify(await side()));
  await t.sleep(600);
  t.check((await side()).drawn < 30, "…not the others", JSON.stringify(await side()));
  t.check(taken.whole === 0, "…still by ranges");
  t.page.off("response", listen);
  await t.page.click(panelButton("缩略图"));
  // Replaced: the old one stays, a line says so; 刷新 opens the new one on the same page. A range asked of the old version answers 412
  // (the browser's word on it the only error): the old one cannot be read further, so the new one is opened at once.
  t.takeErrors();
  await writeBigPdf(`${big}.next`, { pages: 90, bytes: 64 * MiB });
  await replace(`${big}.next`, big);
  t.check(await waitFor(t, () => has(UPDATE), 15000), "replaced on the disk: 文件已更新", JSON.stringify(await view()));
  t.check((await view()).pages === 100 && (await t.page.evaluate((selector) => document.querySelector(selector)?.textContent, UPDATE)) === "文件已更新刷新", "…the old one still shown, 刷新 beside it", JSON.stringify(await view()));
  const where = await toastAt();
  t.check(where && where.top > where.height / 2 && where.bottom === 24 && Math.abs(where.middle - where.width / 2) <= 2 && !(await has(".pdf-view .media-update, .pdf-update")), "…on the workbench's toast: at the bottom, in the middle of the window (as every notice), nothing over the pages", JSON.stringify(where));
  // The ring inside its edge, in each theme set here (headless Chrome follows the system's: this machine's may be dark).
  const inScheme = async (value) => { await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }, { name: "prefers-reduced-motion", value: "reduce" }]); await t.sleep(300); return toastAt(); };
  const [lightWhere, darkWhere] = [await inScheme("light"), await inScheme("dark")];
  await t.page.emulateMediaFeatures(shots ? [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] : undefined);
  t.check(lightWhere?.ring === true && lightWhere.text === "文件已更新刷新", "…the light theme's toast ringed inside its edge (10% white: an edge over a dark ground, the browser's own PDF reader)", JSON.stringify(lightWhere));
  t.check(darkWhere?.ring === false && darkWhere.text === "文件已更新刷新", "…the dark one not (its outer ring is light already)", JSON.stringify(darkWhere));
  await t.sleep(5400);
  t.check(await has(UPDATE), "…standing: not counted down (6 s on)");
  await t.page.click(`${UPDATE} button`);
  t.check(await viewing((now) => now.pages === 90 && now.page === 80, 20000), "刷新: the new one, on the same page", JSON.stringify(await view()));
  t.check(await waitFor(t, async () => !(await has(UPDATE)), 5000), "…the notice gone");
  // Replaced while its bytes are still read (a range of it held back here until the file is replaced): the old one cannot be read
  // further (412), so the new one is opened at once, on the same page, with no line to press.
  await t.page.click(`${section} .row.folder-doc[data-path="README.md"]`);
  await waitFor(t, async () => !(await has(".pdf-view")), 8000);
  const held = [];
  const statuses = [];
  let release = false;
  const holding = (request) => {
    if (request.isInterceptResolutionHandled()) return;
    if (!release && request.url().includes("entry-file") && request.url().includes("big.pdf") && request.headers().range) held.push(request);
    else request.continue().catch(() => {});
  };
  const listenLate = (response) => { if (response.url().includes("entry-file") && response.url().includes("big.pdf")) statuses.push(response.status()); };
  await t.page.setRequestInterception(true);
  t.page.on("request", holding);
  t.page.on("response", listenLate);
  await t.page.click(row("docs/big.pdf"));
  t.check(await waitFor(t, async () => held.length > 0, 10000), "big.pdf opened again: its first range asked");
  await writeBigPdf(`${big}.next`, { pages: 95, bytes: 64 * MiB });
  await replace(`${big}.next`, big);
  release = true;
  for (const request of held.splice(0)) await request.continue().catch(() => {});
  t.check(await viewing((now) => now.pages === 95 && now.page === 80, 20000), "replaced while it was read: the new one at once, on the same page", JSON.stringify({ view: await view(), statuses }));
  t.check(statuses.includes(412) && !(await has(UPDATE)) && (await trouble()) === null, "…the old one's range refused (412), no notice, nothing said", JSON.stringify({ statuses, trouble: await trouble() }));
  t.page.off("request", holding);
  t.page.off("response", listenLate);
  await t.page.setRequestInterception(false);
  const pinned = t.takeErrors();
  t.check(pinned.every((text) => text.includes("status of 412")), "no error but a version already replaced (412)", JSON.stringify(pinned));

  // Why nothing is shown: a damaged one, one with a password, a reader that went away.
  const said = () => t.page.evaluate(() => ({ said: document.querySelector(".file-trouble .file-info-said")?.textContent ?? "", buttons: [...document.querySelectorAll(".file-trouble .file-info-actions button")].map((node) => node.textContent), tools: document.querySelector(".file-view-tools")?.childElementCount ?? 0, frame: Boolean(document.querySelector("iframe.pdf-frame")) }));
  const told = async (name, kind, words) => {
    t.check(await openRow(name), `${name}.pdf opened`);
    t.check(await waitFor(t, async () => (await trouble()) === kind, 12000), `${name}.pdf: ${kind}`, JSON.stringify(await trouble()));
    const now = await said();
    t.check(now.said.includes(words) && JSON.stringify(now.buttons) === JSON.stringify(["用默认程序打开", "在文件夹中显示"]) && now.tools === 0 && !now.frame, "…said so, with its two buttons, the tools and the frame gone", JSON.stringify(now));
    await shoot(`pdf-${kind}`);
  };
  await told("damaged", "broken", "读不出来");
  // A password: a card in the view; a wrong one said so; the right one opens it. Kept for this view alone.
  const card = () => t.page.evaluate(() => {
    const node = document.querySelector(".pdf-locked");
    return node ? { said: node.querySelector(".file-trouble-said")?.textContent ?? "", wrong: node.querySelector(".pdf-password-wrong")?.textContent ?? "", focus: document.activeElement?.classList.contains("pdf-password") ?? false, value: node.querySelector(".pdf-password")?.value ?? null, buttons: [...node.querySelectorAll(".file-info-actions button")].map((button) => button.textContent) } : null;
  });
  t.check(await openRow("locked"), "locked.pdf opened");
  t.check(await waitFor(t, async () => (await card())?.focus === true, 12000), "…a card asks its password, the focus in its field", JSON.stringify(await card()));
  const asking = await card();
  t.check(asking.said === "这个 PDF 有密码" && JSON.stringify(asking.buttons) === JSON.stringify(["取消", "打开"]) && asking.wrong === "", "…取消 and 打开", JSON.stringify(asking));
  await shoot("pdf-password");
  await t.page.keyboard.type("not it");
  await press("Enter");
  t.check(await waitFor(t, async () => (await card())?.wrong === "密码不对", 8000), "a wrong one: 密码不对", JSON.stringify(await card()));
  t.check(await waitFor(t, async () => { const now = await card(); return now?.value === "" && now.focus; }, 3000), "…its field emptied, the focus back", JSON.stringify(await card()));
  await shoot("pdf-password-wrong");
  await t.page.keyboard.type(PASSWORD);
  await press("Enter");
  t.check(await viewing((now) => now.pages === 1, 10000) && !(await card()), "the right one: opened", JSON.stringify(await view()));
  t.check(await waitFor(t, async () => ((await textOf(1)) ?? "").length > 0, 8000), "…its text read", JSON.stringify(await textOf(1)));
  // Not kept: another file and back, asked again; 取消 is the page that says so, 输入密码 asks again.
  t.check(await openRow("ascii") && await openRow("locked") && await waitFor(t, async () => Boolean(await card()), 12000), "opened again: asked again (the password not kept)");
  await t.page.evaluate(() => [...document.querySelectorAll(".pdf-locked button")].find((button) => button.textContent === "取消")?.click());
  t.check(await waitFor(t, async () => (await trouble()) === "password", 5000), "取消: the page that says it has a password", JSON.stringify(await trouble()));
  const gaveUp = await said();
  t.check(gaveUp.said === "这个 PDF 有密码" && JSON.stringify(gaveUp.buttons) === JSON.stringify(["输入密码", "用默认程序打开", "在文件夹中显示"]) && !gaveUp.frame, "…输入密码 with its two buttons", JSON.stringify(gaveUp));
  await t.page.evaluate(() => [...document.querySelectorAll(".file-trouble button")].find((button) => button.textContent === "输入密码")?.click());
  t.check(await waitFor(t, async () => (await card())?.focus === true, 12000), "输入密码: asked again", JSON.stringify(await card()));
  // A reader that goes away (it leaves its page, which the workbench's policy stops): the browser's own PDF reader in its place where
  // this browser has one; the page that says the reader did not start where it has not (or the desktop app's window).
  t.check(await openRow("report") && await viewing((now) => now.pages === 3, 20000), "report.pdf again");
  const ownReader = await t.page.evaluate(() => navigator.pdfViewerEnabled !== false);
  await t.page.evaluate(() => { document.addEventListener("securitypolicyviolation", (event) => window.__stopped?.push(event.effectiveDirective)); });
  const leave = async () => {
    await t.page.evaluate(() => { window.__stopped = []; });
    await inReader(() => { setTimeout(() => { location.href = "https://example.invalid/?taken=1"; }, 0); });
  };
  const nativeOne = () => t.page.evaluate(() => {
    const frame = document.querySelector("iframe.pdf-native");
    return frame ? { src: new URL(frame.src).pathname + new URL(frame.src).search, sandbox: frame.hasAttribute("sandbox"), note: document.querySelector(".pdf-note")?.textContent ?? null, tools: document.querySelector(".file-view-tools")?.childElementCount ?? 0 } : null;
  });
  await leave();
  if (ownReader) {
    t.check(await waitFor(t, async () => Boolean(await nativeOne()), 8000), "a reader that leaves its page: the browser's own PDF reader in its place", JSON.stringify(await trouble()));
    const own = await nativeOne();
    t.check(/^\/~fp-[0-9a-z]+\/__gallery\/folder\/entry-file\?path=docs%2Freport\.pdf&v=[0-9a-f]+$/.test(own.src) && !own.sandbox && own.note === null && own.tools === 0, "…this version's bytes, framed plainly, no line over it, no tools", JSON.stringify(own));
    const toldOwn = await toastAt();
    t.check(toldOwn?.text === "用浏览器自带的 PDF 阅读器显示" && !toldOwn.standing && toldOwn.top > toldOwn.height / 2 && Math.abs(toldOwn.middle - toldOwn.width / 2) <= 2, "…said once on the toast at the bottom (counted down as any)", JSON.stringify(toldOwn));
    t.check(!reader(), "…the reader's frame gone");
    await shoot("pdf-native");
    t.check((await t.page.evaluate(() => window.__stopped.join())) === "frame-src", "…the workbench's policy stopped it", await t.page.evaluate(() => JSON.stringify(window.__stopped)));
    t.takeErrors(); // Chrome's words on it
    t.check(await openRow("ascii") && await openRow("report") && await viewing((now) => now.pages === 3, 20000), "report.pdf opened again: the reader");
  }
  // No reader of the browser's own (set to download PDFs): said so, nothing downloaded.
  await t.page.evaluate(() => { Object.defineProperty(Navigator.prototype, "pdfViewerEnabled", { configurable: true, get: () => false }); });
  await leave();
  t.check(await waitFor(t, async () => (await trouble()) === "reader", 8000), "…where the browser has none: stopped there, taken away", JSON.stringify(await trouble()));
  t.check((await said()).said.includes("PDF 阅读器没能启动") && !(await nativeOne()), "…said so", JSON.stringify(await said()));
  await shoot("pdf-reader-trouble");
  t.check((await t.page.evaluate(() => window.__stopped.join())) === "frame-src", "…the workbench's policy stopped it", await t.page.evaluate(() => JSON.stringify(window.__stopped)));
  t.takeErrors(); // Chrome's words on it
  await t.page.evaluate(() => { delete Navigator.prototype.pdfViewerEnabled; });

  // A small one replaced while it is read: 文件已更新 · 刷新, back to the page it was on.
  const reportFile = path.join(root, "docs", "report.pdf");
  t.check(await openRow("ascii") && await openRow("report") && await viewing((now) => now.pages === 3, 20000), "report.pdf once more");
  await field("3");
  await viewing((now) => now.page === 3);
  await writeBigPdf(`${reportFile}.next`, { pages: 5, bytes: 64 * 1024 });
  await replace(`${reportFile}.next`, reportFile);
  t.check(await waitFor(t, () => has(UPDATE), 15000) && (await view()).pages === 3, "replaced: 文件已更新, the old one still read", JSON.stringify(await view()));
  await shoot("pdf-update");
  await t.page.click(`${UPDATE} button`);
  t.check(await viewing((now) => now.pages === 5 && now.page === 3, 15000), "刷新: the new one, on page 3", JSON.stringify(await view()));
  t.check(await waitFor(t, async () => (await textOf(3)) === "Page 3 of 5", 8000), "…its words", JSON.stringify(await textOf(3)));
  await fs.writeFile(reportFile, await fixture("outline-3pages.pdf"));
  await waitFor(t, () => has(UPDATE), 15000);
  await t.page.click(`${UPDATE} button`);
  await viewing((now) => now.pages === 3, 15000);

  // Imported as a document: a Gallery document of its words beside it, the PDF itself untouched.
  const sha = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");
  const pdfBytes = await sha(reportFile);
  const htmlOf = async (dir) => (await fs.readdir(dir)).filter((name) => name.endsWith(".html"));
  const htmlBefore = await htmlOf(path.join(root, "docs"));
  const more = async (label) => {
    await t.page.click('.topbar .tb-right > button[aria-haspopup="menu"]');
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((node) => node.textContent));
    await t.page.evaluate((label) => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label)?.click(), label);
    return labels;
  };
  const labelsMore = await more("导入为文档");
  t.check(labelsMore.includes("导入为文档"), "··· has 导入为文档", JSON.stringify(labelsMore));
  const madeBeside = async () => { const now = await htmlOf(path.join(root, "docs")); return now.filter((name) => !htmlBefore.includes(name)); };
  t.check(await waitFor(t, async () => (await madeBeside()).length === 1, 20000), "导入为文档: a document made beside it", JSON.stringify(await madeBeside()));
  const made = (await madeBeside())[0];
  t.check(made && (await fs.readFile(path.join(root, "docs", made), "utf8")).includes("needle"), "…of its words", made);
  t.check((await sha(reportFile)) === pdfBytes, "…the PDF itself untouched");
  t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".report-pane .file-view")), 15000), "…and opened");
  t.takeErrors();

  // A PDF looked at by itself (a grant of that one file, in no folder added): the reader reads it through the grant's route, its pages
  // turned and found as any; imported, its document is made in 我的文档.
  const alone = path.join(t.root, "elsewhere", "单独的报告.pdf");
  await write(alone, await fixture("outline-3pages.pdf"));
  const granted = await workbenchPost(t, "preview-open", { path: alone });
  t.check(granted.status === 200 && /^pv-/.test(granted.body?.id ?? ""), "a PDF granted by itself", JSON.stringify(granted));
  await t.page.evaluate(async () => (await import("/src/workbench/app/state/tree.ts")).openSection("temp-files")); // 临时文件 is folded by default (0.5.2)
  const grantRow = `.section[data-section="temp-files"] .row.preview-grant[data-id="~${granted.body?.id}/单独的报告.pdf"]`;
  if (!(await waitFor(t, () => has(grantRow), 6000))) await openHome(t);
  t.check(await waitFor(t, () => has(grantRow), 10000), "…listed under 临时文件");
  const grantFile = [];
  const listenGrant = (response) => { if (response.url().includes(`/__gallery/preview/${granted.body?.id}/file?v=`)) grantFile.push(response.status()); };
  t.page.on("response", listenGrant);
  await t.page.click(grantRow);
  t.check(await waitFor(t, () => has('.report-pane .file-view[data-file="单独的报告.pdf"][data-state="ready"]'), 15000) && await viewing((now) => now.pages === 3, 20000), "…opened: its three pages", JSON.stringify(await view()));
  t.page.off("response", listenGrant);
  t.check(grantFile.length > 0 && grantFile.every((status) => status === 200 || status === 206), "…its bytes by the grant's own route", JSON.stringify(grantFile));
  await field("2");
  t.check(await viewing((now) => now.page === 2), "…page 2", JSON.stringify(await view()));
  await settled();
  await clickBar(t);
  await press("f", "Control");
  await waitFor(t, () => t.page.evaluate(() => document.activeElement?.className === "pdf-find-field"), 4000);
  await t.page.click(".pdf-find-field", { count: 3 });
  await t.page.keyboard.type("needle");
  t.check(await counted("3 / 3") && await viewing((now) => now.page === 3), "…found from its page on: 3 / 3, on page 3", JSON.stringify({ count: await count(), view: await view() }));
  await press("Escape");
  const studioBefore = await htmlOf(t.studio);
  await settled();
  await more("导入为文档");
  const madeMine = async () => (await htmlOf(t.studio)).filter((name) => !studioBefore.includes(name));
  t.check(await waitFor(t, async () => (await madeMine()).length === 1, 20000), "…imported: its document in 我的文档", JSON.stringify(await madeMine()));
  t.takeErrors();

  // Slow to open: 正在打开… while nothing is shown yet.
  await t.page.setRequestInterception(true);
  const slowly = (request) => {
    if (request.isInterceptResolutionHandled()) return;
    if (request.url().includes("/__gallery/workspace/pdf-reader")) setTimeout(() => request.continue().catch(() => {}), 1800);
    else request.continue().catch(() => {});
  };
  t.page.on("request", slowly);
  await t.page.click(`${section} .row.folder-doc[data-path="README.md"]`);
  await waitFor(t, async () => !(await has(".pdf-view")), 8000);
  await t.page.click(row("docs/ascii.pdf"));
  t.check(await waitFor(t, async () => (await t.page.evaluate(() => document.querySelector(".pdf-wait")?.textContent ?? null)) === "正在打开…", 1700), "slow to open: 正在打开…");
  t.page.off("request", slowly);
  await t.page.setRequestInterception(false);
  t.check(await viewing((now) => now.pages === 1, 15000) && !(await has(".pdf-wait")), "…gone once it is shown");

  // Put away with its view.
  await openRow("ascii");
  await viewing((now) => now.pages === 1);
  await t.page.click(`${section} .row.folder-doc[data-path="README.md"]`);
  t.check(await waitFor(t, async () => !(await has("iframe.pdf-frame")) && !reader(), 10000), "another file opened: the reader's frame gone");
}
