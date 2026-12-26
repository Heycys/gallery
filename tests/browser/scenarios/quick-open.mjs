import { showAlternate } from "../menu-alternate.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { EXCEL_DIR } from "../../fixtures/xlsx/index.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { folderDocRow, studioPath } from "./studio-places.mjs";

// Quick open (A8 of the workbench plan; docs/folders.md "Quick open", docs/workbench.md "搜索"), in the real browser told it is
// the desktop app's window (`window.galleryDesktop`, as scenarios/doc-tabs-keys.mjs does):
// quickOpen: Ctrl+P (the page's key, and the menu's `quick-open` command) opens the search panel for files alone (快速打开), no recent
// files at first (a line saying so); a file found by its name (the extension paler, the folders after it, the words marked, in the
// time a key may take), by words of its path, a secret file (.env) never; nothing found said; Enter opens it in the tab, a file the
// reader left before first when no words are typed, the one shown not listed; Ctrl+Enter opens a new tab; the menu's `new-tab`
// (Ctrl+T) opens the same panel with everything picked going to a new tab, one already open gone to; a file the folder's rules do
// not list (src/…) found only with 全部文件 on, then opened by its path (an information page or the text page, a row of its own);
// Ctrl+K lists files first (a small 文件 heading), then the documents found by their words (文档); the key forwarded from the pages
// (a Gallery document, a Markdown file, a CSV, a text file) with the focus in their frame; no Ctrl+P in a browser; and each format's
// 更多 holding 复制路径, 复制相对路径 and 在文件夹中显示 (a Markdown file's and a Gallery document's 复制底稿路径 is its full path), 复制相对路径 copying the
// path in the folder. A workbook (.xlsx) found by its name, its row the sheet's icon (the extension apart, the CSV's icon another).
// GALLERY_TEST_SHOTS=<folder>: pictures of the panel (light and dark, 1280×800, 2x).

const WINDOWS_BUTTONS = 137;

async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    const heard = new Map();
    window.__desktopTest = {
      listening: () => [...heard].filter(([, handlers]) => handlers.size).map(([name]) => name).sort(),
      fire: (name) => {
        const handlers = [...(heard.get(name) ?? [])];
        for (const handler of handlers) handler();
        return handlers.length > 0;
      },
    };
    window.galleryDesktop = {
      titleBar: "overlay", platform: "win32", setTitleBar() {},
      onCommand(command, handler) {
        const handlers = heard.get(command) ?? new Set();
        heard.set(command, handlers);
        handlers.add(handler);
        return () => { handlers.delete(handler); };
      },
    };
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

export async function quickOpen(t, { openHome, waitFor, workbenchPost }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: shots ? 2 : 1 });
  const root = path.join(t.root, "quick-open");
  await write(path.join(root, "README.md"), "# 说明\n\nweekly 说明在这里，正文里有 weekly 这个词。\n");
  await write(path.join(root, "journal", "weekly-report.md"), "# 周报\n\n本周做了什么。\n");
  await write(path.join(root, "journal", "plan-2026.md"), "# 计划\n\n明年的计划。\n");
  await write(path.join(root, "journal", "todo.txt"), "买菜\n写周报\n");
  await write(path.join(root, "data", "budget.csv"), "名称,金额\n甲,1\n乙,2\n");
  await write(path.join(root, "deep", "a", "b", "c", "needle-in-haystack.md"), "# 针\n");
  await write(path.join(root, "src", "main.ts"), "export const answer = 42;\n");
  await write(path.join(root, "src", "lib", "walker-helper.ts"), "export {};\n");
  await write(path.join(root, "web", "landing.html"), "<!doctype html><html><head><title>落地页</title></head><body><p>一个普通网页。</p></body></html>\n");
  await write(path.join(root, "data", "events.jsonl"), '{"id":1}\n{"id":2}\n');
  await write(path.join(root, ".env"), "SECRET=1\n");
  await fs.copyFile(path.join(EXCEL_DIR, "zh-basic.xlsx"), path.join(root, "data", "sales-2026.xlsx"));
  const folder = { root, id: null };
  await openHome(t);
  t.newReport("quicksample", "快速打开的样张");
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), `${section} .row.folder-doc[data-path="README.md"]`), 15000), "the folder's rows");
  await t.page.mouse.move(700, 400);

  const heard = () => t.page.evaluate(() => window.__desktopTest.listening());
  const fire = (name) => t.page.evaluate((name) => window.__desktopTest.fire(name), name);
  const chord = async (key, ...modifiers) => {
    for (const modifier of modifiers) await t.page.keyboard.down(modifier);
    await t.page.keyboard.press(key);
    for (const modifier of [...modifiers].reverse()) await t.page.keyboard.up(modifier);
  };
  const panel = () => t.page.evaluate(() => {
    const node = document.querySelector(".search-panel");
    return node ? { label: node.getAttribute("aria-label"), placeholder: document.querySelector(".search-bar input")?.getAttribute("placeholder") ?? "", empty: document.querySelector(".search-list .menu-empty")?.textContent ?? "" } : null;
  });
  const opened = async () => waitFor(t, async () => (await panel()) !== null, 5000);
  const shut = async () => { await t.press("Escape"); return waitFor(t, async () => (await panel()) === null, 5000); };
  const rows = () => t.page.evaluate(() => [...document.querySelectorAll(".search-item")].map((node) => ({
    text: node.querySelector(".t")?.textContent ?? "",
    ext: node.querySelector(".search-ext")?.textContent ?? "",
    sub: node.querySelector(".search-sub")?.textContent ?? "",
    path: node.dataset.path ?? null,
    marked: [...node.querySelectorAll("mark")].map((mark) => mark.textContent),
    head: node.previousElementSibling?.classList.contains("menu-head") ? node.previousElementSibling.textContent : null,
    active: node.classList.contains("active"),
    grid: Boolean(node.querySelector(".pg-icon svg rect[width='18'][height='18']")),
  })));
  // Words typed, their answer in (the list not busy for them): how long it took from the last key to the list.
  const ask = async (words) => {
    await t.page.type(".search-bar input", words);
    const began = Date.now();
    await t.sleep(80);
    await waitFor(t, () => t.page.evaluate((words) => document.querySelector(".search-bar input")?.value === words && document.querySelector(".search-list")?.getAttribute("aria-busy") === "false", words), 10000);
    return Date.now() - began;
  };
  const current = () => t.page.evaluate(async () => {
    const { navStore } = await import("/src/workbench/app/state/navigation.ts");
    const { workspaceStore } = await import("/src/workbench/app/workspace/store.ts");
    const slug = navStore.get().current?.slug ?? null;
    return { slug, rel: slug ? workspaceStore.get().reports[slug]?.rel ?? null : null };
  });
  const tabs = () => t.page.evaluate(async () => {
    const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
    const { tabs, active } = tabsStore.get();
    return { count: tabs.length, active: tabs.find((tab) => tab.id === active)?.target.slug ?? null, strip: document.querySelectorAll(".topbar .doc-tab").length };
  });
  const shoot = async (name) => {
    if (!shots) return;
    await fs.mkdir(shots, { recursive: true });
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
      await t.sleep(300);
      await t.page.screenshot({ path: path.join(shots, `quick-open-${name}-${scheme}.png`), captureBeyondViewport: false });
    }
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  };

  // The menu's command is listened for; the key opens, and closes again, the panel for files alone: no recent file yet, said so.
  t.check((await heard()).includes("quick-open"), "quick-open heard (the menu's 快速打开…)", JSON.stringify(await heard()));
  await chord("p", "Control");
  t.check(await opened(), "Ctrl+P opens a panel");
  let now = await panel();
  t.check(now?.label === "快速打开" && now.placeholder === "按文件名或路径打开…" && now.empty === "没有最近打开的文件，输入文件名或路径", "…the one for files alone, nothing recent: it says so", JSON.stringify(now));
  await shoot("empty");
  await chord("p", "Control");
  t.check(await waitFor(t, async () => (await panel()) === null, 3000), "Ctrl+P again shuts it");
  t.check(await fire("quick-open"), "the menu's quick-open command pressed");
  t.check(await opened() && (await panel()).label === "快速打开", "…opens the same panel");
  await shut();

  // By name: the file, its extension apart, its folder after it, the words marked, fast.
  await chord("p", "Control");
  await opened();
  const took = await ask("weekly");
  let list = await rows();
  t.check(list.length === 1 && list[0].text === "weekly-report.md" && list[0].ext === ".md" && list[0].path === "journal/weekly-report.md", "by name: weekly-report.md, its extension apart (a file's words are not read: the README's body is no hit)", JSON.stringify(list));
  t.check(list[0]?.sub.endsWith("journal") && list[0].marked.join("") === "weekly" && list[0].active, "its folders after it, the words marked, the first row chosen", JSON.stringify(list[0]));
  t.check(took < 800, `the list in ${took} ms from the last key (the server's share is tests/probes/names-scale.mjs's)`);
  await shoot("by-name");
  // By words of its path, and a path deep down; Chinese words; none found said; a secret file never.
  await shut();
  await chord("p", "Control");
  await opened();
  await ask("journal plan");
  list = await rows();
  t.check(list[0]?.path === "journal/plan-2026.md", "by the words of its path: journal plan finds journal/plan-2026.md first", JSON.stringify(list));
  await shut();
  await chord("p", "Control");
  await opened();
  await ask("deep needle");
  list = await rows();
  t.check(list[0]?.path === "deep/a/b/c/needle-in-haystack.md", "a file deep down by its folder's name and its own", JSON.stringify(list));
  await shut();
  await chord("p", "Control");
  await opened();
  await ask("env");
  list = await rows();
  t.check(!list.some((row) => row.text === ".env"), "a secret file (.env) is in no list", JSON.stringify(list));
  await shut();
  await chord("p", "Control");
  await opened();
  await ask("zzqq");
  now = await panel();
  t.check((await rows()).length === 0 && now.empty === "没有找到文件", "nothing found: it says so", JSON.stringify(now));
  await shut();
  // A workbook: found by its name, the extension apart, the sheet's icon (a CSV's is another).
  await chord("p", "Control");
  await opened();
  await ask("sales");
  list = await rows();
  t.check(list[0]?.text === "sales-2026.xlsx" && list[0].ext === ".xlsx" && list[0].path === "data/sales-2026.xlsx" && list[0].grid, "a workbook found by its name: sales-2026.xlsx, its extension apart, the sheet's icon", JSON.stringify(list));
  await shoot("workbook");
  await shut();
  await chord("p", "Control");
  await opened();
  await ask("budget");
  list = await rows();
  t.check(list[0]?.path === "data/budget.csv" && !list[0].grid, "the CSV's row: its own icon, not the sheet's", JSON.stringify(list));
  await shut();

  // Enter opens it in the tab (one tab, the strip not shown).
  await chord("p", "Control");
  await opened();
  await ask("weekly");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await current()).rel === "journal/weekly-report.md", 15000), "Enter opens it", JSON.stringify(await current()));
  t.check((await panel()) === null, "…the panel shut");
  let shown = await tabs();
  t.check(shown.count === 1 && shown.strip === 0, "…in the one tab", JSON.stringify(shown));
  await t.sleep(800);

  // With no words, the files the reader left come first and the one shown is not listed; Enter opens in the tab, Ctrl+Enter in a new one.
  await chord("p", "Control");
  await opened();
  await ask("plan");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await current()).rel === "journal/plan-2026.md", 15000), "plan-2026.md opened in its place");
  await t.sleep(800);
  await chord("p", "Control");
  await opened();
  t.check(await waitFor(t, async () => (await rows()).length > 0, 5000), "no words: a list of recent files");
  list = await rows();
  t.check(list[0]?.path === "journal/weekly-report.md" && !list.some((row) => row.path === "journal/plan-2026.md"), "…the file left first, the one shown not listed", JSON.stringify(list));
  t.check(list[0]?.active, "…and chosen: Enter goes back to it", JSON.stringify(list));
  await shoot("recent");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await tabs()).count === 2, 15000), "Ctrl+Enter opens a new tab", JSON.stringify(await tabs()));
  t.check((await current()).rel === "journal/weekly-report.md" && (await tabs()).strip === 2, "…the file there, the strip of two tabs", JSON.stringify([await current(), await tabs()]));
  await t.sleep(800);

  // 搜索 with nothing typed lists the files left last too, none of them chosen until ↓ comes to one; with words the first row is.
  await chord("k", "Control");
  t.check(await waitFor(t, async () => (await panel())?.label === "搜索文档" && (await rows()).length > 0, 5000), "Ctrl+K: the search, the recent files listed", JSON.stringify(await panel()));
  list = await rows();
  t.check(list[0].head === "最近打开" && !list.some((row) => row.active) && !(await t.page.$(".search-bar input[aria-activedescendant]")), "…none of them chosen", JSON.stringify(list));
  await t.page.keyboard.press("Enter");
  t.check((await panel())?.label === "搜索文档", "…Enter opens nothing");
  await t.page.keyboard.press("ArrowDown");
  t.check(await waitFor(t, async () => (await rows()).findIndex((row) => row.active) === 0, 2000), "…↓ chooses the first");
  await ask("weekly");
  t.check(await waitFor(t, async () => (await rows()).findIndex((row) => row.active) === 0, 2000), "…and with words the first row is chosen by itself", JSON.stringify(await rows()));
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await panel()), 3000), "Escape closes it");

  // The menu's new-tab (Ctrl/⌘+T): the same panel, what is picked in a new tab; one open already is gone to.
  t.check(await fire("new-tab"), "new-tab pressed");
  await opened();
  t.check((await panel()).label === "快速打开", "new-tab opens the quick open");
  await ask("budget");
  list = await rows();
  t.check(list[0]?.path === "data/budget.csv", "a CSV found by its name too", JSON.stringify(list));
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await tabs()).count === 3 && (await current()).rel === "data/budget.csv", 15000), "Enter opens it in a new tab (a third)", JSON.stringify([await current(), await tabs()]));
  await t.sleep(800);
  await fire("new-tab");
  await opened();
  await ask("weekly");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await current()).rel === "journal/weekly-report.md", 15000), "a file open in a tab already: its tab gone to");
  t.check((await tabs()).count === 3, "…no tab more", JSON.stringify(await tabs()));
  await t.sleep(500);

  // A file the folder does not list: found only with 全部文件, then opened by its path.
  await chord("p", "Control");
  await opened();
  await ask("main");
  t.check((await rows()).every((row) => row.path !== "src/main.ts"), "src/main.ts (no column lists code) is not found while the folder shows its documents", JSON.stringify(await rows()));
  await shut();
  await t.page.evaluate(async (id) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, true), folder.id);
  await chord("p", "Control");
  await opened();
  await ask("main");
  list = await rows();
  t.check(list.some((row) => row.path === "src/main.ts" && row.text === "main.ts"), "with 全部文件 on: src/main.ts found", JSON.stringify(list));
  await shut();
  await chord("p", "Control");
  await opened();
  await ask("env");
  t.check(!(await rows()).some((row) => row.text === ".env"), "….env still in no list", JSON.stringify(await rows()));
  await shut();
  await chord("p", "Control");
  await opened();
  await ask("walker");
  list = await rows();
  t.check(list[0]?.path === "src/lib/walker-helper.ts", "a file two folders down, found by the walk of the disk", JSON.stringify(list));
  await shoot("all-files");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await current()).rel === "src/lib/walker-helper.ts", 15000), "Enter opens it by its path (the file's text)", JSON.stringify(await current()));
  await t.sleep(600);

  // Ctrl+K: the files first (a small heading), then the documents found by their words.
  await chord("k", "Control");
  await opened();
  t.check((await panel()).label === "搜索文档", "Ctrl+K: the search as before");
  await ask("weekly");
  await t.sleep(300);
  list = await rows();
  const heads = list.map((row) => row.head).filter(Boolean);
  t.check(list[0]?.path === "journal/weekly-report.md" && list[0].head === "文件" && heads.join(",") === "文件,文档", "the files first under 文件, the documents found by their words under 文档", JSON.stringify(list));
  // (The first search reads the folder's words as it goes, 结果不完整 said meanwhile: what is found by its words may come a little later.)
  t.check(await waitFor(t, async () => (list = await rows()).slice(1).some((row) => row.text === "README"), 20000), "…the README (its words have weekly) among the documents", JSON.stringify(list));
  await shoot("search");
  await shut();

  // The key from a page (the focus in its frame): a Gallery document, a Markdown file, a CSV, a text file.
  const intoFrame = async () => {
    const frame = await t.page.$("iframe.report-frame:not([data-pending])");
    const box = await frame?.boundingBox();
    if (box) await t.page.mouse.click(box.x + box.width / 2, box.y + Math.min(200, box.height / 2));
    await t.sleep(300);
    return t.page.evaluate(() => document.activeElement?.tagName === "IFRAME");
  };
  const studioSection = `.section[data-folder="${t.project}"]`;
  const openByRow = async (relative, inside = section) => {
    await t.page.evaluate((selector) => document.querySelector(selector)?.click(), `${inside} .row[data-path="${relative}"]`);
    return waitFor(t, async () => (await current()).rel === relative, 15000);
  };
  // A file by the quick open itself (no row of the sidebar's needed: its folder may be shut there).
  const openByName = async (words, relative) => {
    await t.page.mouse.click(640, 700);
    await chord("p", "Control");
    if (!(await opened())) return false;
    await ask(words);
    await t.page.keyboard.press("Enter");
    return waitFor(t, async () => (await current()).rel === relative, 15000);
  };
  const connected = async (rel) => waitFor(t, () => t.page.evaluate(async (rel) => {
    const { sessionStore } = await import("/src/workbench/app/session/sessionStore.ts");
    const { workspaceStore } = await import("/src/workbench/app/workspace/store.ts");
    const state = sessionStore.get();
    return Boolean(state.connected && workspaceStore.get().reports[state.slug]?.rel === rel);
  }, rel), 20000);
  for (const [label, relative] of [["a Markdown file", "README.md"], ["a CSV", "data/budget.csv"], ["a text file", "journal/todo.txt"]]) {
    t.check(await openByRow(relative), `${label} opened (${relative})`);
    t.check(await connected(relative), `${label}: its page connected`);
    await t.sleep(900);
    t.check(await intoFrame(), `${label}: the focus in its frame`);
    await chord("p", "Control");
    t.check(await opened() && (await panel()).label === "快速打开", `${label}: Ctrl+P in its frame opens the quick open (the page hands the key over)`, JSON.stringify(await panel()));
    await shut();
  }
  // A Gallery document of the studio (the page's own editor).
  await folderDocRow(t, "quicksample"); // its folder's row opened
  const studioRow = studioPath(t, "quicksample");
  if (studioRow) {
    t.check(await openByRow(studioRow, studioSection), "a Gallery document opened");
    t.check(await connected(studioRow), "…its page connected");
    await t.sleep(900);
    t.check(await intoFrame(), "…the focus in its frame");
    await chord("p", "Control");
    t.check(await opened() && (await panel()).label === "快速打开", "…Ctrl+P in its frame opens the quick open", JSON.stringify(await panel()));
    await shut();
  } else t.check(false, "the studio's Gallery document is listed");

  // Each format's 更多: the three path actions.
  const moreOf = async () => {
    await t.page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    const labels = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((node) => node.textContent));
    return labels;
  };
  const copied = async (label) => {
    await t.page.evaluate(() => {
      window.__copied = null;
      navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
      navigator.clipboard.writeText = async (text) => { window.__copied = text; };
    });
    await t.page.evaluate((label) => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label)?.click(), label);
    await waitFor(t, () => t.page.evaluate(() => window.__copied !== null), 8000);
    return t.page.evaluate(() => window.__copied);
  };
  const formats = [["Markdown", "README.md", "复制底稿路径"], ["CSV", "data/budget.csv", "复制路径"], ["JSONL", "data/events.jsonl", "复制路径"], ["web page", "web/landing.html", "复制路径"], ["text", "journal/todo.txt", "复制路径"]];
  if (studioRow) formats.push(["Gallery document", studioRow, "复制底稿路径"]);
  for (const [label, relative, full] of formats) {
    t.check(await openByName(relative.split("/").pop().replace(/\.[^.]+$/, ""), relative), `${label} opened for its 更多`);
    await connected(relative).catch(() => false);
    const labels = await moreOf();
    t.check(labels.includes(full) && !labels.includes("复制相对路径") && await showAlternate(t.page, "复制相对路径") && labels.includes("在文件夹中显示"), `${label}: 更多 has ${full}, 复制相对路径 and 在文件夹中显示`, JSON.stringify(labels));
    const relativeCopy = await copied("复制相对路径");
    t.check(relativeCopy === relative, `${label}: 复制相对路径 copies the path in the folder`, JSON.stringify(relativeCopy));
    await t.press("Escape").catch(() => {});
    await t.page.waitForFunction(() => !document.querySelector(".menu"), { timeout: 3000 }).catch(() => {});
    await t.page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    const fullCopy = await copied(full);
    t.check(typeof fullCopy === "string" && path.isAbsolute(fullCopy) && fullCopy.replaceAll("\\", "/").endsWith(relative.replaceAll("\\", "/")), `${label}: ${full} copies the full path`, JSON.stringify(fullCopy));
    await t.page.waitForFunction(() => !document.querySelector(".menu"), { timeout: 3000 }).catch(() => {});
  }
  // 在文件夹中显示: its file, asked of the server by its folder and path (no file manager is opened by the test).
  await t.page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const revealed = t.page.waitForResponse((response) => response.url().endsWith("/workspace/reveal"), { timeout: 8000 });
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === "在文件夹中显示")?.click());
  const shownAnswer = await (await revealed).json().catch(() => null);
  t.check(Boolean(shownAnswer?.ok) && shownAnswer.opened === false, "在文件夹中显示 from 更多: asked of the server, nothing opened by the test", JSON.stringify(shownAnswer));
  await t.page.waitForFunction(() => !document.querySelector(".menu"), { timeout: 3000 }).catch(() => {});

  // A browser: no Ctrl+P (the browser prints with it), the panel stays shut.
  await t.page.evaluate(() => { delete window.galleryDesktop; });
  await t.page.mouse.click(640, 500);
  await chord("p", "Control");
  await t.sleep(500);
  t.check((await panel()) === null, "in a browser (no desktop app): Ctrl+P is not taken");
}
