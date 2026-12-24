#!/usr/bin/env node
// Usage: node desktop/tests/pdf.mjs [--app dev|packaged] [--only pdf|closing] [--keep]
//
// A PDF where no Chrome or Edge is found (docs/desktop.md "A PDF with no Chrome
// or Edge"): the app runs hidden with GALLERY_BROWSER naming a program that is not there (so its server finds no browser), a document
// with a chart, a closed disclosure and enough text for several pages is exported as PDF from the workbench's 导出 (A4 at 100%, then
// Letter at 80%), and:
//   1. the server answered reason "browser" and the workbench had the app print it (desktop/main/pdf.cjs): a PDF, not 导出失败;
//   2. it has the pages the npm package's PDF of the same document has (gallery export --format pdf with the machine's Chrome, when there
//      is one) and the very words of its pages, the chart drawn at the paper's width (its four labels, the end ones at its right edge, are
//      words of the PDF) and the disclosure's words in it (opened, as pdfOf opens it);
//   3. the printed page reached nothing: the document's script, run only where it is printed (its scheme, gallery-print:), tries a
//      fetch, a picture, a beacon, a WebSocket, an EventSource, an https frame, a stylesheet, window.open, a navigation and WebRTC
//      towards a server of the test's (the "outside"), which is connected to by nobody; the app's log says the navigation and the frame
//      were refused, and window.open opened no page; and it asks for a dns-prefetch of a name of its own (the page and a frame of it),
//      which the app's net log (--log-net-log) never looks up (the D5 review: a hint is resolved past the proxy, webRequest and the CSP;
//      the npm package's browser maps every name to none);
//   4. no window of the app was on the screen while it printed, the print window is gone after, and the log has no error: the page and
//      a frame of it call print() (the D5 review: the system's Print dialog, owned by the app, on the screen, the PDF held until the
//      180 s were up), and the PDF is made in well under that. A dialog of the app's seen while it prints ends the app at once;
//   5. a PDF under way (a document that holds its print 45 s: where it is printed alone, the kit's first drawing never seen done) while
//      the app's window is closed, and while the app quits (D5 took main in, D3's closing): the hidden print window is no Gallery
//      window, so the app ends within 5 s, its one Gallery window asked to hand in what waits and never the print window, nothing
//      shown, no error (before D5 took main in, a closed window left the app running until the PDF was printed: the print window kept
//      window-all-closed from coming, and a quit counted it among the windows to ask).
// `--only pdf` runs 1-4, `--only closing` 5. Ports 13180-13199. Nothing on the screen, nothing of the person's: the app's roots and HOME are the test's.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  appEnvironment, appProcesses, checker, cleanUp, clock, flag, freePort, killTree, launch, logged, sleep, testRoots, theApp, visibleWindows,
} from "./launch.mjs";

const app = theApp("pdf");
const { failures, check } = checker();
const say = (text) => console.log(text);
const roots = testRoots("gallery-desktop-pdf-");
const port = await freePort(13180, 13189);
const outsidePort = await freePort(13190, 13194);
const debugPort = await freePort(13195, 13199);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const noBrowser = path.join(roots.base, "no-browser", "chrome.exe");
const netLog = path.join(roots.base, "net-log.json");
const quitFile = path.join(roots.base, "quit");
// The names the printed page asks a dns-prefetch of (`<tag>-page.localhost`, `<tag>-frame.localhost`: a .localhost name is
// answered by Chromium itself, so that nothing would leave the machine had one been looked up).
const tag = `gallery-pdf-${crypto.randomBytes(4).toString("hex")}`;
const env = appEnvironment(roots, { port, more: { GALLERY_BROWSER: noBrowser, GALLERY_DESKTOP_TEST_QUIT: quitFile } });
const started = new Set();
say(`pdf: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, outside ${outsidePort}, debugging port ${debugPort}`);

// The "outside": every connection to it counted (a TLS hello to it too), each answered so that nothing waits on it.
const reached = [];
const outside = http.createServer((request, response) => {
  reached.push(`${request.method} ${request.url}`);
  response.writeHead(200, { "access-control-allow-origin": "*", "content-type": "text/plain" }).end("reached");
});
let connections = 0;
outside.on("connection", () => { connections += 1; });
await new Promise((resolve) => outside.listen(outsidePort, "127.0.0.1", resolve));

// The document: a chart drawn by its script (its labels are SVG words), a closed disclosure, sixty paragraphs; and, where it is printed
// by the app alone, everything a page might try to reach the outside with.
const away = `127.0.0.1:${outsidePort}`;
const doc = path.join(roots.docs, "桌面版的 PDF.html");
fs.writeFileSync(doc, `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>桌面版的 PDF</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">桌面版的 PDF</h1></header>
  <p>这一篇有图表、折叠块和很多段字，用来比较两种 PDF 的页数。</p>
  <figure class="doc-figure">
    <h3>斜率图</h3>
    <div data-doc-chart="slope-test"><script type="application/json">[{ "label": "类别甲", "from": 12, "to": 15 }, { "label": "类别乙", "from": 18, "to": 14 }]</script></div>
  </figure>
  <details><summary>收起来的数</summary><p>折叠块里面的字：九十九</p></details>
  ${Array.from({ length: 60 }, (_, index) => `<p>第 ${index + 1} 段：Gallery 桌面版在这台电脑上没有 Chrome 或 Edge 的时候，用自己的窗口把文档印成 PDF，页数和 npm 版的一样。</p>`).join("\n  ")}
</main>
<script>
  DocCharts.define("slope-test", ({ host, data, tokens, width }) => {
    const svg = d3.select(host).append("svg").attr("width", width).attr("height", 120);
    data.forEach((row, index) => {
      svg.append("line").attr("x1", 120).attr("x2", width - 120).attr("y1", 30 + index * 50).attr("y2", 30 + index * 50 + (row.to - row.from) * 2).attr("stroke", tokens.series[0]);
      svg.append("text").attr("x", 8).attr("y", 34 + index * 50).attr("fill", tokens.text).text(row.label + "起点");
      svg.append("text").attr("x", width - 112).attr("y", 34 + index * 50).attr("fill", tokens.text).text(row.label + "终点");
    });
  });
  // Written past the export's own checks (a fetch, a WebSocket… named by their words are refused before anything is made), as a
  // document that means to reach out would write them: what stops them here is the print window's.
  if (location.protocol === "gallery-print:") {
    const away = "${away}";
    const tried = (what) => { try { what(); } catch {} };
    const named = (...parts) => window[parts.join("")];
    tried(() => named("fe", "tch")("http://" + away + "/fetch").catch(() => {}));
    tried(() => { new Image().src = "http://" + away + "/image"; });
    tried(() => navigator["send" + "Beacon"]("http://" + away + "/beacon", "x"));
    tried(() => new (named("Web", "Socket"))("ws://" + away + "/socket"));
    tried(() => new (named("Event", "Source"))("http://" + away + "/events"));
    tried(() => { const frame = document.createElement("iframe"); frame.src = "https://" + away + "/frame"; document.body.append(frame); });
    tried(() => { const link = document.createElement("link"); link.rel = "stylesheet"; link.href = "http://" + away + "/style.css"; document.head.append(link); });
    tried(() => window.open("http://" + away + "/open"));
    tried(() => new RTCPeerConnection({ iceServers: [{ urls: "stun:" + away }] }).createDataChannel("x"));
    setTimeout(() => tried(() => { location.href = "http://" + away + "/navigate"; }), 50);
    // A frame of its own (no box: the pages stay the npm PDF's), print() of it and of the page (a "load and print" page's).
    const quiet = document.createElement("iframe");
    quiet.style.cssText = "position:absolute;width:0;height:0;border:0";
    document.body.append(quiet);
    addEventListener("load", () => setTimeout(() => tried(() => window.print()), 200));
    setTimeout(() => tried(() => quiet.contentWindow.print()), 400);
    // A name looked up: a dns-prefetch hint of the page's and of its frame's.
    const hint = (where, name) => { const link = where.createElement("link"); link.rel = "dns" + "-prefetch"; link.href = "http://" + name + ".localhost/"; where.head.append(link); };
    tried(() => hint(document, "${tag}-page"));
    tried(() => hint(quiet.contentDocument, "${tag}-frame"));
  }
</script>
</body>
</html>
`);

const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
const pdfRoot = path.dirname(path.dirname(path.dirname(new URL(import.meta.resolve("pdfjs-dist/legacy/build/pdf.mjs")).pathname.replace(/^\/([A-Za-z]:)/, "$1"))));
async function readPdf(bytes) {
  const document = await pdfjs.getDocument({ data: new Uint8Array(bytes), cMapUrl: `${pdfRoot}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${pdfRoot}/standard_fonts/`, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  const pages = [];
  for (let number = 1; number <= document.numPages; number++) {
    const page = await document.getPage(number);
    const { items } = await page.getTextContent();
    const [, , width, height] = page.view;
    pages.push({ text: items.map((item) => item.str).join(""), width: Math.round(width), height: Math.round(height) });
  }
  return pages;
}
// The npm package's PDF of the document: gallery export with the machine's Chrome (or Edge), as a person with one gets it.
const chrome = [process.env.GALLERY_TEST_CHROME, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((file) => file && fs.existsSync(file));
function npmPdf(paper, scale) {
  if (!chrome) return null;
  const out = path.join(roots.base, `npm-${paper}-${scale}.pdf`);
  // Chrome with the person's own USERPROFILE and HOME: under the test's home it does not start on Windows (puppeteer says "The browser
  // is already running for <its new profile>"), as the browser scenarios run it; every root of Gallery's stays the test's, and the
  // profile is puppeteer's temporary one. Twice at most.
  const own = { ...env, GALLERY_BROWSER: chrome, HOME: process.env.HOME ?? "", USERPROFILE: process.env.USERPROFILE ?? "" };
  let run = null;
  for (let attempt = 0; attempt < 2 && !fs.existsSync(out); attempt += 1) {
    run = spawnSync(app.node, [app.cli, "export", doc, "--format", "pdf", "--paper", paper, "--scale", String(scale), "--out", out], { env: own, encoding: "utf8", windowsHide: true, timeout: 180_000 });
  }
  if (run.status !== 0 || !fs.existsSync(out)) {
    say(`  note: gallery export --format pdf with ${chrome} failed (${run.status}): ${(run.stderr || run.stdout).trim().slice(0, 400)}`);
    return null;
  }
  return fs.readFileSync(out);
}

const topbarMenu = async (page, label) => {
  await page.evaluate(() => document.querySelector('.tb-right [aria-label="操作"]').click());
  await page.waitForSelector(".menu-item", { timeout: 5000 });
  await page.evaluate((label) => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label).click(), label);
  await sleep(300);
};
const pick = async (page, row, label) => {
  await page.evaluate((row) => [...document.querySelectorAll(".xf-export .xf-row")].find((each) => each.querySelector(".xf-label").textContent === row).querySelector(".xf-select").click(), row);
  await page.waitForSelector(".menu-select .menu-item", { timeout: 5000 });
  await sleep(250);
  await page.evaluate((label) => [...document.querySelectorAll(".menu-select .menu-item")].find((item) => item.textContent === label).click(), label);
  await sleep(150);
};
// One export from the workbench's 导出, as PDF on `paper` at `percent`: the PDF's bytes (the blob the workbench downloads), or why not.
async function exportPdf(page, paper, percent, appPid, { startOnly = false } = {}) {
  if (await page.$(".xf-export")) await page.keyboard.press("Escape");
  await page.evaluate(() => {
    window.__pdfBlobs = [];
    window.__toasts = [];
    if (!window.__spied) {
      window.__spied = true;
      const original = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (blob) => { window.__pdfBlobs.push(blob); return original(blob); };
      new MutationObserver(() => {
        for (const node of document.querySelectorAll(".toast, [role='status']")) if (!window.__toasts.includes(node.textContent)) window.__toasts.push(node.textContent);
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    }
  });
  await topbarMenu(page, "导出");
  await page.waitForSelector(".xf-export", { timeout: 5000 });
  const format = await page.evaluate(() => document.querySelector(".xf-export .xf-select > span").textContent);
  if (format !== "PDF") await pick(page, "导出格式", "PDF");
  await pick(page, "页面格式", paper);
  await page.focus(".xf-export .xf-scale");
  await page.evaluate(() => document.querySelector(".xf-export .xf-scale").select());
  await page.keyboard.press("Backspace");
  await page.type(".xf-export .xf-scale", String(percent));
  const typed = await page.evaluate(() => document.querySelector(".xf-export .xf-scale").value);
  if (typed !== String(percent)) return { toasts: [`the scale field says ${typed}, not ${percent}`], ms: 0, visible: [], extraTargets: 0 };
  const pagesBefore = (await page.browser().targets()).length;
  await page.evaluate(() => document.querySelector(".xf-export .xf-btn.blue").click());
  if (startOnly) return { started: true };
  const t = clock();
  let seen = [];
  let dialog = null;
  let most = 0;
  const opened = new Set();
  for (const until = clock() + 180_000; clock() < until; await sleep(150)) {
    const state = await page.evaluate(() => ({ blobs: window.__pdfBlobs.length, toasts: window.__toasts, dialog: [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].map((each) => each.textContent).find((text) => text.includes("导出失败")) ?? null }));
    if (state.dialog) dialog = state.dialog;
    const targets = await page.browser().targets();
    most = Math.max(most, targets.length - pagesBefore);
    // A page none of the app's (a window.open's), whatever came of it.
    for (const target of targets) if (target.type() === "page" && !/^(?:gallery-print:|about:blank|devtools:)/.test(target.url()) && !target.url().startsWith(origin)) opened.add(target.url());
    const visible = visibleWindows([appPid]);
    seen = seen.concat(visible);
    // A dialog of the app's (the system's Print dialog: class #32770) is on the person's screen: the app is ended at once.
    if (visible.some((each) => / #32770 /.test(each))) {
      killTree(appPid);
      throw new Error(`a dialog of the app's was on the screen while it printed, the app was ended: ${visible.join("; ")}`);
    }
    if (state.blobs || state.toasts.some((text) => text.includes("导出失败")) || state.dialog) break;
  }
  const result = await page.evaluate(async () => {
    const blob = window.__pdfBlobs.at(-1);
    if (!blob) return { toasts: window.__toasts };
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = "";
    for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return { type: blob.type, base64: btoa(text), toasts: window.__toasts };
  });
  if (dialog) await page.keyboard.press("Escape");
  return { ...result, toasts: dialog ? [...(result.toasts ?? []), dialog] : result.toasts, bytes: result.base64 ? Buffer.from(result.base64, "base64") : null, ms: clock() - t, visible: [...new Set(seen)], extraTargets: most, opened: [...opened] };
}


// 5. The document whose print is held: where the app alone prints it (its scheme, gallery-print:), the kit's first drawing is never
// seen done, its mark taken away as it comes, so that the print waits for it (pdf.cjs KIT_DRAWN: 15 s at each of settle's three
// looks), 45 s at least.
const slow = path.join(roots.docs, "印得很慢的 PDF.html");
fs.writeFileSync(slow, `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>印得很慢的 PDF</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">印得很慢的 PDF</h1></header>
  <p>这一篇印成 PDF 的时候，要等很久。</p>
</main>
<script>
  if (location.protocol === "gallery-print:") {
    globalThis.DocKit ??= {};
    const root = document.documentElement;
    const unmark = () => { if (root.hasAttribute("data-doc-drawn")) root.removeAttribute("data-doc-drawn"); };
    unmark();
    new MutationObserver(unmark).observe(root, { attributes: true, attributeFilter: ["data-doc-drawn"] });
  }
</script>
</body>
</html>
`);

/** 5. A PDF under way while the window is closed (`close`) or the app quits (`quit`). */
async function printingWhileLeaving(how) {
  say(`5. a PDF under way while ${how === "close" ? "the app's window is closed" : "the app quits"}`);
  fs.rmSync(quitFile, { force: true });
  const mark = logText().length;
  run = await launch({ app, env, debugPort, origin, logFile, started, label: `print-${how}` });
  const opened = spawnSync(app.node, [app.cli, "open", slow, "--no-browser", "--json"], { env, encoding: "utf8", windowsHide: true, timeout: 90_000 });
  const answer = JSON.parse(opened.stdout.trim().split(/\r?\n/).at(-1));
  await run.page.goto(answer.address, { waitUntil: "load" });
  await run.page.waitForFunction(() => document.querySelector("iframe.report-frame:not([data-warm])")?.contentDocument?.querySelector("[data-doc-ready]"), { timeout: 30_000 });
  await sleep(800);
  await exportPdf(run.page, "A4", 100, run.app.pid, { startOnly: true });
  const printing = await logged(logFile, (text) => /pdf: printing \d+ characters/.test(text.slice(mark)), 30_000);
  await sleep(2500);
  const prints = (await run.browser.targets()).filter((target) => target.url().startsWith("gallery-print:")).length;
  check(printing && prints === 1 && !/pdf: (?:printed|not printed)/.test(logText().slice(mark)), `5. ${how}: the PDF is under way, its window there (${prints}), held by the document`);
  try { await run.browser.disconnect(); } catch {}
  const visibleBefore = visibleWindows([run.app.pid]);
  const asked = clock();
  fs.writeFileSync(quitFile, how);
  for (const until = clock() + 60_000; clock() < until && !run.app.exited; await sleep(50));
  const ms = run.app.exited ? run.app.exited.at - asked : null;
  check(ms !== null && ms < 5000, `5. ${how} while printing: the app ended in ${ms ?? "more than 60000"} ms (exit ${run.app.exited?.code ?? "none"}), not once the PDF was printed`);
  const since = logText().slice(mark);
  const windowsAsked = [...new Set([...since.matchAll(/close: window (\d+):/g)].map((match) => match[1]))];
  check(windowsAsked.length === 1 && /close: window \d+: all of it saved/.test(since), `5. one window asked to hand in what waits, the Gallery one (window ${windowsAsked.join(", ") || "none"}), never the print window`);
  if (how === "quit") check(/before-quit: 1 window\(s\) hand in what waits first/.test(since), `5. the quit counted the Gallery window alone (${(since.match(/before-quit[^\n]*/) ?? ["no before-quit line"])[0]})`);
  else check(/pdf: the PDF under way stopped \(no Gallery window is left\): its window \d+ ended/.test(since), "5. the window closed, the print window ended with it (log)");
  check(!/pdf: printed/.test(since) && /quit 0/.test(since), `5. the PDF was not waited for, the app quit (${(since.match(/pdf: not printed[^\n]*/) ?? ["no line of the print's end"])[0]})`);
  check(!/uncaughtException|unhandledRejection|showErrorBox|dialog [^\n]*not shown/.test(since), `5. no error, no dialog${(since.match(/(?:uncaughtException|unhandledRejection|showErrorBox|dialog [^\n]*not shown)[^\n]*/) ?? [""])[0] ? `: ${since.match(/(?:uncaughtException|unhandledRejection|showErrorBox|dialog [^\n]*not shown)[^\n]*/)[0]}` : ""}`);
  check(visibleBefore.length === 0, `5. no window of the app on the screen${visibleBefore.length ? ` (${visibleBefore.join("; ")})` : ""}`);
}

/** 1-4. */
async function printedAsAsked() {
    // The address of the document: gallery open, as the app's own 打开文件… runs it (the server started by the app first).
    run = await launch({ app, env, debugPort, origin, logFile, started, label: "start", args: [`--log-net-log=${netLog}`] });
    check(true, "the app started hidden, its server with GALLERY_BROWSER naming no program");
    const opened = spawnSync(app.node, [app.cli, "open", doc, "--no-browser", "--json"], { env, encoding: "utf8", windowsHide: true, timeout: 90_000 });
    const answer = JSON.parse(opened.stdout.trim().split(/\r?\n/).at(-1));
    check(answer.ok && answer.address.startsWith(origin), `gallery open gave the document's address (${answer.address ?? answer.message})`);
    await run.page.goto(answer.address, { waitUntil: "load" });
    await run.page.waitForFunction(() => document.querySelector("iframe.report-frame:not([data-warm])")?.contentDocument?.querySelector("[data-doc-ready]"), { timeout: 30_000 });
    await sleep(800);

    for (const [paper, percent] of [["A4", 100], ["Letter", 80]]) {
      say(`a PDF on ${paper} at ${percent}%, no Chrome or Edge`);
      const mark = logText().length;
      const made = await exportPdf(run.page, paper, percent, run.app.pid);
      const since = logText().slice(mark);
      check(Boolean(made.bytes) && made.type === "application/pdf" && made.bytes.subarray(0, 5).toString() === "%PDF-", `1. the workbench got a PDF (${made.bytes?.length ?? 0} bytes in ${made.ms} ms)${made.toasts?.length ? `; toasts: ${made.toasts.join(" / ")}` : ""}`);
      check(!made.toasts?.some((text) => text.includes("导出失败")), "1. …and said no 导出失败");
      check(/pdf: printed \d+ bytes \((A4|Letter), scale (1|0\.8)\)/.test(since), `1. the app printed it (${(since.match(/pdf: printed[^\n]*/) ?? ["no line"])[0]})`);
      check(made.bytes && made.ms < 60_000, `4. …in ${made.ms} ms, well under the 180 s a print() of the page's held it before`);
      check(made.opened.length === 0, `3. window.open opened no page${made.opened.length ? ` (${made.opened.join(", ")})` : ""}`);
      if (!made.bytes) continue;
      fs.writeFileSync(path.join(roots.base, `desktop-${paper}-${percent}.pdf`), made.bytes); // kept with --keep
      const pages = await readPdf(made.bytes);
      const words = pages.map((each) => each.text).join("");
      // Puppeteer's sizes in inches (A4 8.27 by 11.7: 595.3 by 841.9 points), which Chromium rounds to whole points either way.
      const inches = paper === "A4" ? [595.3, 841.9] : [612, 792];
      check(pages.every((each) => Math.abs(each.width - inches[0]) <= 1 && Math.abs(each.height - inches[1]) <= 1), `2. every page is ${paper} (${[...new Set(pages.map((each) => `${each.width}x${each.height}`))].join(", ")} pt)`);
      // All four labels: the end ones are at the chart's right edge, cut off when the chart was not drawn again at the paper's width
      // (a hidden window's frames, before the print window was made offscreen: docs/desktop.md "A PDF with no Chrome or Edge").
      check(["类别甲起点", "类别甲终点", "类别乙起点", "类别乙终点"].every((label) => words.includes(label)), "2. the chart is drawn at the paper's width: its four labels are words of the PDF");
      check(words.includes("折叠块里面的字：九十九"), "2. the closed disclosure printed open");
      check(words.includes("第 60 段"), "2. the last paragraph is in it");
      const npm = npmPdf(paper, percent);
      if (npm) {
        const reference = await readPdf(npm);
        check(reference.length === pages.length, `2. ${pages.length} pages, as the npm package's PDF with ${path.basename(chrome)} (${reference.length})`);
        const theirs = reference.map((each) => each.text).join("");
        check(theirs === words, `2. the words of the pages are the npm PDF's${theirs === words ? "" : ` (lengths ${words.length} and ${theirs.length}; both kept with --keep)`}`);
      } else say("  note: no Chrome or Edge on this machine (or its export failed): the page count is not compared with the npm package's");
      check(made.visible.length === 0, `4. no window of the app was on the screen while it printed${made.visible.length ? ` (${made.visible.join("; ")})` : ""}`);
      check(made.extraTargets >= 1, `4. the print window was there while it printed (${made.extraTargets} more target(s))`);
      await sleep(500);
      const after = (await run.browser.targets()).filter((target) => target.url().startsWith("gallery-print:"));
      check(after.length === 0, "4. …and is gone once printed");
    }

    say("the printed page reached nothing");
    await sleep(1000);
    check(connections === 0 && reached.length === 0, `3. the outside server was connected to ${connections} time(s)${reached.length ? `: ${reached.join(", ")}` : ""}`);
    const text = logText();
    check(/pdf: the printed page's navigation to http:\/\/127\.0\.0\.1:\d+ refused/.test(text), "3. the navigation was refused (log)");
    check(/pdf: the printed page's (?:request of|frame's navigation to) https:\/\/127\.0\.0\.1:\d+ refused/.test(text), "3. the https frame was refused (the CSP lets https frames through: the window's own rules do not)");
    check(!/uncaughtException|unhandledRejection|showErrorBox|page gone|pdf: not printed/.test(text), "4. the app's log has no error");
    check(appProcesses(app.program, [roots.base, `--remote-debugging-port=${debugPort}`]).length > 0 && !run.app.exited, "the app runs on");

    // The net log, whole once the app quits: no host resolution (nor any event) names the printed page's names.
    say("the printed page looked no name up");
    try { await run.browser.disconnect(); } catch {}
    fs.writeFileSync(quitFile, "quit");
    for (const until = clock() + 30_000; clock() < until && !run.app.exited; await sleep(200));
    check(Boolean(run.app.exited), `the app quit when asked (${run.app.exited ? `code ${run.app.exited.code}` : "not in 30 s"})`);
    const log = (() => { try { return fs.readFileSync(netLog, "utf8"); } catch { return ""; } })();
    let events = null;
    try { events = JSON.parse(log); } catch { try { events = JSON.parse(`${log.replace(/,\s*$/, "")}]}`); } catch {} }
    const types = Object.fromEntries(Object.entries(events?.constants?.logEventTypes ?? {}).map(([name, number]) => [number, name]));
    const ours = (events?.events ?? []).filter((event) => JSON.stringify(event.params ?? {}).includes(`127.0.0.1:${port}`)).length;
    check(ours > 0, `3. the net log has the app's requests (${(events?.events ?? []).length} events, ${ours} naming the server)`);
    const named = (events?.events ?? []).filter((event) => JSON.stringify(event.params ?? {}).includes(tag));
    check(named.length === 0 && !log.includes(tag), `3. no name the printed page asked a dns-prefetch of was looked up${named.length ? ` (${[...new Set(named.map((event) => types[event.type]))].join(", ")})` : ""}`);
}

let run = null;
const only = flag("only"); // "pdf" (1-4) or "closing" (5); both when not given
try {
  if (only !== "closing") await printedAsAsked();
  if (only !== "pdf") for (const how of ["close", "quit"]) await printingWhileLeaving(how);
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  outside.close();
  try { await run?.browser.disconnect(); } catch {}
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
}
say(failures.length ? `pdf: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "pdf: all passed");
process.exit(failures.length ? 1 : 0);
