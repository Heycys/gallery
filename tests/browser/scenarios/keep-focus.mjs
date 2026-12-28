import fs from "node:fs/promises";
import path from "node:path";
import { doc, opened, openToSide, paneFrame, say } from "./split-view-nav.mjs";

// The focus Chrome takes from a page as a frame in a process of its own joins the window, given back (src/shared/keep-focus.mjs,
// docs/editor.md "The focus Chrome takes away"; the test browser keeps sandboxed frames in a process of their own: harness.mjs).
// focusGivenBack: the caret in a Markdown page, a document without a chart beside it; another tab in front, an Agent writes a chart
//   into that document, the window in front again with no press: the caret where it was, what is typed next in the file there. The
//   same with words picked backwards (picked still, from the same end; typed over), with a pinyin composition begun as such a frame
//   joins (its words in once, the caret after them), pressed into the text as the window comes back, and in an old document's page,
//   which nothing can be typed in: the keyboard on it again (End scrolls it), nothing of it with a caret.
// focusEarlyPress: a press in a word before the page can be typed in (its editor's module held on its way), the document's own chart's
//   frame joining while another tab is in front, the editor there after that: the caret at the press, what is typed in the file there.
// focusLeftAlone: the reader gone elsewhere, the page never takes the keyboard back: a press where nothing takes it (the sidebar's
//   empty foot; left, right, held down, a finger's on a phone's window), a field of the workbench's, a menu, the other pane's page,
//   the workbench letting the page's focus go by itself (the desktop's Ctrl+N), another tab in front.

const chartOf = (n) => `<figure class="doc-figure" data-surface="bounded"><h3>请求</h3><div data-doc-chart="bars"><script type="application/json">[${n},5,8]</script></div></figure>`;
const TYPE = `<script>DocCharts.define("bars", ({ host, data }) => { host.innerHTML = '<svg viewBox="0 0 90 40" width="300">' + data.map((n, i) => '<rect x="' + i * 30 + '" width="20" height="' + n * 4 + '"></rect>').join("") + "</svg>"; });</script>`;
const plan = (n) => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<meta name="gallery:id" content="2f000000-0000-4000-8000-000000000055">
<title>计划</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">计划</h1></header>
  <p data-block-id="b-one">计划的第一段。</p>
  ${n ? chartOf(n) : ""}
</main>
${n ? TYPE : ""}
</body>
</html>
`;
const NOTE = doc("笔记", "alpha bravo charlie delta.", "The second paragraph.");
const where = (frame) => frame.evaluate(() => {
  const selection = getSelection();
  const { anchorNode, anchorOffset, focusOffset } = selection;
  return { has: document.hasFocus(), on: document.activeElement?.closest?.("[contenteditable='true']")?.textContent ?? document.activeElement?.localName ?? null, picked: selection.toString(), before: anchorNode?.nodeType === 3 ? anchorNode.data.slice(0, anchorOffset) : null, backwards: focusOffset < anchorOffset };
});
// The middle of the left edge of `word` in the page of `frame`, in the window.
const spotOf = async (t, pane, word) => t.page.evaluate((pane, word) => {
  const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
  const walker = frame.contentDocument.createTreeWalker(frame.contentDocument.querySelector("main"), NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const at = node.data.indexOf(word);
    if (at < 0) continue;
    const range = frame.contentDocument.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + word.length);
    const box = range.getBoundingClientRect(), outer = frame.getBoundingClientRect();
    return { x: outer.left + box.left + 1, right: outer.left + box.right - 1, y: outer.top + box.top + box.height / 2 };
  }
  return null;
}, pane, word);

async function beside(t, helpers, name, first = { "笔记.md": NOTE }) {
  const f = await opened(t, helpers, name, { ...first, "计划.html": plan(0) });
  if (!f) return null;
  t.check(await openToSide(t, f.entries["计划.html"]), "the plan opened beside");
  t.check(Boolean(await paneFrame(t, helpers.waitFor, "b", f.ids["计划.html"])), "the plan shown in the other pane");
  const other = await t.page.browserContext().newPage();
  await t.page.bringToFront();
  const file = path.join(f.made.root, "计划.html");
  // The pane beside with the plan as it was written last: its chart's frame there (in the page still to be swapped in, too: with the
  // window not in front that one waits), or one page, ready, with no chart.
  const shown = (framed) => helpers.waitFor(t, () => t.page.evaluate((framed) => {
    const pages = [...document.querySelectorAll('.report-view[data-pane="b"] > iframe.report-frame')].map((frame) => frame.contentDocument);
    if (framed) return pages.some((page) => page?.querySelector("iframe[sandbox]"));
    return pages.length === 1 && Boolean(pages[0]?.documentElement.hasAttribute("data-doc-ready")) && !pages[0].querySelector("[data-doc-chart]");
  }, framed), 15000);
  let charts = 0;
  const chart = async () => { await fs.writeFile(file, plan(++charts)); return shown(true); };
  const none = async () => { await fs.writeFile(file, plan(0)); const gone = await shown(false); await t.sleep(300); return gone; };
  return {
    ...f, other, chart, none,
    // Another tab in front, the plan written by an Agent with a chart (its frame's process new to the window), its page shown.
    async away() {
      t.check(await none(), "the plan without its chart");
      await other.bringToFront();
      await t.sleep(200);
      t.check(await chart(), "the chart's frame there while the window is not in front");
      await t.sleep(300);
    },
    async back() {
      await t.page.bringToFront();
      await t.sleep(400);
    },
  };
}
const saved = async (t, waitFor, f, words) => {
  await waitFor(t, async () => (await f.read("笔记.md")).includes(words), 6000);
  return f.read("笔记.md");
};

export async function focusGivenBack(t, helpers) {
  const { waitFor } = helpers;
  const f = await beside(t, helpers, "focus-back");
  if (!f) return;
  const { page } = t;
  const client = await page.createCDPSession();
  try {
    const bravo = await spotOf(t, "a", "bravo");
    await page.mouse.click(bravo.x, bravo.y);
    await page.keyboard.type("Q");
    await f.away();
    t.check(!(await where(f.a)).has, "the window not in front");
    await f.back();
    let now = await where(f.a);
    t.check(now.has && now.on?.startsWith("alpha") && now.before === "alpha Q", "in front again, no press: the caret where it was", say(now));
    await page.keyboard.type("JX");
    t.check((await saved(t, waitFor, f, "alpha QJXbravo")).includes("alpha QJXbravo charlie"), "typed there", await f.read("笔记.md"));

    // Words picked from their end to their start.
    const charlie = await spotOf(t, "a", "charlie");
    await page.mouse.move(charlie.right + 1, charlie.y);
    await page.mouse.down();
    await page.mouse.move(charlie.x + 20, charlie.y, { steps: 3 });
    await page.mouse.move(charlie.x - 1, charlie.y, { steps: 3 });
    await page.mouse.up();
    const picked = await where(f.a);
    t.check(picked.picked === "charlie" && picked.backwards, "words picked backwards", say(picked));
    await f.away();
    await f.back();
    now = await where(f.a);
    t.check(now.has && now.picked === "charlie" && now.backwards && now.on?.startsWith("alpha"), "picked still, from the same end", say(now));
    await page.keyboard.type("Z");
    t.check((await saved(t, waitFor, f, "QJXbravo Z delta")).includes("QJXbravo Z delta"), "typed over", await f.read("笔记.md"));

    // Pressed into the text as the window comes back.
    await f.away();
    const delta = await spotOf(t, "a", "delta");
    await page.bringToFront();
    await page.mouse.click(delta.x, delta.y);
    await t.sleep(400);
    now = await where(f.a);
    t.check(now.has && now.before?.endsWith("Z "), "pressed as it comes back: the caret at the press", say(now));

    // A composition under way as a frame joins: the window in front all along.
    t.check(await f.none(), "the plan without its chart again");
    await page.mouse.click(delta.x, delta.y);
    const compose = (text) => client.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    await compose("n");
    await compose("ni");
    t.check(await f.chart(), "a chart's frame there beside in the middle of a composition");
    await t.sleep(300);
    await compose("ni hao");
    await client.send("Input.insertText", { text: "你好" });
    await page.keyboard.type("K");
    await t.sleep(200);
    await page.keyboard.type("L");
    await waitFor(t, async () => /你好 ?KL/.test(await f.read("笔记.md")), 6000);
    t.check(/bravo Z 你好 ?KL ?delta\./.test(await f.read("笔记.md")), "the composition's words in once, what is typed after them too", await f.read("笔记.md"));

    // An old document's page, which nothing can be typed in.
    const old = path.join(f.made.root, "旧文档");
    await fs.mkdir(old);
    await fs.writeFile(path.join(old, "doc.html"), `<!doctype html>\n<html lang="zh-CN">\n<head><meta charset="utf-8"><title>旧文档</title></head>\n<body>\n<main class="doc-page" data-doc-id="old">\n<header class="doc-header"><h1 class="doc-title">旧文档</h1></header>\n${"<p>旧的一段。</p>\n".repeat(80)}</main>\n</body>\n</html>\n`);
    await fs.writeFile(path.join(old, "doc.json"), JSON.stringify({ title: "旧文档", description: "", type: "report" }));
    const row = `.section[data-folder="${f.made.folder.id}"] .row.folder-doc[data-path="旧文档"]`;
    await page.waitForSelector(row, { timeout: 15000 });
    await page.click(row);
    const oldPage = async () => (await page.$('.report-view[data-pane="a"] > iframe.report-frame:not([data-pending])'))?.contentFrame();
    t.check(await waitFor(t, async () => (await oldPage())?.evaluate(() => Boolean(document.querySelector("[data-folder-legacy]")) && document.documentElement.hasAttribute("data-doc-drawn")), 15000), "an old document shown");
    await t.sleep(600);
    const line = await spotOf(t, "a", "旧的一段");
    await page.mouse.click(line.x, line.y);
    await f.away();
    await f.back();
    const still = await (await oldPage()).evaluate(() => ({ has: document.hasFocus(), on: document.activeElement.localName }));
    t.check(still.has && still.on === "body", "the keyboard on it again, no caret made in it", say(still));
    await page.keyboard.press("End");
    t.check(await waitFor(t, async () => (await oldPage()).evaluate(() => scrollY > 300), 4000), "End scrolls it");
  } finally {
    await client.detach().catch(() => {});
    await f.other.close().catch(() => {});
  }
}

export async function focusEarlyPress(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "focus-early", { "计划.html": plan(1) });
  if (!f) return;
  // In a context of its own (this one's memory may hold the editor's module, which no interception reaches).
  const apart = await t.page.browser().createBrowserContext();
  const page = await apart.newPage();
  const other = await apart.newPage();
  const held = { module: [], frame: [] };
  const free = new Set();
  const release = async (kind) => {
    free.add(kind);
    for (const request of held[kind].splice(0)) await request.continue();
  };
  try {
    await page.bringToFront();
    await page.setViewport({ width: 1100, height: 800 });
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const kind = /\/src\/editor\/page\/editor\.mjs/.test(request.url()) ? "module" : /\/f\/[0-9a-f]+\/frame\.html/.test(request.url()) ? "frame" : null;
      if (kind && !free.has(kind)) held[kind].push(request);
      else request.continue();
    });
    void page.goto(`${t.home()}#${f.entries["计划.html"]}`, { waitUntil: "domcontentloaded" }).catch(() => {}); // (it waits for the frame held, too)
    const shown = '.report-view > iframe.report-frame:not([data-pending])';
    const read = (ask) => page.evaluate((shown, ask) => {
      const frame = document.querySelector(shown), doc = frame?.contentDocument, node = doc?.querySelector("[data-block-id='b-one']");
      if (!node?.firstChild) return null;
      if (ask === "spot") {
        const range = doc.createRange();
        range.setStart(node.firstChild, 3);
        range.setEnd(node.firstChild, 4);
        const box = range.getBoundingClientRect(), outer = frame.getBoundingClientRect();
        return box.height ? { x: outer.left + box.left + 1, y: outer.top + box.top + box.height / 2 } : null;
      }
      const selection = doc.getSelection();
      return { has: doc.hasFocus(), editing: doc.documentElement.hasAttribute("data-ge-editing"), on: doc.activeElement?.closest?.("[data-block-id]")?.dataset.blockId ?? null, before: node.contains(selection.anchorNode) ? selection.anchorNode.data?.slice(0, selection.anchorOffset) : null };
    }, shown, ask);
    let spot = null;
    t.check(await waitFor(t, async () => (spot = await read("spot")) && held.module.length > 0 && held.frame.length > 0, 20000), "the text there, the editor and the chart's frame still on their way", say({ spot, module: held.module.length, frame: held.frame.length }));
    await t.sleep(300);
    spot = await read("spot");
    await page.mouse.click(spot.x, spot.y);
    const pressed = await read("caret");
    t.check(pressed.has && !pressed.editing && pressed.before === "计划的", "pressed in a word before the page edits", say(pressed));
    await other.bringToFront();
    await release("frame");
    await t.sleep(1500);
    await page.bringToFront();
    await t.sleep(300);
    await release("module");
    t.check(await waitFor(t, async () => (await read("caret"))?.editing, 20000), "the page edits");
    await t.sleep(400);
    const now = await read("caret");
    t.check(now.has && now.on === "b-one" && now.before === "计划的", "the caret at the press", say(now));
    await page.keyboard.type("Q");
    t.check(await waitFor(t, async () => /计划的 ?Q ?第一段/.test(await f.read("计划.html")), 8000), "typed there", (await f.read("计划.html")).slice(300, 520));
  } finally {
    await release("module").catch(() => {});
    await release("frame").catch(() => {});
    await apart.close().catch(() => {});
    await t.page.bringToFront();
  }
}

export async function focusLeftAlone(t, helpers) {
  const { waitFor } = helpers;
  const f = await beside(t, helpers, "focus-left");
  if (!f) return;
  const { page } = t;
  const text = async () => {
    const at = await spotOf(t, "a", "bravo");
    await page.mouse.click(at.x, at.y);
    await t.sleep(150);
    t.check((await where(f.a)).has, "the caret in the text");
  };
  const out = async (name, act, frame = f.a) => {
    await act();
    await t.sleep(400);
    const now = { in: await where(frame), on: await page.evaluate(() => `${document.activeElement?.localName}.${document.activeElement?.className}`) };
    t.check(!now.in.has, `${name}: the page leaves the keyboard where it is`, say(now));
    return now;
  };
  try {
    // Where nothing of the sidebar takes the focus: under its last row.
    const empty = await page.evaluate(() => {
      const side = document.querySelector(".sidebar");
      const box = side.getBoundingClientRect();
      for (let y = box.bottom - 60; y > box.top + 100; y -= 12) {
        const node = document.elementFromPoint(box.left + box.width / 2, y);
        if (node && side.contains(node) && !node.closest("button, a, input, [tabindex], .row")) return { x: box.left + box.width / 2, y };
      }
      return null;
    });
    t.check(Boolean(empty), "an empty place in the sidebar");
    for (const [name, press] of [
      ["pressed on an empty place", () => page.mouse.click(empty.x, empty.y)],
      ["held down there", () => page.mouse.click(empty.x, empty.y, { delay: 500 })],
      ["pressed there with the right button", () => page.mouse.click(empty.x, empty.y, { button: "right" })],
    ]) {
      await text();
      await out(name, press);
      await page.keyboard.press("Escape");
    }
    // The same as the window comes back, a frame's process new to it.
    await text();
    await f.away();
    await out("back, and pressed there at once", async () => { await page.bringToFront(); await page.mouse.click(empty.x, empty.y); });
    // A field, by the keyboard: the quick open's.
    await text();
    await f.away();
    await f.back();
    const field = await out("the quick open's field", async () => { await page.keyboard.down("Control"); await page.keyboard.press("p"); await page.keyboard.up("Control"); });
    t.check(field.on.startsWith("input"), "the keys in the field", say(field));
    await page.keyboard.press("Escape");
    await t.sleep(300);
    // A menu of the top bar.
    await text();
    const more = await page.evaluate(() => { const box = [...document.querySelectorAll(".topbar #tbMenu, .topbar [aria-haspopup='menu']")].find((node) => node.getClientRects().length > 0).getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; });
    await out("a menu", () => page.mouse.click(more.x, more.y));
    await page.keyboard.press("Escape");
    await t.sleep(300);
    // The page beside.
    await text();
    const one = await spotOf(t, "b", "第一段");
    await out("the page beside", () => page.mouse.click(one.x, one.y));
    t.check(await page.evaluate(() => document.activeElement?.closest(".report-pane")?.dataset.pane) === "b", "the keyboard in the page beside");
    // The workbench letting it go (desktop.ts new-document).
    await text();
    await out("let go by the workbench", () => page.evaluate(() => document.activeElement.blur()));
    // Another tab.
    await text();
    await out("another tab in front", () => f.other.bringToFront());
    await page.bringToFront();
    // A finger on a phone's window.
    await page.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true });
    await t.sleep(1500);
    const phoned = await paneFrame(t, waitFor, "a", f.ids["笔记.md"]);
    const phone = await page.evaluate(() => {
      const bar = document.querySelector(".topbar").getBoundingClientRect();
      for (let x = bar.left + 4; x < bar.right; x += 6) {
        const node = document.elementFromPoint(x, bar.top + 3);
        if (node && !node.closest("button, a, input, [tabindex], iframe")) return { x, y: bar.top + 3 };
      }
      return null;
    });
    const word = await spotOf(t, "a", "bravo").catch(() => null);
    if (phoned && phone && word) {
      await page.touchscreen.tap(word.x, word.y);
      await t.sleep(200);
      t.check((await where(phoned)).has, "a phone's window: the caret in the text");
      await out("a finger on the bar", () => page.touchscreen.tap(phone.x, phone.y), phoned);
    } else t.check(false, "a phone's window: the text and an empty place of the bar", say({ phone, word }));
  } finally {
    await f.other.close().catch(() => {});
  }
}
