import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { gbkBytes } from "./markdown-large-raw.mjs";
import { SOURCE_VIEW, cardOf, ctrlAltM, dragSource, listRows, marksOf, rowAction, selectionOf } from "./md-notes-source.mjs";
import { sourceFolder } from "./source-view.mjs";

// 批注 on a Markdown file shown as its text (V12; docs/folders.md "Notes on a Markdown file"): past 2 MB (3 MB) and not UTF-8 (GBK),
// each with notes kept from before. Past 2 MB: each note's words looked for in the file's lines by the server, a window at a time in
// a worker (found once: a dot at the lines its words are on now, the words marked; not found: its lines as kept, said 行号可能过期 in
// the list, no dot), the workbench's list in the order of their lines, 定位 (one found, and one whose lines may be out of date: its
// lines all the same, said so), 复制批注 (the sentence of a file shown as its text, a found one's lines, a stale one's said), 标为已完成,
// 删除这条批注; none made: the selection's button greyed, its tip, its press and Ctrl+Alt+M and the editor's menu saying why. GBK:
// none looked for, each as kept, stale, located by its last lines, deleted. A file past 2 MB with no annotations.json: nothing asked
// of its notes (D14). The .md files the same bytes and time throughout, no commit and no source-edit sent, no note made.
// GALLERY_MD_NOTES_RAW_SHOTS=<folder>: the pictures, light and dark.

const SHOTS = process.env.GALLERY_MD_NOTES_RAW_SHOTS ?? "";
async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const value of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]);
    await t.sleep(500);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${value}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(250);
}

const HEAD = ["# 很长的笔记", "", "开头一段，**很重要**的话在这里。", "", "第二段说明要改的地方。", "", "## 正文", ""];
const FILLER = "普通的一行字，只为把这个文件撑到超过两兆。\n";
const COUNT = Math.ceil(3_000_000 / Buffer.byteLength(FILLER));
const TAIL = ["", "## 结尾", "", "最后一段的字在这里。", ""];
const BIG = `${HEAD.join("\n")}\n${FILLER.repeat(COUNT)}${TAIL.join("\n")}\n`;
const LAST = HEAD.length + COUNT + 4; // the line of 最后一段的字
const GBK_TEXT = "# 旧的笔记\n\n这是用 GBK 编码保存的一份笔记。\n\n## 第二节\n\n里面有字。\n";
const at = "2026-12-15T08:00:00.000Z";
const note = (id, text, quote, place = null) => ({ id, created: at, updated: at, text, anchor: { kind: "text", blocks: [], quote, prefix: "", suffix: "" }, status: "open", ...(place ? { place } : {}) });
const BIG_NOTES = [
  // Its lines kept of another version (line 3): found at line 5 now.
  note("rawn0001", "写得具体一点", "要改的地方", { startLine: 3, endLine: 3, exact: true, version: "0000000000000000" }),
  // No place kept: found through the file's ** marks.
  note("rawn0002", "去掉加粗", "很重要的话"),
  // Its words are not in the file: its lines as kept, stale.
  note("rawn0003", "补回来", "已经删掉的一句", { startLine: 6, endLine: 6, exact: true, version: "1111111111111111" }),
  // Past 3 MB, in the file's last window.
  note("rawn0004", "结尾再写一句", "最后一段的字"),
];
const GBK_NOTES = [note("rawn0005", "改一下", "里面有字", { startLine: 7, endLine: 7, exact: true, version: "2222222222222222" })];
const stampOf = async (file) => `${createHash("sha256").update(await fs.readFile(file)).digest("hex")} ${(await fs.stat(file)).mtimeMs}`;

// The frame of the page of `id` shown in the report area (a file shown as its text: at its own address) once its text is.
async function rawFrame(t, waitFor, id, timeout = 40000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    const src = await t.page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending])")?.src.replace("?ahead", "") ?? "");
    if (!src || !src.includes(`/generated/${id}.html`) || src.includes("?view=")) return false;
    const frame = t.page.frames().find((each) => !each.isDetached() && each.url() === src);
    if (!frame) return false;
    const ok = await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(".cm-content"))).catch(() => false);
    if (ok) found = frame;
    return ok;
  }, timeout);
  return found;
}
// The selection's 批注 button: shown, greyed (aria-disabled), where.
const addOf = (frame) => frame.evaluate(() => {
  const button = document.querySelector("[data-tv-note-add]");
  if (!button || button.hidden) return null;
  const rect = button.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, disabled: button.getAttribute("aria-disabled") === "true", color: getComputedStyle(button).color };
});
const tipOf = (frame) => frame.evaluate(() => document.querySelector(".ge-tip")?.textContent ?? "");
const menuRow = (frame, words) => frame.evaluate((words) => {
  const row = [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((node) => node.querySelector(".ge-pop-label")?.textContent === words);
  const note = row?.nextElementSibling?.classList.contains("ge-pop-note") ? row.nextElementSibling.textContent : "";
  return row ? { disabled: Boolean(row.disabled), note } : null;
}, words);
const watchToasts = (t) => t.page.evaluate(() => {
  window.__toastsSaid = [];
  if (window.__toastsWatched) return;
  window.__toastsWatched = true;
  new MutationObserver(() => {
    for (const node of document.querySelectorAll(".toast")) {
      const text = node.textContent;
      if (text && window.__toastsSaid.at(-1) !== text) window.__toastsSaid.push(text);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
});
const toasts = (t) => t.page.evaluate(() => (window.__toastsSaid ?? []).join(" | "));
const catchCopies = (t) => t.page.evaluate(() => {
  window.__copied = null;
  navigator.clipboard.write = async (items) => { window.__copied = await (await items[0].getType("text/plain")).text(); };
  navigator.clipboard.writeText = async (text) => { window.__copied = text; };
});
const copiedNow = (t) => t.page.evaluate(() => window.__copied);
const openList = async (t, waitFor) => {
  if (!(await t.page.$(".annot-list"))) await t.page.evaluate(() => document.querySelector(".annot-btn")?.click());
  const open = await waitFor(t, async () => Boolean(await t.page.$(".annot-list")), 4000);
  await t.sleep(300); // (where it opens: its rows still)
  return open;
};
// A row of the workbench's list pressed once it shows (its notes read).
const pressListRow = async (t, { waitFor, noteListRow }, label) => {
  const shown = await waitFor(t, () => t.page.evaluate((label) => [...document.querySelectorAll(".annot-list .menu-item")].some((node) => node.textContent.includes(label)), label), 6000);
  if (shown) await noteListRow(t, label);
  return shown;
};
// The workbench's list closed: Esc in the workbench's own window (the keys of the page's frame are the page's), its button pressed again
// where it stays.
const closeList = async (t) => {
  for (let tries = 0; tries < 3 && (await t.page.$(".annot-list")); tries++) {
    await t.page.evaluate(() => { if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });
    await t.page.keyboard.press("Escape");
    await t.sleep(400);
    if ((await t.page.$(".annot-list")) && tries === 1) await t.page.evaluate(() => document.querySelector(".annot-btn")?.click());
  }
  await t.sleep(200);
};

export async function mdNotesRaw(t, context) {
  const { openHome, waitFor, workbenchPost } = context;
  await t.page.setViewport({ width: 1440, height: 900 });
  const gbk = Buffer.from(await gbkBytes(GBK_TEXT));
  const made = await sourceFolder(t, { openHome, workbenchPost }, "md-notes-raw", { "大.md": BIG, "旧.md": gbk, "空大.md": BIG });
  const ids = { big: await made.idOf("大.md"), gbk: await made.idOf("旧.md"), none: await made.idOf("空大.md") };
  const notesFile = (id) => path.join(t.root, "data", "documents", id, "annotations.json");
  for (const [id, items] of [[ids.big, BIG_NOTES], [ids.gbk, GBK_NOTES]]) {
    await fs.mkdir(path.dirname(notesFile(id)), { recursive: true });
    await fs.writeFile(notesFile(id), `${JSON.stringify({ v: 1, items }, null, 2)}\n`);
  }
  const kept = async (id) => { const held = await fs.readFile(notesFile(id), "utf8").catch(() => null); return held === null ? [] : JSON.parse(held).items; };
  const files = { big: path.join(made.root, "大.md"), gbk: path.join(made.root, "旧.md"), none: path.join(made.root, "空大.md") };
  const stamps = { big: await stampOf(files.big), gbk: await stampOf(files.gbk), none: await stampOf(files.none) };
  const sent = [];
  const asked = [];
  t.page.on("request", (request) => {
    const url = request.url();
    if (/\/__gallery\/(edit\/commit|folder\/source-edit)/.test(url)) sent.push(url);
    if (url.includes("/__gallery/edit/annotations")) asked.push({ url, body: request.postData() ?? "" });
  });
  const same = async (label) => {
    const now = { big: await stampOf(files.big), gbk: await stampOf(files.gbk), none: await stampOf(files.none) };
    t.check(JSON.stringify(now) === JSON.stringify(stamps) && sent.length === 0, `${label}: the .md files the same bytes and time, no commit, no source-edit`, JSON.stringify(sent));
  };
  await watchToasts(t);

  // ---------- past 2 MB ----------
  await made.click("大.md");
  const big = await rawFrame(t, waitFor, ids.big);
  t.check(Boolean(big), "the 3 MB file: its raw text page");
  if (!big) return;
  t.check(await big.evaluate(() => Boolean(document.querySelector('[data-tv-fallback="large"]'))), "its line saying why (past 2 MB)");
  // Dots at the lines its words are on now (5, not the 3 kept; 3 through the marks), none for the one not found; the words marked.
  t.check(await waitFor(t, async () => { const dots = (await marksOf(big)).dots; return dots.includes(3) && dots.includes(5); }, 20000), "dots at the lines their words are on now", JSON.stringify(await marksOf(big)));
  const marks = await marksOf(big);
  t.check(!marks.dots.includes(6), "none for the one whose words are not in the file", JSON.stringify(marks));
  t.check(marks.words.includes("要改的地方") && marks.words.join("").includes("很重要"), "their words marked", JSON.stringify(marks));
  // The workbench's list: in the order of their lines, each one's lines; the one not found its kept lines, said out of date.
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".annot-btn"))), 6000), "the top bar's 批注 shows");
  t.check(await openList(t, waitFor), "the list opens");
  t.check(await waitFor(t, async () => (await listRows(t))?.filter((row) => row.label).length === 4, 8000), "the list has the four", JSON.stringify(await listRows(t)));
  const rows = ((await listRows(t)) ?? []).filter((row) => row.label);
  t.check(rows.map((row) => row.label).join() === "去掉加粗,写得具体一点,补回来,结尾再写一句", "in the order of their lines", rows.map((row) => row.label).join());
  const detail = (label) => rows.find((row) => row.label === label)?.detail ?? "";
  t.check(detail("写得具体一点").includes("第 5 行") && !detail("写得具体一点").includes("可能过期") && !detail("写得具体一点").includes("整块"), "found: the line its words are on", detail("写得具体一点"));
  t.check(detail("补回来").includes("第 6 行") && detail("补回来").includes("行号可能过期"), "not found: its kept line, out of date", detail("补回来"));
  t.check(detail("结尾再写一句").includes(`第 ${LAST} 行`), "past 3 MB: its line", detail("结尾再写一句"));
  await shoot(t, "1-list");
  // 定位 one found past 3 MB: its line selected, its card beside it.
  await pressListRow(t, context, "结尾再写一句");
  t.check(await waitFor(t, async () => (await selectionOf(big)).fromLine === LAST, 6000), "定位: its line selected", JSON.stringify(await selectionOf(big)));
  t.check(await waitFor(t, async () => (await cardOf(big))?.value === "结尾再写一句", 4000), "its card beside it", JSON.stringify(await cardOf(big)));
  t.check(await waitFor(t, async () => (await marksOf(big)).hot.join("") === "最后一段的字", 4000), "its words marked the stronger", JSON.stringify(await marksOf(big)));
  await t.page.keyboard.press("Escape");
  await closeList(t);
  // 定位 the stale one: its kept lines, said so.
  t.check(await openList(t, waitFor), "the list again");
  await pressListRow(t, context, "补回来");
  t.check(await waitFor(t, async () => (await selectionOf(big)).fromLine === 6, 6000), "定位 one out of date: its kept line selected", JSON.stringify(await selectionOf(big)));
  t.check(await waitFor(t, async () => (await toasts(t)).includes("行号可能过期"), 4000), "said its lines may be out of date", await toasts(t));
  t.check(await waitFor(t, async () => (await cardOf(big))?.where.includes("行号可能过期"), 4000), "its card says so too", JSON.stringify(await cardOf(big)));
  await shoot(t, "2-stale");
  await big.evaluate(() => document.querySelector(".cm-content").focus());
  await t.page.keyboard.press("Escape");
  await closeList(t);
  // 复制批注: the sentence of a file shown as its text once, a found one's lines, a stale one's said.
  await catchCopies(t);
  t.check(await openList(t, waitFor), "the list for 复制批注");
  await pressListRow(t, context, "复制批注");
  t.check(await waitFor(t, async () => Boolean(await copiedNow(t)), 10000), "复制批注 copied", await toasts(t));
  const copied = (await copiedNow(t)) ?? "";
  t.check(copied.includes("这个文件现在只能看原文（超过 2 MB），批注的位置是按原文在文件里找的"), "the file shown as its text, its notes looked for by their words", copied.slice(0, 400));
  t.check(/大\.md:5\n/.test(copied) && /大\.md:6 · 行号可能过期\n/.test(copied) && new RegExp(`大\\.md:${LAST}\\n`).test(copied), "each one's lines, the stale one's said", copied);
  await closeList(t);

  // None made: the selection's button greyed, its tip; pressed, Ctrl+Alt+M and the editor's menu say why; nothing sent.
  await dragSource(t, big, "普通的一行字");
  const add = await addOf(big);
  t.check(Boolean(add) && add.disabled, "the selection's 批注 button, greyed", JSON.stringify(add));
  const box = await (await big.frameElement()).boundingBox();
  if (add) {
    await t.page.mouse.move(box.x + add.x - 30, box.y + add.y, { steps: 2 });
    await t.page.mouse.move(box.x + add.x, box.y + add.y, { steps: 3 });
    t.check(await waitFor(t, async () => (await tipOf(big)) === "这个文件太大，只能看已有的批注", 3000), "its tip says why", await tipOf(big));
    await shoot(t, "3-refused");
    await t.page.mouse.click(box.x + add.x, box.y + add.y);
    await t.sleep(400);
    t.check(!(await cardOf(big)), "pressed: no card");
  }
  await ctrlAltM(t);
  t.check(!(await cardOf(big)) && !(await t.page.$(".annot-list")), "Ctrl+Alt+M: no card, not the list");
  t.check(await waitFor(t, async () => (await toasts(t)).includes("这个文件太大，只能看已有的批注"), 4000), "said why", await toasts(t));
  const words = await big.evaluate((VIEW) => { const view = eval(VIEW); const main = view.state.selection.main; return view.coordsAtPos(main.from); }, SOURCE_VIEW); // eslint-disable-line no-eval
  await t.page.mouse.click(box.x + words.left + 4, box.y + (words.top + words.bottom) / 2, { button: "right" });
  t.check(await waitFor(t, async () => Boolean(await menuRow(big, "批注")), 3000), "the editor's menu has 批注");
  const row = await menuRow(big, "批注");
  t.check(row?.disabled && row.note === "这个文件太大，只能看已有的批注", "greyed, saying why", JSON.stringify(row));
  await shoot(t, "4-menu");
  await t.page.keyboard.press("Escape");
  await t.sleep(300);
  t.check(!asked.some((each) => each.body.includes('"put"')), "no note sent to be made", JSON.stringify(asked.map((each) => each.body)).slice(0, 300));
  t.check((await kept(ids.big)).length === 4, "four kept", JSON.stringify(await kept(ids.big)).slice(0, 300));

  // 标为已完成 (its dot put away: nothing of a resolved one drawn but from the list's row, the user's 2026-12-17), 删除这条批注 (its dot gone).
  t.check(await rowAction(t, context, "写得具体一点", "标为已完成") && await waitFor(t, async () => (await kept(ids.big)).find((item) => item.id === "rawn0001")?.status === "resolved", 6000), "标为已完成: resolved");
  t.check(await waitFor(t, async () => { const now = await marksOf(big); return !now.dots.includes(5) && !now.doneDots.includes(5) && now.dots.includes(3); }, 6000), "its dot put away, the other's there", JSON.stringify(await marksOf(big)));
  await closeList(t);
  t.check(await rowAction(t, context, "去掉加粗", "删除这条批注") && await waitFor(t, async () => !(await kept(ids.big)).some((item) => item.id === "rawn0002"), 6000), "删除这条批注: gone");
  t.check(await waitFor(t, async () => !(await marksOf(big)).dots.includes(3), 6000), "its dot gone", JSON.stringify(await marksOf(big)));
  await closeList(t);
  // annotations.json's places as they were: none written for what was found.
  const place = (await kept(ids.big)).find((item) => item.id === "rawn0001")?.place;
  t.check(place?.startLine === 3 && place.version === "0000000000000000", "its kept place as it was (none written for the lines found)", JSON.stringify(place));
  await same("past 2 MB");

  // ---------- not UTF-8 ----------
  await made.click("旧.md");
  const old = await rawFrame(t, waitFor, ids.gbk);
  t.check(Boolean(old), "the GBK file: its raw text page");
  if (!old) return;
  t.check(await openList(t, waitFor), "its list");
  t.check(await waitFor(t, async () => (await listRows(t))?.some((each) => each.label === "改一下"), 8000), "its note listed", JSON.stringify(await listRows(t)));
  const gbkRow = (await listRows(t)).find((each) => each.label === "改一下");
  t.check(gbkRow?.detail.includes("第 7 行") && gbkRow.detail.includes("行号可能过期"), "none looked for: its kept line, out of date", gbkRow?.detail);
  t.check((await marksOf(old)).dots.length === 0, "no dot (its lines may be others)", JSON.stringify(await marksOf(old)));
  await pressListRow(t, context, "改一下");
  t.check(await waitFor(t, async () => (await selectionOf(old)).fromLine === 7, 6000), "定位: its kept line", JSON.stringify(await selectionOf(old)));
  await closeList(t);
  await old.evaluate(() => document.querySelector(".cm-content").focus());
  await t.page.keyboard.press("Escape");
  t.check(await waitFor(t, async () => !(await cardOf(old)), 3000), "Esc: its card closed", JSON.stringify(await cardOf(old)));
  await old.evaluate((VIEW) => { const view = eval(VIEW); view.dispatch({ selection: { anchor: 0 } }); }, SOURCE_VIEW); // eslint-disable-line no-eval
  await dragSource(t, old, "里面有字");
  t.check((await selectionOf(old)).text.includes("里面有字"), "its words selected", JSON.stringify(await selectionOf(old)));
  const oldAdd = await addOf(old);
  t.check(Boolean(oldAdd) && oldAdd.disabled, "its button greyed", JSON.stringify(oldAdd));
  const oldBox = await (await old.frameElement()).boundingBox();
  if (oldAdd) {
    await t.page.mouse.move(oldBox.x + oldAdd.x - 30, oldBox.y + oldAdd.y, { steps: 2 });
    await t.page.mouse.move(oldBox.x + oldAdd.x, oldBox.y + oldAdd.y, { steps: 3 });
    t.check(await waitFor(t, async () => (await tipOf(old)) === "这个文件不是 UTF-8，只能看已有的批注", 3000), "its tip: not UTF-8", await tipOf(old));
    await shoot(t, "5-encoding");
  }
  t.check(await rowAction(t, context, "改一下", "删除这条批注") && await waitFor(t, async () => (await kept(ids.gbk)).length === 0, 6000), "deleted");
  await closeList(t);
  await same("not UTF-8");

  // ---------- past 2 MB, no annotations.json: nothing asked of its notes (D14) ----------
  const before = asked.length;
  await made.click("空大.md");
  const none = await rawFrame(t, waitFor, ids.none);
  t.check(Boolean(none), "the file with no notes: its raw text page");
  await t.sleep(1500);
  t.check(asked.slice(before).length === 0, "nothing asked of its notes", JSON.stringify(asked.slice(before)));
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".annot-btn")))), "no 批注 in the top bar");
  t.check(!(await fs.stat(notesFile(ids.none)).then(() => true, () => false)), "no annotations.json made for it");
  await same("no notes");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}
