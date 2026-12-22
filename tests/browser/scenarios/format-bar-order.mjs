import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The format bar's buttons over selected words, in their default places and in the reader's own (docs/editor.md "Inline
// formatting", "The format bar's order"; the user's 2026-12-16, the defaults swapped back by his 2026-12-18).
// formatBarDefaults, formatBarDrag, formatBarShape, formatBarShots: below, each before its function.

const SHOTS = process.env.GALLERY_FORMAT_BAR_SHOTS ?? "";

const GALLERY = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="gallery:format" content="1">
<title>格式条</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">格式条试验</h1></header>
  <p>第一段的话，选中这几个字看格式条。</p>
  <p>第二段的话，后面还有字。</p>
  <p>第三段的话。</p>
  <p>第四段有<strong>加粗的字</strong>。</p>
</main>
</body>
</html>
`;
const MARKDOWN = "# 格式条试验\n\n第一段的话，选中这几个字看格式条。\n\n第二段的话，后面还有字。\n\n第三段的话。\n\n第四段有**加粗的字**。\n";

/** A folder of its own (`dir`) holding `name` (`text`), registered, the page of that file opened on its own (its editor started); `fresh`: the reader's order the default first. */
export async function openFile(t, { openHome, workbenchPost }, dir, name, text, { fresh = true } = {}) {
  const root = path.join(t.root, dir);
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, name), text);
  const folder = { root, id: null };
  await openHome(t);
  // The reader's order as it ships: what a scenario before left kept goes.
  if (fresh) await t.page.evaluate(() => {
    const kept = JSON.parse(localStorage.getItem("gallery:preferences") ?? "{}");
    delete kept.formatBarOrder;
    delete kept.formatBarOrderMarkdown;
    localStorage.setItem("gallery:preferences", JSON.stringify(kept));
  });
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${dir}: the folder registered`);
  const doc = await t.page.evaluate(async (id, name) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === name)?.id ?? null, folder.id, name);
  const address = `${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`;
  await t.page.goto(address, { waitUntil: "load" });
  await t.ready();
  return { address, file: path.join(root, name), read: () => fs.readFile(path.join(root, name), "utf8") };
}

/** The words `part` of the block holding `text` selected, the format bar waited for. */
export async function selectWords(t, text, part) {
  const ok = await t.page.evaluate((text, part) => {
    const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes(text));
    if (!host) return false;
    host.scrollIntoView({ block: "center" });
    host.focus();
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const at = node.data.indexOf(part);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + part.length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return true;
    }
    return false;
  }, text, part);
  if (!ok) throw new Error(`cannot select ${part}`);
  await t.page.waitForSelector(".ge-format:not(.ge-cell-bar):not([hidden])", { timeout: 5000 });
  await t.sleep(250);
}

/** The middle of what `selector` finds in the page, or null. */
export const middleOf = (t, selector) => t.page.evaluate((selector) => {
  const node = [...document.querySelectorAll(selector)].find((each) => each.getClientRects().length > 0);
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}, selector);

/** A picture of the bar and what it has open, with the selected words, in either theme: `<name>-light.png`, `<name>-dark.png`. */
export async function shootBar(t, folder, name, { pad = 28 } = {}) {
  if (!folder) return [];
  await fs.mkdir(folder, { recursive: true });
  const taken = [];
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(350);
    const clip = await t.page.evaluate((pad) => {
      const rects = [...document.querySelectorAll(".ge-format:not(.ge-cell-bar):not([hidden]) :is(.ge-format-box, .ge-more, .ge-colors, .ge-format-sub, .ge-format-ghost)")]
        .filter((node) => !node.hidden && node.getClientRects().length > 0).map((node) => node.getBoundingClientRect());
      const selection = getSelection();
      if (selection.rangeCount) rects.push(selection.getRangeAt(0).getBoundingClientRect());
      const tip = document.querySelector(".ge-tooltip:not([hidden])");
      if (tip && tip.getClientRects().length > 0) rects.push(tip.getBoundingClientRect());
      const live = rects.filter((rect) => rect.width > 0 && rect.height > 0);
      if (live.length === 0) return null;
      const left = Math.max(0, Math.min(...live.map((rect) => rect.left)) - pad);
      const top = Math.max(0, Math.min(...live.map((rect) => rect.top)) - pad);
      const right = Math.min(innerWidth, Math.max(...live.map((rect) => rect.right)) + pad);
      const bottom = Math.min(innerHeight, Math.max(...live.map((rect) => rect.bottom)) + pad);
      return { x: left, y: top, width: right - left, height: bottom - top };
    }, pad);
    const file = path.join(folder, `${name}-${scheme}.png`);
    await t.page.screenshot({ path: file, ...(clip ? { clip } : {}) });
    taken.push(file);
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
  return taken;
}

/** Two pictures side by side, each with its caption, as one: `<name>.png`. */
export async function sideBySide(t, folder, name, [left, right], [leftCaption, rightCaption], scheme) {
  if (!folder) return;
  const [a, b] = await Promise.all([left, right].map((file) => fs.readFile(file, "base64")));
  const tab = await t.page.browser().newPage();
  try {
    await tab.setViewport({ width: 1200, height: 700, deviceScaleFactor: 1 });
    await tab.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await tab.setContent(`<!DOCTYPE html><html><head><style>
      :root { color-scheme: light dark; } body { margin: 0; padding: 16px; display: flex; gap: 24px; align-items: flex-start; font: 13px system-ui, "Microsoft YaHei", sans-serif; background: light-dark(#fff, #191919); color: light-dark(#37352f, #d4d4d4); }
      figure { margin: 0; } figcaption { margin-bottom: 8px; } img { display: block; width: auto; height: auto; zoom: .5; outline: 1px solid light-dark(#e9e9e7, #333); }
    </style></head><body><figure><figcaption>${leftCaption}</figcaption><img src="data:image/png;base64,${a}"></figure><figure><figcaption>${rightCaption}</figcaption><img src="data:image/png;base64,${b}"></figure></body></html>`);
    await tab.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
    const size = await tab.evaluate(() => ({ width: Math.ceil(document.body.scrollWidth), height: Math.ceil(document.body.scrollHeight) }));
    await tab.setViewport({ width: Math.max(400, size.width), height: Math.max(200, size.height), deviceScaleFactor: 2 });
    await tab.screenshot({ path: path.join(folder, `${name}-${scheme}.png`), fullPage: true });
  } finally {
    await tab.close().catch(() => {});
  }
}

// ---------- what the bar shows, where ----------

const BAR = ".ge-format:not(.ge-cell-bar):not([hidden])";
const MD_PREF = "formatBarOrderMarkdown";
const GALLERY_PREF = "formatBarOrder";

/** The bar as it shows: its two rows' buttons, 更多's rows (open or not), the type row last, no 批注 row of its own. */
export const barNow = (t) => t.page.evaluate((BAR) => {
  const bar = document.querySelector(BAR);
  if (!bar) return null;
  const rows = [...bar.querySelectorAll(".ge-format-row")].map((row) => [...row.children].filter((node) => node.getClientRects().length > 0).map((node) => node.dataset.tool));
  const more = [...bar.querySelectorAll(".ge-more > .ge-more-item")].filter((row) => !row.hidden).map((row) => row.dataset.tool);
  const moreTile = bar.querySelector('.ge-format-row > .ge-tool[data-tool="more"]').getBoundingClientRect();
  const box = bar.querySelector(".ge-format-box");
  return { rows, more, open: !bar.querySelector(".ge-more").hidden, last: box.lastElementChild?.className ?? "", notes: bar.querySelectorAll(".ge-format-note").length, morePlace: { x: Math.round(moreTile.left - box.getBoundingClientRect().left), y: Math.round(moreTile.top - box.getBoundingClientRect().top) }, width: Math.round(box.getBoundingClientRect().width) };
}, BAR);
const ids = (now) => `${now.rows[0].join()} / ${now.rows[1].join()} | ${now.more.join()}`;

// Where place `place` of the bar is (0–7, 更多 the last of the last row), as its rows stand (one, or two); where row `at` of 更多's list is.
const placeAt = (t, place) => t.page.evaluate((BAR, place) => {
  const rows = [...document.querySelectorAll(`${BAR} .ge-format-row`)].filter((row) => !row.hidden).map((row) => row.getBoundingClientRect());
  const row = rows[Math.min(rows.length - 1, place >> 2)];
  return { x: row.left + (place % 4) * 36 + 16, y: row.top + 14 };
}, BAR, place);
const listRowAt = (t, at) => t.page.evaluate((BAR, at) => {
  const list = document.querySelector(`${BAR} .ge-more`);
  const rect = list.getBoundingClientRect();
  return { x: rect.left + 48, y: rect.top + (parseFloat(getComputedStyle(list).paddingTop) || 0) + at * 28 + 14 };
}, BAR, at);
const tileOf = (t, id) => middleOf(t, `${BAR} .ge-format-row > .ge-tool[data-tool="${id}"]`);
const rowOf = (t, id) => t.page.evaluate((BAR, id) => {
  const row = document.querySelector(`${BAR} .ge-more:not([hidden]) > .ge-more-item[data-tool="${id}"]`);
  if (!row) return null;
  const rect = row.getBoundingClientRect();
  return { x: rect.left + 17, y: rect.top + rect.height / 2 };
}, BAR, id);

/** A button pressed at `from`, moved through `path` (points, or functions giving one as it then stands; a number waits that long), and let go (`drop` false: left held). */
export async function dragAlong(t, from, path, { drop = true } = {}) {
  const { mouse } = t.page;
  await mouse.move(from.x, from.y, { steps: 2 });
  await t.sleep(80);
  await mouse.down();
  let at = from;
  for (const step of path) {
    if (typeof step === "number") { await t.sleep(step); continue; }
    const point = typeof step === "function" ? await step() : step;
    await mouse.move(point.x, point.y, { steps: 10 });
    at = point;
    await t.sleep(60);
  }
  if (!drop) return at;
  await t.sleep(250);
  await mouse.up();
  await t.sleep(450);
  return at;
}
const kept = (t, key) => t.page.evaluate((key) => JSON.parse(localStorage.getItem("gallery:preferences") ?? "{}")[key] ?? null, key);

// formatBarDefaults: a Gallery document's bar brush, color, bold, underline / clear, 代码, 公式, 更多; its 更多 复制为富文本, 链接, 批注,
// 删除线, 斜体, 脚注, 详情卡片 (each with its key); a Markdown page's brush, bold, italic, strike / clear, 代码, 公式, 更多 and 更多 链接,
// 批注 (the user's 2026-12-18: 链接 and 代码, 批注 and 公式 swapped back); neither with a 批注 row under the type row (the type row
// the card's last). Below 更多's rows a line and, last, the gray words 拖拽可自定义位置 (his 2026-12-18): not a row, nothing to
// press, never cut. 更多 the bar's last place, and the bar as wide, either kind. Ctrl+Shift+C over selected words copies them as 复制为富文本 does (on either page), the key the page's; with
// nothing selected the page leaves it to the browser (not prevented: Chrome's 检查元素).
export async function formatBarDefaults(t, context) {
  await t.page.setViewport({ width: 1280, height: 860 });
  await t.page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  const copied = () => t.page.evaluate(async () => {
    const out = { html: "", text: "" };
    for (const item of await navigator.clipboard.read({ unsanitized: ["text/html"] })) {
      if (item.types.includes("text/html")) out.html = await (await item.getType("text/html")).text();
      if (item.types.includes("text/plain")) out.text = await (await item.getType("text/plain")).text();
    }
    return out;
  });
  const mark = () => t.page.evaluate(() => navigator.clipboard.writeText("（原来的字）"));
  const keyed = async (kind) => {
    await selectWords(t, "第一段的话", "选中这几个字");
    await mark();
    await t.combo(["Control", "Shift"], "KeyC");
    const done = await context.waitFor(t, async () => (await copied()).text !== "（原来的字）", 15000);
    const words = await copied();
    t.check(done && words.text === "选中这几个字" && words.html.includes("选中这几个字") && !words.html.includes("第二段"), `${kind}: Ctrl+Shift+C copies the selected words, as rich text`, JSON.stringify(words));
    // A caret, nothing selected: the key the browser's.
    await t.page.evaluate(() => {
      window.__keyPrevented = null;
      addEventListener("keydown", (event) => { if (event.key.toLowerCase() === "c" && event.shiftKey && event.ctrlKey) window.__keyPrevented = event.defaultPrevented; });
      const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes("第二段"));
      host.focus();
      getSelection().collapse(host.firstChild ?? host, 1);
    });
    await t.sleep(200);
    await mark();
    await t.combo(["Control", "Shift"], "KeyC");
    await t.sleep(500);
    t.check((await t.page.evaluate(() => window.__keyPrevented)) === false && (await copied()).text === "（原来的字）", `${kind}: a caret alone, Ctrl+Shift+C left to the browser`, JSON.stringify({ prevented: await t.page.evaluate(() => window.__keyPrevented), copied: await copied() }));
  };

  await openFile(t, context, "defaults-gallery", "格式条.html", GALLERY);
  await selectWords(t, "第一段的话", "选中这几个字");
  const gallery = await barNow(t);
  t.check(ids(gallery) === "brush,color,bold,underline / clear,code,formula,more | rich,link,annotate,strike,italic,mdFootnote,dialog", "a Gallery document's bar and 更多, the user's order", ids(gallery));
  t.check(gallery.notes === 0 && gallery.last.includes("ge-format-turn"), "no 批注 row: the type row the card's last", JSON.stringify(gallery));
  await openMoreList(t);
  const keys = await t.page.evaluate((BAR) => [...document.querySelectorAll(`${BAR} .ge-more > .ge-more-item`)].filter((row) => !row.hidden).map((row) => `${row.querySelector("span").textContent}:${row.querySelector("small")?.textContent ?? ""}`).join(), BAR);
  t.check(keys === "复制为富文本:Ctrl+⇧+C,链接:Ctrl+K,批注:Ctrl+Alt+M,删除线:Ctrl+⇧+X,斜体:Ctrl+I,脚注:Ctrl+Alt+F,详情卡片:", "更多's rows with their keys", keys);
  await hintChecks(t, "a Gallery document");
  await t.press("Escape");
  await keyed("a Gallery document");

  await openFile(t, context, "defaults-markdown", "格式条.md", MARKDOWN);
  await selectWords(t, "第一段的话", "选中这几个字");
  const markdown = await barNow(t);
  t.check(ids(markdown) === "brush,bold,italic,strike / clear,code,formula,more | link,annotate,color,underline", "a Markdown page's bar and 更多", ids(markdown));
  t.check(markdown.notes === 0 && markdown.last.includes("ge-format-turn"), "no 批注 row under the type row", JSON.stringify(markdown));
  t.check(markdown.morePlace.x === gallery.morePlace.x && markdown.morePlace.y === gallery.morePlace.y && markdown.width === gallery.width, "更多 in the same place on both, the bars as wide", JSON.stringify({ gallery: [gallery.morePlace, gallery.width], markdown: [markdown.morePlace, markdown.width] }));
  await openMoreList(t);
  await hintChecks(t, "a Markdown page");
  await t.press("Escape");
  await keyed("a Markdown page");

  // A short split pane may have room only above or below the bar. Keep both ends reachable.
  const viewport = t.page.viewport();
  try {
    for (const width of [720, 320]) {
      await openFile(t, context, `short-${width}`, "格式条.html", GALLERY);
      await t.page.setViewport({ width, height: 220 });
      await selectWords(t, "第一段的话", "选中这几个字");
      await openMoreList(t);
      const look = await t.page.evaluate((BAR) => {
        const bar = document.querySelector(BAR);
        const list = bar.querySelector(".ge-more");
        const card = list.getBoundingClientRect();
        const first = list.querySelector(".ge-more-item:not([hidden])").getBoundingClientRect();
        const crisp = getComputedStyle(bar).transform === "none";
        list.scrollTop = list.scrollHeight;
        const last = list.querySelector(".ge-more-hint").getBoundingClientRect();
        return { crisp, top: card.top, bottom: card.bottom, first: first.top, last: last.bottom, height: innerHeight };
      }, BAR);
      t.check(look.crisp && look.top >= 7 && look.bottom <= look.height - 7 && look.first >= look.top && look.last <= look.bottom + 1,
        `更多 at ${width} × 220: untransformed bar, first row and hint within reach`, JSON.stringify(look));
    }
  } finally {
    await t.page.setViewport(viewport);
  }
}

async function openMoreList(t) {
  const open = await t.page.evaluate((BAR) => !document.querySelector(`${BAR} .ge-more`).hidden, BAR);
  if (open) return;
  const at = await tileOf(t, "more");
  await t.page.mouse.move(at.x, at.y, { steps: 3 });
  await t.page.mouse.click(at.x, at.y);
  await t.page.waitForSelector(`${BAR} .ge-more:not([hidden])`, { visible: true, timeout: 5000 });
  await t.sleep(250);
}

// 更多's list open: its last line the gray words 拖拽可自定义位置 below a line (the user's 2026-12-18), as gray and as small as
// the rows' keys, whole (not cut, on one line, inside the card), no row of the menu (no role, no tool); a press on it does
// nothing: the list stays open, the words selected stay selected.
async function hintChecks(t, kind) {
  const look = () => t.page.evaluate((BAR) => {
    const list = document.querySelector(`${BAR} .ge-more:not([hidden])`);
    const hint = list?.lastElementChild;
    if (!hint) return null;
    const style = getComputedStyle(hint);
    const key = list.querySelector(".ge-more-item small");
    const [box, card] = [hint.getBoundingClientRect(), list.getBoundingClientRect()];
    const words = document.createRange();
    words.selectNodeContents(hint.querySelector("span"));
    const lines = new Set([...words.getClientRects()].map((rect) => Math.round(rect.top))).size; // one: never wrapped
    return {
      cls: hint.className, text: hint.textContent, line: hint.previousElementSibling?.classList.contains("ge-format-sep") ?? false,
      role: hint.getAttribute("role"), tool: hint.dataset.tool ?? null, color: style.color, keyColor: key ? getComputedStyle(key).color : null,
      size: style.fontSize, whole: hint.scrollWidth <= hint.clientWidth && lines === 1 && box.left >= card.left && box.right <= card.right && box.bottom <= card.bottom,
      cursor: style.cursor, selected: getSelection().toString(),
    };
  }, BAR);
  const seen = await look();
  t.check(seen?.cls === "ge-more-hint" && seen.text === "拖拽可自定义位置" && seen.line && seen.role === null && seen.tool === null, `${kind}: 更多 ends with 拖拽可自定义位置 below a line, no row of it`, JSON.stringify(seen));
  t.check(seen?.color === seen?.keyColor && seen.size === "12px" && seen.whole && seen.cursor === "default", `${kind}: in the keys' gray, 12px, whole`, JSON.stringify(seen));
  const at = await middleOf(t, `${BAR} .ge-more:not([hidden]) > .ge-more-hint`);
  await t.page.mouse.move(at.x, at.y, { steps: 3 });
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(300);
  const after = await look();
  t.check(after && after.selected === seen.selected && after.selected.length > 0, `${kind}: a press on it does nothing, the list open, the words selected`, JSON.stringify({ seen, after }));
}

// formatBarDrag: a button pressed and moved past a few pixels is dragged (a press not moved, or moved two pixels, is a click:
// bold applied); while it is, its place shows empty and the others give way (their slide over); let go, they keep where it was
// put, the click after it swallowed (nothing formatted). On the bar: bold to the first place. Into 更多: 代码 rested on 更多
// opens its list in a moment, put in as its second row, the bar one short (its place before 更多 empty, 更多 where it was).
// Out of 更多: 链接 onto the bar, then 斜体 onto a full bar pushing its last button (公式) first into 更多. Esc gives a drag up.
// The order kept: the page opened again, another Gallery document, the same; a Markdown page has its own. 恢复默认顺序 at 更多's
// end once it is not the default puts it back (kept as the default, the row gone).
export async function formatBarDrag(t, context) {
  await t.page.setViewport({ width: 1280, height: 860 });
  const gallery = await openFile(t, context, "drag-gallery", "格式条.html", GALLERY);
  await fs.writeFile(path.join(path.dirname(gallery.file), "另一篇.html"), GALLERY.replace("格式条试验", "另一篇").replace("<title>格式条</title>", "<title>另一篇</title>"));
  await selectWords(t, "第一段的话", "选中这几个字");
  const start = await barNow(t);

  // A press moved two pixels: a click.
  const bold = await tileOf(t, "bold");
  await t.page.mouse.move(bold.x, bold.y, { steps: 2 });
  await t.page.mouse.down();
  await t.page.mouse.move(bold.x + 2, bold.y + 1);
  await t.page.mouse.up();
  await t.sleep(300);
  t.check(await t.page.evaluate(() => Boolean([...document.querySelectorAll("main strong")].find((node) => node.textContent === "选中这几个字"))) && ids(await barNow(t)) === ids(start), "a press moved two pixels is a click: bold, nothing moved");
  await t.combo("Control", "z");
  await t.settle();
  const original = await gallery.read();
  await selectWords(t, "第一段的话", "选中这几个字");

  // Bold to the first place: mid-drag its place empty, brush given way; let go, kept, nothing formatted.
  const brushBefore = await tileOf(t, "brush");
  await dragAlong(t, await tileOf(t, "bold"), [await placeAt(t, 0), 300], { drop: false });
  const mid = await t.page.evaluate((BAR) => {
    const placed = document.querySelector(`${BAR} [data-ge-place]`);
    const brush = document.querySelector(`${BAR} .ge-tool[data-tool="brush"]`).getBoundingClientRect();
    return { place: placed?.dataset.tool ?? null, ghost: Boolean(document.querySelector(`${BAR} .ge-format-ghost`)), dragging: document.documentElement.hasAttribute("data-ge-bar-drag"), brush: Math.round(brush.left + brush.width / 2) };
  }, BAR);
  t.check(mid.place === "bold" && mid.ghost && mid.dragging && mid.brush > brushBefore.x + 30, "dragged: its place empty where it would go, brush given way, a ghost under the pointer", JSON.stringify({ mid, brushBefore }));
  await t.page.mouse.up();
  await t.sleep(500);
  const first = await barNow(t);
  t.check(first.rows[0].join() === "bold,brush,color,underline" && first.rows[1].join() === "clear,code,formula,more", "let go: bold first, the others after it", ids(first));
  t.check(!(await t.page.evaluate(() => [...document.querySelectorAll("main strong")].some((node) => node.textContent.includes("选中")) || document.querySelector(".ge-format-ghost") || document.documentElement.hasAttribute("data-ge-bar-drag"))), "the click after it swallowed: nothing bold, no ghost");
  t.check((await kept(t, GALLERY_PREF)) === "bold,brush,color,underline,clear,code,formula|rich,link,annotate,strike,italic,mdFootnote,dialog", "kept as the reader's order", String(await kept(t, GALLERY_PREF)));

  // 代码 into 更多: rested on 更多, its list opens; put in as its second row.
  await dragAlong(t, await tileOf(t, "code"), [await placeAt(t, 7), 400], { drop: false });
  const sprung = await barNow(t);
  t.check(sprung.open, "rested on 更多 while dragged: its list opens", JSON.stringify(sprung));
  await t.page.mouse.move(...Object.values(await listRowAt(t, 1)), { steps: 8 });
  await t.sleep(300);
  await t.page.mouse.up();
  await t.sleep(500);
  const into = await barNow(t);
  t.check(into.rows[1].join() === "clear,formula,more" && into.more.slice(0, 3).join() === "rich,code,link" && into.morePlace.x === start.morePlace.x && into.morePlace.y === start.morePlace.y, "代码 in 更多 as its second row, the bar one short, 更多 where it was", JSON.stringify(into));

  // 链接 out of 更多 onto the bar's third place (room for it).
  await openMoreList(t);
  await dragAlong(t, await rowOf(t, "link"), [await placeAt(t, 2), 300]);
  const out = await barNow(t);
  t.check(out.rows[0].join() === "bold,brush,link,color" && out.rows[1].join() === "underline,clear,formula,more" && !out.more.includes("link"), "链接 out of 更多 onto the bar", ids(out));
  // 斜体 onto the first place of a full bar: the last button (公式) pushed first into 更多.
  await openMoreList(t);
  await dragAlong(t, await rowOf(t, "italic"), [await placeAt(t, 0), 300]);
  const pushed = await barNow(t);
  t.check(pushed.rows[0].join() === "italic,bold,brush,link" && pushed.rows[1].join() === "color,underline,clear,more" && pushed.more[0] === "formula", "斜体 onto a full bar: 公式 pushed first into 更多", ids(pushed));
  t.check(pushed.more.every(Boolean), "no extra row for reset", ids(pushed));

  // Esc gives a drag up: nothing moved.
  await t.press("Escape");
  await selectWords(t, "第一段的话", "选中这几个字");
  const before = ids(await barNow(t));
  await dragAlong(t, await tileOf(t, "bold"), [await placeAt(t, 5), 200], { drop: false });
  await t.page.keyboard.press("Escape");
  await t.sleep(400);
  await t.page.mouse.up();
  await t.sleep(400);
  const given = await barNow(t);
  t.check(given && ids(given) === before && !(await t.page.evaluate(() => document.documentElement.hasAttribute("data-ge-bar-drag") || Boolean(document.querySelector(".ge-format-ghost")))), "Esc: the drag given up, nothing moved, the bar still there", JSON.stringify({ given, before }));
  t.check((await gallery.read()) === original, "the file as it was (a drag writes nothing)");

  // Opened again; another Gallery document: the same order. A Markdown page: its own.
  await t.page.reload({ waitUntil: "load" });
  await t.ready();
  await selectWords(t, "第一段的话", "选中这几个字");
  t.check((await barNow(t)).rows.join("/") === pushed.rows.join("/"), "the page opened again: the order kept", ids(await barNow(t)));
  const other = await t.page.evaluate(async (address) => {
    const [, id] = /\/~([^/]+)\//.exec(location.pathname);
    const tree = await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json();
    return tree.documents.find((each) => each.path === "另一篇.html")?.id ?? null;
  });
  await t.page.goto(gallery.address.replace(/[^/]+\.html$/, `${other}.html`), { waitUntil: "load" });
  await t.ready();
  await selectWords(t, "第一段的话", "选中这几个字");
  t.check((await barNow(t)).rows.join("/") === pushed.rows.join("/"), "another Gallery document: the same order", ids(await barNow(t)));
  await openFile(t, context, "drag-markdown", "格式条.md", MARKDOWN, { fresh: false });
  await selectWords(t, "第一段的话", "选中这几个字");
  t.check(ids(await barNow(t)) === "brush,bold,italic,strike / clear,code,formula,more | link,annotate,color,underline", "a Markdown page: its own order, the default", ids(await barNow(t)));
  // A Markdown page's own drag: 删除线 into 更多; the Gallery order untouched.
  await dragAlong(t, await tileOf(t, "strike"), [await placeAt(t, 7), 400, () => listRowAt(t, 2), 200]);
  t.check(ids(await barNow(t)).startsWith("brush,bold,italic,clear / code,formula,more | link,annotate,strike") && (await kept(t, MD_PREF)) === "brush,bold,italic,clear,code,formula|highlight,link,annotate,strike,color,underline", "a Markdown page's drag: kept as its own (高亮, a vault's alone, kept in its place: S5; 文字颜色 and 下划线 at 更多's end since 052-md-marks)", JSON.stringify({ now: ids(await barNow(t)), kept: await kept(t, MD_PREF) }));
  t.check((await kept(t, GALLERY_PREF)) === "italic,bold,brush,link,color,underline,clear|formula,rich,code,annotate,strike,mdFootnote,dialog", "the Gallery order untouched", String(await kept(t, GALLERY_PREF)));

  // 恢复默认顺序: the default again, kept as such, its footer icon gone.
  await openMoreList(t);
  const resetAt = await t.page.evaluate((bar) => {
    const icon = document.querySelector(bar + " .ge-more-hint > button:not([hidden])");
    if (!icon) return null;
    const r = icon.getBoundingClientRect();
    const row = icon.parentElement.getBoundingClientRect();
    return { end: row.right - r.right, name: icon.getAttribute("aria-label"), text: icon.textContent, size: r.width, svg: Boolean(icon.querySelector("svg")) };
  }, BAR);
  t.check(resetAt?.end <= 5 && resetAt.name === "恢复默认顺序" && resetAt.svg && !resetAt.text && resetAt.size >= 22, "reset is an accessible icon at the right of the hint", JSON.stringify(resetAt));
  await t.page.click(BAR + " .ge-more-reset");
  await t.sleep(400);
  t.check(ids(await barNow(t)) === "brush,bold,italic,strike / clear,code,formula,more | link,annotate,color,underline" && (await kept(t, MD_PREF)) === "" && !(await t.status()).includes("恢复默认顺序") && !await t.page.$(BAR + " .ge-more-reset:not([hidden])"), "恢复默认顺序: the default kept without a banner", JSON.stringify({ now: ids(await barNow(t)), kept: await kept(t, MD_PREF), status: await t.status() }));
}

// formatBarShape (the visual check of 2026-12-16): 更多's list opens beside the bar, level with 更多, clear of the bar's rows and
// its type row; a second click on 更多 closes it. A button let go far from the bar changes nothing (its card dimmed while out
// there, its place back where it was lifted). Dragged down to four the bar keeps its two rows (更多 the last place), and while
// the fourth is held over 更多's list it keeps them; let go, three left: one row of four (更多 its last), the card shorter, no
// row empty. Down to one, the last one held over the list keeps its place on the bar and, let go, stays, the status line saying
// why. The status line says the order changed once, not at every later move. The page of its own (写作偏好's, `?solo`, no 批注
// and no 复制为富文本) shows the default bar whole (neither on it since the user's 2026-12-18). A reader's order with 批注 on the
// bar (the default of 2026-12-16, kept as his own: only the default moved) is shown as he left it, with no empty place: 代码
// stands where 批注 would; bold dragged first there is shown so again, and 批注 is kept in its place for the other pages.
export async function formatBarShape(t, context) {
  await t.page.setViewport({ width: 1280, height: 860 });
  await openFile(t, context, "shape-gallery", "格式条.html", GALLERY);
  const pick = () => selectWords(t, "第一段的话", "选中这几个字");
  const away = async () => {
    await t.page.mouse.move(4, 600, { steps: 2 });
    await t.sleep(600);
  };
  const shape = () => t.page.evaluate((BAR) => {
    const bar = document.querySelector(BAR);
    const box = bar.querySelector(".ge-format-box").getBoundingClientRect();
    const rows = [...bar.querySelectorAll(".ge-format-row")].filter((row) => !row.hidden);
    const more = bar.querySelector('.ge-tool[data-tool="more"]');
    const list = bar.querySelector(".ge-more");
    const turn = bar.querySelector(".ge-format-turn");
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
    return {
      rows: rows.length,
      empty: rows.filter((row) => ![...row.children].some((node) => node.getClientRects().length > 0)).length,
      moreRow: rows.indexOf(more.parentElement),
      moreLast: more.parentElement.lastElementChild === more && rows.at(-1) === more.parentElement,
      height: Math.round(box.height),
      box: rect(bar.querySelector(".ge-format-box")),
      more: rect(more),
      list: list.hidden ? null : rect(list),
      listPad: parseFloat(getComputedStyle(list).paddingTop) || 0,
      turn: turn.hidden ? null : rect(turn),
    };
  }, BAR);
  const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  // 更多 beside the bar, level with it; a second click closes it.
  await pick();
  const full = await shape();
  await openMoreList(t);
  const open = await shape();
  t.check(open.list && open.list.left >= open.box.right && Math.abs(open.list.top + open.listPad - open.more.top) <= 1 && !meets(open.list, open.box), "更多's list beside the bar, its first row level with 更多, over none of the card", JSON.stringify(open));
  t.check(open.turn && !meets(open.list, open.turn), "the type row not covered", JSON.stringify(open));
  const more = await tileOf(t, "more");
  await t.page.mouse.click(more.x, more.y);
  await t.sleep(400);
  t.check(!(await barNow(t)).open, "a second click on 更多 closes it", JSON.stringify(await barNow(t)));
  await away();

  // Let go far from the bar: nothing moves.
  await pick();
  const before = ids(await barNow(t));
  const bold = await tileOf(t, "bold");
  await dragAlong(t, bold, [await placeAt(t, 5), 250, { x: bold.x, y: bold.y + 220 }, 300], { drop: false });
  const held = await t.page.evaluate((BAR) => ({ place: document.querySelector(`${BAR} [data-ge-place]`)?.dataset.tool ?? null, away: Boolean(document.querySelector(".ge-format-ghost[data-away]")), opacity: getComputedStyle(document.querySelector(".ge-format-ghost")).opacity }), BAR);
  t.check(held.place === "bold" && held.away && Number(held.opacity) < 0.6, "far from the bar: its card dimmed, its place back where it was lifted", JSON.stringify(held));
  await t.page.mouse.up();
  await t.sleep(500);
  t.check(ids(await barNow(t)) === before && (await kept(t, GALLERY_PREF)) === null, "let go there: nothing moved, nothing kept", JSON.stringify({ now: ids(await barNow(t)), kept: await kept(t, GALLERY_PREF) }));
  await away();

  // Down to four (two rows), three while held (two still), three let go (one row); no banner.
  await t.page.evaluate(() => {
    window.__said = [];
    // Each toast said: its words set anew (notices.mjs say).
    new MutationObserver((records) => { for (const record of records) if (record.target.classList?.contains("ge-toast")) window.__said.push(record.target.textContent); }).observe(document.body, { childList: true, subtree: true });
  });
  for (const id of ["code", "formula", "clear"]) {
    await pick();
    await dragAlong(t, await tileOf(t, id), [await tileOf(t, "more"), 400, () => listRowAt(t, 0), 250]);
    await away();
  }
  await pick();
  const four = await shape();
  t.check(ids(await barNow(t)).startsWith("brush,color,bold,underline / more |") && four.rows === 2 && four.moreLast && four.empty === 0, "four left: two rows, 更多 the last place, no row empty", JSON.stringify({ now: ids(await barNow(t)), four }));
  const said = await t.page.evaluate(() => window.__said.filter((text) => text.includes("已调整格式条的按钮")).length);
  t.check(said === 0, "the new order is visible without a banner", JSON.stringify(await t.page.evaluate(() => window.__said)));
  await dragAlong(t, await tileOf(t, "underline"), [await tileOf(t, "more"), 400, () => listRowAt(t, 0), 250], { drop: false });
  const holding = await shape();
  t.check(holding.rows === 2 && holding.moreRow === 1 && Math.abs(holding.more.top - four.more.top) < 1, "held over 更多's list: the bar keeps its rows, 更多 where it was", JSON.stringify(holding));
  await t.page.mouse.up();
  await t.sleep(700);
  const three = await shape();
  t.check(ids(await barNow(t)).startsWith("brush,color,bold,more /") && three.rows === 1 && three.moreLast && three.empty === 0 && three.height < four.height - 20, "three left: one row of four, 更多 its last, the card shorter", JSON.stringify({ now: ids(await barNow(t)), three, four }));
  await away();
  for (const id of ["color", "brush"]) {
    await pick();
    await dragAlong(t, await tileOf(t, id), [await tileOf(t, "more"), 400, () => listRowAt(t, 0), 250]);
    await away();
  }
  await pick();
  t.check(ids(await barNow(t)).startsWith("bold,more /"), "one left", ids(await barNow(t)));
  // The last one held over 更多's list: its place stays on the bar; let go, it stays, and the status line says why.
  await openMoreList(t);
  await dragAlong(t, await tileOf(t, "bold"), [() => listRowAt(t, 1), 350], { drop: false });
  const last = await t.page.evaluate((BAR) => ({ tile: Boolean(document.querySelector(`${BAR} .ge-format-row > .ge-tool[data-tool="bold"][data-ge-place]`)), row: Boolean(document.querySelector(`${BAR} .ge-more > [data-tool="bold"][data-ge-place]`)) }), BAR);
  t.check(last.tile && !last.row, "the last one held over the list: its place stays on the bar", JSON.stringify(last));
  await t.page.mouse.up();
  await t.sleep(600);
  t.check(ids(await barNow(t)).startsWith("bold,more /") && (await t.status()).includes("至少留一个按钮"), "let go there: it stays, said why", JSON.stringify({ now: ids(await barNow(t)), status: await t.status() }));
  await t.press("Escape");
  await away();
  await pick();
  await openMoreList(t);
  await t.page.click(BAR + " .ge-more-reset");
  await t.sleep(600);
  const again = await shape();
  t.check(ids(await barNow(t)).startsWith("brush,color,bold,underline / clear,code,formula,more") && again.rows === 2 && again.height === full.height, "恢复默认顺序: two rows again, the card as tall as it was", JSON.stringify({ now: ids(await barNow(t)), again, full }));
  await t.press("Escape");
  await away();

  // The page of its own: the default bar whole.
  const solo = await openFile(t, context, "shape-solo", "solo.html", GALLERY);
  await t.page.goto(`${solo.address}?solo`, { waitUntil: "load" });
  await t.ready();
  await pick();
  t.check(ids(await barNow(t)) === "brush,color,bold,underline / clear,code,formula,more | link,strike,italic,mdFootnote,dialog", "a page with no 批注: the default bar whole, nothing lent", ids(await barNow(t)));
  // A reader's order with 批注 on the bar, the default of 2026-12-16 kept as his own: shown as he left it, 代码 where 批注 would
  // stand; bold first there shown so again, 批注 kept in its place.
  await t.page.evaluate((key) => {
    const kept = JSON.parse(localStorage.getItem("gallery:preferences") ?? "{}");
    kept[key] = "brush,color,bold,underline,clear,link,annotate|rich,code,formula,strike,italic,mdFootnote,dialog";
    localStorage.setItem("gallery:preferences", JSON.stringify(kept));
  }, GALLERY_PREF);
  await t.page.reload({ waitUntil: "load" });
  await t.ready();
  await pick();
  const own = await barNow(t);
  t.check(ids(own) === "brush,color,bold,underline / clear,link,code,more | formula,strike,italic,mdFootnote,dialog", "a reader's order of before kept: 链接 on the bar, 代码 in 批注's place, no place empty", ids(own));
  await dragAlong(t, await tileOf(t, "bold"), [await placeAt(t, 0), 300]);
  await away();
  await pick();
  t.check(ids(await barNow(t)) === "bold,brush,color,underline / clear,link,code,more | formula,strike,italic,mdFootnote,dialog", "bold first there: shown so again", ids(await barNow(t)));
  t.check((await kept(t, GALLERY_PREF)) === "bold,brush,color,underline,clear,link,annotate|rich,code,formula,strike,italic,mdFootnote,dialog", "批注 kept in its place for the other pages, 代码 in 更多", String(await kept(t, GALLERY_PREF)));
}

// formatBarShots: pictures alone (GALLERY_FORMAT_BAR_SHOTS=<folder>), light and dark, of a Gallery document's bar and a
// Markdown page's: as they open, 更多 open, a button rested on (its tooltip), the selection's marks on (bold blue), text across
// blocks (链接 and 公式 off), a button dragged (its place empty, the others given way), 代码 dragged into 更多's open list, the
// bar one short (an empty place before 更多), 恢复默认顺序 at 更多's end, 链接 dragged onto a full bar (公式 pushed into 更多), 更多
// with a row under the pointer and in English (its last line 拖拽可自定义位置, Drag to rearrange); each kind's side by side; and
// 更多 on an Obsidian vault's page, on the page of its own (`?solo`) and in a window 520px wide.
export async function formatBarShots(t, context) {
  const folder = SHOTS;
  await t.page.setViewport({ width: 1280, height: 860, deviceScaleFactor: 2 });
  const taken = {};
  const shoot = async (name) => (taken[name] = await shootBar(t, folder, name));
  const reset = async () => {
    await openMoreList(t);
    await t.page.click(BAR + " .ge-more-reset");
    await t.sleep(300);
  };
  const across = async () => {
    const spot = (text, at) => t.page.evaluate((text, at) => {
      const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes(text));
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      const piece = walker.nextNode();
      const range = document.createRange();
      range.setStart(piece, at);
      range.setEnd(piece, at + 1);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + 1, y: rect.top + rect.height / 2 };
    }, text, at);
    await t.page.mouse.click(4, 4);
    const from = await spot("第一段的话", 6);
    const to = await spot("第二段的话", 4);
    await t.page.mouse.move(from.x, from.y);
    await t.page.mouse.down();
    await t.page.mouse.move(to.x, to.y, { steps: 12 });
    await t.page.mouse.up();
    await t.sleep(500);
  };
  for (const [kind, name, text] of [["gallery", "格式条.html", GALLERY], ["markdown", "格式条.md", MARKDOWN]]) {
    await openFile(t, context, `${kind}-bar`, name, text);
    await selectWords(t, "第一段的话", "选中这几个字");
    await shoot(`${kind}-bar`);
    await openMoreList(t);
    await shoot(`${kind}-more`);
    // A row of 更多 under the pointer (its gray fill), 拖拽可自定义位置 below.
    const noteRow = await rowOf(t, "annotate");
    await t.page.mouse.move(noteRow.x + 40, noteRow.y, { steps: 3 });
    await t.sleep(300);
    await shoot(`${kind}-more-hover`);
    await t.press("Escape");
    // Rested on 代码: its tooltip.
    await selectWords(t, "第一段的话", "选中这几个字");
    const code = await tileOf(t, "code");
    await t.page.mouse.move(code.x, code.y, { steps: 4 });
    await t.sleep(900);
    await shoot(`${kind}-hover`);
    await t.page.mouse.move(4, 400, { steps: 3 });
    // Bold words: bold blue.
    await selectWords(t, "第四段有", "加粗的字");
    await shoot(`${kind}-pressed`);
    // Across two blocks: 链接 off, 公式 off in 更多.
    await across();
    await openMoreList(t);
    await shoot(`${kind}-across`);
    await t.press("Escape");
    // Dragged: bold held over the first place.
    await selectWords(t, "第一段的话", "选中这几个字");
    await dragAlong(t, await tileOf(t, "bold"), [await placeAt(t, 0), 350], { drop: false });
    await shoot(`${kind}-drag-squeeze`);
    await t.page.mouse.up();
    await t.sleep(500);
    // 代码 into 更多's list, held over its second row.
    await dragAlong(t, await tileOf(t, "code"), [await placeAt(t, 7), 450, () => listRowAt(t, 1), 350], { drop: false });
    await shoot(`${kind}-drag-into-more`);
    await t.page.mouse.up();
    await t.sleep(500);
    await t.page.mouse.move(4, 400, { steps: 3 });
    await t.sleep(600);
    // The bar one short; 更多 with 恢复默认顺序 at its end.
    await selectWords(t, "第一段的话", "选中这几个字");
    await shoot(`${kind}-short`);
    await openMoreList(t);
    await shoot(`${kind}-restore`);
    await reset();
    // 链接 out of 更多 onto a full bar, held: 公式 pushed into 更多.
    await t.press("Escape");
    await selectWords(t, "第一段的话", "选中这几个字");
    await openMoreList(t);
    await dragAlong(t, await rowOf(t, "link"), [await placeAt(t, 2), 400], { drop: false });
    await shoot(`${kind}-drag-push`);
    await t.page.mouse.up();
    await t.sleep(500);
    await reset();
    await t.press("Escape");
  }
  // The same bar on other pages and in other looks: an Obsidian vault's Markdown page (高亮 first in 更多), the page of its own
  // (`?solo`: no 批注, no 复制为富文本), a narrow window (更多 left of the bar), the English interface.
  if (folder) {
    await fs.mkdir(path.join(t.root, "shots-vault", ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(t.root, "shots-vault", ".obsidian", "app.json"), "{}\n");
    await openFile(t, context, "shots-vault", "库里.md", MARKDOWN);
    await selectWords(t, "第一段的话", "选中这几个字");
    await openMoreList(t);
    await shoot("vault-more");
    await t.press("Escape");
    const solo = await openFile(t, context, "shots-solo", "solo.html", GALLERY);
    await t.page.goto(`${solo.address}?solo`, { waitUntil: "load" });
    await t.ready();
    await selectWords(t, "第一段的话", "选中这几个字");
    await openMoreList(t);
    await shoot("solo-more");
    await t.press("Escape");
    await t.page.setViewport({ width: 520, height: 760, deviceScaleFactor: 2 });
    await openFile(t, context, "shots-narrow", "格式条.html", GALLERY);
    await selectWords(t, "第一段的话", "看格式条");
    await openMoreList(t);
    await shoot("gallery-more-narrow");
    await t.press("Escape");
    await t.page.setViewport({ width: 1280, height: 860, deviceScaleFactor: 2 });
    await t.page.evaluate(() => localStorage.setItem("gallery:language", "en"));
    for (const [kind, name, text] of [["gallery", "格式条.html", GALLERY], ["markdown", "格式条.md", MARKDOWN]]) {
      await openFile(t, context, `${kind}-en`, name, text);
      await selectWords(t, "第一段的话", "选中这几个字");
      await openMoreList(t);
      await shoot(`${kind}-more-en`);
      await t.press("Escape");
    }
    await t.page.evaluate(() => localStorage.removeItem("gallery:language"));
  }
  for (const [index, scheme] of ["light", "dark"].entries()) {
    for (const name of ["bar", "more", "more-hover", "more-en", "hover", "pressed", "across", "drag-squeeze", "drag-into-more", "short", "restore", "drag-push"]) {
      if (taken[`gallery-${name}`]?.length && taken[`markdown-${name}`]?.length) await sideBySide(t, folder, `compare-${name}`, [taken[`gallery-${name}`][index], taken[`markdown-${name}`][index]], [`Gallery 文档 · ${name}`, `Markdown · ${name}`], scheme);
    }
  }
  t.check(Object.values(taken).every((files) => files.length === (folder ? 2 : 0)), "the pictures taken", folder);
}
