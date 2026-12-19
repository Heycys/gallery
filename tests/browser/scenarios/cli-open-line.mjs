import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pageId, projectLink, shortFolderLink } from "../../../src/shared/page-links.mjs";
import { shownFrame, sourceFolder } from "./source-view.mjs";

// gallery open <file> --line | --heading | --block (A9; docs/folders.md "The commands", docs/workbench.md "A line in the address"): the
// address the command prints, followed in the workbench, lands where the Agent said.
// cliOpenLine: a code file at line 40 (those lines at the top, selected: the address followed as a link, and loaded anew), a range
//   (60-63 selected), the version on the command's 版本： line and in --json (the hash of the file's bytes); gallery status saying the
//   text page's selection as the file's lines and columns (the page's own report, with the version it is of), and then the reader's
//   own move (the keyboard) reported; a Markdown file at --heading (its block shown, the heading near the top of the page); a CSV at
//   --line (the raw lines, the line selected); the file never written.

const SHOTS = process.env.GALLERY_CLI_LOCATE_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.sleep(600);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-light.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(500);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-dark.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(300);
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
// What a gallery command printed on failure (the harness throws with it): its words.
const refusal = (t, ...args) => {
  try {
    t.gallery(...args);
    return null;
  } catch (error) {
    return String(error.message);
  }
};
// The address a command gave the user: its hash (the workbench's), and what follows the folder's id.
const userHash = (printed) => /http:\/\/127\.0\.0\.1:\d+\/(#~fp-[a-z2-7]{26}\/\S+)/.exec(printed)?.[1] ?? null;
// Where the code page's editor stands: the lines selected, the line at the top of its window, how many lines it has.
const placeOf = (frame) => frame.evaluate(() => {
  const view = document.querySelector(".cm-content")?.cmTile?.root?.view;
  if (!view) return null;
  const { doc, selection } = view.state;
  const main = selection.main;
  return { from: doc.lineAt(main.from).number, to: doc.lineAt(main.to).number, empty: main.empty, head: doc.lineAt(main.head).number, top: doc.lineAt(view.lineBlockAtHeight(Math.max(0, -view.documentTop + 1)).from).number, lines: doc.lines };
});
const idOfOpened = (t, file) => {
  const opened = JSON.parse(t.gallery("open", file, "--json", "--no-browser"));
  return /\/generated\/([a-z0-9]+)\.html/.exec(opened.agentAddress)?.[1] ?? null;
};

// The same view and line suffixes reached by clicking a workbench URL in another folder's document
// or by the desktop shell opening an address. Both routes handle the URL before it reaches location.hash.
export async function documentViewLinks(t, { openHome, waitFor, workbenchPost }) {
  const files = { "说明.md": "# 说明\n\n第一节\n\n第二节\n", "清单.csv": "名称,数量\n甲,1\n乙,2\n丙,3\n" };
  const { folder, root, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "地址目标", files);
  const md = await idOf("说明.md");
  const csv = await idOf("清单.csv");
  const old = (id) => projectLink(folder.id, { slug: id, name: "改名前" });
  const previous = (id) => `改名前-${folder.id.slice(3, 11)}${pageId(id)}`;
  const short = (id) => shortFolderLink(old(id), [folder.id]);
  const address = (hash) => `${t.home()}#${hash}`;
  t.check(md && csv && md !== csv && old(md) !== short(md), "two files in the target folder, with distinct old and short addresses");
  await t.blank();
  await t.agentEdit((text) => text.replace(/<main([^>]*)>[\s\S]*?<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">跳转</h1></header>
    <p data-block-id="linksrc1"><a href="${address(short(md))}?view=source&amp;line=3-5">源码</a></p>
    <p data-block-id="linkraw1"><a href="${address(old(csv))}?view=raw&amp;line=2">原文</a></p>
  </main>`));
  const check = async (origin, id, face, from, to) => {
    const frame = await shownFrame(t, waitFor, id, face);
    let selection;
    const selected = frame && await waitFor(t, async () => {
      selection = await placeOf(frame);
      return selection && !selection.empty && selection.from === from && selection.to === to;
    }, 8000);
    const state = await t.page.evaluate(() => ({ slug: history.state?.slug, hash: decodeURIComponent(location.hash) }));
    t.check(selected && state.slug === `~${folder.id}/${id}` && state.hash.endsWith(`?view=${face}`),
      `${origin}: ${face} lines ${from}-${to} selected in the right file, the view kept in the address`, JSON.stringify({ selection, state }));
  };
  for (const [link, id, face, from, to] of [["linksrc1", md, "source", 3, 5], ["linkraw1", csv, "raw", 2, 2]]) {
    await openHome(t);
    const sample = await shownFrame(t, waitFor, t.fileId());
    await sample.click(`[data-block-id="${link}"] a`);
    await check("document link", id, face, from, to);
  }
  // This window missed another window's folder registration. Only the address change's outline refresh sees it.
  await openHome(t);
  await t.page.evaluate(async (id, hash) => {
    const { workspaceStore } = await import("/src/workbench/app/workspace/store.ts");
    const ws = workspaceStore.get();
    const folders = { ...ws.folders };
    delete folders[id];
    workspaceStore.set({ ...ws, folders });
    location.hash = hash;
  }, folder.id, `${previous(md)}?view=source&line=3-5`);
  await check("sixteen-character address resolved after the folder list refresh", md, "source", 3, 5);
  // Only supply the desktop bridge. Its queue and each tab's navigation are the workbench's own.
  await t.page.evaluateOnNewDocument(() => {
    if (window === window.top) window.galleryDesktop = {
      onOpenAddress(handler) { window.__openAddress = handler; return () => { delete window.__openAddress; }; },
    };
  });
  await openHome(t);
  const give = (hash) => t.page.evaluate((url) => window.__openAddress(url), address(hash));
  await give(`${old(md)}?view=source&line=5`);
  await check("desktop", md, "source", 5, 5);
  await give(`${short(csv)}?view=raw&line=3-4`);
  await check("desktop", csv, "raw", 3, 4);
  for (const [name, body] of Object.entries(files)) t.check(await fs.readFile(path.join(root, name), "utf8") === body, `${name} unchanged`);
}

export async function cliOpenLine(t, { openHome, waitFor, workbenchPost }) {
  const code = `${Array.from({ length: 120 }, (_, at) => `export const row${at + 1} = ${at + 1}; // 第 ${at + 1} 行`).join("\n")}\n`;
  const guide = [
    "# 指南", "", ...Array.from({ length: 70 }, (_, at) => `前面的第 ${at + 1} 段，让下面的标题落在一屏之外。\n`),
    "## 配置", "", "改配置。", "", "## 配置 收尾", "", "完。", "",
  ].join("\n");
  const headingLine = guide.split("\n").indexOf("## 配置") + 1;
  const csv = `名称,数量\n${Array.from({ length: 12 }, (_, at) => `物${at + 1},${at + 1}`).join("\n")}\n`;
  const { folder, root, click, idOf } = await sourceFolder(t, { openHome, workbenchPost }, "定位", { "指南.md": guide, "清单.csv": csv, "src/app.ts": code });
  const file = (relative) => path.join(root, relative);
  const stamp = async (relative) => sha(await fs.readFile(file(relative)));
  const before = { ts: await stamp("src/app.ts"), md: await stamp("指南.md"), csv: await stamp("清单.csv") };
  const go = (hash) => t.page.evaluate((hash) => { location.hash = hash; }, hash.slice(hash.indexOf("#")));

  // ---------- code: line 40 ----------
  const tsId = idOfOpened(t, file("src/app.ts"));
  t.check(Boolean(tsId), "the code file opened by its path, its page's id in the Agent's address");
  let printed = t.gallery("open", file("src/app.ts"), "--line", "40", "--no-browser");
  t.check(printed.includes("定位：第 40 行") && printed.includes(`版本：${before.ts.slice(0, 8)}（`), "定位 and 版本 said", printed.slice(0, 600));
  let hash = userHash(printed);
  t.check(Boolean(hash) && hash.endsWith("?line=40"), "the address carries the line", String(hash));
  await go(hash);
  let frame = await shownFrame(t, waitFor, tsId, null, 20000);
  t.check(Boolean(frame), "its text page shown");
  let place = null;
  if (frame) {
    await waitFor(t, async () => (place = await placeOf(frame))?.from === 40, 10000);
    t.check(place?.from === 40 && place?.to === 40 && !place?.empty, "line 40 selected", JSON.stringify(place));
    t.check(place?.top >= 38 && place?.top <= 40, "and at the top of the window", JSON.stringify(place));
  }
  t.check((await t.page.evaluate(() => location.hash)).includes("?line=") === false, "the address is the document's own once it is open (a reload does not jump again)", await t.page.evaluate(() => location.hash));
  await shot(t, "line-40");

  // The page tells where the reader is: gallery status says it by the file's lines, with the version it is of.
  const statusOf = async (test, timeout = 10000) => {
    let entry = null;
    await waitFor(t, async () => (entry = JSON.parse(t.gallery("status", "--json")).last) && test(entry), timeout);
    return entry;
  };
  let entry = await statusOf((each) => each.selection?.lines?.line === 40);
  t.check(entry?.selection?.lines?.line === 40 && entry.selection.lines.endLine === 40 && entry.selection.lines.column === 1, "gallery status: the selection on line 40", JSON.stringify(entry?.selection));
  t.check(entry?.selection?.version === before.ts && entry.fileVersion === before.ts && entry.selection.blocks.length === 0 && entry.markdown === undefined, "its version the file's; no block", JSON.stringify(entry?.selection));
  const said = t.gallery("status");
  t.check(/\n {3}选中：「export const row40 = 40;/.test(said) && said.includes("app.ts:40:1 到 ") && said.includes(`版本：${before.ts.slice(0, 8)}（文件还是页面上这一版`), "and as the command says it", said.slice(0, 900));

  // ---------- a range, the address followed as a page loaded anew ----------
  printed = t.gallery("open", file("src/app.ts"), "--line", "60-63", "--no-browser");
  hash = userHash(printed);
  t.check(Boolean(hash) && hash.endsWith("?line=60-63"), "a range in the address", String(hash));
  await t.page.goto(`${t.home()}${hash.slice(hash.indexOf("#"))}`, { waitUntil: "load" });
  frame = await shownFrame(t, waitFor, tsId, null, 20000);
  if (frame) {
    await waitFor(t, async () => (place = await placeOf(frame))?.from === 60, 10000);
    t.check(place?.from === 60 && place?.to === 63 && !place?.empty, "lines 60 to 63 selected", JSON.stringify(place));
    entry = await statusOf((each) => each.selection?.lines?.line === 60);
    t.check(entry?.selection?.lines?.endLine === 63 && entry.selection.lines.column === 1 && entry.selection.length > 60, "gallery status: the range, its columns", JSON.stringify(entry?.selection));
    await shot(t, "range-60-63");

    // The reader's own move: the keyboard puts the caret on another line (not the command's selection any more).
    await frame.evaluate(() => document.querySelector(".cm-content").focus());
    await t.page.keyboard.press("ArrowDown");
    await t.page.keyboard.press("ArrowDown");
    place = await placeOf(frame);
    entry = await statusOf((each) => each.caret?.line === place.head && each.selection === null);
    t.check(entry?.caret?.line === place.head && entry.caret.column >= 1 && entry.caret.version === before.ts, "the reader's caret reported with its line and column", JSON.stringify({ caret: entry?.caret, place }));
    t.check(new RegExp(`\\n {3}光标在 .*app\\.ts:${place.head}:\\d+：`).test(t.gallery("status")), "and said by the command");
  }

  // ---------- a line the file has not, a place on a format with none ----------
  t.check(/问题：app\.ts 只有 120 行，没有第 121 行/.test(refusal(t, "open", file("src/app.ts"), "--line", "121", "--no-browser") ?? ""), "a line past the end refused");
  t.check(/没有标题可找/.test(refusal(t, "open", file("src/app.ts"), "--heading", "x", "--no-browser") ?? ""), "a heading of code refused");

  // ---------- Markdown: the heading ----------
  await click("指南.md");
  const mdId = await idOf("指南.md");
  printed = t.gallery("open", file("指南.md"), "--heading", "配置", "--no-browser");
  t.check(printed.includes(`定位：标题「配置」（第 ${headingLine} 行）在块 `) && printed.includes("版本："), "the heading found, its block said", printed.slice(0, 500));
  hash = userHash(printed);
  const block = /\/([a-z0-9]{8})$/.exec(hash ?? "")?.[1];
  t.check(Boolean(block), "its block in the address", String(hash));
  await t.page.goto(`${t.home()}${hash.slice(hash.indexOf("#"))}`, { waitUntil: "load" });
  frame = await shownFrame(t, waitFor, mdId, null, 20000);
  if (frame && block) {
    const shown = () => frame.evaluate((id) => {
      const node = document.querySelector(`[data-block-id="${id}"]`);
      if (!node) return null;
      const box = node.getBoundingClientRect();
      return { top: Math.round(box.top), text: node.textContent.trim().slice(0, 20), height: innerHeight };
    }, block);
    let seen = null;
    await waitFor(t, async () => (seen = await shown()) && seen.top >= 0 && seen.top + 20 < seen.height, 10000);
    t.check(seen?.text === "配置" && seen.top >= 0 && seen.top + 20 < seen.height, "the heading's block scrolled into view (it stood below the first screen)", JSON.stringify(seen));
    await shot(t, "heading");
  }
  t.check(/有 \d+ 个标题含/.test(refusal(t, "open", file("指南.md"), "--heading", "配", "--no-browser") ?? ""), "words several headings share are refused with their lines");

  // ---------- a CSV: its raw lines ----------
  await click("清单.csv");
  const csvId = await idOf("清单.csv");
  printed = t.gallery("open", file("清单.csv"), "--line", "5", "--no-browser");
  hash = userHash(printed);
  t.check(Boolean(hash) && hash.endsWith("?view=raw&line=5"), "the raw view's address with the line", String(hash));
  await go(hash);
  frame = await shownFrame(t, waitFor, csvId, "raw", 20000);
  if (frame) {
    await waitFor(t, async () => (place = await placeOf(frame))?.from === 5, 10000);
    t.check(place?.from === 5 && place?.to === 5 && !place?.empty, "line 5 of the raw lines selected", JSON.stringify({ place, hash: await t.page.evaluate(() => location.hash), src: await t.page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending])")?.src) }));
  } else t.check(false, "the raw view shown");

  // ---------- nothing of the files written ----------
  t.check((await stamp("src/app.ts")) === before.ts && (await stamp("指南.md")) === before.md && (await stamp("清单.csv")) === before.csv, "no file written by any of it");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}
