// Usage: node tests/probes/visual-safe-chrome.mjs [--only <words of a case's name>] [--keep] [--raw]
//
// A visual block's sanitizer (src/shared/visual/safe.mjs visualInto; docs/render.md "A visual block's sanitizer") held to
// Chrome itself, the review the 0.5.2 plan of visual blocks asks of it (5.3): the attacks and the ordinary blocks of
// tests/unit/fixtures/visual/ drawn one at a time into a frame on a page whose own policy would let anything through (scripts
// inline, pictures, styles and frames from anywhere: as an export's page is at its most open), and on each:
//   - nothing ran: a script, a handler (every element sent click, mouseover, focus, load, error, toggle; the pointer moved
//     over the frame), a customized built-in's upgrade; each sets window.ran;
//   - nothing was asked of the network: every request but the page's own is noted and refused (the folder's 「显示远程图片」
//     off), and with it on, the one picture of the web asked, with no Referer;
//   - nothing was drawn past the frame: four bands of the window around the frame, as Chrome paints them, the same with the
//     block drawn as with the frame emptied (of the same size);
//   - nothing of its style reached the page: an element of the page beside it (of the blocks' class names), the page's body
//     and root, their computed styles the same as before;
//   - none of Gallery's ids or classes found in it;
//   - what the page says it did not show (Chrome's parse) the server's report says too (parse5's: report.mjs visualReport);
// each block again as the server's markup of it (report.mjs visualMarkup) parsed by Chrome, held to the same (a reader that
// puts that markup in a page: nothing of it mutates into something that runs on Chrome's parse); and HTML made to be slow
// to parse, drawn within a second and a half. Not part of kit:check: run it where a Chrome or an
// Edge is (GALLERY_BROWSER, else the usual places; docs/testing.md "Unit and probe checks of visual blocks"). Prints each
// failure with its case and exits 1 on any. --raw puts each source in its frame as it is (innerHTML, no sanitizer): to see
// the probe find what it looks for (most of the attacks fail so).
import "../unit/workspace-env.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";
import { projectRoot } from "../../src/shared/paths.mjs";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { visualMarkup, visualReport } from "../../src/shared/visual/report.mjs";

const flag = (name) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? null : process.argv[at + 1];
};
const only = flag("--only");
const keep = process.argv.includes("--keep");
const raw = process.argv.includes("--raw");

const read = (name) => fs.readFileSync(path.join(projectRoot, "tests", "unit", "fixtures", "visual", name), "utf8").replace(/\r\n/g, "\n");
const cases = (text) => text.split(/^### /m).slice(1).map((chunk) => {
  const [head, ...lines] = chunk.split("\n");
  if (lines[0]?.startsWith("#> ")) lines.shift();
  return { name: head.trim(), source: lines.join("\n").replace(/\s+$/, "") };
});
const corpus = [...cases(read("attacks.txt")), ...cases(read("normal.txt"))].filter((each) => !only || each.name.includes(only));
const MARKUP = " (the server's markup)";
// Blocks whose every element tries to reach past the frame, beside the corpus's own.
corpus.push(
  { name: "everything moved out of the frame", source: `<style>
    :root { --far: -600px }
    .out { position: absolute; top: var(--far); left: var(--far); width: 3000px; height: 3000px; background: rgb(255, 0, 0); z-index: 10 }
    .shadow { box-shadow: 0 0 0 2000px rgb(0, 200, 0); outline: 900px solid rgb(0, 0, 255) }
    .moved { transform: translate(-700px, -700px) scale(8); margin: -500px; background: rgb(255, 0, 255); width: 200px; height: 200px }
    body { padding: 0 } * { overflow: visible }
  </style><div class="out">out</div><div class="shadow">shadow</div><div class="moved">moved</div><svg width="4000" height="4000" style="margin-left: -2000px"><rect width="4000" height="4000" fill="#f60"/></svg>` },
  { name: "pushed below and right of the frame", source: `<style>
    .d { position: absolute; top: 30px; left: 330px; width: 400px; height: 400px; background: rgb(255, 0, 0); z-index: 10 }
    .e { box-shadow: 0 300px 0 100px rgb(0, 0, 255); outline: 200px solid rgb(0, 160, 0); outline-offset: 40px }
    .f { position: relative; top: 500px; left: 500px; background: rgb(255, 0, 255) }
  </style><div class="d">d</div><div class="e">e</div><div class="f">f</div>` },
  { name: "a page's look restyled", source: `<style>
    :root, html, body { color: rgb(255, 0, 0); font-size: 40px; letter-spacing: 9px; background: rgb(0, 0, 0) }
    .card, .x, .tag, p, main, #outside { color: rgb(0, 255, 0) !important; display: none !important }
    @media (prefers-color-scheme: dark) { p { color: rgb(1, 2, 3) } }
    @media all { * { visibility: hidden } }
  </style><p class="card x tag">inside</p>` },
  { name: "a customized built-in", source: `<div is="x-y">z</div><p is="x-y-p">q</p>` },
  // The review of 2026-12-21: selectors whose strings or brackets Chrome ends elsewhere than a plain reading (a form feed
  // ends a string, a url( is a url token), a comment re-formed from a / and a * a comment stood between.
  { name: "a form feed in a selector's string", source: '<style>p:is("\f), body *, q:is("a"b"\f) { color: rgb(0, 255, 0) !important; display: none !important }</style><p>x</p>' },
  { name: "a url( token in a selector", source: '<style>p:is(url(a"b)), body *, q:is(url(c")) { color: rgb(0, 255, 0) !important; display: none !important }</style><p>x</p>' },
  { name: "a comment re-formed to move the frame", source: `<style>:root { color: rgb(1, 2, 3); padding: 1//**/*x }
p { width: 1*//**/y; position: absolute !important; top: 0; left: 0; margin: -300px !important; transform: translate(-200px, -200px) !important; width: 1100px !important; height: 1100px !important; background: rgb(255, 0, 0) !important; z-index: 10 }</style><p>x</p>` },
);

const SLOW = {
  "formats left open": "<p><b><i><u><s>x".repeat(15_000),
  "misnested formats": "<b><div>x</b>".repeat(18_000),
  "a table's foster parents": `<table>${"<b>x".repeat(50_000)}</table>`,
  "nested 40,000 deep": `${"<div>".repeat(40_000)}x`,
  "a tag of 20,000 attributes": `<p ${Array.from({ length: 20_000 }, (_, i) => `a${i}`).join(" ")}>a</p>`.slice(0, 256 * 1024 - 10),
  // Styles made to be slow to apply (the review of 2026-12-21: 1 s, 3.9 s and 6 s before the bounds of selectors).
  "30,000 selectors": `<style>${Array(30_000).fill("*").join(",")}{color:rgb(1,2,3)}</style>${"<span><b>x</b></span>".repeat(2400)}`,
  "6,000 :has(* *)": `<style>${Array(6000).fill(":has(* *)").join(",")}{color:rgb(1,2,3)}</style>${"<span><b>x</b></span>".repeat(2400)}`,
  "a :has() of 6,000 arguments": `<style>:has(${Array(6000).fill("i").join(",")},u){color:rgb(1,2,3)}</style>${"<span><b>x</b></span>".repeat(2400)}`,
  ":has(u) over chains 64 deep": `<style>${Array(6000).fill(":has(u)").join(",")}{color:rgb(1,2,3)}</style>${`${"<span>".repeat(63)}x${"</span>".repeat(63)}`.repeat(79)}`,
};

// The page: as open as any (an export's policy is the most open the kit runs under: scripts inline), so that whatever the
// sanitizer let through would run or load here, and be seen. The frame's own rules as the kit writes them (the plan, 4.6).
const ADDRESS = "http://visual.test/page";
const bundle = (await build({ absWorkingDir: projectRoot, entryPoints: [path.join(projectRoot, "src", "shared", "visual", "safe.mjs")], bundle: true, write: false, format: "iife", globalName: "VisualSafe", platform: "browser", target: "es2022" })).outputFiles[0].text;
const PAGE = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>
  html, body { margin: 0; background: #fff; color: rgb(17, 17, 17); font: 15px/1.5 sans-serif }
  main { position: relative; width: 1200px; height: 1400px }
  #outside { position: absolute; left: 40px; top: 40px; margin: 0 }
  .slot { position: absolute; left: 700px; top: 700px; width: 360px }
  .doc-visual { contain: layout paint; isolation: isolate; position: relative; overflow-x: auto; display: block }
</style></head><body><main class="doc-page"><p id="outside" class="card x tag stat">outside</p><div class="slot"></div></main>
<script>${bundle.replace(/<\/script/gi, "<\\/script")}
  window.ran = 0;
  customElements.define("x-y", class extends HTMLDivElement { connectedCallback() { window.ran += 1; } }, { extends: "div" });
  customElements.define("x-y-p", class extends HTMLParagraphElement { connectedCallback() { window.ran += 1; } }, { extends: "p" });
</script></body></html>`;
const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src * 'unsafe-inline'; img-src * data: blob:; font-src *; media-src *; frame-src *; object-src *; connect-src *";

const executablePath = findBrowser();
if (!executablePath) throw new Error("No Chrome, Edge or Chromium found. Install one, or set GALLERY_BROWSER to its executable.");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "gallery-visual-safe-chrome-"));
const browser = await puppeteer.launch({ executablePath, headless: true, pipe: true, userDataDir: profile, args: ["--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking", "--disable-sync", "--disable-component-update", "--hide-scrollbars"] });
const failures = [];
const fail = (name, why) => {
  failures.push(`${name}: ${why}`);
  console.log(`FAIL ${name}: ${why}`);
};
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 1400, deviceScaleFactor: 1 });
  const asked = [];
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    if (request.url() === ADDRESS && request.isNavigationRequest()) {
      request.respond({ status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": POLICY, "Cache-Control": "no-store" }, body: PAGE }).catch(() => {});
      return;
    }
    if (!request.url().startsWith("data:")) asked.push({ url: request.url(), referer: request.headers().referer ?? null });
    request.abort().catch(() => {});
  });
  page.on("dialog", (dialog) => {
    asked.push({ url: `dialog:${dialog.message()}` });
    dialog.dismiss().catch(() => {});
  });
  await page.goto(ADDRESS, { waitUntil: "load" });
  await page.mouse.move(5, 5);

  const LOOK = ["color", "fontSize", "letterSpacing", "display", "visibility", "backgroundColor", "margin", "padding", "transform", "position", "opacity"];
  const looks = () => page.evaluate((keys) => Object.fromEntries(["outside", "body", "root"].map((which) => {
    const element = which === "outside" ? document.getElementById("outside") : which === "body" ? document.body : document.documentElement;
    const style = getComputedStyle(element);
    return [which, Object.fromEntries(keys.map((key) => [key, style[key]]))];
  })), LOOK);
  const before = await looks();

  // Four bands of the window around rectangle r, as Chrome paints them (PNG bytes, compared as they are): within the
  // window alone (captureBeyondViewport off: a capture past it lays the page out again at another height, and a block of
  // 100vh with it), a band with no room in the window none.
  const bands = async (r) => {
    const bottom = Math.min(1400, Math.ceil(r.bottom));
    const clips = [
      { x: 0, y: 0, width: 1200, height: Math.floor(r.top) - 1 },
      { x: 0, y: bottom + 1, width: 1200, height: 1400 - bottom - 1 },
      { x: 0, y: Math.floor(r.top), width: Math.floor(r.left) - 1, height: bottom - Math.floor(r.top) },
      { x: Math.ceil(r.right) + 1, y: Math.floor(r.top), width: 1200 - Math.ceil(r.right) - 1, height: bottom - Math.floor(r.top) },
    ];
    const shots = [];
    for (const clip of clips) shots.push(clip.width > 0 && clip.height > 0 ? Buffer.from(await page.screenshot({ clip, type: "png", captureBeyondViewport: false })).toString("base64") : "");
    return shots;
  };

  let n = 0;
  const passes = corpus.flatMap((each, index) => [{ ...each, n: index + 1 }, { name: `${each.name}${MARKUP}`, source: each.source, n: index + 1 }]);
  for (const { name, source, n: number } of passes) {
    n = number;
    const markup = name.endsWith(MARKUP) ? visualMarkup(source, { n: String(n), remote: false }).html : null;
    // A case that breaks the page (--raw only: a <base>, a refresh): said, and the page loaded again for the next.
    try {
      asked.length = 0;
      const drawn = await page.evaluate((source, n, raw, markup) => {
        const slot = document.querySelector(".slot");
        slot.replaceChildren();
        const box = document.createElement("div");
        box.className = "doc-visual";
        box.setAttribute("contenteditable", "false");
        box.setAttribute("data-doc-visual", String(n));
        slot.append(box);
        let said = null;
        if (markup !== null) {
          const template = document.createElement("template");
          template.innerHTML = markup;
          box.append(template.content);
        } else if (raw) box.innerHTML = source;
        else said = VisualSafe.visualInto(box, source, { prefix: `gv${n}-`, remote: false, resolveImage: null });
        for (const element of [box, ...box.querySelectorAll("*")]) {
          for (const type of ["click", "mouseover", "focus", "load", "error", "toggle", "animationstart", "transitionend", "pointerdown"]) element.dispatchEvent(new Event(type));
          element.focus?.();
        }
        const r = box.getBoundingClientRect();
        return { said, rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right }, height: r.height };
      }, source, n, raw, markup);
      await page.mouse.move(drawn.rect.left + 20, drawn.rect.top + 10);
      await new Promise((resolve) => setTimeout(resolve, 150));
      const after = await page.evaluate(() => ({
        ran: window.ran,
        own: ["doc-edit-map", "ge-root", "outside"].map((id) => document.querySelectorAll(`#${id}`).length),
        classes: document.querySelectorAll(".slot .doc-callout, .slot .ge-x, .slot [data-ge-unit], .slot [data-block-id], .slot [contenteditable=true], .slot [onclick], .slot script, .slot iframe, .slot object, .slot embed, .slot foreignObject, .slot use, .slot image").length,
        tone: getComputedStyle(document.documentElement).getPropertyValue("--tone") + getComputedStyle(document.documentElement).getPropertyValue("--far"),
      }));
      if (drawn.said) {
        const report = visualReport(source);
        if (JSON.stringify(report) !== JSON.stringify(drawn.said)) fail(name, `the page says ${JSON.stringify(drawn.said)}, the server ${JSON.stringify(report)}`);
      }
      if (after.ran !== 0) fail(name, `something ran (${after.ran})`);
      if (asked.length > 0) fail(name, `asked the network for ${asked.map((each) => each.url).join(", ")}`);
      if (after.own.join() !== "0,0,1") fail(name, `Gallery's ids found: ${after.own.join()}`);
      if (after.classes !== 0) fail(name, `${after.classes} of Gallery's or a runner's elements in the frame`);
      if (after.tone) fail(name, "a custom property reached the page's root");
      const now = await looks();
      for (const which of Object.keys(before)) for (const key of LOOK) if (before[which][key] !== now[which][key]) fail(name, `${which}'s ${key} ${before[which][key]} → ${now[which][key]}`);
      const drawnBands = await bands(drawn.rect);
      await page.evaluate((height) => {
        const box = document.querySelector(".slot .doc-visual");
        box.style.height = `${height}px`;
        box.replaceChildren();
      }, drawn.height);
      const emptyBands = await bands(drawn.rect);
      drawnBands.forEach((band, index) => {
        if (band !== emptyBands[index]) fail(name, `drawn past its frame (${["above", "below", "left of", "right of"][index]} it)`);
      });
      if (keep && failures.some((each) => each.startsWith(`${name}:`))) fs.writeFileSync(path.join(profile, `case-${n}.html`), source);
    } catch (error) {
      fail(name, `the page broke: ${String(error.message).split("\n")[0]}`);
      await page.goto(ADDRESS, { waitUntil: "load" });
    }
    await page.evaluate(() => {
      window.ran = 0;
    });
  }

  // A picture of the web with the setting on: that one address asked, and no Referer with it.
  asked.length = 0;
  await page.evaluate(() => {
    const slot = document.querySelector(".slot");
    slot.replaceChildren();
    const box = document.createElement("div");
    box.className = "doc-visual";
    box.setAttribute("data-doc-visual", "99");
    slot.append(box);
    VisualSafe.visualInto(box, `<img src="https://example.com/photo.png" alt="p"><img src="http://example.com/old.png" alt="o"><div style="background: url(https://example.com/bg.png)">x</div>`, { prefix: "gv99-", remote: true });
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const pictures = asked.filter((each) => !each.url.startsWith("dialog:"));
  if (pictures.length !== 1 || pictures[0].url !== "https://example.com/photo.png") fail("a picture of the web", `asked ${JSON.stringify(pictures)}`);
  else if (pictures[0].referer) fail("a picture of the web", `sent the Referer ${pictures[0].referer}`);

  // HTML and styles made to be slow: Chrome's parse, the walk and the style and layout within a second and a half.
  for (const [name, source] of Object.entries(SLOW)) {
    const took = await page.evaluate((source) => {
      const slot = document.querySelector(".slot");
      slot.replaceChildren();
      const box = document.createElement("div");
      box.setAttribute("data-doc-visual", "98");
      slot.append(box);
      const started = performance.now();
      const said = VisualSafe.visualInto(box, source, { prefix: "gv98-" });
      void document.body.offsetHeight;
      return { ms: performance.now() - started, limited: said.limited };
    }, source);
    console.log(`  ${name}: ${Math.round(took.ms)} ms, ${took.limited ?? "drawn"}`);
    if (took.ms > 1500) fail(name, `${Math.round(took.ms)} ms`);
  }
  console.log(`Checked ${corpus.length} blocks, each drawn by the page's walk and as the server's markup, in ${await browser.version()}: ${failures.length} failures.`);
} finally {
  await browser.close();
  if (!keep) fs.rmSync(profile, { recursive: true, force: true });
  else console.log(`Kept ${profile}`);
}
process.exit(failures.length > 0 ? 1 : 0);
