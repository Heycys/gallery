import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { jsonView, shownFrame } from "./source-view.mjs";

// 字体大小 of a plain text page (T3 of the tables and Markdown polish; docs/folders.md "Plain text" "The size of the
// text"): the top bar's 显示 card of a .txt, .log, .json's text or YAML.
//   folderTextSize   a .json's text at the default size (the code's monospace 13px on 20px lines, its numbers 12px); 显示 › 字体大小
//                    (one row since the user's of 2026-12-16: ＋, the px, −; tests/browser/scenarios/topbar-pop.mjs topbarTextSize)
//                    changing it at once (the page not made again, the card left open, its number 15 two steps up), kept for that
//                    file in Gallery's data folder (the page made again shows it; another .json not), never written into the file;
//                    设置为全局默认 applies that exact size to all text and source views, including previous overrides.
// GALLERY_TEXT_SIZE_SHOTS=<folder> takes the pictures: a .json's text in light and dark, the 显示 card open, the .json two steps up.

const SHOTS = process.env.GALLERY_TEXT_SIZE_SHOTS ?? "";
const shot = async (t, name, { dark = false } = {}) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-light.png`) });
  if (!dark) return;
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(500);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-dark.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(300);
};
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const hashOf = async (file) => createHash("sha256").update(await fs.readFile(file)).digest("hex");
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;

// The frame of folder `folder`'s page of `name` (its title) once `ready` finds something in it; null when none comes in `timeout`.
async function pageFrame(t, waitFor, folder, name, ready, timeout = 20000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      if (await each.evaluate((name, ready) => document.title === name && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(ready)), name, ready).catch(() => false)) found = each;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const framesSaid = async (t) => JSON.stringify(await Promise.all(t.page.frames().map(async (each) => ({ url: each.url(), body: await each.evaluate(() => document.body?.innerHTML.slice(0, 200) ?? "").catch((error) => String(error)) }))));
const pressTool = (t, id) => t.page.evaluate((id) => document.querySelector(`.topbar .tb-data-tool[data-tool="${id}"]`)?.click(), id);
// A JSON's text: 更多 › 切换为源码视图 (no 文本 button since 2026-12-16: ./source-view.mjs).
const pressView = jsonView;
const toastText = (t) => t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");
// How the text reads now: the size the page says (.tv's data-size), the editor's font size and line height, its numbers' size.
const lookOf = (frame) => frame.evaluate(() => {
  const content = document.querySelector(".cm-content");
  const line = document.querySelector(".cm-line");
  return {
    size: document.querySelector(".tv")?.dataset.size ?? "",
    font: document.querySelector(".tv")?.dataset.font ?? "",
    px: content ? getComputedStyle(content).fontSize : "",
    line: line ? getComputedStyle(line).lineHeight : "",
    numbers: getComputedStyle(document.querySelector(".cm-gutters") ?? document.body).fontSize,
  };
});
// The card open in `frame`: its titles, 字体大小's row (its words and number) and the 设置为全局默认 button's words.
const cardOf = (frame) => frame.evaluate(() => ({
  titles: [...document.querySelectorAll(".ge-pop .ge-pop-title")].map((node) => node.textContent),
  words: document.querySelector(".ge-pop .tv-size-row .tv-size-words")?.textContent ?? null,
  number: document.querySelector(".ge-pop .tv-size-row [data-text-size-number]")?.textContent ?? null,
  apply: document.querySelector(".ge-pop [data-text-size-apply]")?.textContent ?? null,
}));
// ＋ or − pressed until the page shows step `step` (.tv's data-size).
const pressSize = (frame, step) => frame.evaluate((step) => {
  for (let tries = 0; tries < 40; tries++) {
    const now = Number(document.querySelector(".tv")?.dataset.size ?? NaN);
    if (now === step) return true;
    const button = document.querySelector(`.ge-pop .tv-size-row [data-text-step="${now < step ? "up" : "down"}"]`);
    if (!button || button.disabled) return false;
    button.click();
  }
  return false;
}, step);
const pressApply = (frame) => frame.evaluate(() => {
  const button = document.querySelector(".ge-pop [data-text-size-apply]");
  button?.click();
  return Boolean(button);
});
const menuOpen = (frame) => frame.evaluate(() => Boolean(document.querySelector(".ge-pop")?.isConnected && document.querySelector(".ge-pop").getBoundingClientRect().width > 0)).catch(() => false);
const closeMenu = async (t, frame) => {
  await frame.evaluate(() => document.querySelector(".cm-content")?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
  await t.sleep(150);
};

const CONFIG = `${JSON.stringify({
  name: "gallery-demo",
  version: "0.5.0",
  description: "一个用来看字号的配置文件：键、字符串、数字和布尔值都有",
  server: { host: "127.0.0.1", port: 8080, open: true, timeout: 30000 },
  folders: [
    { name: "我的文档", path: "~/Documents/Gallery", watch: true },
    { name: "数据", path: "D:/data", watch: false, hidden: ["*.tmp", "node_modules"] },
  ],
  look: { font: "sans", size: "default", width: 712, spacing: 1.5 },
  formats: { markdown: { frontMatter: true, footnotes: true }, csv: { delimiter: ",", header: true }, jsonl: { view: "records" } },
  recent: ["项目计划.md", "订单.csv", "服务日志.jsonl", "运行.log"],
  limits: { inline: 1048576, edit: 10485760, stream: 20971520 },
  telemetry: false,
}, null, 2)}\n`;

export async function folderTextSize(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "sizes");
  const log = Array.from({ length: 30 }, (_, at) => `2026-12-14 10:${String(at).padStart(2, "0")}:00 INFO 第 ${at} 条：服务正常 port=8080`).join("\n");
  const files = { "笔记.md": "# 说明\n\n正文。\n", "配置.json": CONFIG, "另一个.json": `${JSON.stringify({ a: 1, b: "二", c: [true, null] }, null, 2)}\n`, "运行.log": `${log}\n`, "说明.txt": "一篇普通的文字。\n它用比例字体，读起来舒服。\n".repeat(20) };
  for (const [relative, data] of Object.entries(files)) await write(path.join(root, relative), data);
  const before = Object.fromEntries(await Promise.all(Object.keys(files).map(async (name) => [name, await hashOf(path.join(root, name))])));
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "配置.json"), { timeout: 10000 });
  const open = async (name) => {
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
    const frame = await pageFrame(t, waitFor, folder, name, "[data-tv-editor] .cm-content");
    t.check(Boolean(frame), `${name}'s page shows`, frame ? "" : await framesSaid(t));
    if (!frame || !name.endsWith(".json")) return frame;
    // A .json opens in its tree: its text shown (更多 › 切换为源码视图).
    await pressView(t, "text");
    t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".tv-editor")?.hidden && document.querySelector(".cm-line")?.getBoundingClientRect().height > 0).catch(() => false), 6000), `${name}'s text shown`);
    return frame;
  };
  const sized = (frame, px, line) => waitFor(t, async () => {
    const now = await lookOf(frame);
    return now.px === px && now.line === line;
  }, 6000);

  // ---------- the default: the monospace 13px on 20px lines ----------
  const json = await open("配置.json");
  if (!json) return;
  const first = await lookOf(json);
  t.check(first.size === "0" && first.font === "mono" && first.px === "13px" && first.line === "20px" && first.numbers === "12px", "a .json's text: 13px on 20px lines, its numbers 12px", JSON.stringify(first));
  await shot(t, "1-json-text", { dark: true });

  // ---------- 显示 › 字体大小 ----------
  await pressTool(t, "view");
  t.check(await waitFor(t, async () => (await cardOf(json)).number !== null, 6000), "显示 opens a card with 字体大小's row", JSON.stringify(await cardOf(json)));
  const card = await cardOf(json);
  t.check(!card.titles.includes("字体大小") && card.words === "字体大小" && card.number === "13" && card.apply === "设置为全局默认", "字体大小's row: no title over it, the number 13; then 设置为全局默认", JSON.stringify(card));
  await shot(t, "2-card", { dark: true });
  await json.evaluate(() => { window.__sizeMark = "kept"; });
  await pressSize(json, 2);
  t.check(await sized(json, "15px", "22px"), "two steps up (大号 of before): 15px on 22px lines at once", JSON.stringify(await lookOf(json)));
  t.check((await lookOf(json)).numbers === "13px", "its numbers 13px", JSON.stringify(await lookOf(json)));
  t.check(await json.evaluate(() => window.__sizeMark === "kept"), "the page was not made again");
  t.check(await menuOpen(json) && (await cardOf(json)).number === "15", "the card stays open, its number 15", JSON.stringify(await cardOf(json)));
  await closeMenu(t, json);
  await shot(t, "3-json-large", { dark: true });

  // ---------- kept for that file ----------
  const other = await open("另一个.json");
  if (!other) return;
  t.check(await sized(other, "13px", "20px"), "another .json: the default still", JSON.stringify(await lookOf(other)));
  const again = await open("配置.json");
  if (!again) return;
  t.check(await sized(again, "15px", "22px") && (await lookOf(again)).size === "2", "the page made again: its step kept for that file", JSON.stringify(await lookOf(again)));

  // ---------- 设置为全局默认 ----------
  await pressTool(t, "view");
  t.check(await waitFor(t, async () => (await cardOf(again)).apply !== null, 6000), "the card again");
  await pressApply(again);
  t.check(await waitFor(t, async () => (await toastText(t)) === "已同步所有文件夹的源码和纯文本字号", 6000), "设置为全局默认 said", await toastText(t));
  await closeMenu(t, again);
  const followed = await open("另一个.json");
  if (!followed) return;
  t.check(await sized(followed, "15px", "22px"), "another .json follows the default now", JSON.stringify(await lookOf(followed)));
  const logPage = await open("运行.log");
  if (!logPage) return;
  t.check(await sized(logPage, "15px", "22px"), "and a .log", JSON.stringify(await lookOf(logPage)));
  const prose = await open("说明.txt");
  if (!prose) return;
  t.check(await sized(prose, "15px", "26px") && (await lookOf(prose)).font === "sans", "and a .txt in its own font: 15px on 26px lines", JSON.stringify(await lookOf(prose)));

  // ---------- a file's own over the default ----------
  const own = await open("另一个.json");
  if (!own) return;
  await pressTool(t, "view");
  await waitFor(t, async () => (await cardOf(own)).number !== null, 6000);
  await pressSize(own, -1);
  t.check(await sized(own, "12px", "18px"), "a step down (小号 of before): 12px on 18px lines", JSON.stringify(await lookOf(own)));
  await closeMenu(t, own);
  const logAgain = await open("运行.log");
  if (!logAgain) return;
  await pressTool(t, "view");
  await waitFor(t, async () => (await cardOf(logAgain)).number !== null, 6000);
  await pressSize(logAgain, 0);
  t.check(await sized(logAgain, "13px", "20px"), "back to the default on the .log", JSON.stringify(await lookOf(logAgain)));
  await pressApply(logAgain);
  t.check(await waitFor(t, async () => (await toastText(t)) === "已同步所有文件夹的源码和纯文本字号", 6000), "the default set again", await toastText(t));
  await closeMenu(t, logAgain);
  const kept = await open("另一个.json");
  if (!kept) return;
  t.check(await sized(kept, "13px", "20px"), "synchronization supersedes an earlier override", JSON.stringify(await lookOf(kept)));
  const proseAgain = await open("说明.txt");
  if (!proseAgain) return;
  t.check(await sized(proseAgain, "13px", "23px"), "a .txt uses the same displayed size at step zero", JSON.stringify(await lookOf(proseAgain)));
  const large = await open("配置.json");
  if (!large) return;
  t.check(await sized(large, "13px", "20px"), "the first .json follows the new size too", JSON.stringify(await lookOf(large)));

  // A document's source is a numeric view too. Run the same two actions through its real menu.
  const md = await t.page.evaluate(async (id) => {
    const tree = await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json();
    const doc = tree.documents.find((each) => each.path === "笔记.md");
    location.hash = `#~${id}/${doc.id}?view=source`;
    return doc.id;
  }, folder.id);
  const source = await shownFrame(t, waitFor, md, "source");
  t.check(Boolean(source), "a Markdown source opened");
  if (!source) return;
  await pressTool(t, "view");
  t.check(await waitFor(t, async () => (await cardOf(source)).number === "13", 5000), "a source page follows the global size");
  await pressSize(source, 1);
  const savedStep = async () => JSON.parse(await fs.readFile(path.join(t.root, "data", "documents", md, "meta.json"), "utf8").catch(() => "{}")).textSize;
  t.check(await waitFor(t, async () => await savedStep() === 1 && (await lookOf(source)).px === "14px", 5000), "the source's own size was saved", await toastText(t));
  const quiet = (on) => t.page.evaluate((on) => {
    const key = "gallery:preferences";
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), quietNotices: on }));
  }, on);
  t.check(await waitFor(t, async () => !(await toastText(t)).includes("已同步所有文件夹"), 6000), "earlier confirmation has closed");
  await quiet(true);
  await pressApply(source);
  t.check(await waitFor(t, async () => JSON.parse(await fs.readFile(path.join(t.root, "data", "appearance.json"), "utf8")).text?.size === 1, 6000), "global default from a source page was saved", await toastText(t));
  await t.sleep(250);
  t.check(!(await toastText(t)).includes("已同步所有文件夹"), "quiet mode skips the routine source-size confirmation");
  await closeMenu(t, source);
  // Leave the source page open in a second tab. An individual TXT change must stay local, then synchronize
  // without navigation when the global action is pressed, including the source page’s open editor.
  const second = await t.page.browserContext().newPage();
  try {
    await second.goto(source.url(), { waitUntil: "load" });
    await second.waitForSelector(".cm-line", { timeout: 15000 });
    await second.evaluate(() => { window.__sameSource = true; });
    await t.page.bringToFront();
    const txt = await open("说明.txt");
    if (!txt) return;
    t.check(await sized(txt, "14px", "25px"), "same number in TXT and source", JSON.stringify(await lookOf(txt)));
    await pressTool(t, "view");
    await waitFor(t, async () => (await cardOf(txt)).number === "14", 5000);
    await pressSize(txt, 3);
    t.check(await sized(txt, "16px", "28px") && (await lookOf(second)).px === "14px", "TXT adjusted on its own");
    await pressApply(txt);
    t.check(await waitFor(t, async () => (await lookOf(second)).px === "16px", 6000) && await second.evaluate(() => window.__sameSource === true), "TXT synchronized to an open source page without reloading", JSON.stringify(await lookOf(second)));

    // Hold a reply after the click. The first per-file request fails before reaching the server.
    // The next global write succeeds, but another tab updates the size before its reply arrives.
    await txt.evaluate(() => {
      const fetch = window.fetch.bind(window);
      window.globalSends = 0;
      window.restoreSizeFetch = () => { window.fetch = fetch; };
      window.fetch = async (url, options) => {
        const single = String(url).endsWith("/folder/text-look");
        if (!single && !String(url).endsWith("/folder/text-looks")) return fetch(url, options);
        if (!single) window.globalSends++;
        const response = single ? Response.json({ ok: false, reason: "busy" }, { status: 409 }) : await fetch(url, options);
        await new Promise(resolve => { window.releaseSize = resolve; });
        return response;
      };
    });
    const held = () => txt.waitForFunction(() => Boolean(window.releaseSize), { timeout: 6000 });
    const releaseSize = () => txt.evaluate(() => { window.releaseSize(); window.releaseSize = null; });
    const appearance = () => fs.readFile(path.join(t.root, "data", "appearance.json"), "utf8");
    const previous = await appearance();
    await pressSize(txt, 4);
    await held();
    await pressApply(txt);
    await releaseSize();
    t.check(await waitFor(t, async () => (await toastText(t)).includes("字体大小没有保存") && (await cardOf(txt)).number === "16", 5000),
      "a refused size restores the last number and preserves the error", await toastText(t));
    await quiet(false);
    t.check(await txt.evaluate(() => window.globalSends === 0) && await appearance() === previous,
      "the queued global action never applied the old size");

    await pressApply(txt);
    await held();
    await second.evaluate(async () => {
      const { base, slug, token } = JSON.parse(document.getElementById("gallery-data").textContent);
      for (const route of ["text-look", "text-looks"]) {
        const result = await fetch(`${base}/__gallery/folder/${route}`, {
          method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token },
          body: JSON.stringify({ slug, source: true, size: 5, font: "mono", basis: "mono" }),
        });
        if (!result.ok) throw new Error(`${route} failed: ${result.status}`);
      }
    });
    t.check(await waitFor(t, async () => (await cardOf(txt)).number === "18", 6000), "the open TXT receives the newer source size");
    await releaseSize();
    await txt.evaluate(() => window.restoreSizeFetch());
    t.check(await waitFor(t, async () => (await toastText(t)) === "已同步所有文件夹的源码和纯文本字号", 6000)
      && (await cardOf(txt)).number === "18" && (await lookOf(txt)).px === "18px" && (await lookOf(second)).px === "18px",
      "a late global reply cannot undo the newer live choice", JSON.stringify(await lookOf(txt)));
    await closeMenu(t, txt);
  } finally {
    await second.close();
  }

  for (const [name, hash] of Object.entries(before)) t.check((await hashOf(path.join(root, name))) === hash, `${name} untouched by the sizes`);
  t.check(t.takeErrors().length === 0, "no page error");
}
