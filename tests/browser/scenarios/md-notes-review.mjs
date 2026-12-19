import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { settledOf, shownFrame, sourceFolder } from "./source-view.mjs";

// An Agent's done on a Markdown file's 批注 after its write (V15 of md-annotate, md-notes-review; docs/folders.md "Notes on a Markdown
// file"; 2026-12-16: no 待你确认, the user's "agent改好了提交了，就都归到已完成里面"): one whose marks alone it changed (bold made
// italic) and one whose words it changed, each 已完成 at once, its row in the list's 已完成 and quiet; 恢复为未处理 in its ··· opens
// it again; nothing of it writing the .md (its bytes and time, no commit sent). The 对比 that 待你确认 opened (the folder's
// `as=review`) is no longer asked by the page; tests/unit/md-notes.mjs keeps it. The notes are made and said done through the folder's
// route (the page's own way of making them is md-notes.mjs's, `gallery notes done` the command's): the page has to open them
// (md-notes-page) for the list to have them. GALLERY_MD_NOTES_REVIEW_SHOTS=<folder>: the pictures, light and dark.

const SHOTS = process.env.GALLERY_MD_NOTES_REVIEW_SHOTS ?? "";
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

const WEEKLY = [
  "# 周报", "",
  "## 进展", "",
  "第一段：项目按计划推进，接口联调完成。", "",
  "第二段：本周修了三个问题，其中**登录超时**最急。", "",
  "## 风险", "",
  "第三段：服务器扩容还没有批下来，需要再催一次。", "",
  "## 下周", "",
  "第四段：准备发布候选版本。", "",
].join("\n");
const stampOf = async (file) => `${createHash("sha256").update(await fs.readFile(file)).digest("hex")} ${(await fs.stat(file)).mtimeMs}`;

// The workbench's list of 批注 as it shows: its tabs, its rows and which are quiet (已完成).
const listNow = (t) => t.page.evaluate(() => {
  const list = document.querySelector(".annot-list");
  if (!list) return null;
  return {
    tabs: [...list.querySelectorAll(".annot-tab")].map((node) => `${node.dataset.tab}:${node.querySelector(".annot-tab-n")?.textContent}${node.classList.contains("on") ? "*" : ""}`).join(" "),
    rows: [...list.querySelectorAll(".menu-scroll .menu-item")].map((node) => node.querySelector(".mi-line")?.textContent ?? node.querySelector(".mi-label")?.textContent ?? ""),
    muted: [...list.querySelectorAll(".menu-scroll .menu-item")].map((node) => node.classList.contains("muted")),
  };
});
const press = (t, selector, words = "") => t.page.evaluate(({ selector, words }) => {
  const node = [...document.querySelectorAll(selector)].find((each) => each.textContent.includes(words));
  node?.click();
  return Boolean(node);
}, { selector, words });

export async function mdNotesReview(t, { openHome, waitFor, workbenchPost, clickAt }) {
  await t.page.setViewport({ width: 1280, height: 900 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "md-notes-review", { "周报.md": WEEKLY, "周报二.md": WEEKLY });
  const commits = [];
  t.page.on("request", (request) => { if (/\/__gallery\/edit\/commit/.test(request.url())) commits.push(request.url()); });
  const origin = new URL(t.home()).origin;
  const route = async (id, method, body = null) => {
    const { token } = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
    const response = await fetch(`${origin}/~${made.folder.id}/__gallery/edit/annotations${method === "GET" ? `?slug=${id}` : ""}`, {
      method, headers: { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": token }, ...(body ? { body: JSON.stringify({ slug: id, ...body }) } : {}),
    });
    return response.json();
  };
  const openList = async (until) => {
    if (!(await t.page.$(".annot-list"))) await clickAt(t, ".annot-btn");
    await waitFor(t, async () => until(await listNow(t)), 8000);
    return listNow(t);
  };
  const closeList = async () => {
    if (await t.page.$(".annot-list")) await t.page.evaluate(() => document.querySelector(".annot-btn")?.click());
    await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".annot-list")), 3000);
  };

  // A note on words, an Agent's write, its done: 已完成 at once; its row in the list's 已完成. Returns the list as that tab shows it.
  async function doneOf(relative, noteId, words, suggestion, write) {
    const file = path.join(made.root, relative);
    const id = await made.idOf(relative);
    await made.click(relative);
    const frame = await shownFrame(t, waitFor, id);
    t.check(Boolean(frame), `${relative}: the document shows`);
    if (!frame) return { file, list: null };
    const block = await frame.evaluate((words) => [...document.querySelectorAll("main [data-block-id]")].find((node) => node.textContent.includes(words))?.getAttribute("data-block-id") ?? null, words);
    t.check(Boolean(block), `${relative}: its paragraph's shadow id`);
    const put = await route(id, "POST", { put: { id: noteId, text: suggestion, anchor: { kind: "text", blocks: [block], quote: words, prefix: "", suffix: "" } } });
    t.check(put.ok === true, `${relative}: the note made`, JSON.stringify(put).slice(0, 300));
    await fs.writeFile(file, write(WEEKLY));
    await settledOf(t, file, id);
    t.check(await waitFor(t, async () => (await route(id, "GET")).items?.find((item) => item.id === noteId)?.lines?.start === 7, 10000), `${relative}: found after the Agent's write, on line 7`);
    const done = await route(id, "POST", { done: [noteId] });
    t.check(done.ok === true && done.items?.find((item) => item.id === noteId)?.status === "resolved", `${relative}: done, 已完成 at once`, JSON.stringify(done).slice(0, 300));
    const stamp = await stampOf(file);
    let list = await openList((now) => now?.tabs === "open:0* resolved:1");
    t.check(list?.tabs === "open:0* resolved:1", `${relative}: the tabs: 未处理 0, 已完成 1 (two tabs)`, JSON.stringify(list));
    t.check(await press(t, ".annot-list .annot-tab", "已完成"), `${relative}: 已完成 pressed`);
    list = await openList((now) => now?.tabs === "open:0 resolved:1*" && now.rows.includes(suggestion));
    t.check(JSON.stringify(list?.rows) === JSON.stringify([suggestion]) && list.muted[0] === false, `${relative}: its row there, drawn as any row (not muted since the 2026-12-16 visual check)`, JSON.stringify(list));
    return { file, id, stamp, list };
  }

  // Its marks alone (bold made italic), and its words changed: each 已完成, nothing to confirm.
  const marks = await doneOf("周报.md", "mdrv0001", "登录超时", "这个词不用加粗", (text) => text.replace("**登录超时**", "*登录超时*"));
  await shoot(t, "1-marks");
  await closeList();
  t.check((await stampOf(marks.file)) === marks.stamp, "the .md as the Agent left it: the list and its done wrote nothing of it");
  const words = await doneOf("周报二.md", "mdrv0002", "登录超时", "说清楚修好没有", (text) => text.replace("其中**登录超时**最急", "其中**登录超时**已经修好"));
  await shoot(t, "2-words");
  // 恢复为未处理 in its ···: open again.
  await t.page.evaluate((words) => [...document.querySelectorAll(".annot-list .menu-scroll .menu-item")].find((node) => node.textContent.includes(words))?.querySelector(".mi-more")?.click(), "说清楚修好没有");
  t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .mi-label")].some((node) => node.textContent === "恢复为未处理")), 3000), "its ···: 恢复为未处理");
  await t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "恢复为未处理")?.click());
  t.check(await waitFor(t, async () => (await route(words.id, "GET")).items?.find((each) => each.id === "mdrv0002")?.status === "open", 6000), "恢复为未处理: open again");
  await t.press("Escape");
  await closeList();
  const after = await openList((now) => now?.tabs === "open:1* resolved:0");
  t.check(after?.tabs === "open:1* resolved:0", "the tabs: 未处理 1, 已完成 0", JSON.stringify(after));
  await closeList();
  t.check((await stampOf(words.file)) === words.stamp, "the .md as the Agent left it");
  t.check(commits.length === 0, "no commit sent", JSON.stringify(commits));
}
