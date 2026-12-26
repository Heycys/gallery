// Pages kept out of sight once the reader left them, and pages started before the click is over (docs/workbench.md "Kept pages",
// "Loaded ahead"; src/workbench/app/features/report/ReportView.tsx keepsPage, stillFresh; src/editor/page/resting.mjs;
// src/server/page-rest.mjs; src/workbench/app/state/ahead.ts). One window with one tab, documents opened by their rows in the sidebar.
//
// keptPages, what may not go wrong:
// - going back shows the page itself (not loaded again), where the reader left it, its caret and its undo with it; it holds no
//   connection and draws nothing while it is kept, and no sound goes on in it; gallery status says the page shown alone;
// - its file written meanwhile (by a program, by another window): the first frame the reader sees has the new words, and the file is
//   never written back; the same of a document renamed that a page block of it names, of its look changed, and of a picture of it
//   written again whose name the text spells as Gallery writes it (a space as %20, the rest as it is);
// - the theme changed meanwhile: shown in it; its file moved or gone: its page let go;
// - a page holding someone else's (an embed), a table's page: not kept; a split window keeps none.
// keptPagesNot: words that could not be saved (the server refusing them) and a conflict's card: not kept, and nothing lost, the words
//   back in the page loaded anew, or listed there as not saved; the workbench's own trash and its folder removed: the page let go.
// leftUnsavedNotice: what the window says of words that met a conflict as the page was left: the document's name and where they are
//   kept, with 打开, over the document gone to; the page's own words (at the lower left) only while the reader is on it
//   (back before the swap: those again); nothing once its card is settled; its side of a split view closed: named too.
// openedAhead:
// - the pointer resting on a row has the server make its page: no frame, no opening, nothing of the file or of gallery status; a sweep
//   over the rows asks for none; none while the reader's words wait to be saved; the keyboard on a row as the pointer;
// - a press starts the page, out of sight; a drag, another button, Esc and a release elsewhere take it away and nothing was opened; a
//   click shows that very page, which edits and saves as any; an .html never opened before shows too;
// - a file's own row pressed in its 源码 with words just typed starts nothing: the document view's first frame has them.
import fs from "node:fs/promises";
import path from "node:path";
import { png } from "./folder-web.mjs";
import { shownFrame, sourceFolder, toggle } from "./source-view.mjs";

const native = (at) => `3f3f3f3f-0000-4000-8000-0000000054${at}`;
const galleryDoc = (title, id, body) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="${id}">
<title>${title}</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
${body}
</main>
</body>
</html>
`;
const long = (name) => `# ${name}\n\n${Array.from({ length: 60 }, (_, index) => `${name}的段落 ${index + 1}：一些字，再写几句话，好让它长一点。`).join("\n\n")}\n`;
// A second of silence: a WAV of 8,000 samples.
function silence() {
  const data = Buffer.alloc(8000, 128);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0); head.writeUInt32LE(36 + data.length, 4); head.write("WAVEfmt ", 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(8000, 24); head.writeUInt32LE(8000, 28); head.writeUInt16LE(1, 32); head.writeUInt16LE(8, 34); head.write("data", 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

const framesNow = (t) => t.page.evaluate(() => [...document.querySelectorAll("iframe.report-frame")].map((node) => ({
  src: node.getAttribute("src") ?? "", mark: node.dataset.testMark ?? "", warm: node.hasAttribute("data-warm"), pending: node.hasAttribute("data-pending"), ahead: node.hasAttribute("data-ahead"),
})));
const markShown = (t, mark) => t.page.evaluate((mark) => { document.querySelector("iframe.report-frame:not([data-pending])").dataset.testMark = mark; }, mark);
const shownMark = async (t) => (await framesNow(t)).find((frame) => !frame.pending)?.mark ?? null;
const keptOf = async (t, id) => (await framesNow(t)).find((frame) => frame.warm && frame.src.includes(`/${id}.html`)) ?? null;
const frameOf = async (t, id) => {
  const handle = await t.page.$(`iframe.report-frame[src*="/${id}.html"]`);
  return handle ? handle.contentFrame() : null;
};
const statusNow = (t) => t.page.evaluate(async () => {
  const { token } = await (await fetch("/__gallery/workspace/info")).json();
  return (await fetch("/__gallery/workspace/status", { headers: { "X-Gallery-Token": token } })).json();
});
const rowPoint = (t, folder, name) => t.page.evaluate((selector) => {
  const row = document.querySelector(selector);
  row?.scrollIntoView({ block: "nearest" });
  const rect = row?.querySelector(".row-title")?.getBoundingClientRect();
  return rect ? { x: rect.left + Math.min(20, rect.width / 2), y: rect.top + rect.height / 2 } : null;
}, `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`);
// Every event stream any page of the window opened, for as long as it is open.
const watchStreams = (t) => t.page.evaluateOnNewDocument(() => {
  let all = [];
  try { all = window.top.__streams ??= []; } catch { return; } // a sandboxed frame: none of Gallery's
  const Own = window.EventSource;
  window.EventSource = class extends Own { constructor(...args) { super(...args); all.push(this); } };
});
const streamsNow = (t) => t.page.evaluate(() => window.__streams.filter((stream) => { try { return stream.readyState !== 2; } catch { return false; } }).map((stream) => stream.url.replace(/^.*?\/__gallery/, "")));
// What the shown page of document `id` said in each frame drawn, from the switch to it on: whether it had `words`.
const watchFrames = (t, id, words) => t.page.evaluate((id, words) => {
  const seen = (window.__seen = []);
  const until = performance.now() + 4000;
  const look = () => {
    const frame = document.querySelector("iframe.report-frame:not([data-pending])");
    if (frame?.src.includes(`/${id}.html`)) seen.push(frame.contentDocument.body?.textContent.includes(words) ?? false);
    if (performance.now() < until && !window.__stopSeen) requestAnimationFrame(look);
  };
  window.__stopSeen = false;
  requestAnimationFrame(look);
}, id, words);
const seenNow = (t) => t.page.evaluate(() => { window.__stopSeen = true; return window.__seen; });
const caretAtEnd = (frame, words) => frame.evaluate((words) => {
  const node = [...document.querySelectorAll("[data-block-id], [data-ge-block], main p")].find((each) => each.textContent.includes(words) && !each.querySelector("p"));
  if (!node) return false;
  node.scrollIntoView({ block: "center" });
  globalThis.__galleryPrepareNear?.(node);
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  (node.closest("[contenteditable]") ?? node.querySelector("[contenteditable]"))?.focus();
  return true;
}, words);

export async function keptPages(t, { openHome, waitFor, workbenchPost }) {
  await watchStreams(t);
  await t.page.setViewport({ width: 1280, height: 800 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "kept", {
    "甲.md": long("甲"), "乙.md": long("乙"), "丙.md": "# 丙\n\n短的一篇。\n", "表.csv": "id,city\n1,上海\n",
    "主页.html": galleryDoc("主页", native("01"), '  <p>见 <a class="doc-link-mention" href="另一页.html">另一页</a>。</p>\n  <p>主页的一段。</p>'),
    "另一页.html": galleryDoc("另一页", native("02"), "  <p>另一页的一段。</p>"),
    "声音.html": galleryDoc("声音", native("03"), '  <p>有声音的一段。</p>\n  <figure><audio controls src="声.wav"></audio></figure>'),
    "有图.md": "# 有图\n\n有图的一段。\n\n![图](我的%20图.png)\n",
    "嵌入.html": galleryDoc("嵌入", native("04"), '  <p>嵌着别人的一段。</p>\n  <figure class="doc-embed"><iframe src="https://example.invalid/" title="别人的页面"></iframe></figure>'),
  });
  await fs.writeFile(path.join(made.root, "声.wav"), silence());
  await fs.writeFile(path.join(made.root, "我的 图.png"), png(40, 40, [200, 60, 60]));
  const ids = {};
  for (const name of ["甲.md", "乙.md", "丙.md", "主页.html", "另一页.html", "声音.html", "有图.md", "嵌入.html", "表.csv"]) {
    await waitFor(t, async () => (ids[name] = await made.idOf(name)), 8000);
  }
  const file = (name) => path.join(made.root, name);
  const go = async (name) => {
    await made.click(name);
    const frame = await shownFrame(t, waitFor, ids[name]);
    t.check(Boolean(frame), `${name} shown`);
    return frame;
  };
  const edits = async (frame) => waitFor(t, () => frame.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => false), 8000);
  const rests = async (name) => waitFor(t, async () => {
    const frame = (await keptOf(t, ids[name])) && await frameOf(t, ids[name]);
    return frame ? frame.evaluate(() => document.documentElement.hasAttribute("data-doc-resting")).catch(() => false) : false;
  }, 6000);

  // ---------- back to the page itself, where it was ----------
  let first = await go("甲.md");
  if (!first) return;
  await edits(first);
  await t.sleep(1200);
  t.check(await caretAtEnd(first, "甲的段落 40："), "the caret at the end of 段落 40");
  await t.page.keyboard.type("读者的字");
  t.check(await waitFor(t, async () => (await fs.readFile(file("甲.md"), "utf8")).includes("读者的字"), 8000), "typed words saved");
  await t.sleep(400);
  await markShown(t, "甲");
  await first.evaluate(() => { window.__ticks = 0; const loop = () => { window.__ticks += 1; requestAnimationFrame(loop); }; loop(); });
  // An endless animation, and a transition the reader leaves in its middle (as the column's slide for the first 批注).
  await first.evaluate(async () => {
    window.__endless = document.querySelector("main").animate([{ outlineOffset: "0px" }, { outlineOffset: "1px" }], { duration: 700, iterations: Infinity });
    const title = document.querySelector("main h1");
    title.style.cssText += "; transition: outline-offset 60s linear; outline-offset: 0px";
    getComputedStyle(title).outlineOffset;
    title.style.outlineOffset = "8px";
  });
  const at = await first.evaluate(() => Math.round(scrollY));
  await go("乙.md");
  t.check(await rests("甲.md"), "甲's page kept, at rest", JSON.stringify(await framesNow(t)));
  const ticks = await first.evaluate(() => window.__ticks);
  await t.sleep(500);
  t.check((await first.evaluate(() => window.__ticks)) === ticks, "nothing of it draws while it is kept");
  t.check(await first.evaluate(() => window.__endless.playState === "paused"), "an animation of its waits");
  let streams = await streamsNow(t);
  t.check(!streams.some((url) => url.includes(ids["甲.md"])) && streams.some((url) => url.includes(ids["乙.md"])), "it holds no connection: 乙's alone, and the workbench's", JSON.stringify(streams));
  const status = JSON.stringify(await statusNow(t));
  t.check(status.includes(ids["乙.md"]) && !status.includes(ids["甲.md"]), "gallery status says 乙 alone", status.slice(0, 400));
  await go("甲.md");
  t.check((await shownMark(t)) === "甲" && !first.isDetached(), "甲's own page again", JSON.stringify(await framesNow(t)));
  t.check(Math.abs((await first.evaluate(() => Math.round(scrollY))) - at) <= 1, "where the reader left it");
  t.check(await waitFor(t, async () => (await first.evaluate(() => window.__ticks)) > ticks, 2000), "it draws again");
  const moving = await first.evaluate(() => {
    const said = [window.__endless.playState, getComputedStyle(document.querySelector("main h1")).outlineOffset, document.querySelector("main h1").getAnimations().length];
    window.__endless.cancel();
    return JSON.stringify(said);
  });
  t.check(moving === '["running","8px",0]', "its animation goes on, and what was sliding as the reader left stands where it was going", moving);
  t.check(await waitFor(t, async () => (await streamsNow(t)).some((url) => url.includes(ids["甲.md"])), 3000), "it listens for itself again", JSON.stringify(await streamsNow(t)));
  t.check(await first.evaluate(() => { const node = getSelection().anchorNode; return Boolean((node?.nodeType === 1 ? node : node?.parentElement)?.closest("p")?.textContent.includes("甲的段落 40：")); }), "the caret in 段落 40");
  await t.sleep(300);
  const holds = await first.evaluate(() => [document.activeElement?.closest("p")?.textContent.includes("甲的段落 40：") ?? false, window.frameElement.ownerDocument.activeElement === window.frameElement]);
  t.check(holds.every(Boolean), "…with the focus: the keys go there", JSON.stringify(holds));
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("KeyZ");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => !(await fs.readFile(file("甲.md"), "utf8")).includes("读者的字"), 8000), "Ctrl+Z takes back what was typed before it was kept");
  await t.sleep(600);

  // ---------- its file written meanwhile ----------
  await go("乙.md");
  t.check(await rests("甲.md"), "甲 kept again");
  const agent = (await fs.readFile(file("甲.md"), "utf8")).replace("甲的段落 40：", "Agent 改过的段落 40：");
  await fs.writeFile(file("甲.md"), agent);
  await watchFrames(t, ids["甲.md"], "Agent 改过的段落 40：");
  await go("甲.md"); // at once: no news of the write may have come yet
  await t.sleep(500);
  let seen = await seenNow(t);
  t.check(seen.length > 0 && seen.every(Boolean), "every frame the reader saw of 甲 has the other program's words", JSON.stringify(seen.slice(0, 20)));
  await t.sleep(1200);
  t.check((await fs.readFile(file("甲.md"), "utf8")) === agent, "…and the file is as that program left it");

  // ---------- another window on the same document ----------
  await go("乙.md");
  t.check(await rests("甲.md"), "甲 kept once more");
  const beside = await t.page.browserContext().newPage();
  try {
    // Its source there: it edits, the page kept here being no editor of the file for as long as it rests.
    await beside.goto(new URL(`/~${made.folder.id}/generated/${ids["甲.md"]}.html?view=source`, await t.page.evaluate(() => location.origin)).href, { waitUntil: "load" });
    const gate = () => beside.evaluate(() => document.documentElement.dataset.editGate ?? null);
    t.check(await waitFor(t, async () => (await gate()) === "edit", 8000), "its source edits in another window while its page is kept here", String(await gate()));
    t.check(await rests("甲.md"), "…its page still kept here");
    await beside.goto(new URL(`${(await t.page.evaluate(() => location.origin))}/#${encodeURI(`~${made.folder.id}/${ids["甲.md"]}`)}`).href, { waitUntil: "load" });
    let there = null;
    await waitFor(t, async () => {
      const handle = await beside.$(`iframe.report-frame[src*="/${ids["甲.md"]}.html"]:not([data-pending])`);
      there = handle ? await handle.contentFrame() : null;
      return there ? there.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => false) : false;
    }, 15000);
    t.check(Boolean(there), "another window shows 甲");
    if (there) {
      await beside.bringToFront();
      await t.sleep(800);
      await caretAtEnd(there, "甲的段落 5：");
      await beside.keyboard.type("另一个窗口的字");
      t.check(await waitFor(t, async () => (await fs.readFile(file("甲.md"), "utf8")).includes("另一个窗口的字"), 8000), "its words in the file");
    }
  } finally {
    await beside.close();
  }
  await t.page.bringToFront();
  await watchFrames(t, ids["甲.md"], "另一个窗口的字");
  await go("甲.md");
  await t.sleep(400);
  seen = await seenNow(t);
  t.check(seen.length > 0 && seen.every(Boolean), "back here: the other window's words from the first frame", JSON.stringify(seen.slice(0, 20)));

  // ---------- a Gallery document: its page block's target renamed, its look, the theme ----------
  await go("主页.html");
  await t.sleep(1500);
  await go("丙.md");
  t.check(await rests("主页.html"), "a Gallery document's page kept", JSON.stringify(await framesNow(t)));
  await fs.writeFile(file("另一页.html"), galleryDoc("换了名字", native("02"), "  <p>另一页的一段。</p>"));
  await t.sleep(1500);
  await watchFrames(t, ids["主页.html"], "换了名字");
  await go("主页.html");
  await t.sleep(400);
  seen = await seenNow(t);
  t.check(seen.length > 0 && seen.every(Boolean), "the page block says the new title from the first frame", JSON.stringify(seen.slice(0, 20)));
  await t.sleep(800);
  await markShown(t, "主页");
  await go("丙.md");
  t.check(await rests("主页.html"), "主页 kept");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(300);
  let home = await go("主页.html");
  t.check((await shownMark(t)) === "主页", "主页's own page again");
  const themes = await t.page.evaluate(() => [document.documentElement, document.querySelector("iframe.report-frame:not([data-pending])").contentDocument.documentElement].map((root) => root.ownerDocument.defaultView.getComputedStyle(root.ownerDocument.body).backgroundColor));
  const dark = (color) => (color.match(/\d+/g) ?? []).slice(0, 3).every((part) => Number(part) < 90);
  t.check(dark(themes[1]), "…dark, as the workbench is now", JSON.stringify(themes));
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(300);
  await go("丙.md");
  t.check(await rests("主页.html"), "主页 kept");
  const looked = await workbenchPost(t, "look", { slug: ids["主页.html"], field: "font", value: "serif" }, `/~${made.folder.id}`).catch((error) => ({ error: String(error) }));
  home = await go("主页.html");
  t.check(await home.evaluate(() => document.documentElement.outerHTML.slice(0, 600).includes("serif")), "its look changed meanwhile: shown in it", JSON.stringify(looked).slice(0, 200));

  // ---------- a picture of it written again ----------
  const drawn = () => t.page.evaluate(() => {
    const frame = document.querySelector("iframe.report-frame:not([data-pending])");
    return [...frame.contentDocument.querySelectorAll("main img")].map((image) => image.naturalWidth).find(Boolean) ?? 0;
  });
  await go("有图.md");
  t.check(await waitFor(t, async () => (await drawn()) === 40, 8000), "the picture shown", String(await drawn()));
  await t.sleep(1000);
  await go("丙.md");
  t.check(await rests("有图.md"), "its page kept", JSON.stringify(await framesNow(t)));
  await fs.writeFile(file("我的 图.png"), png(90, 90, [60, 60, 200]));
  await t.sleep(1500); // the watcher's news of it
  await go("有图.md");
  t.check(await waitFor(t, async () => (await drawn()) === 90, 3000), "the picture as it is now", String(await drawn()));
  // Written while its page shows, which swaps it where it stands: the page kept goes on with it, away and back.
  await t.sleep(1000);
  await fs.writeFile(file("我的 图.png"), png(120, 120, [60, 200, 60]));
  t.check(await waitFor(t, async () => (await drawn()) === 120, 5000), "one written while the page shows, swapped there", String(await drawn()));
  await markShown(t, "有图");
  await go("丙.md");
  t.check(await rests("有图.md"), "its page kept with it");
  await go("有图.md");
  t.check((await drawn()) === 120 && (await shownMark(t)) === "有图", "…and gone back to, the same page", `${await drawn()} ${await shownMark(t)}`);

  // ---------- a sound stops ----------
  const sounding = await go("声音.html");
  await t.sleep(1000);
  const playing = await sounding.evaluate(async () => {
    const audio = document.querySelector("audio");
    if (!audio) return "no audio";
    audio.muted = true;
    audio.loop = true;
    await audio.play().catch(() => {});
    return audio.paused ? "paused" : "playing";
  });
  t.check(playing === "playing", "a sound plays", playing);
  await go("丙.md");
  t.check(await rests("声音.html"), "its page kept");
  t.check(!sounding.isDetached() && (await sounding.evaluate(() => document.querySelector("audio").paused)), "its sound stopped");

  // ---------- who is not kept ----------
  await go("嵌入.html");
  await t.sleep(1200);
  await go("表.csv");
  await t.sleep(600);
  t.check(!(await keptOf(t, ids["嵌入.html"])), "a page holding someone else's: not kept", JSON.stringify(await framesNow(t)));
  await go("丙.md");
  await t.sleep(600);
  t.check(!(await keptOf(t, ids["表.csv"])), "a table's page: not kept", JSON.stringify(await framesNow(t)));
  let frames = await framesNow(t);
  t.check(frames.filter((frame) => frame.warm).length <= 5, "five at most", JSON.stringify(frames));
  streams = await streamsNow(t);
  t.check(streams.length <= 3, "however many are kept, no connection more", JSON.stringify(streams));

  // ---------- moved, gone, a split window ----------
  await go("乙.md");
  await t.sleep(800);
  await go("丙.md");
  t.check(await rests("乙.md"), "乙 kept");
  await fs.rename(file("乙.md"), file("乙的新名字.md"));
  t.check(await waitFor(t, async () => !(await keptOf(t, ids["乙.md"])), 10000), "乙 renamed: its page let go", JSON.stringify(await framesNow(t)));
  await go("甲.md");
  await t.sleep(800);
  await go("丙.md");
  t.check(await rests("甲.md"), "甲 kept");
  await fs.rm(file("甲.md"));
  t.check(await waitFor(t, async () => !(await keptOf(t, ids["甲.md"])), 10000), "甲 gone: its page let go", JSON.stringify(await framesNow(t)));
  t.check((await fs.access(file("甲.md")).then(() => true, () => false)) === false, "…and nothing writes it back");
  await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/navigation.ts")).openReport(slug, { intent: "side" }), `~${made.folder.id}/${ids["主页.html"]}`);
  await t.sleep(1200);
  frames = await framesNow(t);
  t.check(!frames.some((frame) => frame.warm), "a split window keeps none", JSON.stringify(frames));
}

export async function keptPagesNot(t, { openHome, waitFor, workbenchPost }) {
  await t.page.setViewport({ width: 1280, height: 800 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "kept-not", { "甲.md": long("甲"), "乙.md": long("乙"), "丙.md": "# 丙\n\n短的一篇。\n" });
  const ids = {};
  for (const name of ["甲.md", "乙.md", "丙.md"]) await waitFor(t, async () => (ids[name] = await made.idOf(name)), 8000);
  const file = (name) => path.join(made.root, name);
  const text = (name) => fs.readFile(file(name), "utf8");
  const go = async (name) => {
    await made.click(name);
    const frame = await shownFrame(t, waitFor, ids[name]);
    t.check(Boolean(frame), `${name} shown`);
    if (frame) await waitFor(t, () => frame.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => false), 8000);
    await t.sleep(800);
    return frame;
  };
  // The server hears no commit while `refused`.
  const client = await t.page.createCDPSession();
  await client.send("Network.enable");
  const refuse = (on) => client.send("Network.setBlockedURLs", { urls: on ? ["*__gallery/edit/commit*"] : [] });

  // ---------- words that could not be saved ----------
  let doc = await go("甲.md");
  if (!doc) return;
  await refuse(true);
  t.check(await caretAtEnd(doc, "甲的段落 3："), "the caret in 段落 3");
  await t.page.keyboard.type("没存上的字");
  await t.sleep(1500);
  t.check(!(await text("甲.md")).includes("没存上的字"), "the words are not in the file");
  await go("丙.md");
  t.check(!(await keptOf(t, ids["甲.md"])), "a page with words not saved: not kept", JSON.stringify(await framesNow(t)));
  await refuse(false);
  doc = await go("甲.md");
  t.check(await waitFor(t, async () => (await text("甲.md")).split("没存上的字").length === 2, 10000), "the page loaded anew puts them back, in the file once");
  await t.sleep(600);

  // ---------- a conflict's card ----------
  await refuse(true);
  t.check(await caretAtEnd(doc, "甲的段落 6："), "the caret in 段落 6");
  await t.page.keyboard.type("读者改的");
  await t.sleep(900);
  await fs.writeFile(file("甲.md"), (await text("甲.md")).replace("甲的段落 6：一些字，再写几句话，好让它长一点。", "甲的段落 6：Agent 整段换掉了。"));
  await t.sleep(600);
  await refuse(false);
  const card = await waitFor(t, () => doc.evaluate(() => Boolean(document.querySelector(".ge-conflict"))).catch(() => false), 10000);
  t.check(card, "the same paragraph changed on both sides: a card");
  await go("丙.md");
  t.check(!(await keptOf(t, ids["甲.md"])), "a page with a card: not kept", JSON.stringify(await framesNow(t)));
  const after = await text("甲.md");
  t.check(after.includes("Agent 整段换掉了。"), "the Agent's words still in the file");
  doc = await go("甲.md");
  // What a card held is listed by the next load as words not saved (docs/editor.md): where the page says them, for the failure.
  const listed = () => doc.evaluate(() => {
    const nodes = [...document.querySelectorAll("body *")].filter((node) => [...node.childNodes].some((child) => child.nodeType === 3 && child.data.includes("读者改的")));
    return nodes.map((node) => node.closest("[class*='ge-']")?.className ?? node.tagName);
  }).catch(() => []);
  t.check(await waitFor(t, async () => (await listed()).length > 0, 10000), "the reader's words listed again as the page is loaded anew", JSON.stringify(await listed()));
  t.check((await text("甲.md")).includes("Agent 整段换掉了。"), "…the Agent's still in the file");
  await go("丙.md");

  // ---------- the trash, the folder removed ----------
  await go("乙.md");
  await go("丙.md");
  t.check(Boolean(await keptOf(t, ids["乙.md"])), "乙 kept", JSON.stringify(await framesNow(t)));
  const { token } = await t.page.evaluate(async () => (await (await fetch("/__gallery/workspace/info")).json()));
  const trashed = await t.page.evaluate(async (folder, slug, token) => (await (await fetch(`/~${folder}/__gallery/folder/trash`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug }) })).json()), made.folder.id, ids["乙.md"], token);
  t.check(await waitFor(t, async () => !(await keptOf(t, ids["乙.md"])), 10000), "乙 in the trash: its page let go", JSON.stringify(trashed).slice(0, 200));
  await t.sleep(800);
  t.check(await fs.access(file("乙.md")).then(() => false, () => true), "…and nothing writes it back");
  await fs.writeFile(file("丁.md"), long("丁"));
  await waitFor(t, async () => (ids["丁.md"] = await made.idOf("丁.md")), 8000);
  await go("丁.md");
  await go("丙.md");
  t.check(Boolean(await keptOf(t, ids["丁.md"])), "丁 kept", JSON.stringify(await framesNow(t)));
  const removed = await workbenchPost(t, "folder-remove", { id: made.folder.id });
  t.check(removed.status === 200, "the folder removed from the sidebar", JSON.stringify(removed).slice(0, 200));
  t.check(await waitFor(t, async () => !(await keptOf(t, ids["丁.md"])), 10000), "its page let go", JSON.stringify(await framesNow(t)));
}

export async function leftUnsavedNotice(t, { openHome, waitFor, workbenchPost }) {
  await t.page.setViewport({ width: 1280, height: 800 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "left-unsaved", { "上线计划.md": long("上线计划"), "丙.md": "# 丙\n\n短的一篇。\n" });
  const ids = {};
  for (const name of ["上线计划.md", "丙.md"]) await waitFor(t, async () => (ids[name] = await made.idOf(name)), 8000);
  const file = path.join(made.root, "上线计划.md");
  const shown = async (name) => {
    const frame = await shownFrame(t, waitFor, ids[name]);
    t.check(Boolean(frame), `${name} shown`);
    if (frame) await waitFor(t, () => frame.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => false), 8000);
    return frame;
  };
  const go = async (name) => {
    await made.click(name);
    const frame = await shown(name);
    await t.sleep(800);
    return frame;
  };
  // Every notice of the window as it showed, a notice replaced a moment later among them.
  await t.page.evaluate(() => {
    window.__said = [];
    const look = () => {
      const node = document.querySelector(".toast.show");
      const text = node ? [...node.children].map((child) => child.innerText.replace(/\s+/g, " ").trim()).join(" | ") : "";
      if (text && text !== window.__said.at(-1)) window.__said.push(text);
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const said = () => t.page.evaluate(() => window.__said);
  const forget = () => t.page.evaluate(() => { window.__said = []; });
  const client = await t.page.createCDPSession();
  await client.send("Network.enable");
  const refuse = (on) => client.send("Network.setBlockedURLs", { urls: on ? ["*__gallery/edit/commit*"] : [] });
  const HERE = "在左下方选择怎么处理";
  const LEFT = "「上线计划」里有 1 处修改没有保存";
  const isLeft = (text) => text.startsWith(LEFT) && text.includes("会列在右下方") && text.endsWith("| 打开");
  // Words typed in a paragraph someone else then rewrites, no commit heard until `refuse(false)`.
  const clash = async (doc, number, words) => {
    await refuse(true);
    t.check(await caretAtEnd(doc, `上线计划的段落 ${number}：`), `the caret in 段落 ${number}`);
    await t.page.keyboard.type(words);
    await t.sleep(900);
    const was = await fs.readFile(file, "utf8");
    await fs.writeFile(file, was.replace(`上线计划的段落 ${number}：一些字，再写几句话，好让它长一点。`, `上线计划的段落 ${number}：Agent 整段换掉了。`));
    await t.sleep(900);
    await forget();
  };
  const listed = (doc, words) => waitFor(t, () => doc.evaluate((words) => {
    const panel = document.querySelector(".ge-panel");
    const rect = panel?.getBoundingClientRect();
    return Boolean(rect && panel.textContent.includes(words) && rect.left > innerWidth / 2 && rect.bottom > innerHeight / 2);
  }, words).catch(() => false), 10000);

  // ---------- the conflict comes as the page is left ----------
  let doc = await go("上线计划.md");
  if (!doc) return;
  await clash(doc, 3, "离开前打的字");
  await refuse(false);
  await made.click("丙.md");
  await shown("丙.md");
  t.check(await waitFor(t, async () => (await said()).some(isLeft), 6000), "the document left named, where its words are kept, 打开", JSON.stringify(await said()));
  t.check(!(await said()).some((text) => text.includes(HERE)), "nothing sends the reader to the lower left of the other document", JSON.stringify(await said()));
  if (process.env.GALLERY_LEFT_SHOT) await t.page.screenshot({ path: process.env.GALLERY_LEFT_SHOT });
  await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === "打开")?.click());
  doc = await shown("上线计划.md");
  t.check(await listed(doc, "离开前打的字"), "打开 goes back to it, the words listed at the lower right");
  t.check((await fs.readFile(file, "utf8")).includes("段落 3：Agent 整段换掉了。"), "…the Agent's in the file");

  // ---------- met on the page: its own words, until the reader leaves ----------
  await t.sleep(800);
  await clash(doc, 6, "留在这一页");
  await refuse(false);
  t.check(await waitFor(t, async () => (await said()).some((text) => text.includes(HERE)), 12000), "met without leaving: the page's own words", JSON.stringify(await said()));
  t.check(!(await said()).some((text) => text.startsWith(LEFT)), "…and not the other's", JSON.stringify(await said()));
  await forget();
  await made.click("丙.md");
  t.check(await waitFor(t, async () => (await said()).some(isLeft), 2000), "left while it stands: said again for a reader elsewhere", JSON.stringify(await said()));
  await shown("丙.md");
  await t.sleep(400);
  t.check(((await said()).at(-1) ?? "").startsWith(LEFT), "…and it stays over the other document", JSON.stringify(await said()));

  // ---------- left and back before the page is swapped; its card settled, then left ----------
  doc = await go("上线计划.md");
  if (!doc) return;
  await clash(doc, 9, "点错了又回来");
  await refuse(false);
  t.check(await waitFor(t, async () => (await said()).some((text) => text.includes(HERE)), 12000), "a third met on the page", JSON.stringify(await said()));
  const rows = ["丙.md", "上线计划.md"].map((name) => `.section[data-folder="${made.folder.id}"] .row[data-path="${name}"]`);
  await t.page.evaluate(async ([away, back]) => {
    document.querySelector(away).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    document.querySelector(back).click();
  }, rows);
  t.check(await waitFor(t, async () => (await said()).some(isLeft) && (await said()).at(-1).includes(HERE), 3000), "left and back at once: the page's own words again", JSON.stringify(await said()));
  t.check(await doc.evaluate(() => document.querySelectorAll(".ge-conflicts:not([hidden]) .ge-conflict").length === 1).catch(() => false), "…its card at the lower left");
  await doc.evaluate(() => document.querySelector(".ge-conflict .ge-btn").click());
  t.check(await waitFor(t, () => doc.evaluate(() => !document.querySelector(".ge-conflict")).catch(() => false), 4000), "the card settled");
  await t.sleep(600);
  await forget();
  await made.click("丙.md");
  await shown("丙.md");
  await t.sleep(800);
  t.check(!(await said()).some((text) => text.startsWith(LEFT)), "…before leaving: nothing said of it", JSON.stringify(await said()));

  // ---------- the side of a split view closed ----------
  await t.page.evaluate((row) => document.querySelector(row).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, altKey: true })), rows[1]);
  const split = () => t.page.evaluate(async () => Boolean((await import("/src/workbench/app/state/split.ts")).splitStore.get().other));
  t.check(await waitFor(t, split, 5000), "上线计划 opened at the right");
  let right = null;
  await waitFor(t, async () => {
    for (const handle of await t.page.$$("iframe.report-frame:not([data-pending])")) {
      if (!(await handle.evaluate((node) => node.src)).includes(`/generated/${ids["上线计划.md"]}.html`)) continue;
      const frame = await handle.contentFrame();
      if (await frame?.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => false)) right = frame;
    }
    return Boolean(right);
  }, 15000);
  t.check(Boolean(right), "…and edited there");
  if (!right) return;
  await t.sleep(800);
  await clash(right, 12, "右边打的字");
  await refuse(false);
  await t.page.evaluate(async () => {
    const { closeSide } = await import("/src/workbench/app/state/splitNav.ts");
    const { splitStore } = await import("/src/workbench/app/state/split.ts");
    await closeSide(splitStore.get().focus);
  });
  await t.sleep(400);
  t.check(!(await split()) && isLeft((await said()).at(-1) ?? ""), "its side closed with the conflict: the document named, 打开", JSON.stringify(await said()));
}

export async function openedAhead(t, { openHome, waitFor, workbenchPost }) {
  await t.page.setViewport({ width: 1280, height: 800 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "ahead", {
    "甲.md": long("甲"), "乙.md": long("乙"), "丙.md": long("丙"), "丁.md": long("丁"), "戊.md": long("戊"), "己.md": long("己"), "没开过.html": galleryDoc("没开过", native("11"), "  <p>没开过的一段。</p>"),
  });
  const names = ["甲.md", "乙.md", "丙.md", "丁.md", "戊.md", "己.md", "没开过.html"];
  const ids = {};
  for (const name of names) await waitFor(t, async () => (ids[name] = await made.idOf(name)), 8000);
  const asked = [];
  t.page.on("request", (request) => {
    const url = new URL(request.url());
    if (/\/folder\/(ahead|opened)$/.test(url.pathname)) asked.push(`${url.pathname.split("/").pop()} ${JSON.parse(request.postData() ?? "{}").slug}`);
    else if (url.pathname.includes("/generated/")) asked.push(`page ${url.pathname.split("/").pop().replace(".html", "")}${url.search}`);
  });
  const since = (from) => asked.slice(from);
  const file = (name) => path.join(made.root, name);
  await made.click("甲.md");
  let doc = await shownFrame(t, waitFor, ids["甲.md"]);
  t.check(Boolean(doc), "甲 shown");
  if (!doc) return;
  await waitFor(t, () => doc.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => false), 8000);
  await t.sleep(1200);
  const [a, b, c, d, e, g] = await Promise.all(["甲.md", "乙.md", "丙.md", "丁.md", "戊.md", "己.md"].map((name) => rowPoint(t, made.folder, name)));
  const away = { x: 900, y: 500 };

  // ---------- the pointer rests on a row ----------
  let from = asked.length;
  const before = { bytes: await fs.readFile(file("乙.md"), "utf8"), time: (await fs.stat(file("乙.md"))).mtimeMs };
  await t.page.mouse.move(b.x, b.y);
  t.check(await waitFor(t, async () => since(from).includes(`ahead ${ids["乙.md"]}`), 3000), "resting on 乙's row: its page asked to be made", JSON.stringify(since(from)));
  await t.sleep(400);
  t.check((await framesNow(t)).filter((frame) => !frame.warm).length === 1 && since(from).length === 1, "no frame, nothing else asked", JSON.stringify({ frames: await framesNow(t), asked: since(from) }));
  t.check((await fs.readFile(file("乙.md"), "utf8")) === before.bytes && (await fs.stat(file("乙.md"))).mtimeMs === before.time, "not a byte of the file");
  t.check(!JSON.stringify(await statusNow(t)).includes(ids["乙.md"]), "gallery status does not say it");
  await t.page.mouse.move(away.x, away.y);

  // ---------- a sweep over the rows ----------
  from = asked.length;
  for (const point of [a, b, c, d, e, d, c]) {
    await t.page.mouse.move(point.x, point.y);
    await t.sleep(15);
  }
  await t.page.mouse.move(away.x, away.y);
  await t.sleep(400);
  t.check(since(from).length === 0, "a sweep over the rows asks for none", JSON.stringify(since(from)));
  // Over them again while one is being made (the server's answer held back): the rows passed are not made after it, the one stopped at is.
  const client = await t.page.createCDPSession();
  await client.send("Fetch.enable", { patterns: [{ urlPattern: "*__gallery/folder/ahead*" }] });
  const held = [];
  client.on("Fetch.requestPaused", ({ requestId }) => held.push(requestId));
  const goOn = () => Promise.all(held.splice(0).map((requestId) => client.send("Fetch.continueRequest", { requestId }).catch(() => {})));
  from = asked.length;
  await t.page.mouse.move(c.x, c.y);
  t.check(await waitFor(t, async () => held.length === 1, 3000), "丙's page being made");
  await t.page.mouse.move(d.x, d.y);
  await t.sleep(20);
  await goOn();
  await t.page.mouse.move(away.x, away.y);
  await t.sleep(400);
  t.check(JSON.stringify(since(from)) === JSON.stringify([`ahead ${ids["丙.md"]}`]), "a row passed as another was being made: not made", JSON.stringify(since(from)));
  await client.send("Fetch.disable");
  await client.detach();

  // ---------- while words wait ----------
  t.check(await caretAtEnd(doc, "甲的段落 2："), "the caret in 段落 2");
  await t.page.keyboard.type("还没存的字");
  from = asked.length;
  await t.page.mouse.move(g.x, g.y); // a row nothing was asked for yet
  await t.sleep(160);
  const waiting = !(await fs.readFile(file("甲.md"), "utf8")).includes("还没存的字");
  t.check(!waiting || since(from).length === 0, "none made while the reader's words wait", JSON.stringify(since(from)));
  await t.page.mouse.move(away.x, away.y);
  t.check(await waitFor(t, async () => (await fs.readFile(file("甲.md"), "utf8")).includes("还没存的字"), 8000), "the words saved");
  await t.sleep(400);

  // ---------- a press that is no click ----------
  const pressed = async (label, over) => {
    from = asked.length;
    await t.page.mouse.move(d.x, d.y);
    await over();
    t.check(await waitFor(t, async () => !(await framesNow(t)).some((frame) => frame.ahead || frame.src.includes(ids["丁.md"])), 3000), `${label}: the page started is gone`, JSON.stringify(await framesNow(t)));
    await t.sleep(300);
    t.check(!since(from).some((one) => one.startsWith("opened")) && (await framesNow(t)).some((frame) => !frame.pending && frame.src.includes(ids["甲.md"])), `${label}: nothing opened, 甲 shown`, JSON.stringify(since(from)));
    await t.page.keyboard.press("Escape");
    await t.page.mouse.move(away.x, away.y);
    await t.sleep(200);
  };
  await pressed("pressed and moved away", async () => {
    await t.page.mouse.down();
    t.check(await waitFor(t, async () => (await framesNow(t)).some((frame) => frame.ahead && frame.pending), 2000), "a press starts the page, out of sight", JSON.stringify(await framesNow(t)));
    t.check(asked.some((one) => one === `page ${ids["丁.md"]}?ahead`), "…asked for as no opening", JSON.stringify(since(from)));
    await t.sleep(400);
    await t.page.mouse.move(away.x, away.y, { steps: 4 });
    await t.page.mouse.up();
  });
  await pressed("the right button", async () => {
    await t.page.mouse.down({ button: "right" });
    t.check(!(await framesNow(t)).some((frame) => frame.ahead), "the right button starts none");
    await t.page.mouse.up({ button: "right" });
  });
  await pressed("Esc", async () => {
    await t.page.mouse.down();
    await waitFor(t, async () => (await framesNow(t)).some((frame) => frame.ahead), 2000);
    await t.page.keyboard.press("Escape");
    await t.sleep(100);
    t.check(!(await framesNow(t)).some((frame) => frame.ahead), "Esc takes it away with the button down");
    await t.page.mouse.move(away.x, away.y);
    await t.page.mouse.up();
  });

  // ---------- a press that is a click ----------
  from = asked.length;
  await t.page.mouse.move(e.x, e.y);
  await t.page.mouse.down();
  await waitFor(t, async () => (await framesNow(t)).some((frame) => frame.ahead), 2000);
  await t.page.evaluate(() => { const frame = document.querySelector("iframe.report-frame[data-ahead]"); if (frame) frame.dataset.testMark = "started"; });
  await t.sleep(500);
  t.check(await t.page.evaluate(() => {
    const frame = document.querySelector("iframe.report-frame[data-ahead]");
    window.__order = [];
    new MutationObserver(() => window.__order.push("shown")).observe(frame, { attributeFilter: ["data-pending"] });
    new frame.contentWindow.MutationObserver(() => window.__order.push("editing")).observe(frame.contentDocument.documentElement, { attributeFilter: ["data-ge-editing"] });
    return !frame.contentDocument.documentElement.hasAttribute("data-ge-editing");
  }), "its page there, its editor not started");
  t.check((await framesNow(t)).some((frame) => !frame.pending && frame.src.includes(ids["甲.md"])), "甲 still shown while the button is down");
  await t.page.mouse.up();
  doc = await shownFrame(t, waitFor, ids["戊.md"]).catch(() => null);
  if (!doc) doc = await frameOf(t, ids["戊.md"]);
  t.check((await waitFor(t, async () => (await shownMark(t)) === "started", 5000)) && Boolean(doc), "a click shows the page the press started", JSON.stringify(await framesNow(t)));
  t.check(await waitFor(t, () => doc.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => false), 8000), "its editor starts");
  t.check((await t.page.evaluate(() => window.__order.join(" "))).startsWith("shown editing"), "the page shown first, its editor after it", JSON.stringify(await t.page.evaluate(() => window.__order)));
  t.check(await waitFor(t, async () => since(from).includes(`opened ${ids["戊.md"]}`), 3000), "the server told it is opened", JSON.stringify(since(from)));
  t.check(!(await doc.evaluate(() => location.search)).includes("ahead"), "its address the document's");
  t.check(await caretAtEnd(doc, "戊的段落 3："), "the caret in it");
  await t.page.keyboard.type("提前开始的页里打的字");
  t.check(await waitFor(t, async () => (await fs.readFile(file("戊.md"), "utf8")).includes("提前开始的页里打的字"), 8000), "it edits and saves as any");
  t.check(await waitFor(t, async () => JSON.stringify(await statusNow(t)).includes(ids["戊.md"]), 4000), "gallery status says it now");

  // ---------- an .html never opened; the keyboard ----------
  const fresh = await rowPoint(t, made.folder, "没开过.html");
  await t.page.mouse.move(fresh.x, fresh.y);
  await t.sleep(150);
  await t.page.mouse.down();
  await t.sleep(120);
  await t.page.mouse.up();
  const never = await waitFor(t, () => t.page.evaluate((id) => {
    const frame = document.querySelector("iframe.report-frame:not([data-pending])");
    return Boolean(frame?.src.includes(`/${id}.html`) && frame.contentDocument?.body.textContent.includes("没开过的一段"));
  }, ids["没开过.html"]), 10000);
  t.check(never, "an .html never opened before shows", JSON.stringify(await framesNow(t)));
  await t.page.mouse.move(away.x, away.y);
  await t.sleep(1000);
  from = asked.length;
  await t.page.evaluate((selector) => document.querySelector(selector)?.focus(), `.section[data-folder="${made.folder.id}"] .row.folder-doc[data-path="己.md"]`);
  t.check(await waitFor(t, async () => since(from).includes(`ahead ${ids["己.md"]}`), 3000), "the keyboard on 己's row: its page asked to be made", JSON.stringify(since(from)));

  // ---------- its own row, pressed in 源码 with words just typed ----------
  await made.click("甲.md");
  t.check(Boolean(await shownFrame(t, waitFor, ids["甲.md"])), "甲 shown again");
  for (const [round, hold] of [60, 350].entries()) {
    await t.sleep(1200);
    t.check(await toggle(t, "source", false), `源码 pressed (${hold} ms)`, await t.page.evaluate(() => window.__toggleSaid));
    const source = await shownFrame(t, waitFor, ids["甲.md"], "source");
    t.check(Boolean(source), "its source shows");
    if (!source) return;
    t.check(await waitFor(t, () => source.evaluate(() => document.documentElement.dataset.editGate === "edit").catch(() => false), 8000), "…and edits");
    const words = `源码刚打的字${round}`;
    await source.evaluate((words) => {
      const view = document.querySelector(".cm-content").cmTile.root.view;
      view.focus();
      view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf(words) + words.length }, scrollIntoView: true });
    }, "甲的段落 2：");
    const row = await rowPoint(t, made.folder, "甲.md");
    // What the document view shows in each frame the reader sees of it, from the press on.
    await t.page.evaluate((id, words) => {
      const seen = (window.__seen = []);
      window.__stopSeen = false;
      const look = () => {
        const frame = document.querySelector("iframe.report-frame:not([data-pending])");
        if (frame?.src.includes(`/${id}.html`) && !frame.src.includes("view=source")) seen.push(frame.contentDocument.body?.textContent.includes(words) ?? false);
        if (!window.__stopSeen) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, ids["甲.md"], words);
    await t.page.mouse.move(row.x, row.y);
    await t.page.keyboard.type(words);
    await t.page.mouse.down();
    await t.sleep(hold);
    t.check(!(await framesNow(t)).some((frame) => frame.ahead), "its own row pressed: the document view not started before the words are handed over", JSON.stringify(await framesNow(t)));
    await t.page.mouse.up();
    t.check(Boolean(await shownFrame(t, waitFor, ids["甲.md"])), "the document view shows");
    await t.sleep(800);
    const seen = await seenNow(t);
    t.check(seen.length > 0 && seen.every(Boolean), `every frame the reader saw of it has the words (${hold} ms)`, JSON.stringify({ frames: seen.length, without: seen.filter((one) => !one).length }));
    t.check((await fs.readFile(file("甲.md"), "utf8")).split(words).length === 2, "in the file once");
    await t.page.mouse.move(away.x, away.y);
  }
}
