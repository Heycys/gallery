import { pageId } from "../../../src/shared/page-links.mjs";
import { shownFrame } from "./source-view.mjs";

// The workbench's start on an address that names a document (docs/workbench.md "Starting"; src/workbench/app/early/start.ts, taken.ts):
// the page's first script starts the document's page before the workbench's own modules run, and the report area takes that frame.
// - earlyStart: by its folder's whole address and by its short one, its words as they were before a rename too: the document's page asked
//   for once, begun while #root is still empty, the frame where the report area then is (nothing laid out again), moved there without
//   loading again, its session joined (words typed saved); the outline asked for before the workbench's modules. With a block: gone to. The
//   source view: that page, begun early as well. A view the format does not have: the document view, the early frame gone. An address of
//   nothing: said, no frame left. A browser with no moveBefore: the document opened by the workbench, as before. A theme picked: on
//   <html> before the page's <body>, whatever the system's.

const say = (value) => JSON.stringify(value);

export async function earlyStart(t, { openHome, waitFor }) {
  await openHome(t);
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  const paragraphs = Array.from({ length: 40 }, (_, at) => `<p data-block-id="b-${at}">第 ${at} 段的字。</p>`).join("\n");
  t.newReport("first", "先到的一篇");
  await t.agentEdit((text) => text.replace("</main>", `${paragraphs}\n</main>`), "first");
  const id = t.fileId("first"), link = `~${t.project}/先到-${pageId(id)}`, address = `/~${t.project}/generated/${id}.html`;

  await t.page.evaluateOnNewDocument(() => {
    if (window !== window.top) return;
    const seen = (window.__early = { root: null, theme: undefined, frames: [], place: null });
    try { if (sessionStorage.getItem("test:no-move")) delete Element.prototype.moveBefore; } catch { return; } // about:blank
    new MutationObserver((records) => {
      const at = performance.now();
      if (document.body && seen.theme === undefined) seen.theme = document.documentElement.getAttribute("data-theme");
      for (const { target, addedNodes } of records) {
        if (target.id === "root" && seen.root === null && addedNodes.length) seen.root = at;
        for (const node of addedNodes) if (node.localName === "iframe" && node.src) {
          seen.frames.push({ src: node.getAttribute("src"), at, in: target.localName });
          if (target === document.body) { const { left, top, width, height } = node.getBoundingClientRect(); seen.place = { left, top, width, height }; }
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  let asked = [];
  const note = (request) => asked.push(request.url().replace(/^https?:\/\/[^/]+/, ""));
  t.page.on("request", note);
  const pages = () => asked.filter((url) => url.startsWith(address));
  // The workbench loaded anew at `hash`, the document shown.
  const open = async (hash) => {
    await t.page.goto("about:blank");
    asked = [];
    await t.page.goto(`${t.home()}#${hash}`, { waitUntil: "load" });
  };
  const state = () => t.page.evaluate(() => {
    const view = document.querySelector(".report-view"), box = view?.getBoundingClientRect();
    return {
      ...window.__early, box: box && { left: box.left, top: box.top, width: box.width, height: box.height },
      shown: [...document.querySelectorAll("iframe.report-frame")].map((frame) => ({ src: frame.getAttribute("src"), style: frame.getAttribute("style"), hidden: frame.getAttribute("aria-hidden"), title: frame.title })),
      left: [...document.querySelectorAll("body > iframe")].length, toasts: [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | "),
    };
  });
  // What an early start leaves: the frame begun in <body> before the workbench drew, then the one shown, never loaded twice.
  const early = async (what, src) => {
    const frame = await shownFrame(t, waitFor, id, src.split("?view=")[1] ?? null);
    t.check(Boolean(frame), `${what}: the page shown`);
    const now = await state();
    t.check(now.frames[0]?.in === "body" && now.frames[0].src === src && now.frames[0].at < (now.root ?? Infinity), `${what}: its page begun before the workbench drew`, say([now.root, now.frames]));
    t.check(pages().length === 1, `${what}: asked for once`, say(pages()));
    t.check(now.shown.length === 1 && now.left === 0 && now.shown[0].src === src && now.shown[0].style === null && now.shown[0].hidden === null, `${what}: the report area has that frame`, say([now.shown, now.left]));
    return { frame, now };
  };

  // 1. The whole address: the same place, the session joined, words typed saved.
  await open(link);
  const { frame, now } = await early("the whole address", address);
  t.check(now.place && now.box && ["left", "top", "width", "height"].every((side) => Math.abs(now.place[side] - now.box[side]) < 0.6), "the early frame stood where the report area is", say([now.place, now.box]));
  t.check(now.shown[0].title === "first", "the frame's title", now.shown[0].title);
  const first = (test) => asked.findIndex((url) => test.test(url));
  t.check(first(/^\/__gallery\/workspace\/outline$/) < first(/^\/src\/workbench\/app\/workspace\/store\.ts/) && first(/^\/__gallery\/workspace\/outline$/) >= 0, "the outline asked for before the workbench's modules", say(asked.slice(0, 12)));
  await frame.evaluate(() => {
    const block = document.querySelector('[data-block-id="b-0"]'), range = document.createRange();
    range.selectNodeContents(block.querySelector("[contenteditable]") ?? block);
    range.collapse(false);
    (block.closest("[contenteditable]") ?? block).focus();
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.page.keyboard.type("early");
  t.check(await waitFor(t, async () => (await t.read("first")).includes("第 0 段的字。early"), 10000), "words typed are saved");
  t.check(await waitFor(t, () => t.page.evaluate(async () => { const { sessionStore } = await import("/src/workbench/app/session/sessionStore.ts"); const { connected, slug } = sessionStore.get(); return Boolean(connected && slug); }), 5000), "the session is joined");

  // 2. The short address, words of a name it no longer has.
  await open(`以前的名字-${pageId(id)}`);
  await early("the short address", address);

  // 3. A block of it.
  await open(`${link}/b-30`);
  const block = await early("a block's address", address);
  t.check(await waitFor(t, () => block.frame.evaluate(() => { const top = document.querySelector('[data-block-id="b-30"]').getBoundingClientRect().top; return top >= 0 && top < innerHeight; }), 8000), "a block's address: gone to");

  // 4. Its source view, and a view it does not have.
  await open(`${link}?view=source`);
  await early("the source view", `${address}?view=source`);
  await open(`${link}?view=raw`);
  t.check(Boolean(await shownFrame(t, waitFor, id)), "a view the format has not: the document view");
  const other = await state();
  t.check(other.shown.length === 1 && other.shown[0].src === address && other.left === 0, "a view the format has not: the early frame gone", say([other.shown, other.left]));

  // 5. An address of nothing.
  await open(`~${t.project}/没有-zzzzzzz9`);
  t.check(await waitFor(t, async () => (await state()).toasts.includes("没有找到"), 8000), "an address of nothing: said", (await state()).toasts);
  t.check((await state()).left === 0, "an address of nothing: no frame left");

  // 6. No moveBefore: the workbench opens it itself.
  await t.page.evaluate(() => sessionStorage.setItem("test:no-move", "1"));
  await open(link);
  t.check(Boolean(await shownFrame(t, waitFor, id)), "no moveBefore: shown");
  const plain = await state();
  t.check(plain.frames.every((one) => one.in !== "body") && pages().length === 1, "no moveBefore: opened by the workbench, once", say([plain.frames, pages()]));
  await t.page.evaluate(() => sessionStorage.removeItem("test:no-move"));

  // 7. The theme picked, before anything is drawn.
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.page.evaluate(() => localStorage.setItem("gallery/workbench:theme", '"dark"'));
  await open(link);
  t.check((await state()).theme === "dark", "the theme picked is on <html> before the page's body", String((await state()).theme));
  await t.page.evaluate(() => localStorage.removeItem("gallery/workbench:theme"));
  t.page.off("request", note);
}
