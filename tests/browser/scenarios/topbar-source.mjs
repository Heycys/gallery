import fs from "node:fs/promises";
import path from "node:path";
import { shownFrame, sourceFolder, toggle } from "./source-view.mjs";

// The top bar's one way into the source view (the user, 2026-12-16; docs/workbench.md "Source view", "Document → workbench" its `bar`):
// no 源码 or 原文 among the top bar's buttons in any format; 更多 › 切换为源码视图 there, the top bar's 源码 × (shown only in the
// source view) the way back to the view it came from, 更多 › 退出源码视图 the same.
//   topbarSourceFormats  a Markdown, a Gallery document, a plain .html, a CSV and a JSONL, each: no switch in its document view,
//                        更多 › 切换为源码视图, the source view's tools (查找, 显示) in the top bar before its page is ready and
//                        never gone after (none of the view it left drawn there: the table's 筛选), 源码 ×, 更多 › 退出源码视图,
//                        the 源码 × pressed: the view it came from (a JSONL's 表格 kept), its tools at once (those it showed
//                        before), no 源码 ×. The visual check of 2026-12-16: the source view's 更多 one layout for every format
//                        (copy and paths, history, reveal and exit, save a copy), the title the same all the way there and back,
//                        never the list's file name); 只读 a label with no fill; the 源码 × pressed a step darker than hovered,
//                        its keyboard focus a ring; a Markdown's 已保存 kept through the gap between the two pages; the source
//                        view's 更多 › 历史版本 its history
//   topbarSourceJson     a JSON: no 树 or 文本 button (its tree's 更多 with 展开层级 › under 复制路径); 更多 › 切换为源码视图 its text (源码 ×, 更多 › 退出源码视图, the same
//                        source-view 更多 as every format's), the 源码 × pressed its tree again
//   topbarSourcePlaces   a JSONL's 记录 and 表格: every top-bar button at the same place in both (measured); 筛选, 排序 and
//                        表格设置 in 记录 faded (aria-disabled), their tip's second line saying why, a press opening nothing; in
//                        表格 they work
// GALLERY_SOURCE_SHOTS=<dir> takes the pictures (light and dark).

const SHOTS = process.env.GALLERY_SOURCE_SHOTS ?? "";
const shots = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.sleep(500);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-light.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(400);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-dark.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
};

const MD = "# 笔记\n\n第一段，一些字。\n\n- 一项\n- 两项\n";
const GALLERY = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="doc-1">
<meta name="gallery:id" content="g-topbar-source-0001">
<title>实验</title>
</head>
<body>
<main class="doc">
<h1 data-block-id="b1">实验</h1>
<p data-block-id="b2">一段话。</p>
</main>
</body>
</html>
`;
const WEB = "<!doctype html>\n<html><head><meta charset=\"utf-8\"><title>网页</title></head><body><h1>网页</h1><p>一段。</p></body></html>\n";
const CSV = "名字,数量\n甲,1\n乙,2\n丙,3\n";
const JSONL = `${Array.from({ length: 6 }, (_, index) => JSON.stringify({ 时间: `10:0${index}`, 级别: index % 2 ? "info" : "warn", 内容: `第 ${index + 1} 条` })).join("\n")}\n`;
const JSON_TEXT = `{\n  "名字": "示例",\n  "数量": 3,\n  "开关": true\n}\n`;

// The top bar's right side: its tools (data-tool), its view buttons, the 源码 × (its face, pressed), the old switches.
const barNow = (t) => t.page.evaluate(() => ({
  tools: [...document.querySelectorAll(".topbar .tb-data .tb-data-tool")].map((node) => node.dataset.tool),
  views: [...document.querySelectorAll(".topbar .tb-data .tb-data-view:not(.tb-source-chip)")].map((node) => node.dataset.tool),
  chip: (() => {
    const chip = document.querySelector(".topbar .tb-source-chip");
    return chip ? `${chip.dataset.face}:${chip.getAttribute("aria-pressed")}` : null;
  })(),
  chipWords: document.querySelector(".topbar .tb-source-chip")?.textContent.trim() ?? null,
  chipTip: document.querySelector(".topbar .tb-source-chip")?.getAttribute("data-tip") ?? null,
  words: [...document.querySelectorAll(".topbar .tb-right button")].map((node) => node.textContent.trim()).filter(Boolean),
  title: document.querySelector(".topbar .crumb[data-current] .t")?.textContent ?? null,
  badge: document.querySelector(".topbar .session-badge")?.textContent ?? null,
  readonlyFill: (() => {
    const label = document.querySelector(".topbar .tb-readonly");
    return label ? getComputedStyle(label).backgroundColor : null;
  })(),
}));
// 更多's rows (opened by the mouse, which takes the focus out of the page's frame as a reader's press does, so Esc closes it; read;
// closed).
// Exercise the primary action without changing the machine's clipboard.
async function copyFromMenu(t, waitFor, expected) {
  await t.page.evaluate(() => {
    window.menuCopy = null;
    navigator.clipboard.write = async ([item]) => { window.menuCopy = await (await item.getType("text/plain")).text(); };
  });
  try {
    await t.page.click(".topbar .tb-right > .icon-btn[aria-haspopup='menu']");
    await t.page.waitForSelector(".menu .menu-item");
    await t.page.click(".menu .menu-item");
    t.check(await waitFor(t, () => t.page.evaluate(value => window.menuCopy === value, expected), 5000), "copy content preserves the file's syntax and line breaks", await t.page.evaluate(() => [window.menuCopy?.slice(0, 100), document.querySelector(".toast")?.textContent]));
  } finally {
    await t.page.evaluate(() => { delete navigator.clipboard.write; delete window.menuCopy; });
  }
}

async function moreRows(t, waitFor) {
  await t.page.click(".topbar .tb-right > .icon-btn[aria-haspopup='menu']");
  await waitFor(t, async () => t.page.evaluate(() => document.querySelectorAll(".menu .menu-item").length > 0), 4000);
  const rows = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].map((node) => ({ label: node.querySelector(".mi-label")?.textContent.trim() ?? node.textContent.trim(), off: node.getAttribute("aria-disabled") === "true" })));
  rows.head = await t.page.evaluate(() => document.querySelector(".menu .menu-head")?.textContent.trim() ?? null);
  rows.shape = await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item, .menu .menu-sep, .menu .menu-foot")].map(node =>
    node.classList.contains("menu-sep") ? "/" : node.classList.contains("menu-foot") ? "facts" : node.querySelector(".mi-label")?.textContent.trim()));
  t.check(!rows.shape.some((value, i, all) => value === "/" && all[i + 2] === "/"), "no action stranded between separators", JSON.stringify(rows.shape));
  await t.page.keyboard.press("Escape");
  await waitFor(t, async () => t.page.evaluate(() => document.querySelectorAll(".menu .menu-item").length === 0), 3000);
  return rows;
}
// A recorder of the top bar in the page, frame by frame and on each change, from now on: whether the address says a face
// (?view=), the tools drawn, whether the frame shown is still loading (the one coming in data-pending, or none ready), and when.
const record = (t) => t.page.evaluate(() => {
  const marks = [];
  const sample = () => {
    const shown = document.querySelector("iframe.report-frame:not([data-pending])");
    let ready = false;
    try { ready = Boolean(shown?.contentDocument?.documentElement.hasAttribute("data-doc-ready")); } catch { ready = false; }
    marks.push({
      at: performance.now(),
      face: /\?view=/.test(location.hash),
      tools: [...document.querySelectorAll(".topbar .tb-data .tb-data-tool")].map((node) => node.dataset.tool).join(","),
      chip: Boolean(document.querySelector('.topbar .tb-source-chip[aria-pressed="true"]')),
      title: document.querySelector(".topbar .crumb[data-current] .t")?.textContent ?? "",
      badge: document.querySelector(".topbar .session-badge")?.textContent ?? "",
      src: shown?.src ?? "",
      pending: Boolean(document.querySelector("iframe.report-frame[data-pending]")),
      ready,
    });
  };
  const observer = new MutationObserver(sample);
  observer.observe(document.querySelector(".topbar"), { subtree: true, childList: true, attributes: true });
  let on = true;
  const frame = () => { if (!on) return; sample(); requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
  window.__topbarMarks = () => { on = false; observer.disconnect(); return marks; };
});
// The marks, each its time from the press (source-view.mjs toggle notes it as it presses: __pressedAt).
const marksOf = (t) => t.page.evaluate(() => (window.__topbarMarks?.() ?? []).map((mark) => ({ ...mark, at: Math.round(mark.at - (window.__pressedAt ?? 0)) })));
// The marks from the first the top bar drew the switch in (`face`: to a face, or back): the address says it and the 源码 × is
// there (or gone). The address is written a moment before the workbench draws again (one frame or two: the whole window is still
// the view it left meanwhile, the top bar included), so that moment is not the source view's top bar yet; the wait the user saw
// (its tools some 400 ms after the press, the leaving view's or none drawn there meanwhile) is.
const after = (marks, face) => {
  const from = marks.findIndex((mark) => mark.face === face && mark.chip === face);
  return from < 0 ? [] : marks.slice(from);
};
// The same four action groups in each kind of source, then its facts.
const sourceMenu = (rows, face, gallery = false) => {
  const beside = face ? [face === "raw" ? "在右侧打开表格" : "在右侧打开文档视图"] : [];
  const expected = ["复制内容", "复制路径", "复制引用给 Agent", "/", "历史版本", "在文件夹中显示", ...(gallery ? [] : ["在外部编辑器中打开"]), "/", "退出源码视图", ...beside, "保存一份副本…", "/", "facts"];
  return rows.head === null && rows.shape.join() === expected.join();
};
// How long from the press (its mark at 0) until the top bar drew the switch.
const drawnAt = (marks, face) => marks.find((mark) => mark.face === face && mark.chip === face)?.at ?? null;

export async function topbarSourceFormats(t, { openHome, waitFor, workbenchPost }) {
  const { click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "顶栏", {
    "笔记.md": MD, "实验.html": GALLERY, "网页.html": WEB, "水果.csv": CSV, "日志.jsonl": JSONL,
  });
  const cases = [
    { name: "笔记.md", face: "source", what: "a Markdown", left: [] },
    { name: "实验.html", face: "source", what: "a Gallery document", left: [] },
    { name: "网页.html", face: "source", what: "a plain .html", left: [] },
    { name: "水果.csv", face: "raw", what: "a CSV", left: ["filter", "sort", "settings"] },
    { name: "日志.jsonl", face: "raw", what: "a JSONL", left: ["filter", "sort", "settings"], grid: true },
  ];
  for (const each of cases) {
    await click(each.name);
    const id = await idOf(each.name);
    const doc = await shownFrame(t, waitFor, id);
    t.check(Boolean(doc), `${each.what}: its document view`);
    if (!doc) continue;
    await t.sleep(700);
    if (each.grid) {
      // A JSONL in its 表格 (the view the 源码 × goes back to).
      await t.page.evaluate(() => document.querySelector('.topbar .tb-data [data-tool="grid"]')?.click());
      t.check(await waitFor(t, async () => t.page.evaluate(() => document.querySelector('.topbar .tb-data [data-tool="grid"]')?.getAttribute("aria-selected") === "true"), 5000), `${each.what}: 表格 pressed`);
      await t.sleep(300);
    }
    const before = await barNow(t);
    t.check(before.chip === null && !before.words.some((words) => /^(源码|原文)$/.test(words)) && !before.views.some((view) => /^(source|raw|tree|text)$/.test(view)), `${each.what}'s document view: no 源码 or 原文 in the top bar`, JSON.stringify(before));
    const rows = await moreRows(t, waitFor);
    const labels = rows.map((row) => row.label);
    t.check(labels.includes("切换为源码视图") && !labels.includes("退出源码视图") && !labels.includes("查看源码"), `${each.what}: 更多 › 切换为源码视图`, JSON.stringify(labels));
    const gallery = each.name === "实验.html";
    const expected = gallery || each.name === "笔记.md" ? [
      "复制页面内容", "复制底稿路径", "/", "演示视图", "历史版本", "/", "在文件夹中显示",
      ...(gallery ? [] : ["在外部编辑器中打开"]), "切换为源码视图", "/", "导出", "转换为",
    ] : [
      "复制内容", "复制路径", "/", "历史版本", "在文件夹中显示", "在外部编辑器中打开", "/", "切换为源码视图",
      ...(each.name === "网页.html" ? ["修改网页标题", "重新载入网页"] : ["转换为"]),
    ];
    t.check(rows.head === null && expected.every((label, index) => rows.shape[index] === label), `${each.what}: grouped actions without a heading`, JSON.stringify(rows.shape));
    if (each.name === "网页.html") await copyFromMenu(t, waitFor, WEB);
    if (each.name === "水果.csv") await copyFromMenu(t, waitFor, CSV);
    if (each.name === "日志.jsonl") await copyFromMenu(t, waitFor, JSONL);
    if (each.name === "笔记.md") await shots(t, "doc-markdown");
    // In: the source view's tools at once, before its page is ready, never gone after; none of the table's.
    await record(t);
    t.check(await toggle(t, each.face, false), `${each.what}: 切换为源码视图 pressed`);
    const source = await shownFrame(t, waitFor, id, each.face);
    t.check(Boolean(source), `${each.what}: its source view`);
    await t.sleep(600);
    const marks = await marksOf(t);
    const there = after(marks, true);
    const drawn = drawnAt(marks, true);
    t.check(drawn !== null && drawn < 300, `${each.what}: the source view's top bar (its tools, the 源码 ×) drawn within 300 ms of the press (some 400 ms before the fix, its tools only once the page connected)`, JSON.stringify(marks.slice(0, 6)));
    const first = there.findIndex((mark) => mark.tools.split(",").includes("search") && mark.tools.split(",").includes("view"));
    t.check(first >= 0 && (there[first].pending || !there[first].src.includes(`?view=${each.face}`) || !there[first].ready), `${each.what}: 查找 and 显示 in the top bar before the source page is ready`, JSON.stringify(there.slice(0, Math.max(first + 1, 4))));
    const gone = first < 0 ? [] : there.slice(first).filter((mark) => !(mark.tools.split(",").includes("search") && mark.tools.split(",").includes("view")));
    t.check(first >= 0 && gone.length === 0, `${each.what}: 查找 and 显示 never gone after (no empty top bar)`, JSON.stringify(gone.slice(0, 4)));
    const stale = there.filter((mark) => each.left.some((tool) => mark.tools.split(",").includes(tool)));
    t.check(stale.length === 0, `${each.what}: none of the view it left drawn in the source view`, JSON.stringify(stale.slice(0, 4)));
    const inSource = await barNow(t);
    t.check(inSource.chip === `${each.face}:true` && /^源码$/.test(inSource.chipWords ?? "") && inSource.chipTip === "退出源码视图", `${each.what}: 源码 × in the top bar, its tip 退出源码视图`, JSON.stringify(inSource));
    const sourceRowsSeen = await moreRows(t, waitFor);
    const sourceRows = Object.assign(sourceRowsSeen.map((row) => row.label), { head: sourceRowsSeen.head });
    t.check(sourceRows.includes("退出源码视图") && !sourceRows.includes("切换为源码视图"), `${each.what}: the source view's 更多 › 退出源码视图`, JSON.stringify(sourceRows));
    t.check(sourceMenu(sourceRowsSeen, each.face, gallery), `${each.what}: source groups and separators`, JSON.stringify({ head: sourceRowsSeen.head, shape: sourceRowsSeen.shape }));
    // The title: the document view's all the way (never the list's name as the source page connects).
    t.check(inSource.title === before.title && marks.every((mark) => mark.title === before.title), `${each.what}: the top bar's title kept in the source view (${before.title})`, JSON.stringify({ now: inSource.title, changed: marks.filter((mark) => mark.title !== before.title).slice(0, 3) }));
    // 已保存 (a Markdown's, in both views): kept through the gap between the pages, not gone and back.
    if (before.badge === "已保存" && inSource.badge === "已保存") t.check(marks.every((mark) => mark.badge === "已保存"), `${each.what}: 已保存 kept all the way into the source view`, JSON.stringify(marks.filter((mark) => mark.badge !== "已保存").slice(0, 3)));
    // 只读 (a Gallery document's, a plain page's source): a label, no fill (not a second chip by the 源码 ×).
    if (inSource.readonlyFill !== null) t.check(inSource.readonlyFill === "rgba(0, 0, 0, 0)", `${each.what}: 只读 a label with no fill`, inSource.readonlyFill);
    if (each.name === "笔记.md") {
      await shots(t, "source-markdown");
      // The 源码 × hovered: its tip.
      const chipAt = await t.page.evaluate(() => {
        const rect = document.querySelector(".topbar .tb-source-chip").getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
      await t.page.mouse.move(chipAt.x, chipAt.y);
      t.check(await waitFor(t, async () => t.page.evaluate(() => document.querySelector(".tip.show")?.textContent === "退出源码视图"), 3000), `${each.what}: 源码 × hovered, its tip 退出源码视图`, await t.page.evaluate(() => document.querySelector(".tip.show")?.textContent ?? "(none)"));
      await shots(t, "source-markdown-tip");
      // Hovered a step darker than as it stands, pressed a step darker again (the press gone elsewhere before it lets go: not a click).
      const fill = () => t.page.evaluate(() => getComputedStyle(document.querySelector(".topbar .tb-source-chip")).backgroundImage + " " + getComputedStyle(document.querySelector(".topbar .tb-source-chip")).backgroundColor);
      const hovered = await fill();
      await t.page.mouse.down();
      await t.sleep(120);
      const held = await fill();
      await t.page.mouse.move(10, 400);
      await t.page.mouse.up();
      await t.sleep(300);
      const standing = await fill();
      t.check(hovered !== standing && held !== hovered && /gradient/.test(held), `${each.what}: 源码 × hovered darker, pressed darker again`, JSON.stringify({ standing, hovered, held }));
      t.check(/\?view=source/.test(await t.page.evaluate(() => location.hash)), `${each.what}: a press let go elsewhere: still the source view`);
      // Its keyboard focus (Shift+Tab from 查找): a ring.
      await t.page.evaluate(() => document.querySelector('.topbar [data-tool="search"]')?.focus());
      await t.page.keyboard.down("Shift");
      await t.page.keyboard.press("Tab");
      await t.page.keyboard.up("Shift");
      await t.sleep(200);
      const ring = await t.page.evaluate(() => {
        const chip = document.querySelector(".topbar .tb-source-chip");
        return { focused: document.activeElement === chip && chip.matches(":focus-visible"), shadow: getComputedStyle(chip).boxShadow };
      });
      t.check(ring.focused && ring.shadow !== "none", `${each.what}: 源码 × focused from the keyboard: a ring`, JSON.stringify(ring));
      await shots(t, "source-markdown-focus");
      await t.page.evaluate(() => document.activeElement?.blur());
      await t.sleep(200);
      // 更多 › 历史版本 in the source view (new there since the visual check): its versions, the source view kept behind.
      await t.page.click(".topbar .tb-right > .icon-btn[aria-haspopup='menu']");
      await waitFor(t, async () => t.page.evaluate(() => document.querySelectorAll(".menu .menu-item").length > 0), 4000);
      await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "历史版本")?.click());
      t.check(await waitFor(t, async () => t.page.evaluate(() => Boolean(document.querySelector(".hist-dialog"))), 8000), `${each.what}: the source view's 更多 › 历史版本: its history`);
      await t.page.keyboard.press("Escape");
      t.check(await waitFor(t, async () => t.page.evaluate(() => !document.querySelector(".hist-dialog")), 4000) && /\?view=source/.test(await t.page.evaluate(() => location.hash)), `${each.what}: closed, still the source view`);
    }
    if (each.name === "日志.jsonl") await shots(t, "source-jsonl");
    // Out: the view it came from, its tools at once (those it showed before), no 源码 ×.
    await record(t);
    t.check(await toggle(t, each.face, true), `${each.what}: 源码 × pressed`);
    const back = await shownFrame(t, waitFor, id);
    t.check(Boolean(back), `${each.what}: the view it came from`);
    await t.sleep(600);
    const homeMarks = await marksOf(t);
    const home = after(homeMarks, false);
    const drawnBack = drawnAt(homeMarks, false);
    t.check(homeMarks.every((mark) => mark.title === before.title), `${each.what}: the title kept on the way back`, JSON.stringify(homeMarks.filter((mark) => mark.title !== before.title).slice(0, 3)));
    if (before.badge === "已保存" && inSource.badge === "已保存") t.check(homeMarks.every((mark) => mark.badge === "已保存"), `${each.what}: 已保存 kept all the way back`, JSON.stringify(homeMarks.filter((mark) => mark.badge !== "已保存").slice(0, 3)));
    t.check(drawnBack !== null && drawnBack < 300, `${each.what}: the view it came from's top bar drawn within 300 ms of the press`, JSON.stringify(homeMarks.slice(0, 6)));
    console.log(`  topbarSourceFormats: ${each.what}: the source view's top bar ${drawn} ms after the press, the way back ${drawnBack} ms`);
    if (before.tools.length) {
      const want = before.tools.join(",");
      const firstBack = home[0];
      t.check(Boolean(firstBack) && home.every((mark) => mark.tools === want), `${each.what}: its tools (${want}) at once on the way back, never gone`, JSON.stringify(home.filter((mark) => mark.tools !== want).slice(0, 4)));
    }
    const now = await barNow(t);
    t.check(now.chip === null && JSON.stringify(now.tools) === JSON.stringify(before.tools) && JSON.stringify(now.views) === JSON.stringify(before.views), `${each.what}: back as it was, no 源码 ×`, JSON.stringify({ before, now }));
    if (each.grid) t.check(await t.page.evaluate(() => document.querySelector('.topbar .tb-data [data-tool="grid"]')?.getAttribute("aria-selected") === "true"), `${each.what}: its 表格 kept`);
    t.check(!(await t.page.evaluate(() => location.hash)).includes("?view="), `${each.what}: the address without ?view=`);
  }
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function topbarSourceJson(t, { openHome, waitFor, workbenchPost }) {
  const { click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "配置", { "配置.json": JSON_TEXT });
  await click("配置.json");
  const id = await idOf("配置.json");
  const page = await shownFrame(t, waitFor, id);
  if (!page) return void t.check(false, "the JSON's page");
  t.check(await waitFor(t, () => page.evaluate(() => Boolean(document.querySelector("[data-jv-tree] .jv-node"))), 8000), "its tree");
  await t.sleep(500);
  const tree = await barNow(t);
  t.check(!tree.views.includes("tree") && !tree.views.includes("text") && !tree.words.some((words) => /^(树|文本|源码)$/.test(words)) && tree.chip === null, "no 树 or 文本 button, no 源码 ×", JSON.stringify(tree));
  const rows = (await moreRows(t, waitFor)).map((row) => row.label);
  t.check(rows.includes("切换为源码视图") && !rows.includes("退出源码视图"), "更多 › 切换为源码视图", JSON.stringify(rows));
  // The tree's own 展开层级 › right under 复制路径 (0.5.2: ./folder-json-levels.mjs); the rest in every format's order.
  t.check(rows.slice(0, 7).join() === "复制内容,复制路径,展开层级,历史版本,在文件夹中显示,在外部编辑器中打开,切换为源码视图", "the same command order in the JSON tree, 展开层级 under 复制路径", JSON.stringify(rows));
  await copyFromMenu(t, waitFor, JSON_TEXT);
  await shots(t, "json-tree");
  t.check(await toggle(t, "text", false), "切换为源码视图 pressed");
  const textShown = () => page.evaluate(() => Boolean(document.querySelector("[data-tv-editor] .cm-content")?.offsetParent) && !document.querySelector("[data-jv-tree]")?.offsetParent);
  t.check(await waitFor(t, textShown, 6000), "its text shown");
  t.check(await waitFor(t, async () => (await barNow(t)).chip === "text:true", 4000), "源码 × in the top bar", JSON.stringify(await barNow(t)));
  const text = await barNow(t);
  t.check(!text.views.includes("tree") && !text.views.includes("text") && text.tools.includes("search"), "still no 树 or 文本 button; 查找 there", JSON.stringify(text));
  const textRowsSeen = await moreRows(t, waitFor);
  const textRows = Object.assign(textRowsSeen.map((row) => row.label), { head: textRowsSeen.head });
  t.check(textRows.includes("退出源码视图") && !textRows.includes("切换为源码视图"), "its text's 更多 › 退出源码视图", JSON.stringify(textRows));
  t.check(sourceMenu(textRowsSeen), "JSON source groups and separators", JSON.stringify({ head: textRowsSeen.head, shape: textRowsSeen.shape }));
  await shots(t, "json-text");
  t.check(await toggle(t, "text", true), "源码 × pressed");
  t.check(await waitFor(t, () => page.evaluate(() => Boolean(document.querySelector("[data-jv-tree]")?.offsetParent)), 6000), "its tree again");
  t.check(await waitFor(t, async () => (await barNow(t)).chip === null, 4000), "no 源码 ×", JSON.stringify(await barNow(t)));
  // 更多 › 退出源码视图 the same way back.
  await t.sleep(300);
  t.check(await toggle(t, "text", false), "切换为源码视图 again", await t.page.evaluate(() => window.__toggleSaid ?? ""));
  t.check(await waitFor(t, textShown, 6000), "its text again");
  await t.page.click(".topbar .tb-right > .icon-btn[aria-haspopup='menu']");
  await waitFor(t, async () => t.page.evaluate(() => document.querySelectorAll(".menu .menu-item").length > 0), 4000);
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.textContent.trim().startsWith("退出源码视图"))?.click());
  t.check(await waitFor(t, () => page.evaluate(() => Boolean(document.querySelector("[data-jv-tree]")?.offsetParent)), 6000), "更多 › 退出源码视图: its tree");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

// Every button of the top bar's right side at its place: [what, its left edge].
const placesOf = (t) => t.page.evaluate(() => [...document.querySelectorAll(".topbar .tb-right button")].filter((node) => node.offsetParent).map((node) => [node.dataset.tool ?? node.dataset.face ?? node.getAttribute("aria-label") ?? node.textContent.trim(), Math.round(node.getBoundingClientRect().left)]));

export async function topbarSourcePlaces(t, { openHome, waitFor, workbenchPost }) {
  const { click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "日志", { "服务日志.jsonl": JSONL });
  await click("服务日志.jsonl");
  const id = await idOf("服务日志.jsonl");
  const page = await shownFrame(t, waitFor, id);
  if (!page) return void t.check(false, "the JSONL's page");
  const selected = (view) => t.page.evaluate((view) => document.querySelector(`.topbar .tb-data [data-tool="${view}"]`)?.getAttribute("aria-selected") === "true", view);
  t.check(await waitFor(t, () => selected("records"), 8000), "记录 first");
  await t.sleep(500);
  const records = await placesOf(t);
  const tools = await t.page.evaluate(() => [...document.querySelectorAll(".topbar .tb-data .tb-data-tool")].map((node) => ({ tool: node.dataset.tool, off: node.getAttribute("aria-disabled") === "true", faded: node.classList.contains("off"), sub: node.getAttribute("data-sub") })));
  const tableOnly = tools.filter((each) => ["filter", "sort", "settings"].includes(each.tool));
  t.check(tableOnly.length === 3 && tableOnly.every((each) => each.off && each.faded && each.sub === "只在表格视图里能用"), "记录: 筛选, 排序 and 表格设置 there, faded, their tip saying they work in 表格 alone", JSON.stringify(tools));
  t.check(tools.find((each) => each.tool === "search")?.off === false, "记录: 搜索 works", JSON.stringify(tools));
  // A press on the faded 筛选 opens nothing.
  await t.page.evaluate(() => document.querySelector('.topbar .tb-data [data-tool="filter"]')?.click());
  await t.sleep(500);
  t.check(!(await page.evaluate(() => Boolean(document.querySelector(".ge-pop-row, .dv-chips-row:not([hidden])")))) && (await selected("records")), "the faded 筛选 pressed: nothing opened, still 记录");
  // Its tip (hovered): 筛选 and why.
  const box = await t.page.evaluate(() => {
    const rect = document.querySelector('.topbar .tb-data [data-tool="filter"]').getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await t.page.mouse.move(box.x, box.y);
  t.check(await waitFor(t, async () => t.page.evaluate(() => /筛选/.test(document.querySelector(".tip.show")?.textContent ?? "") && /只在表格视图里能用/.test(document.querySelector(".tip.show")?.textContent ?? "")), 3000), "its tip: 筛选, 只在表格视图里能用", await t.page.evaluate(() => document.querySelector(".tip.show")?.textContent ?? "(none)"));
  await shots(t, "jsonl-records-tip");
  await t.page.mouse.move(10, 400);
  await t.sleep(300);
  await shots(t, "jsonl-records");
  // 表格: the same places, the three working.
  await t.page.evaluate(() => document.querySelector('.topbar .tb-data [data-tool="grid"]')?.click());
  t.check(await waitFor(t, () => selected("grid"), 5000), "表格 pressed");
  t.check(await waitFor(t, async () => t.page.evaluate(() => document.querySelector('.topbar .tb-data [data-tool="filter"]')?.getAttribute("aria-disabled") !== "true"), 4000), "表格: 筛选 works");
  await t.sleep(400);
  const grid = await placesOf(t);
  t.check(JSON.stringify(grid) === JSON.stringify(records), "every button of the top bar at the same place in 记录 and 表格", JSON.stringify({ records, grid }));
  await shots(t, "jsonl-grid");
  await t.page.evaluate(() => document.querySelector('.topbar .tb-data [data-tool="records"]')?.click());
  t.check(await waitFor(t, () => selected("records"), 5000), "记录 again");
  await t.sleep(400);
  t.check(JSON.stringify(await placesOf(t)) === JSON.stringify(records), "and back: the same places");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}
