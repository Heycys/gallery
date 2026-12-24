import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A Markdown file Gallery does not read as a document (A6 of the workbench plan; docs/folders.md "A file shown as its text"): past
// 2 MB, not UTF-8, too costly to read. Its page is its raw text, read only, with a line on top saying why and its headings at the
// side (the top bar's 大纲), where it was a page that said Gallery would not show it.
// markdownLargeRaw: a 3 MB file (the text page's own CodeMirror, past 1 MB fetched), a 25 MB one (past 20 MB: the stream's window of
//   lines) and a GBK one, each opened from the sidebar: the line saying why (or, for GBK, the encoding's line), the text, read only,
//   the top bar with no 源码 switch and no way back to a document view, its 查找 (CodeMirror's bar; the stream's 搜索 card), 大纲
//   (the headings by their lines: none inside a fence, a setext one, the most at 2,000 said, a click taking the page to its line),
//   copying what is selected, and an ordinary file beside them still the editor's page. Then the 3 MB file written down to a
//   few lines by someone else: the page made again as the editor's.
// GALLERY_RAW_SHOTS=<folder> takes the pictures, light and dark. GALLERY_RAW_TIMES=1 prints the first screens.

const SHOTS = process.env.GALLERY_RAW_SHOTS ?? "";
async function shots(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(600);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;

// `bytes` of Markdown: sections of a heading (every `every`th section; the others plain), a paragraph, a list and a fenced block
// whose "# heading" is no heading. A setext heading and a front matter first. Returns { text, headings: [[line, level, words]] }.
function markdownOf(bytes, every, { all = false } = {}) {
  const lines = ["---", "title: 很长的笔记", "# 这不是标题，在前置内容里", "---", "", "# 很长的笔记", "", "第一节的小标题", "---", ""];
  const headings = [[6, 1, "很长的笔记"], [8, 2, "第一节的小标题"]];
  let size = Buffer.byteLength(lines.join("\n"));
  let n = 0;
  while (size < bytes) {
    n += 1;
    const section = [];
    if (all || n % every === 0) section.push(`## 第 ${n} 节`);
    else section.push(`第 ${n} 节的开头`);
    section.push("", "这是一段正文，写得很长很长，只为让这个文件够大，好把它当作原文读。".repeat(4), "", "- 列表项一", "- 列表项二", "", "```", "# 代码里的井号，不是标题", "```", "");
    if (all || n % every === 0) headings.push([lines.length + 1, 2, `第 ${n} 节`]);
    lines.push(...section);
    size += Buffer.byteLength(section.join("\n")) + 1;
  }
  const text = `${lines.join("\n")}\n`;
  return { text, headings };
}

// The frame of the page of `id` shown in the report area once `ready` finds something in it.
async function shownFrame(t, waitFor, id, ready, timeout = 40000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    const src = await t.page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending])")?.src.replace("?ahead", "") ?? "");
    if (!src || !src.includes(`/generated/${id}.html`) || src.includes("?view=")) return false;
    const frame = t.page.frames().find((each) => !each.isDetached() && each.url() === src);
    if (!frame) return false;
    const ok = await frame.evaluate((ready) => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(ready)), ready).catch(() => false);
    if (ok) found = frame;
    return ok;
  }, timeout);
  return found;
}
const topbar = (t) => t.page.evaluate(() => ({
  switches: document.querySelectorAll(".topbar button[data-face]").length,
  tools: [...document.querySelectorAll(".topbar .tb-data-tool")].map((node) => node.dataset.tool),
  readonly: Boolean(document.querySelector(".topbar .tb-readonly")),
  label: document.querySelector(".topbar .tb-data")?.getAttribute("aria-label") ?? null,
}));
const openMore = (t) => t.page.evaluate(() => document.querySelector('.topbar .tb-right button[aria-haspopup="menu"]')?.click());
const menuWords = (t) => t.page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent.trim()));
const menuHead = (t) => t.page.evaluate(() => document.querySelector('[role="menu"] .menu-head')?.textContent.trim() ?? null);
const press = (t, tool) => t.page.evaluate((tool) => {
  const button = document.querySelector(`.topbar .tb-data-tool[data-tool="${tool}"]`);
  button?.click();
  return Boolean(button);
}, tool);
// The page's first screen (its own clock) and a scroll down the whole of it in 60 steps (the longest wait for a frame, ms), for the sizes the
// text surface is measured at (GALLERY_RAW_TIMES=1).
const measure = (frame) => frame.evaluate(async () => {
  const longest = [];
  const watch = new PerformanceObserver((list) => longest.push(...list.getEntries().map((entry) => entry.duration)));
  try { watch.observe({ entryTypes: ["longtask"] }); } catch {}
  const total = Math.max(0, document.documentElement.scrollHeight - innerHeight);
  let last = performance.now();
  let worst = 0;
  const began = performance.now();
  for (let step = 1; step <= 60; step++) {
    scrollTo(0, (total * step) / 60);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
  }
  watch.disconnect();
  scrollTo(0, 0);
  return { firstScreen: Number(document.documentElement.dataset.firstScreen), height: Math.round(total), scrollMs: Math.round(performance.now() - began), worstFrame: Math.round(worst), longTasks: longest.filter((each) => each >= 50).length, longest: Math.round(Math.max(0, ...longest)) };
});
const rows = (frame) => frame.evaluate(() => [...document.querySelectorAll("[data-tv-outline] .tv-ol-row")].map((row) => [Number(row.dataset.line), Number(row.dataset.level), row.textContent.trim()]));

export async function markdownLargeRaw(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "原文");
  await fs.mkdir(root, { recursive: true });
  const mid = markdownOf(3_100_000, 25);
  const huge = markdownOf(25_500_000, 1, { all: true });
  const gbkText = "# 旧的笔记\n\n这是用 GBK 编码保存的一份笔记。\n\n## 第二节\n\n里面有字。\n";
  // GB18030 bytes of the text (TextEncoder writes UTF-8 only): the two headings' characters by hand would be long; Node has no encoder, so
  // the file is written through a Buffer of the bytes of a table of the characters used.
  const gbk = Buffer.from(await gbkBytes(gbkText));
  await fs.writeFile(path.join(root, "三兆.md"), mid.text);
  await fs.writeFile(path.join(root, "二十五兆.md"), huge.text);
  await fs.writeFile(path.join(root, "旧.md"), gbk);
  await fs.writeFile(path.join(root, "普通.md"), "# 普通的笔记\n\n第一段。\n");
  // The text surface's upper bound: 19.5 MB is the largest the page shows whole (past 20 MB, the stream); 10 MB measured on the way.
  const top = markdownOf(19_500_000, 25);
  await fs.writeFile(path.join(root, "十九兆.md"), top.text);
  if (process.env.GALLERY_RAW_TIMES) await fs.writeFile(path.join(root, "十兆.md"), markdownOf(10_000_000, 25).text);
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "三兆.md"), { timeout: 30000 });
  const idOf = (name) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id?.split("/").pop() ?? null, docRow(folder, name));
  const click = (name) => t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
  const times = process.env.GALLERY_RAW_TIMES ? [] : null;

  // ---------- 3 MB: the text page's own surface ----------
  await click("三兆.md");
  const midId = await idOf("三兆.md");
  const midFrame = await shownFrame(t, waitFor, midId, ".cm-content");
  t.check(Boolean(midFrame), "the 3 MB file: its raw text page");
  if (!midFrame) return;
  const first = await midFrame.evaluate(() => ({
    note: document.querySelector('[data-tv-fallback="large"]')?.textContent ?? null,
    readonly: document.querySelector(".cm-content")?.getAttribute("aria-readonly"),
    editing: document.documentElement.hasAttribute("data-ge-editing"),
    text: document.querySelector(".cm-content")?.textContent.slice(0, 10) ?? "",
    firstScreen: Number(document.documentElement.dataset.firstScreen),
  }));
  times?.push(`3 MB first screen ${first.firstScreen} ms`);
  t.check(/^这个 Markdown 文件有 3\.\d MB，超过 2 MB，Gallery 在这里编辑它会太慢、太占内存，所以只读显示它的原文。拆成几个小一点的文件就能编辑。$/.test(first.note ?? ""), "its line saying why, with its size", String(first.note));
  t.check(first.readonly === "true" && !first.editing && first.text.startsWith("---"), "its text as it is, read only, no editor", JSON.stringify(first));
  const bar = await topbar(t);
  t.check(bar.switches === 0 && bar.readonly && bar.tools.includes("search") && bar.tools.includes("outline"), "the top bar: 只读, 查找 and 大纲, no 源码 switch", JSON.stringify(bar));
  // Named as every source view is (源码, its toolbar and its 更多's head; 原文 until the visual check of 2026-12-16).
  t.check(bar.label === "源码", "its toolbar named 源码", String(bar.label));
  await openMore(t);
  await t.sleep(300);
  const words = await menuWords(t);
  t.check((await menuHead(t)) === null, "更多 has no heading on the raw fallback", String(await menuHead(t)));
  t.check(words.some((each) => each.startsWith("复制内容")) && words.some((each) => each.startsWith("保存一份副本")) && words.some((each) => each.startsWith("复制路径")) && !words.some((each) => /回到文档视图|退出源码视图|切换为源码视图/.test(each)), "更多: the copies and the path, no way back to a document view", words.join(" | "));
  await shots(t, "raw-3mb-more");
  await t.page.keyboard.press("Escape");
  await shots(t, "raw-3mb");

  // The headings: the page's panel (大纲 pressed), none of a fence's or the front matter's, the setext one among them.
  t.check(await press(t, "outline"), "大纲 pressed");
  t.check(await waitFor(t, async () => (await rows(midFrame)).length === mid.headings.length, 20000), `its headings: ${mid.headings.length}`, String((await rows(midFrame)).length));
  const listed = await rows(midFrame);
  t.check(JSON.stringify(listed.slice(0, 3)) === JSON.stringify(mid.headings.slice(0, 3)) && JSON.stringify(listed.at(-1)) === JSON.stringify(mid.headings.at(-1)), "the first and the last by their lines (the setext one second, no # of a fence)", JSON.stringify([listed.slice(0, 3), listed.at(-1)]));
  await shots(t, "raw-3mb-outline");
  // A click takes the window to the heading's line.
  const target = mid.headings.at(-1);
  await midFrame.evaluate((line) => [...document.querySelectorAll("[data-tv-outline] .tv-ol-row")].find((row) => Number(row.dataset.line) === line)?.dispatchEvent(new MouseEvent("click", { bubbles: true })), target[0]);
  t.check(await waitFor(t, async () => Math.abs((await midFrame.evaluate(() => window.__galleryViewNow().line)) - target[0]) <= 1, 8000), `a click on the last heading: the window at line ${target[0]}`, String(await midFrame.evaluate(() => window.__galleryViewNow().line)));
  // Its find: CodeMirror's own bar, a word that is only in the file's last section.
  await midFrame.evaluate(() => document.querySelector(".cm-content").focus());
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("f");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, () => midFrame.evaluate(() => Boolean(document.querySelector(".cm-search"))), 6000), "Ctrl+F: the find bar");
  // What is selected is copied (Ctrl+C in the editor, read back from the clipboard).
  await t.page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  const wanted = await midFrame.evaluate(() => {
    const view = document.querySelector(".cm-content").cmTile.root.view;
    view.dispatch({ selection: { anchor: 0, head: 40 } });
    view.focus();
    return view.state.doc.sliceString(0, 40);
  });
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("c");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await t.page.evaluate(() => navigator.clipboard.readText().catch(() => ""))) === wanted, 5000), "what is selected is copied (Ctrl+C)", JSON.stringify(await t.page.evaluate(() => navigator.clipboard.readText().catch(() => "")).then((value) => value.slice(0, 50))));
  // Nothing typed reaches the file.
  const before = await fs.stat(path.join(root, "三兆.md"));
  await midFrame.evaluate(() => document.querySelector(".cm-content").focus());
  await t.page.keyboard.type("zz");
  await t.sleep(1200);
  const after = await fs.stat(path.join(root, "三兆.md"));
  t.check(after.size === before.size && after.mtimeMs === before.mtimeMs, "nothing typed reaches the file");

  if (times) times.push(`3 MB ${JSON.stringify(await measure(midFrame))}`);

  // ---------- 19.5 MB: the largest the text surface shows whole ----------
  if (process.env.GALLERY_RAW_TIMES) {
    await click("十兆.md");
    const tenFrame = await shownFrame(t, waitFor, await idOf("十兆.md"), ".cm-content", 90000);
    if (tenFrame) times.push(`10 MB ${JSON.stringify(await measure(tenFrame))}`);
  }
  await click("十九兆.md");
  const topId = await idOf("十九兆.md");
  const topFrame = await shownFrame(t, waitFor, topId, ".cm-content", 120000);
  t.check(Boolean(topFrame), "the 19.5 MB file: still the text surface's own page");
  if (topFrame) {
    const shown = await topFrame.evaluate(() => ({ note: document.querySelector('[data-tv-fallback="large"]')?.textContent.slice(0, 40) ?? null, readonly: document.querySelector(".cm-content")?.getAttribute("aria-readonly"), text: document.querySelector(".cm-content")?.textContent.slice(0, 5) ?? "" }));
    t.check(shown.readonly === "true" && shown.text.startsWith("---") && /^这个 Markdown 文件有 19\.\d MB/.test(shown.note ?? ""), "read only, its line saying why, its text", JSON.stringify(shown));
    if (times) times.push(`19.5 MB ${JSON.stringify(await measure(topFrame))}`);
  }

  // ---------- GBK: viewed as the encoding it is ----------
  await click("旧.md");
  const gbkId = await idOf("旧.md");
  const gbkFrame = await shownFrame(t, waitFor, gbkId, ".cm-content");
  t.check(Boolean(gbkFrame), "the GBK file: its raw text page");
  if (gbkFrame) {
    const shown = await gbkFrame.evaluate(() => ({ text: document.querySelector(".cm-content")?.textContent ?? "", note: document.querySelector(".tv-note")?.textContent ?? "", fallback: document.querySelector("[data-tv-fallback]")?.dataset.tvFallback ?? null }));
    t.check(shown.text.includes("旧的笔记") && shown.text.includes("第二节"), "read as the encoding it is, not as garbled UTF-8", shown.text.slice(0, 60));
    t.check(/不是 UTF-8|GB|编码/.test(shown.note), "the encoding's line over it", shown.note);
    t.check(shown.fallback === null, "no second line of the reason's (the encoding's line says it)", String(shown.fallback));
    t.check(await press(t, "outline"), "大纲 pressed");
    t.check(await waitFor(t, async () => (await rows(gbkFrame)).length === 2, 12000), "its two headings", JSON.stringify(await rows(gbkFrame)));
    t.check(JSON.stringify((await rows(gbkFrame)).map((row) => row[2])) === JSON.stringify(["旧的笔记", "第二节"]), "read in the encoding", JSON.stringify(await rows(gbkFrame)));
    await shots(t, "raw-gbk");
  }

  // ---------- 25 MB: the stream's window ----------
  const hugeId = await idOf("二十五兆.md");
  // The outline and the line index are read independently. Hold the window updates so a
  // reader can pick a heading before its line has been indexed, even on a fast machine.
  const client = await t.page.createCDPSession();
  const held = [];
  client.on("Fetch.requestPaused", (event) => held.push(event.requestId));
  await client.send("Fetch.enable", { patterns: [{ urlPattern: "*/folder/text-window*", requestStage: "Response" }] });
  const resume = async () => {
    for (const requestId of held) await client.send("Fetch.continueRequest", { requestId }).catch(() => {});
    await client.send("Fetch.disable");
    await client.detach();
  };
  await click("二十五兆.md");
  const hugeFrame = await shownFrame(t, waitFor, hugeId, ".tvs-scroll", 90000);
  if (!hugeFrame) await resume();
  t.check(Boolean(hugeFrame), "the 25 MB file: the stream's page");
  if (hugeFrame) {
    const first25 = await hugeFrame.evaluate(() => ({ note: document.querySelector('[data-tv-fallback="large"]')?.textContent ?? null, firstScreen: Number(document.documentElement.dataset.firstScreen), text: document.querySelector(".tvs-scroll")?.textContent.slice(0, 20) ?? "" }));
    times?.push(`25 MB first screen ${first25.firstScreen} ms`);
    t.check(/^这个 Markdown 文件有 2\d\.\d MB/.test(first25.note ?? ""), "its line saying why", String(first25.note));
    const bar25 = await topbar(t);
    t.check(bar25.switches === 0 && bar25.readonly && bar25.tools.includes("search") && bar25.tools.includes("outline") && bar25.tools.includes("follow"), "the top bar: 只读, 搜索, 跟随末尾, 大纲, no 源码 switch", JSON.stringify(bar25));
    t.check(await press(t, "outline"), "大纲 pressed");
    t.check(await waitFor(t, async () => (await rows(hugeFrame)).length === 2000, 60000), "its headings: the most, 2,000", String((await rows(hugeFrame)).length));
    t.check(await hugeFrame.evaluate(() => document.querySelector("[data-tv-outline] .tv-ol-more")?.textContent.includes("2000") ?? false), "said that more were left out", await hugeFrame.evaluate(() => document.querySelector("[data-tv-outline] .tv-ol-more")?.textContent ?? ""));
    const row = (await rows(hugeFrame))[1500];
    try {
      t.check(await waitFor(t, () => held.length > 0, 6000), "the reader can navigate while the index response is pending");
      await hugeFrame.click(`[data-tv-outline] .tv-ol-row[data-line="${row[0]}"]`);
    } finally {
      await resume();
    }
    t.check(await waitFor(t, async () => Math.abs((await hugeFrame.evaluate(() => window.__galleryViewNow().row)) + 1 - row[0]) <= 2, 8000), `a click on heading 1,500: the window at line ${row[0]}`, String(await hugeFrame.evaluate(() => window.__galleryViewNow().row)));
    t.check(await waitFor(t, () => hugeFrame.evaluate(([line, , heading]) => {
      const shown = document.querySelector(`.tvs-row[data-line="${line}"] .tvs-text`);
      return shown?.textContent.includes(heading) && shown.getBoundingClientRect().top >= 0 && shown.getBoundingClientRect().bottom <= innerHeight;
    }, row), 8000), "the heading's own words on screen once the index arrives");
    await shots(t, "raw-25mb");
    // Its search (the stream's card): a word of the last section.
    t.check(await press(t, "search"), "搜索 pressed");
    t.check(await waitFor(t, () => hugeFrame.evaluate(() => Boolean(document.querySelector(".tvs-field"))), 6000), "the search card");
    await hugeFrame.evaluate(() => document.querySelector(".tvs-field").focus());
    await t.page.keyboard.type("第 40000 节");
    t.check(await waitFor(t, () => hugeFrame.evaluate(() => document.querySelectorAll(".tvs-result").length > 0), 20000), "a word searched: its lines listed");
  }

  // ---------- an ordinary file: still the editor's page ----------
  await click("普通.md");
  const okId = await idOf("普通.md");
  const okFrame = await shownFrame(t, waitFor, okId, "html[data-ge-editing]", 30000);
  t.check(Boolean(okFrame), "an ordinary file: the editor's page");
  if (okFrame) {
    const none = await okFrame.evaluate(() => ({ note: document.querySelector("[data-tv-fallback]") !== null, outline: document.querySelector("[data-tv-outline]") !== null }));
    t.check(!none.note && !none.outline, "no line of the reason's, no outline", JSON.stringify(none));
  }

  // ---------- the file written down to a few lines: the editor's page ----------
  await click("三兆.md");
  const again = await shownFrame(t, waitFor, midId, ".cm-content", 30000);
  t.check(Boolean(again), "the 3 MB file shown again");
  await fs.writeFile(path.join(root, "三兆.md"), "# 短了\n\n只剩一段。\n");
  t.check(await waitFor(t, async () => {
    const frame = await shownFrame(t, waitFor, midId, "html[data-ge-editing]", 1500).catch(() => null);
    return Boolean(frame);
  }, 40000), "written down to a few lines by someone else: the page made again as the editor's");
  if (times?.length) console.log(`  [markdownLargeRaw] ${times.join("\n  [markdownLargeRaw] ")}`);
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

// The bytes of `text` in GB18030, as the browser's TextDecoder reads them: the characters of the sample only, from a small table
// (Node has no encoder for it, and a file of the encoding's bytes is the point of the scenario).
export async function gbkBytes(text) {
  const table = { 旧: [0xbe, 0xc9], 的: [0xb5, 0xc4], 笔: [0xb1, 0xca], 记: [0xbc, 0xc7], 这: [0xd5, 0xe2], 是: [0xca, 0xc7], 用: [0xd3, 0xc3], 编: [0xb1, 0xe0], 码: [0xc2, 0xeb], 保: [0xb1, 0xa3], 存: [0xb4, 0xe6], 一: [0xd2, 0xbb], 份: [0xb7, 0xdd], 第: [0xb5, 0xda], 二: [0xb6, 0xfe], 节: [0xbd, 0xda], 里: [0xc0, 0xef], 面: [0xc3, 0xe6], 有: [0xd3, 0xd0], 字: [0xd7, 0xd6], "。": [0xa1, 0xa3] };
  const out = [];
  for (const char of text) {
    if (char.charCodeAt(0) < 0x80) out.push(char.charCodeAt(0));
    else if (table[char]) out.push(...table[char]);
    else throw new Error(`no GBK bytes for ${char}`);
  }
  return out;
}
