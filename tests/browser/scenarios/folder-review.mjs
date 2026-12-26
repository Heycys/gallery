import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A local folder's Markdown written outside, reviewed and kept as Gallery's documents are (stage P3b of
// the local folders; docs/folders.md "The review"): the user's word, "外部改了文件时，和gallery原本的
// 红绿 diff的各种逻辑一样，设置里面的"显示差异"按钮控制的就是全局的这个功能". Markdown versions of agentChangesShown,
// agentChangesAccept, agentChangesRevert, agentChangesOwnEdits, agentChangesBefore (folderReviewMarks, folderReviewRevert),
// the words added and taken out in a narrow table's cell (folderReviewBreaks),
// what changed that shows nowhere on the page (folderReviewHidden: 「文件里还有页面上看不到的改动 · 查看」 and the file's
// lines), 显示变更 off (folderReviewOff), of historyVersions (folderHistory: 历史版本 in the top bar's ···, the versions
// the .md's text, 外部 for someone else's, a version's page, 恢复), of agentPull's taking in place with a writer that
// empties the file first (folderHalfWritten), a rename outside the open tab follows (folderRenamedOutside), and the
// sidebar's dot for a document opened before (folderUpdatedDot).

const NOTE = "# 审阅\n\n第一段，原来的字，读者会在这里写。\n\n第二段，原来的字，外面会改这一段的词。\n\n第三段，外面会删掉这一段。\n\n第四段，一直不变的结尾。\n";

// A folder of notes registered, 显示变更 on (the harness has it off), its review.md's page opened on its own (the editor started).
async function openNote(t, { openHome, workbenchPost }, { text = NOTE, marks = true, name = "review.md" } = {}) {
  const root = path.join(t.root, "notes");
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, name), text);
  await fs.writeFile(path.join(root, "other.md"), "# 另一篇\n\n另一篇笔记。\n");
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await t.page.evaluate((on) => localStorage.setItem("gallery:preferences", JSON.stringify({ editFrame: true, showChanges: on })), marks);
  const show = async (name) => {
    const doc = await t.page.evaluate(async ({ id, name }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === name)?.id ?? null, { id: folder.id, name });
    t.check(/^[a-z2-7]{26}$/.test(doc ?? ""), "its document's id");
    await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
    await t.ready();
    return doc;
  };
  const doc = await show(name);
  const file = () => fs.readFile(path.join(root, name), "utf8");
  const write = (next) => fs.writeFile(path.join(root, name), next);
  return { folder, doc, file, write, root, show };
}
const changesBar = (t) => t.page.evaluate(() => { const bar = document.querySelector(".ge-changes"); return bar && !bar.hidden ? bar.textContent : ""; });
const marksOf = (t) => t.page.evaluate(() => ({
  halos: document.querySelectorAll('.ge-diff-halo[data-ge-overlay="changes"]').length,
  added: CSS.highlights.has("ge-diff-add") ? [...CSS.highlights.get("ge-diff-add")].map((range) => range.toString()) : [],
  words: [...document.querySelectorAll("main .ge-diff-del[data-ge-gone-words]")].map((node) => node.getAttribute("data-ge-gone-words")),
  ghosts: [...document.querySelectorAll('.ge-diff-ghost[data-ge-overlay="changes"]')].filter((node) => node.isConnected).map((node) => node.textContent),
}));
const clickBar = (t, action) => t.page.click(`.ge-changes button[data-action="${action}"]`);

// Someone else's write marked as an Agent's is on a Gallery document, in the folder's words (外部修改), and 确认 ends it.
export async function folderReviewMarks(t, context) {
  const { waitFor } = context;
  const { write } = await openNote(t, context);
  await t.sleep(500);
  t.check(!(await changesBar(t)), "the file as first opened: nothing marked, no bar");
  const shown = t.reloaded();
  await write(NOTE.replace("外面会改这一段的词", "外面改过了这一段里的几个词").replace("第三段，外面会删掉这一段。\n\n", "").replace("第四段", "外面加的一段，新的。\n\n第四段"));
  await shown;
  t.check(t.lastShown === "pull", "taken in where the page stands", t.lastShown);
  t.check(await waitFor(t, async () => (await changesBar(t)).includes("外部修改"), 8000), "the bar says 外部修改", await changesBar(t));
  const bar = await changesBar(t);
  t.check(!bar.includes("Agent") && bar.includes("撤回") && bar.includes("确认"), "never the Agent; 撤回 and 确认", bar);
  t.check(!bar.includes("看不到的改动"), "nothing hidden said", bar);
  t.check(await waitFor(t, async () => { const now = await marksOf(t); return now.halos >= 1 && now.added.length > 0 && now.ghosts.length >= 1; }, 5000), "the paragraph added green, the words changed marked, the paragraph deleted a ghost", JSON.stringify(await marksOf(t)));
  const tip = await t.page.evaluate(() => document.querySelector('.ge-changes button[data-action="revert"]').getAttribute("aria-description"));
  t.check(tip === "撤回这些外部修改，你自己的修改会保留", "撤回 says what it does in the folder's words", tip);
  await clickBar(t, "accept");
  t.check(await waitFor(t, async () => !(await changesBar(t)), 3000), "确认: the bar goes");
  t.check(await waitFor(t, async () => { const now = await marksOf(t); return now.halos === 0 && now.added.length === 0 && now.ghosts.length === 0; }, 3000), "and the marks");
}

// The words added and those taken out beside them in a narrow table (the website's "Beijing trip", 2026-12-25: columns 146px wide,
// their names held together by no-break spaces, "Temple of HeavenF | orbidden City"), in a paragraph and in Chinese: a line breaks between the two, each run whole on its line
// where it fits; on one line, and in Chinese, they stand as they did without the break. The break is drawn only: none of it in the
// blocks' text, a selection's or the file.
const TRIP = ({ one, two, park, bill, visit, sight, gone }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>Beijing trip</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">Beijing trip</h1></header>
  <div class="doc-table-wrap" data-block-id="t0000001"><table class="doc-table">
    <thead><tr><th style="--doc-column-width: 146px">Day 1</th><th style="--doc-column-width: 146px">Day 2</th><th style="--doc-column-width: 146px">第三天</th></tr></thead>
    <tbody><tr><td>${one}</td><td>${two}</td><td>${sight}</td></tr><tr><td>${park}</td><td>Nanluoguxiang</td><td>南锣鼓巷</td></tr></tbody>
  </table></div>
  <p data-block-id="p0000001">The bill is ¥${bill} today.</p>
  <p data-block-id="p0000002">We visit the ${visit} first.</p>
  <p data-block-id="p0000003">Words kept${gone}.</p>
  <p data-block-id="p0000004">第一天去${sight}，然后回酒店。</p>
</main>
</body>
</html>
`;
const HELD = { heaven: "Temple\u00a0of\u00a0Heaven", street: "Qianmen\u00a0Street" };
const TRIP_WAS = { one: "Forbidden City", two: HELD.heaven, park: "Jingshan Park", bill: "1,250.00 (12.5%)", visit: "Forbidden City", sight: "故宫博物院", gone: " that were removed" };
const TRIP_NOW = { one: HELD.heaven, two: "Forbidden City", park: HELD.street, bill: "1,480.00 (14.8%)", visit: "Temple of Heaven", sight: "天坛公园", gone: "" };

export async function folderReviewBreaks(t, context) {
  const { waitFor } = context;
  const { write, file, root, show } = await openNote(t, context, { text: TRIP(TRIP_WAS), name: "trip.html" });
  const shown = t.reloaded();
  await write(TRIP(TRIP_NOW));
  await shown;
  t.check(await waitFor(t, async () => (await marksOf(t)).words.length === 9, 8000), "the words taken out show", JSON.stringify(await marksOf(t)));
  // Each block with one: its text and what a selection of it says; its height; the lines of the words added and of those taken out
  // (their boxes with a width) as drawn, and with the break taken off them.
  const drawn = () => t.page.evaluate(() => {
    const boxes = (from) => [...from.getClientRects()].filter((rect) => rect.width > 0.5).map((rect) => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }));
    const blocks = [...new Set([...document.querySelectorAll("main .ge-diff-del")].map((node) => node.closest("td, p")))];
    const look = (block) => ({
      height: block.getBoundingClientRect().height,
      runs: [...block.querySelectorAll(".ge-diff-del")].map((node) => ({
        gone: boxes(node),
        added: boxes([...CSS.highlights.get("ge-diff-add")].find((range) => range.endContainer === node.previousSibling && range.endOffset === node.previousSibling.length) ?? document.createRange()),
      })),
    });
    return blocks.map((block) => {
      const selection = getSelection();
      selection.selectAllChildren(block);
      const said = selection.toString();
      selection.removeAllRanges();
      const nodes = [...block.querySelectorAll(".ge-diff-del")];
      const breaks = nodes.map((node) => node.hasAttribute("data-ge-gone-break"));
      const now = look(block);
      for (const node of nodes) node.removeAttribute("data-ge-gone-break");
      const without = look(block);
      nodes.forEach((node, index) => node.toggleAttribute("data-ge-gone-break", breaks[index]));
      return { text: block.textContent, said, breaks, now, without };
    });
  });
  const blocks = await drawn();
  const of = (text) => blocks.find((block) => block.text.includes(text));
  for (const text of [HELD.heaven, "Forbidden City", HELD.street]) {
    const block = blocks.find((each) => each.text === text);
    const [run] = block?.now.runs ?? [];
    t.check(run?.added.length === 1 && run.gone.length === 1 && run.gone[0].top >= run.added[0].bottom - 2, `a cell 146px wide: "${text}" whole on its line, the words taken out on the next`, JSON.stringify(block));
    t.check(block?.without.runs[0].added.length + block.without.runs[0].gone.length > 2, "without the break one of the two was broken", JSON.stringify(block?.without));
  }
  for (const [text, what] of [["The bill is", "numbers changed"], ["We visit the", "both on one line in a paragraph"]]) {
    const block = of(text);
    t.check(block?.breaks.every(Boolean) && JSON.stringify(block.now) === JSON.stringify(block.without) && block.now.runs.every((run) => run.gone.length === 1 && Math.abs(run.gone[0].left - run.added[0].right) < 0.6), `${what}: no gap, nothing moved, the height the same`, JSON.stringify(block));
  }
  t.check(of("Words kept")?.breaks[0] === true && JSON.stringify(of("Words kept").now) === JSON.stringify(of("Words kept").without), "words only taken out after a space: the space drawn as it was", JSON.stringify(of("Words kept")));
  for (const block of blocks.filter((each) => each.text.includes("天坛公园"))) t.check(!block.breaks.some(Boolean), "Chinese: no break of ours", JSON.stringify(block.breaks));
  t.check(blocks.length === 8 && blocks.every((block) => !/\u200b/.test(block.text + block.said)), "none of it in the blocks' text or a selection's", JSON.stringify(blocks.map((block) => [block.text, block.said])));
  // Written in beside them, the file holds the words alone.
  await t.caret("We visit the", { after: "We visit" });
  await t.type(" only");
  await t.settle();
  const saved = await file();
  t.check(saved.includes("We visit only the Temple of Heaven first.") && !/\u200b|&#8203;|&ZeroWidthSpace;/.test(saved), "typed in: none of it in the file", saved);
  if (process.env.GALLERY_REVIEW_SHOTS) await t.page.screenshot({ path: path.join(process.env.GALLERY_REVIEW_SHOTS, "review-breaks.png") });

  // A Markdown note's property the same, its value held to the width of such a cell.
  const note = (place) => `---\nplace: ${place}\nnumber: ${place === HELD.heaven ? "1,480" : "1,250"}\n---\n\n# Trip\n`;
  await fs.writeFile(path.join(root, "trip.md"), note("Forbidden City"));
  await t.sleep(500);
  await show("trip.md");
  await t.sleep(500);
  const taken = t.reloaded();
  await fs.writeFile(path.join(root, "trip.md"), note(HELD.heaven));
  await taken;
  await t.page.click(".doc-md-front summary");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelectorAll(".doc-md-table .doc-md-del").length === 2), 5000), "a note's properties: the words taken out show");
  const property = await t.page.evaluate(() => [...document.querySelectorAll(".doc-md-table .doc-md-del")].map((node) => {
    const cell = node.closest(".doc-md-cell");
    const boxes = (each) => [...each.getClientRects()].filter((rect) => rect.width > 0.5).map((rect) => [rect.left, rect.top, rect.right, rect.bottom].map(Math.round));
    const wide = { added: boxes(node.previousElementSibling), gone: boxes(node) };
    cell.style.width = "127px";
    cell.style.flex = "none";
    const narrow = { added: boxes(node.previousElementSibling), gone: boxes(node) };
    cell.style.width = cell.style.flex = "";
    return { breaks: node.hasAttribute("data-break"), text: cell.textContent, wide, narrow };
  }));
  t.check(property.every(({ breaks, wide }) => breaks && wide.gone.length === 1 && wide.gone[0][1] === wide.added[0][1] && Math.abs(wide.gone[0][0] - wide.added[0][2]) <= 1), "in a wide cell beside each other, no gap", JSON.stringify(property));
  const [place] = property;
  t.check(place.narrow.added.length === 1 && place.narrow.gone.length === 1 && place.narrow.gone[0][1] >= place.narrow.added[0][3] - 4 && property.every(({ text }) => !/\u200b/.test(text)), "in a narrow one each whole on its line", JSON.stringify(property));
}

// The reader's own words written during the review are theirs (the baseline takes them); 撤回 writes the file as it was
// before the outside write, the reader's words in it; 撤销 brings the outside write back, and its review.
export async function folderReviewRevert(t, context) {
  const { waitFor } = context;
  const { write, file } = await openNote(t, context);
  const shown = t.reloaded();
  await write(NOTE.replace("外面会改这一段的词", "外面改过了这一段里的几个词"));
  await shown;
  t.check(await waitFor(t, async () => /外部修改.*\+1/.test(await changesBar(t)), 8000), "under review: one paragraph changed", await changesBar(t));
  await t.caret("第一段", { after: "读者会在这里写" });
  await t.type("（读者写的）");
  await t.settle();
  t.check((await file()).includes("读者会在这里写（读者写的）"), "the reader's words saved", await file());
  await t.sleep(2000);
  t.check(/\+1/.test(await changesBar(t)) && !(await marksOf(t)).added.some((words) => words.includes("读者写的")), "the reader's words never marked as the outside's", JSON.stringify(await marksOf(t)));
  const back = t.reloaded();
  await clickBar(t, "revert");
  await back;
  const reverted = await file();
  t.check(reverted === NOTE.replace("读者会在这里写", "读者会在这里写（读者写的）"), "撤回: the file as before the outside write, the reader's words in it", reverted);
  t.check(await waitFor(t, async () => (await changesBar(t)).includes("已撤回外部修改"), 5000), "the bar says it was reverted, with 撤销", await changesBar(t));
  const again = t.reloaded();
  await clickBar(t, "undo");
  await again;
  t.check((await file()).includes("外面改过了这一段里的几个词") && (await file()).includes("（读者写的）"), "撤销: the outside write back", await file());
  t.check(await waitFor(t, async () => (await changesBar(t)).includes("外部修改") && !(await changesBar(t)).includes("已撤回"), 12000), "and its review", `${await changesBar(t)} / ${JSON.stringify(await t.page.evaluate(async () => { const parts = location.pathname.split("/"); const base = "/" + parts[1]; const slug = parts[3].replace(".html", ""); const { token } = await (await fetch("/__gallery/workspace/info")).json(); return (await (await fetch(`${base}/__gallery/edit/changes`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, action: "read" }) })).json()).pending; }).catch((error) => error.message))}`);
  // The page as it was before the outside write: the green number off.
  await t.page.click(".ge-changes .ge-changes-plus");
  const frame = await waitFor(t, () => t.page.evaluate(() => {
    const node = document.querySelector("iframe.ge-changes-before:not([data-pending])");
    try { return node?.contentDocument?.querySelector("main")?.textContent.includes("外面会改这一段的词") ?? false; } catch { return false; }
  }), 8000);
  t.check(frame, "the page as it was before, the folder's page drawn by its format");
  t.check(await t.page.evaluate(() => document.querySelector("iframe.ge-changes-before")?.title === "外部修改前的样子"), "named in the folder's words");
  await t.page.click(".ge-changes .ge-changes-plus");
}

// What changed of the file that shows nowhere on the page (a link's definition, the line endings): a review all the same,
// its bar saying so, 查看 showing the file's lines; 撤回 writes the file back as it was.
export async function folderReviewHidden(t, context) {
  const { waitFor } = context;
  const { write, file } = await openNote(t, context);
  await write(`${NOTE}\n[site]: https://example.com/site\n`);
  t.check(await waitFor(t, async () => (await changesBar(t)).includes("文件里还有页面上看不到的改动"), 8000), "the bar says the file has changes the page does not show", await changesBar(t));
  const bar = await changesBar(t);
  t.check(bar.includes("外部修改") && bar.includes("查看") && !/[+−]\d/.test(bar), "no block counted, 查看 offered", bar);
  t.check((await marksOf(t)).halos === 0, "nothing marked on the page");
  await clickBar(t, "view-lines");
  t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".ge-lines .ge-lines-row")].some((row) => row.dataset.kind === "add" && row.textContent.includes("[site]: https://example.com/site"))), 5000), "查看: the line added, in its green");
  const rows = await t.page.evaluate(() => [...document.querySelectorAll(".ge-lines .ge-lines-row")].map((row) => `${row.dataset.kind} ${row.textContent}`));
  t.check(rows.length > 0 && rows.length <= 6 && rows.every((row) => !row.includes("第一段")), "the lines around it only, the rest folded", JSON.stringify(rows));
  await t.press("Escape");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".ge-lines")?.hidden !== false), 2000), "Esc closes it");
  // The line endings too, said apart.
  await write((await file()).replace(/\n/g, "\r\n"));
  await t.sleep(2500);
  await clickBar(t, "view-lines");
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".ge-lines .ge-lines-facts")?.textContent.includes("LF 改成了 CRLF") ?? false), 5000), "the line endings said apart", await t.page.evaluate(() => document.querySelector(".ge-lines")?.textContent));
  await t.press("Escape");
  const back = t.reloaded();
  await clickBar(t, "revert");
  await back.catch(() => {});
  t.check(await waitFor(t, async () => (await file()) === NOTE, 5000), "撤回: the file byte for byte as it was", JSON.stringify(await file()));
}

// 显示变更 off (设置): as on a Gallery document, nothing marked, no bar, the review kept quietly.
export async function folderReviewOff(t, context) {
  const { write } = await openNote(t, context, { marks: false });
  const shown = t.reloaded();
  await write(NOTE.replace("外面会改这一段的词", "外面改过了这一段里的几个词"));
  await shown;
  await t.sleep(1500);
  t.check(!(await changesBar(t)), "no bar");
  const marks = await marksOf(t);
  t.check(marks.halos === 0 && marks.added.length === 0, "nothing marked", JSON.stringify(marks));
  t.check(await t.page.evaluate(() => document.querySelector("main").textContent.includes("外面改过了这一段里的几个词")), "the page shows the file");
}

// The workbench's frame showing the folder's document `doc`, once its page is drawn, or null.
async function folderFrame(t, waitFor, folder, doc, timeout = 15000) {
  let found = null;
  const came = await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/~${folder.id}/generated/${doc}.html`) || frame.isDetached()) continue;
      const element = await frame.frameElement().catch(() => null);
      const shown = element && (await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false));
      if (shown && (await frame.evaluate(() => Boolean(document.querySelector("[data-doc-ready]"))).catch(() => false))) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return came ? found : null;
}
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;
// The folder registered in the workbench, its document `name` opened in its frame.
async function openInWorkbench(t, { openHome, waitFor, workbenchPost }, name = "review.md") {
  const root = path.join(t.root, "notes");
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "review.md"), NOTE);
  await fs.writeFile(path.join(root, "other.md"), "# 另一篇\n\n另一篇笔记。\n");
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, name), { timeout: 10000 });
  const doc = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id.split("/")[1] ?? null, docRow(folder, name));
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
  const frame = await folderFrame(t, waitFor, folder, doc);
  t.check(Boolean(frame), "opened in the workbench");
  return { folder, doc, frame, root, file: (which = name) => fs.readFile(path.join(root, which), "utf8") };
}

// 历史版本 of a folder's document (the top bar's ···): its versions the .md's own text, someone else's said 外部, a version's
// page drawn by its format, 恢复 writing it back.
export async function folderHistory(t, context) {
  const { waitFor, dialogTitle } = context;
  const { page } = t;
  const { folder, doc, root, file } = await openInWorkbench(t, context);
  await fs.writeFile(path.join(root, "review.md"), NOTE.replace("第四段，一直不变的结尾。", "第四段，一直不变的结尾。\n\n外面后来加的一段。"));
  await waitFor(t, async () => Boolean(await (await folderFrame(t, waitFor, folder, doc, 500))?.evaluate(() => document.querySelector("main").textContent.includes("外面后来加的一段")).catch(() => false)), 15000);
  await t.sleep(500);
  await page.mouse.move(5, 600);
  await page.click('.tb-right [aria-label="操作"]');
  await page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  const labels = await page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((node) => node.textContent));
  t.check(labels.slice(0, 5).join() === "复制页面内容,复制底稿路径,演示视图,历史版本,在文件夹中显示" && labels.indexOf("字体与布局") > 3, "更多操作: history follows copy actions, before file and layout controls", JSON.stringify(labels));
  await page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "历史版本").click());
  await page.waitForSelector(".hist-dialog .hist-item", { timeout: 10000 });
  await t.sleep(300);
  const listed = await page.evaluate(() => [...document.querySelectorAll(".hist-item")].map((node) => ({ id: node.dataset.id, text: node.textContent })));
  t.check(listed.length >= 2, "the versions listed", JSON.stringify(listed.map(({ text }) => text)));
  t.check(listed[0].text.includes("当前") && listed[0].text.includes("外部") && !listed[0].text.includes("Agent") && listed[0].text.includes("改写了文件") && listed[0].text.includes("外面后来加的一段"), "the newest: someone else's, said 外部, its block", listed[0].text);
  const shownText = () => page.evaluate(() => { const frame = document.querySelector(".hist-frame:not([data-pending])"); try { return frame?.contentDocument?.querySelector("main")?.textContent ?? ""; } catch { return ""; } });
  t.check(await waitFor(t, async () => (await shownText()).includes("第四段") && !(await shownText()).includes("外面后来加的一段"), 10000), "the version before it shown as its page", await shownText());
  await page.click(`.hist-item[data-id="${listed[1].id}"]`);
  await page.click(".hist-restore");
  t.check((await dialogTitle(t)) === "恢复到这一版？", "it asks first", await dialogTitle(t));
  await page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].find((node) => node.textContent === "恢复").click());
  t.check(await waitFor(t, async () => (await file()) === NOTE, 8000), "恢复: the .md as that version's text, byte for byte", JSON.stringify(await file()));
  t.check(await waitFor(t, async () => !(await (await folderFrame(t, waitFor, folder, doc, 500))?.evaluate(() => document.querySelector("main").textContent.includes("外面后来加的一段")).catch(() => true)), 10000), "the page shows it");
}

// A writer that empties the file, then writes it whole a moment later (past the quiet time): the page never shows it empty
// (held half written, 10 s at most), and takes the whole write in where it stands.
export async function folderHalfWritten(t, context) {
  const { write } = await openNote(t, context, { marks: false });
  await t.page.evaluate(() => { window.__notReloaded = true; });
  await write("");
  let empty = false;
  for (let at = 0; at < 10; at++) {
    await t.sleep(250);
    if (await t.page.evaluate(() => !document.querySelector("main")?.textContent.includes("第一段"))) empty = true;
  }
  t.check(!empty, "never shown empty while the file is");
  const shown = t.reloaded();
  await write(NOTE.replace("外面会改这一段的词", "外面写完了这一段"));
  await shown;
  t.check(t.lastShown === "pull" && (await t.page.evaluate(() => window.__notReloaded === true)), "the whole write taken in where the page stands", t.lastShown);
  t.check(await t.page.evaluate(() => document.querySelector("main").textContent.includes("外面写完了这一段")), "its words on the page");
}

// Renamed outside while open: the tab follows the document by its id, its row shows the new name, the reader's words go on
// into the renamed file.
export async function folderRenamedOutside(t, context) {
  const { waitFor } = context;
  const { page } = t;
  const { folder, doc, root, frame } = await openInWorkbench(t, context);
  await frame.evaluate(() => { window.__kept = true; });
  await fs.rename(path.join(root, "review.md"), path.join(root, "renamed.md"));
  t.check(await waitFor(t, () => page.evaluate((selector) => Boolean(document.querySelector(selector)), docRow(folder, "renamed.md")), 10000), "the row shows the new name");
  const row = await page.evaluate((selector) => document.querySelector(selector)?.dataset.id, docRow(folder, "renamed.md"));
  t.check(row === `~${folder.id}/${doc}`, "the same document (its id)", row);
  t.check(await page.evaluate((selector) => document.querySelector(selector)?.classList.contains("selected"), docRow(folder, "renamed.md")), "still the open one");
  const still = await folderFrame(t, waitFor, folder, doc, 5000);
  t.check(Boolean(still), "its page still open");
  await still.evaluate(() => {
    const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent.includes("第一段"));
    host.focus();
    const range = document.createRange();
    range.selectNodeContents(host);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await page.keyboard.type("改名以后写的");
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(root, "renamed.md"), "utf8")).includes("改名以后写的"), 10000), "the reader's words written into the renamed file");
  t.check(!(await fs.access(path.join(root, "review.md")).then(() => true, () => false)), "nothing written at the old name");
}

// Someone else writes a document opened before while another is open: its row's dot, said in the folder's words.
export async function folderUpdatedDot(t, context) {
  const { waitFor } = context;
  const { page } = t;
  const { folder, root } = await openInWorkbench(t, context);
  await t.sleep(800);
  await page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "other.md"));
  await t.sleep(1500);
  await fs.writeFile(path.join(root, "review.md"), NOTE.replace("第四段", "外面加的一段。\n\n第四段"));
  t.check(await waitFor(t, () => page.evaluate((selector) => Boolean(document.querySelector(`${selector} .row-new`)), docRow(folder, "review.md")), 12000), "its row's dot");
  const label = await page.evaluate((selector) => document.querySelector(`${selector} .row-new`)?.getAttribute("aria-label"), docRow(folder, "review.md"));
  t.check(label === "刚在外部修改过", "said in the folder's words", label);
  const toast = await page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");
  t.check(toast.includes("刚在外部修改过") && !toast.includes("Agent"), "the toast too", toast);
  await page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "review.md"));
  t.check(await waitFor(t, () => page.evaluate((selector) => !document.querySelector(`${selector} .row-new`), docRow(folder, "review.md")), 5000), "opened: the dot goes");
}
