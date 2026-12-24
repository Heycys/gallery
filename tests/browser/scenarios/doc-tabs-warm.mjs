// Pages kept out of sight as the reader goes from tab to tab (src/workbench/app/features/report/ReportView.tsx keepsPage, keep.ts;
// session/sessionStore.ts attachSession's keepPrevious; docs/workbench.md "Kept pages"; what may not go wrong with them:
// kept-pages.mjs). A browser told it is the desktop app's window as doc-tabs-identity.mjs tells it, a folder with three Markdown
// documents and a Gallery document, opened in tabs:
// - a Markdown document's tab left for another: its page kept (data-warm: hidden, inert, not shown), the page shown the other one's
//   alone; its tab again: the same page swapped in (not loaded again), the Gallery document's page kept in its turn;
// - words typed in it and its tab left at once: in the file, no dot on the tab, the page kept all the same;
// - its file written by another program while it is kept: its tab again shows the other program's paragraph and the reader's words;
// - more documents left: each kept beside the others, one page to a document;
// - a tab given another document by a plain click in the sidebar: what it showed before is kept too, and a click brings it back;
// - a kept page's tab closed by its ×: no page more, the one shown as it was.
import fs from "node:fs/promises";
import { shownFrame, sourceFolder } from "./source-view.mjs";

const WINDOWS_BUTTONS = 137; // Windows: the three buttons' room at the right (doc-tabs-bar.mjs)

async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    if (window !== window.top) return;
    window.galleryDesktop = { titleBar: "overlay", platform: "win32", setTitleBar() {}, confirmClose: async () => true };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - buttons, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
  }, WINDOWS_BUTTONS);
}

const NATIVE = "3f3f3f3f-0000-4000-8000-0000000000c2";
const galleryDoc = (title) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="${NATIVE}">
<title>${title}</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
  <p>访谈了五位用户。</p>
</main>
</body>
</html>
`;
const LONG = `# 长文\n\n${Array.from({ length: 40 }, (_, index) => `段落 ${index + 1}：一些字。`).join("\n\n")}\n`;

const call = (t, name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);
// Every frame of the report area: its address, the mark the scenario put on it, whether kept, loading or shown, inert, visible.
// Those of this scenario's folder alone (`own`): the first document the workbench opened by itself is kept too.
let own = "";
const framesNow = (t) => t.page.evaluate((own) => [...document.querySelectorAll("iframe.report-frame")].filter((node) => (node.getAttribute("src") ?? "").includes(own)).map((node) => ({
  src: node.getAttribute("src") ?? "", mark: node.dataset.testMark ?? "", warm: node.hasAttribute("data-warm"), pending: node.hasAttribute("data-pending"),
  inert: node.inert, visibility: getComputedStyle(node).visibility,
})), own);
const shownMark = async (t) => (await framesNow(t)).find((frame) => !frame.pending)?.mark ?? null;
const markShown = (t, mark) => t.page.evaluate((mark) => {
  const frame = document.querySelector("iframe.report-frame:not([data-pending])");
  if (frame) frame.dataset.testMark = mark;
  return Boolean(frame);
}, mark);
const tabsNow = (t) => t.page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab")].map((node) => ({
  id: node.dataset.tab, key: node.dataset.key ?? "", active: node.getAttribute("aria-selected") === "true",
  dot: node.querySelector(".doc-tab-dot")?.className.replace("doc-tab-dot", "").trim() ?? "",
})));
const tabOf = async (t, id) => (await tabsNow(t)).find((tab) => tab.key.endsWith(`/${id}`)) ?? null;
// The middle of the tab of file `id` (its × with `close`, the pointer over the tab first so that the × shows), clicked.
async function clickTab(t, id, close = false) {
  const point = (close) => t.page.evaluate((id, close) => {
    const tab = [...document.querySelectorAll(".topbar .doc-tab")].find((node) => (node.dataset.key ?? "").endsWith(`/${id}`));
    const rect = (close ? tab?.querySelector(".doc-tab-close") : tab)?.getBoundingClientRect();
    return rect && rect.width ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
  }, id, close);
  const middle = await point(false);
  if (!middle) return false;
  await t.page.mouse.move(middle.x, middle.y);
  await t.sleep(120);
  const target = close ? await point(true) : middle;
  if (!target) return false;
  await t.page.mouse.click(target.x, target.y);
  return true;
}
// The caret at the end of the block of the page holding `words`, the page focused.
const caretAtEnd = (frame, words) => frame.evaluate((words) => {
  const node = [...document.querySelectorAll("[data-block-id]")].find((each) => each.textContent.includes(words));
  if (!node) return false;
  node.scrollIntoView({ block: "center" });
  globalThis.__galleryPrepareNear?.(node);
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  node.closest("[contenteditable]")?.focus();
  return true;
}, words);

export async function docTabsWarm(t, { openHome, waitFor, workbenchPost }) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1280, height: 800 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "warm", { "长文.md": LONG, "短文.md": "# 短文\n\n短的一段。\n", "另一篇.md": "# 另一篇\n\n另一篇的一段。\n", "访谈纪要.html": galleryDoc("访谈纪要") });
  own = made.folder.id;
  const file = `${made.root}/长文.md`;
  const entryOf = (relative) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, `.section[data-folder="${made.folder.id}"] .row.folder-doc[data-path="${relative}"]`);
  for (const name of ["短文.md", "另一篇.md", "访谈纪要.html"]) await t.page.waitForSelector(`.section[data-folder="${made.folder.id}"] .row.folder-doc[data-path="${name}"]`, { timeout: 10000 });
  const long = await made.idOf("长文.md");
  const short = await made.idOf("短文.md");
  const interview = await made.idOf("访谈纪要.html");
  const another = await made.idOf("另一篇.md");
  const warmOnes = async () => (await framesNow(t)).filter((frame) => frame.warm);
  const settled = (count) => waitFor(t, async () => (await framesNow(t)).length === count, 8000);

  // 长文 opened, then 访谈纪要 in a new tab: 长文's page kept, hidden, the Gallery document's the one shown.
  await made.click("长文.md");
  let doc = await shownFrame(t, waitFor, long);
  t.check(Boolean(doc), "长文 shown");
  if (!doc) return;
  await t.sleep(1500); // the page may load itself again as it opens
  doc = await shownFrame(t, waitFor, long);
  if (!doc) return void t.check(false, "长文 still shown");
  await markShown(t, "long");
  t.check(await call(t, "openReport", await entryOf("访谈纪要.html"), { intent: "new" }), "访谈纪要 in a new tab");
  t.check(Boolean(await shownFrame(t, waitFor, interview)), "访谈纪要 shown");
  await settled(2);
  let frames = await framesNow(t);
  let kept = frames.filter((frame) => frame.warm);
  t.check(kept.length === 1 && kept[0].mark === "long" && kept[0].pending && kept[0].inert && kept[0].visibility === "hidden", "长文's page kept: hidden, inert, not shown", JSON.stringify(frames));
  t.check(frames.filter((frame) => !frame.pending).length === 1 && frames.find((frame) => !frame.pending)?.src.includes(`/${interview}.html`), "one page shown: 访谈纪要's", JSON.stringify(frames));

  // 长文's tab again: the same page swapped in at once, not loaded again; 访谈纪要's page kept in its turn (a Gallery document's too).
  await t.sleep(800);
  await markShown(t, "interview");
  const began = Date.now();
  t.check(await clickTab(t, long), "长文's tab clicked");
  t.check(await waitFor(t, async () => (await shownMark(t)) === "long", 5000), "长文's own page shown again (the kept one)", JSON.stringify(await framesNow(t)));
  const back = Date.now() - began;
  await settled(2);
  frames = await framesNow(t);
  const back1 = frames.find((frame) => frame.mark === "long");
  t.check(back1 && !back1.warm && !back1.inert && back1.visibility === "visible", "长文's shown, not inert", JSON.stringify(frames));
  t.check(frames.length === 2 && frames.some((frame) => frame.mark === "interview" && frame.warm && frame.inert), "访谈纪要's page kept in its turn", JSON.stringify(frames));
  t.check(back < 4000, `back within the time (${back} ms)`);
  t.check(!doc.isDetached() && (await doc.evaluate(() => document.body.textContent.includes("段落 40"))), "the page the scenario held is the one shown");

  // Words typed and the tab left at once: in the file, no dot; the page kept all the same.
  t.check(await caretAtEnd(doc, "段落 3：一些字。"), "the caret at the end of 段落 3");
  await t.page.keyboard.type("热页里打的字");
  await t.sleep(80);
  t.check(await clickTab(t, interview), "访谈纪要's tab clicked at once");
  t.check(Boolean(await shownFrame(t, waitFor, interview)), "访谈纪要 shown");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("段落 3：一些字。热页里打的字"), 8000), "the words in the file", (await fs.readFile(file, "utf8")).slice(0, 120));
  await settled(2);
  await t.sleep(300);
  t.check((await tabOf(t, long))?.dot === "", "no dot on 长文's tab", JSON.stringify(await tabsNow(t)));
  kept = await warmOnes();
  t.check(kept.length === 1 && kept[0].mark === "long" && (await shownMark(t)) === "interview", "长文's page kept after its words were written, 访谈纪要's own page shown", JSON.stringify(await framesNow(t)));

  // Its file written by another program while kept: its tab again shows the paragraph and the reader's words.
  const written = (await fs.readFile(file, "utf8")).replace("段落 40：一些字。", "段落 40：一些字。\n\nAgent 写的一段。");
  await fs.writeFile(file, written);
  await t.sleep(1500);
  t.check(await clickTab(t, long), "长文's tab again");
  doc = await shownFrame(t, waitFor, long);
  t.check(Boolean(doc) && await waitFor(t, () => doc.evaluate(() => document.body.textContent.includes("Agent 写的一段") && document.body.textContent.includes("热页里打的字")).catch(() => false), 10000),
    "the other program's paragraph and the reader's words shown", JSON.stringify(await framesNow(t)));
  await t.sleep(1000);
  const text = await fs.readFile(file, "utf8");
  t.check(text.includes("Agent 写的一段") && text.includes("热页里打的字") && text.split("热页里打的字").length === 2, "the file has both, the reader's words once", text.slice(-80));
  await settled(2);

  // 短文 in a new tab (长文 kept), then 访谈纪要's tab (短文 kept beside it).
  t.check(await call(t, "openReport", await entryOf("短文.md"), { intent: "new" }), "短文 in a new tab");
  t.check(Boolean(await shownFrame(t, waitFor, short)), "短文 shown");
  await t.sleep(1200);
  await markShown(t, "short");
  t.check(await clickTab(t, interview), "访谈纪要's tab");
  t.check(Boolean(await shownFrame(t, waitFor, interview)), "访谈纪要 shown");
  await settled(3);
  kept = await warmOnes();
  t.check(kept.length === 2 && [long, short].every((id) => kept.filter((frame) => frame.src.includes(`/${id}.html`)).length === 1), "长文's page and 短文's kept, one each", JSON.stringify(await framesNow(t)));

  // 短文's tab, then 另一篇 (open in no tab) by a plain click in the sidebar, which gives 短文's tab another document: 短文's page kept though no tab holds it.
  t.check(await clickTab(t, short), "短文's tab");
  t.check(await waitFor(t, async () => (await shownMark(t)) === "short", 5000), "短文's kept page shown", JSON.stringify(await framesNow(t)));
  await made.click("另一篇.md");
  t.check(Boolean(await shownFrame(t, waitFor, another)), "另一篇 shown in 短文's tab");
  await settled(4);
  t.check(!(await tabOf(t, short)) && (await warmOnes()).some((frame) => frame.mark === "short"), "短文 in no tab, its page kept", JSON.stringify({ tabs: await tabsNow(t), frames: await framesNow(t) }));
  await t.sleep(1200);
  await made.click("短文.md");
  t.check(await waitFor(t, async () => (await shownMark(t)) === "short", 5000), "a click in the sidebar: 短文's own page again", JSON.stringify(await framesNow(t)));
  await made.click("另一篇.md");
  t.check(Boolean(await shownFrame(t, waitFor, another)), "另一篇 shown again");

  // 访谈纪要's tab (另一篇 kept), then 另一篇's tab closed by its ×: the kept page gone.
  await t.sleep(1200);
  t.check(await clickTab(t, interview), "访谈纪要's tab");
  t.check(Boolean(await shownFrame(t, waitFor, interview)), "访谈纪要 shown");
  await settled(4);
  kept = await warmOnes();
  t.check(kept.length === 3 && kept.some((frame) => frame.src.includes(`/${another}.html`)), "另一篇's page kept", JSON.stringify(await framesNow(t)));
  t.check(await clickTab(t, another, true), "另一篇's × pressed");
  t.check(await waitFor(t, async () => !(await tabOf(t, another)), 5000), "its tab closed", JSON.stringify(await tabsNow(t)));
  frames = await framesNow(t);
  const shown = frames.filter((frame) => !frame.pending);
  t.check(shown.length === 1 && shown[0].src.includes(`/${interview}.html`) && frames.length <= 4, "访谈纪要's page shown as it was, no page more", JSON.stringify(frames));
}
