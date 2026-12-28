import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// How a plain text file reads (MF-9 of the multi-format work; docs/folders.md "Plain text"):
//   folderTextReading   a .log in the code's monospace, a .txt in the text font, both at the window's full width; the top bar's 显示 switching the font (kept
//                       in this browser, once for the .log and once for the .txt), the choice back after the page is made again;
//   folderTextEncoding  a file in GB18030 shown as GB18030 with its line (按 GB18030 显示，只能看；要改请在外部编辑器打开), read only, the
//                       file untouched; 切换编码 showing it as Windows-1252, then the file's own again; a UTF-16 file with a byte-order
//                       mark shown as UTF-16 LE without a guess;
//   folderTextLimited   a 3 MB .txt with a line of 350,000 characters (1.05 MB, past 1 MB: the size tiers of 2026-12-12): shown read
//                       only (no saver, no wrapping), the line cut at 10,000 with its mark (…还有 340,000 字) and the line over the
//                       text saying how many; the file untouched;
//   folderTextStream    a 25 MB .log (past 20 MB): its first lines at once, its line count growing till done; scrolled to the middle (the
//                       lines there, numbered as the file's), 搜索 finding a line far down and taking the window there, a line of the file
//                       appended: with 跟随末尾 the window follows it, without a pill saying how many came.
// GALLERY_MF9_SHOTS=<folder> takes the pictures.

const SHOTS = process.env.GALLERY_MF9_SHOTS ?? "";
// `dark`: a second picture in the dark scheme too (`<name>-dark.png`).
const shot = async (t, name, { dark = false } = {}) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  if (!dark) return;
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(500);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-dark.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
};
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const hashOf = async (file) => {
  const stat = await fs.stat(file);
  return `${createHash("sha256").update(await fs.readFile(file)).digest("hex")} ${stat.size}`;
};
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;

// Folder `name` of these files ({ relative: string or Buffer }) registered and the workbench opened on it.
async function readingFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  for (const [relative, data] of Object.entries(files)) await write(path.join(root, relative), data);
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, Object.keys(files)[0]), { timeout: 10000 });
  return { folder, root };
}
// The frame of folder `folder`'s page of `name` (its title) once `ready(frame)` is true in it; null when none comes in `timeout`.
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
const openText = async (t, waitFor, folder, name, ready = "[data-tv-editor] .cm-content") => {
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
  return pageFrame(t, waitFor, folder, name, ready);
};
const framesSaid = async (t) => JSON.stringify(await Promise.all(t.page.frames().map(async (each) => ({ url: each.url(), body: await each.evaluate(() => document.body?.innerHTML.slice(0, 200) ?? "").catch((error) => String(error)) }))));
// What the top bar of the workbench shows of a text page.
const bar = (t) => t.page.evaluate(() => ({
  readonly: document.querySelector(".topbar .tb-readonly")?.textContent ?? "",
  tools: [...document.querySelectorAll(".topbar .tb-data-tool")].map((node) => [node.dataset.tool, node.getAttribute("aria-pressed") === "true"]),
}));
const pressTool = (t, id) => t.page.evaluate((id) => document.querySelector(`.topbar .tb-data-tool[data-tool="${id}"]`)?.click(), id);
// The rows of the menu open in `frame` (its labels), and one pressed by its label (a prefix).
const menuLabels = (frame) => frame.evaluate(() => [...document.querySelectorAll(".ge-pop-row .ge-pop-label")].map((node) => node.textContent));
const pressRow = (frame, words) => frame.evaluate((words) => {
  const row = [...document.querySelectorAll(".ge-pop-row")].find((node) => node.querySelector(".ge-pop-label")?.textContent.startsWith(words));
  row?.click();
  return Boolean(row);
}, words);
const waitRow = (t, waitFor, frame, words) => waitFor(t, () => frame.evaluate((words) => [...document.querySelectorAll(".ge-pop-row .ge-pop-label")].some((node) => node.textContent.startsWith(words)), words).catch(() => false), 6000);
const fontOf = (frame) => frame.evaluate(() => ({ font: document.querySelector(".tv")?.dataset.font ?? "", family: getComputedStyle(document.querySelector(".cm-content")).fontFamily, size: getComputedStyle(document.querySelector(".cm-content")).fontSize }));
const MONO = /SFMono-Regular|Consolas|Menlo|monospace/i;

// ---------- the font ----------
export async function folderTextReading(t, { openHome, waitFor, workbenchPost }) {
  const log = Array.from({ length: 40 }, (_, at) => `2026-12-11 10:${String(at).padStart(2, "0")}:00 INFO 第 ${at} 条：服务正常`).join("\n");
  const prose = "一篇普通的文字。\n它用比例字体，行不会太宽，读起来舒服。\n".repeat(30);
  const { folder, root } = await readingFolder(t, { openHome, workbenchPost }, "reading", { "运行.log": `${log}\n`, "文章.txt": prose });
  const logFile = path.join(root, "运行.log");
  const before = await hashOf(logFile);
  const frame = await openText(t, waitFor, folder, "运行.log");
  t.check(Boolean(frame), "the .log's page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const first = await fontOf(frame);
  t.check(first.font === "mono" && MONO.test(first.family) && first.size === "13px", "a .log reads in the code's monospace by default (13px since T3)", JSON.stringify(first));
  const tools = await bar(t);
  t.check(JSON.stringify(tools.tools.map(([id]) => id)) === JSON.stringify(["search", "view"]), "the top bar: 查找 and 显示", JSON.stringify(tools));
  await shot(t, "1-log-mono");

  // 显示 → 字体 → 比例字体: the .log now in the text font.
  await pressTool(t, "view");
  t.check(await waitRow(t, waitFor, frame, "字体"), "显示 opens a menu with 字体", JSON.stringify(await menuLabels(frame)));
  await pressRow(frame, "字体");
  t.check(await waitRow(t, waitFor, frame, "比例字体"), "its submenu: 比例字体 and 等宽字体", JSON.stringify(await menuLabels(frame)));
  await pressRow(frame, "比例字体");
  t.check(await waitFor(t, async () => (await fontOf(frame)).font === "sans", 5000), "the font switched to the text font", JSON.stringify(await fontOf(frame)));
  const sans = await fontOf(frame);
  t.check(!MONO.test(sans.family.split(",")[0]) && sans.size === "15.5px", "its family and size are the text font's", JSON.stringify(sans));
  t.check((await hashOf(logFile)) === before, "the .log untouched by a font");

  // Another .txt opens in the text font at the window's full width (the reader's of 2026-12-13: no measure; ./text-find.mjs textFindWidth covers it), unaffected by the .log's choice.
  const text = await openText(t, waitFor, folder, "文章.txt");
  t.check(Boolean(text), "the .txt's page shows", text ? "" : await framesSaid(t));
  if (!text) return;
  const prosey = await text.evaluate(() => ({ font: document.querySelector(".tv")?.dataset.font, width: document.querySelector(".cm-content").getBoundingClientRect().width, strip: parseFloat(getComputedStyle(document.querySelector(".tv")).getPropertyValue("--tv-strip")) || 0, window: innerWidth }));
  t.check(prosey.font === "sans" && prosey.width + prosey.strip >= prosey.window - 120 && prosey.width > 300, "a .txt reads in the text font at the window's full width, the preview strip's room left", JSON.stringify(prosey));
  await shot(t, "2-txt-sans");

  // The choice kept for .log: the page made again (another file and back) is in the text font still.
  const again = await openText(t, waitFor, folder, "运行.log");
  t.check(Boolean(again) && (await fontOf(again)).font === "sans", "the .log's choice kept in this browser", again ? JSON.stringify(await fontOf(again)) : "no page");
  if (again) {
    await pressTool(t, "view");
    await waitRow(t, waitFor, again, "字体");
    await pressRow(again, "字体");
    await waitRow(t, waitFor, again, "等宽字体");
    await pressRow(again, "等宽字体");
    t.check(await waitFor(t, async () => (await fontOf(again)).font === "mono", 5000), "and 等宽字体 puts the monospace back", JSON.stringify(await fontOf(again)));
  }
  t.check(t.takeErrors().length === 0, "no page error");
}

// ---------- the encodings ----------
export async function folderTextEncoding(t, { openHome, waitFor, workbenchPost }) {
  const samples = path.join(process.cwd(), "tests", "fixtures", "formats", "samples", "text");
  const gb = await fs.readFile(path.join(samples, "gb18030.txt"));
  const utf16 = await fs.readFile(path.join(samples, "utf16le-bom.txt"));
  const { folder, root } = await readingFolder(t, { openHome, workbenchPost }, "encodings", { "旧文件.txt": gb, "wide.txt": utf16 });
  const file = path.join(root, "旧文件.txt");
  const before = await hashOf(file);
  const frame = await openText(t, waitFor, folder, "旧文件.txt");
  t.check(Boolean(frame), "the GB18030 file's page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const shown = await frame.evaluate(() => ({ text: [...document.querySelectorAll(".cm-content .cm-line")].map((line) => line.textContent).join("\n"), note: document.querySelector("[data-tv-note] .tv-note-words")?.textContent ?? "", readonly: document.querySelector(".cm-content").getAttribute("aria-readonly") }));
  t.check(shown.text.startsWith("第一行：你好，世界。") && shown.text.includes("中英 mixed 文字"), "its text decoded as GB18030", JSON.stringify(shown));
  t.check(shown.note.includes("按 GB18030 显示，只能看；要改请在外部编辑器打开"), "its line over the text says how it is shown and where to edit", JSON.stringify(shown));
  t.check(shown.readonly === "true", "read only", JSON.stringify(shown));
  t.check((await bar(t)).readonly.includes("只读"), "只读 in the top bar");
  await shot(t, "3-gb18030");

  // 切换编码: Windows-1252 (the same bytes, other words), then back to the file's own.
  await frame.evaluate(() => document.querySelector("[data-tv-note] .tv-note-button")?.click());
  t.check(await waitRow(t, waitFor, frame, "Windows-1252"), "切换编码 lists the encodings", JSON.stringify(await menuLabels(frame)));
  const listed = await menuLabels(frame);
  t.check(listed.some((label) => label.startsWith("UTF-8")) && listed.some((label) => label.startsWith("GB18030")) && listed.some((label) => label.startsWith("Big5")) && listed.some((label) => label.startsWith("Shift_JIS")) && listed.some((label) => label === "UTF-16 LE") && listed.some((label) => label === "UTF-16 BE"), "UTF-8, GB18030, Big5, Shift_JIS, UTF-16 LE and BE among them", JSON.stringify(listed));
  await pressRow(frame, "Windows-1252");
  t.check(await waitFor(t, () => frame.evaluate(() => /Windows-1252/.test(document.querySelector("[data-tv-note] .tv-note-words")?.textContent ?? "") && !document.querySelector(".cm-content").textContent.startsWith("第一行")).catch(() => false), 8000), "shown as Windows-1252 then (other words, a line saying so)", JSON.stringify(await frame.evaluate(() => document.querySelector("[data-tv-note] .tv-note-words")?.textContent)));
  await frame.evaluate(() => document.querySelector("[data-tv-note] .tv-note-button")?.click());
  await waitRow(t, waitFor, frame, "恢复自动识别");
  await pressRow(frame, "恢复自动识别");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".cm-content").textContent.startsWith("第一行：你好")).catch(() => false), 8000), "自动识别 puts GB18030's words back");
  t.check((await hashOf(file)) === before, "the file untouched by all of it");

  // A UTF-16 file with a byte-order mark: its encoding is its own (not a guess), shown, read only.
  const wide = await openText(t, waitFor, folder, "wide.txt");
  t.check(Boolean(wide), "the UTF-16 file's page shows", wide ? "" : await framesSaid(t));
  if (wide) {
    const info = await wide.evaluate(() => ({ text: document.querySelector(".cm-content").textContent, note: document.querySelector("[data-tv-note] .tv-note-words")?.textContent ?? "", readonly: document.querySelector(".cm-content").getAttribute("aria-readonly") }));
    t.check(info.note.includes("UTF-16 LE") && !info.note.includes("不是 UTF-8，按"), "UTF-16 LE named as the file's own", JSON.stringify(info));
    t.check(info.text.length > 3 && info.readonly === "true" && !info.text.includes("\u0000"), "its text readable, read only", JSON.stringify(info));
  }
  t.check(t.takeErrors().length === 0, "no page error");
}

// ---------- the limited tier ----------
export async function folderTextLimited(t, { openHome, waitFor, workbenchPost }) {
  const row = "这是一行普通的文字，用来把文件撑到 2 MB 以上，每行大约八十个字节左右 abcdefghij。\n";
  const lines = [];
  let size = 0;
  while (size < 3_000_000) {
    lines.push(row);
    size += Buffer.byteLength(row);
  }
  lines.splice(100, 0, `${"长".repeat(350_000)}\n`); // a line past 10,000 characters and past 1 MB of bytes (1,050,000)
  const text = lines.join("");
  const { folder, root } = await readingFolder(t, { openHome, workbenchPost }, "limited", { "大文件.txt": text });
  const file = path.join(root, "大文件.txt");
  const before = await hashOf(file);
  const frame = await openText(t, waitFor, folder, "大文件.txt");
  t.check(Boolean(frame), "the 3 MB file's page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const page = await frame.evaluate(() => ({
    note: document.querySelector("[data-tv-note] .tv-note-words")?.textContent ?? "",
    readonly: document.querySelector(".cm-content").getAttribute("aria-readonly"),
    wrapping: document.querySelector(".cm-content").classList.contains("cm-lineWrapping"),
    lines: document.querySelectorAll(".cm-content .cm-line").length,
    button: Boolean(document.querySelector("[data-tv-note] .tv-note-button")),
  }));
  t.check(page.readonly === "true" && !page.wrapping, "read only, its lines not wrapped", JSON.stringify(page));
  t.check(/1 行太长/.test(page.note) && page.note.includes("10,000"), "a line over the text says one line is cut, to 10,000 characters", JSON.stringify(page));
  t.check(!page.button, "no encoding button for a UTF-8 text", JSON.stringify(page));
  t.check((await bar(t)).readonly.includes("只读"), "只读 in the top bar", JSON.stringify(await bar(t)));
  // The long line (the 101st): scrolled to, its mark at its end (CodeMirror draws only the part of a line in view: its words are asked of the server).
  const cut = await frame.evaluate(async () => {
    document.scrollingElement.scrollTop = 99 * 20 - 40;
    await new Promise((resolve) => setTimeout(resolve, 400));
    return [...document.querySelectorAll(".cm-content .tv-cut")].map((node) => node.textContent);
  });
  t.check(cut.length === 1 && cut[0].includes("340,000"), "the long line has its mark: …还有 340,000 字", JSON.stringify(cut));
  const served = await frame.evaluate(async () => {
    const config = JSON.parse(document.getElementById("gallery-data").textContent);
    const response = await fetch(`${config.base}/__gallery/folder/text-read`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": config.token }, body: JSON.stringify({ slug: config.slug }) });
    const answer = await response.json();
    const lines = answer.text.split("\n");
    return { tier: answer.tier, view: answer.view, editable: answer.editable, cut: answer.cut, cuts: answer.cuts, length: lines[100].length, rest: lines[99].length };
  });
  t.check(served.tier === "limited" && served.view === true && served.editable === false && served.length === 10000 && served.cut === 1 && JSON.stringify(served.cuts) === JSON.stringify([[100, 340000]]), "the server gives its tier, the long line cut at 10,000 characters, 340,000 said cut", JSON.stringify(served));
  await shot(t, "4-limited-cut");
  t.check((await hashOf(file)) === before, "the file untouched (a text shown is never written)");
  // Typing does nothing (read only).
  await frame.click(".cm-content", { timeout: 3000 }).catch(() => {});
  await t.page.keyboard.type("不该写进去");
  await t.sleep(1800);
  t.check((await hashOf(file)) === before, "typing writes nothing");
  t.check(t.takeErrors().length === 0, "no page error");
}

// ---------- the stream tier ----------
const LINES = 330_000;
const NEEDLE_AT = 250_000;
const lineOf = (at) => (at === NEEDLE_AT ? `2026-12-11 12:00:00 ERROR 第 ${at} 条：NEEDLE-7731 出现了` : `2026-12-11 10:00:00 INFO 第 ${at} 条：这是一行日志，里面有些字 abcdefghij klmnop ${"x".repeat(at % 7)}`);
async function bigLog(file) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const handle = await fs.open(file, "w");
  try {
    for (let from = 1; from <= LINES; from += 20000) {
      const parts = [];
      for (let at = from; at < from + 20000 && at <= LINES; at++) parts.push(lineOf(at));
      await handle.write(`${parts.join("\n")}\n`);
    }
  } finally {
    await handle.close();
  }
}
const streamRows = (frame) => frame.evaluate(() => [...document.querySelectorAll(".tvs-row")].map((row) => [Number(row.dataset.line), row.querySelector(".tvs-text")?.textContent ?? null]));

export async function folderTextStream(t, { openHome, waitFor, workbenchPost }) {
  const { folder, root } = await readingFolder(t, { openHome, workbenchPost }, "stream", { "start.txt": "x\n" });
  const file = path.join(root, "大日志.log");
  await bigLog(file);
  const size = (await fs.stat(file)).size;
  t.check(size > 20_000_000, `the log is past 20 MB (${size} bytes)`);
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "大日志.log"), { timeout: 15000 });
  const frame = await openText(t, waitFor, folder, "大日志.log", ".tvs-scroll .tvs-row");
  t.check(Boolean(frame), "its streaming page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  t.check(await frame.evaluate(() => !document.querySelector(".cm-editor")), "no editor in it (CodeMirror holds no 20 MB)");
  const top = await streamRows(frame);
  t.check(top[0]?.[0] === 1 && top[0]?.[1]?.startsWith("2026-12-11 10:00:00 INFO 第 1 条"), "its first line drawn at once, numbered 1", JSON.stringify(top.slice(0, 2)));
  const tools = await bar(t);
  t.check(JSON.stringify(tools.tools.map(([id]) => id)) === JSON.stringify(["search", "follow", "view"]) && tools.readonly.includes("只读"), "the top bar: 搜索, 跟随末尾 and 显示, 只读", JSON.stringify(tools));
  // The index finishes: its line count (the 更多 facts' words are the page's).
  const counted = await waitFor(t, () => frame.evaluate((lines) => document.querySelector(".tvs-status")?.hidden === true && document.querySelector(".tvs-scroll").scrollHeight > lines * 20 - 10, LINES).catch(() => false), 40000);
  t.check(counted, "the index reads the whole file: the scroll as tall as its lines", JSON.stringify(await frame.evaluate(() => ({ h: document.querySelector(".tvs-scroll").scrollHeight, status: document.querySelector(".tvs-status")?.textContent }))));
  t.check(!await t.page.$(".topbar.scrolled"), "a log at the top has no scroll line");
  await shot(t, "5-stream-top");

  // Scrolled to the middle: the lines there, numbered by the file's.
  await frame.evaluate((at) => { document.querySelector(".tvs-scroll").scrollTop = at * 20; }, 100_000);
  const middle = await waitFor(t, async () => (await streamRows(frame)).some(([line, words]) => line === 100_010 && words?.includes("第 100010 条")), 10000);
  t.check(middle, "scrolled to line 100,000: its lines drawn, numbered as the file's", JSON.stringify((await streamRows(frame)).slice(0, 3)));

  t.check(await waitFor(t, () => t.page.$(".topbar.scrolled"), 3000), "the log scrolls inside the page: the top bar follows");

  // 搜索: a line far down found by its words, the window taken there with the match marked.
  await pressTool(t, "search");
  const field = await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".tvs-field"))).catch(() => false), 6000);
  t.check(field, "搜索 opens a card with a field");
  await frame.focus(".tvs-field");
  await t.page.keyboard.type("NEEDLE-7731");
  const found = await waitFor(t, () => frame.evaluate(() => document.querySelectorAll(".tvs-result").length > 0).catch(() => false), 15000);
  t.check(found, "the scan finds a line", JSON.stringify(await frame.evaluate(() => document.querySelector(".tvs-search-foot")?.textContent)));
  const result = await frame.evaluate(() => ({ n: document.querySelector(".tvs-result .tvs-result-n")?.textContent, words: document.querySelector(".tvs-result .tvs-result-text")?.textContent }));
  t.check(/250,000/.test(result.n ?? "") && result.words?.includes("NEEDLE-7731"), "line 250,000, with its words", JSON.stringify(result));
  await shot(t, "6-stream-search");
  await frame.evaluate(() => document.querySelector(".tvs-result")?.click());
  const there = await waitFor(t, async () => (await streamRows(frame)).some(([line, words]) => line === NEEDLE_AT && words?.includes("NEEDLE-7731")), 10000);
  t.check(there, "the window taken to that line", JSON.stringify((await streamRows(frame)).slice(0, 2)));
  t.check(await frame.evaluate(() => Boolean(document.querySelector(".tvs-row[data-hit] .tvs-hit"))), "its match marked");
  await t.press("Escape");
  // 搜索 pressed again closes its card (the reader's of 2026-12-13: a second press of the search button closes the bar).
  await pressTool(t, "search");
  t.check(await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".tvs-field"))).catch(() => false), 6000), "搜索 pressed again opens its card");
  await pressTool(t, "search");
  t.check(await waitFor(t, () => frame.evaluate(() => !document.querySelector(".tvs-field")).catch(() => false), 6000), "and pressed once more closes it");

  // The file appended to: without following, a pill says how many came; pressed, the window is at the end.
  const lastLine = LINES + 3;
  await fs.appendFile(file, [LINES + 1, LINES + 2, LINES + 3].map((at) => `2026-12-11 13:00:00 INFO 第 ${at} 条：新来的`).join("\n") + "\n");
  const pill = await waitFor(t, () => frame.evaluate(() => { const node = document.querySelector(".tvs-pill"); return Boolean(node) && !node.hidden && /3/.test(node.textContent); }).catch(() => false), 15000);
  t.check(pill, "three lines came: a pill says so", JSON.stringify(await frame.evaluate(() => document.querySelector(".tvs-pill")?.textContent)));
  await frame.evaluate(() => document.querySelector(".tvs-pill")?.click());
  const atEnd = await waitFor(t, async () => (await streamRows(frame)).some(([line, words]) => line === lastLine && words?.includes("新来的")), 10000);
  t.check(atEnd, "pressed: the window at the new end, its last line drawn", JSON.stringify((await streamRows(frame)).slice(-2)));
  // Following: the next line that comes is shown without anything pressed.
  await fs.appendFile(file, `2026-12-11 13:00:01 INFO 第 ${lastLine + 1} 条：跟着来的\n`);
  const followed = await waitFor(t, async () => (await streamRows(frame)).some(([line, words]) => line === lastLine + 1 && words?.includes("跟着来的")), 15000);
  t.check(followed, "following: the next line shown with nothing pressed", JSON.stringify((await streamRows(frame)).slice(-2)));
  t.check((await bar(t)).tools.find(([id]) => id === "follow")?.[1] === true, "跟随末尾 on in the top bar", JSON.stringify(await bar(t)));
  await shot(t, "7-stream-follow");
  // Scrolling up lets go of it.
  await frame.evaluate(() => { document.querySelector(".tvs-scroll").scrollTop = 1000; });
  t.check(await waitFor(t, async () => (await bar(t)).tools.find(([id]) => id === "follow")?.[1] === false, 5000), "scrolling up lets go of following", JSON.stringify(await bar(t)));

  // Words of this file kept in this browser by a page no longer open (a page of it on the edit tier that left them unwritten, the
  // file since grown past 20 MB): its kept card, read only, 丢掉, 复制全文, 下载成文件 (GPT's cross-check S4-9c: no card on main, the
  // words found by no page). Kept by the workbench (one origin): the page told by the storage event.
  const docSlug = await frame.evaluate(() => JSON.parse(document.getElementById("gallery-data").textContent).slug);
  const keptKey = `gallery-text-kept:${docSlug}:gone0:left`;
  await t.page.evaluate((key, slug) => localStorage.setItem(key, JSON.stringify({ v: 1, slug, page: "gone0", kind: "left", at: Date.now() - 60_000, base: null, after: null, text: "留在浏览器里的字" })), keptKey, docSlug);
  const keptActs = () => frame.evaluate(() => [...document.querySelectorAll(".tv-conflicts [data-tv-act]")].map((node) => node.dataset.tvAct).join(",")).catch(() => "");
  t.check(await waitFor(t, async () => (await keptActs()) === "drop,copy,download", 8000), "words kept in this browser: the kept card, read only (丢掉, 复制全文, 下载成文件)", await keptActs());
  const said = await frame.evaluate(() => document.querySelector(".tv-conflicts")?.textContent ?? "");
  t.check(said.includes("这个浏览器里留着一份没有写进文件的改动") && said.includes("找回不了"), "it says what it is and that it is not put back", said);
  await shot(t, "8-stream-kept", { dark: true });
  // Made again: still there (the page's own read as it opens, not only the event).
  await frame.evaluate(() => window.__galleryEditReload());
  let again = null;
  const keptAgain = await waitFor(t, async () => {
    for (const each of t.page.frames()) {
      if (each === frame || each.isDetached()) continue;
      if ((await each.evaluate(() => document.title === "大日志.log" && document.documentElement.hasAttribute("data-doc-ready") && [...document.querySelectorAll(".tv-conflicts [data-tv-act]")].map((node) => node.dataset.tvAct).join(",") === "drop,copy,download").catch(() => false))) {
        again = each;
        return true;
      }
    }
    return false;
  }, 15000);
  t.check(keptAgain, "made again: the kept card as it opens", keptAgain ? "" : await framesSaid(t));
  // 丢掉: the entry gone, the card with it.
  const page = again ?? frame;
  await page.evaluate(() => document.querySelector('.tv-conflicts [data-tv-act="drop"]')?.click());
  t.check(await waitFor(t, async () => !(await t.page.evaluate((key) => localStorage.getItem(key), keptKey)) && !(await page.evaluate(() => Boolean(document.querySelector(".tv-conflicts"))).catch(() => true)), 6000), "丢掉: the entry and the card gone");
  t.check(t.takeErrors().length === 0, "no page error");
}
