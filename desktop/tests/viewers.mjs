#!/usr/bin/env node
// Usage: node desktop/tests/viewers.mjs [--app dev|packaged] [--only <parts>] [--keep]
//
// The file viewers in the desktop app (docs/desktop.md "The file viewers", P8 of the media viewers plan), the app run hidden with
// roots of the test's own (HOME too), as open.mjs and pdf.mjs run it. The pictures, PDFs, sounds and videos are those of
// tests/fixtures/media. What the browser scenarios cannot say, since they run Chrome and a made-up "desktop": whether this app's own
// Chromium (Electron's, with its ffmpeg and its window's permissions) does what the viewers need.
//   pdf     A PDF opened by 文件 › 打开文件… (the menu item clicked through GALLERY_DESKTOP_TEST_MENU, the dialog's paths
//           GALLERY_DESKTOP_TEST_OPEN's) is read by pdf.js in its frame of the chart sandbox's origin (an opaque origin, `sandbox="allow-scripts"`):
//           the pages drawn, their text laid over them, find marking what it finds, a page of Chinese in a font the file does not
//           carry (the character maps shipped in the app) read; the browser's own PDF reader is not the app's way (window.galleryDesktop
//           is there), and what the frame of that reader does in this window, with no `plugins` in the window's web preferences, is
//           measured (the reader's frame's address, what the page says of PDFs) and said.
//   media   An MP4 (H.264 and AAC) plays: `currentTime` runs on, the picture is 320 by 240, Electron's decoders decoded bytes of both; a
//           WebM, a QuickTime file, an MP4 with a picture the decoders may not know, an MP3 and an M4A are played and measured and
//           said (the WebM, the QuickTime file, the MP3 and the M4A held to playing); then, in a second start of the app, the video
//           goes full screen by the page's own request and the window takes the screen's size. The full screen is never left: leaving
//           it shows the hidden window on the person's screen, so the second app is ended by force with the full screen on.
//   open    The open dialog's filter holds png, pdf and mp4 (and every extension the app opens): in the development app the dialog's own
//           options are read in the main process (its inspector), in the installed app, whose inspector is fused off, the main process's
//           code in its asar is read; a picture dropped on the workbench (CDP Input.dispatchDragEvent: a drop of the system's) is opened
//           by `desktop:drop-files` (one outside every folder: a preview grant, #~pv-…; one in a folder: its folder id and relative path), its picture
//           read at its size; a picture dropped on a Markdown page and on a Gallery page is the editor's (it goes in the document, the
//           picture's file beside it), never opened.
// `--only` takes some of `pdf,media,open`. Ports 17320-17339 (GALLERY_VIEWERS_PORTS=<from>-<to>: others; the first ten the server's, the
// last five the debugging port's and the development app's inspector's). Nothing on the screen, nothing of the person's (the system's
// clipboard is not touched: the picture's 复制图片 and its 全屏 are the browser scenarios'), nothing started that is not ended by its
// process number.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  appEnvironment, appProcesses, checker, cleanUp, clock, desktop, flag, freePort, launch, logged, repository, sleep, testRoots, theApp, visibleWindows, windows,
} from "./launch.mjs";

const app = theApp("viewers");
const { failures, check: plain } = checker();
// `detail` is said only where the check failed.
const check = (ok, text, detail) => plain(ok, !ok && detail !== undefined ? `${text} -- ${String(detail).slice(0, 500)}` : text);
const say = (text) => console.log(text);
const only = new Set(String(flag("only", "pdf,media,open")).split(",").map((word) => word.trim()).filter(Boolean));
const roots = testRoots("gallery-desktop-viewers-");
const [portsFrom, portsTo] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_VIEWERS_PORTS ?? "") ?? [null, 17320, 17339]).slice(1).map(Number);
const port = await freePort(portsFrom, portsFrom + 9);
const debugPort = await freePort(portsTo - 4, portsTo);
const inspectPort = await freePort(portsTo - 4, portsTo, [debugPort]);
const origin = `http://127.0.0.1:${port}`;
const logFile = path.join(roots.data, "logs", "desktop.log");
const logText = () => { try { return fs.readFileSync(logFile, "utf8"); } catch { return ""; } };
const quitFile = path.join(roots.base, "quit");
const menuFile = path.join(roots.base, "menu");
const openFile = path.join(roots.base, "open-paths");
const env = appEnvironment(roots, { port, more: { GALLERY_DESKTOP_TEST_QUIT: quitFile, GALLERY_DESKTOP_TEST_MENU: menuFile, GALLERY_DESKTOP_TEST_OPEN: openFile } });
const started = new Set();
say(`viewers: ${app.kind} ${app.program}\n  temporary folder ${roots.base}, port ${port}, debugging port ${debugPort}${app.kind === "dev" ? `, inspector ${inspectPort}` : ""}`);

// ---- the files --------------------------------------------------------------------------------------------------------------------
const media = path.join(repository, "tests", "fixtures", "media");
const copy = (from, to) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(media, ...from.split("/")), to);
  return to;
};
const inFolder = (name) => path.join(roots.docs, "资料", name);
const outside = (name) => path.join(roots.base, "散落", name);
const files = {
  outline: copy("pdf/outline-3pages.pdf", inFolder("大纲.pdf")),
  chinese: copy("pdf/cjk-nonembedded.pdf", inFolder("汉字.pdf")),
  mp4: copy("video/h264-aac-faststart.mp4", inFolder("片子.mp4")),
  webm: copy("video/vp9-opus.webm", inFolder("片子.webm")),
  mov: copy("video/h264-aac.mov", inFolder("片子.mov")),
  noPicture: copy("video/mpeg4-aac.mp4", inFolder("只有声音的画面.mp4")),
  mp3: copy("audio/tone.mp3", inFolder("声音.mp3")),
  m4a: copy("audio/tone.m4a", inFolder("声音.m4a")),
  photo: copy("image/photo.jpg", inFolder("照片.jpg")),
  looseOutline: copy("pdf/outline-3pages.pdf", outside("报告.pdf")),
  looseAlpha: copy("image/alpha.png", outside("截图.png")),
  looseInsert: copy("image/alpha.png", outside("插图.png")),
  looseInsert2: copy("image/alpha.png", outside("插图二.png")),
};
const page = path.join(roots.docs, "正文.md");
fs.writeFileSync(page, "# 正文\n\n一段正文，图片拖到它上面。\n\n另一段。\n");
const gallery = path.join(roots.docs, "网页文档.html");
fs.writeFileSync(gallery, `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>网页文档</title>
</head>
<body>
<main class="doc-page">
  <header class="doc-header"><h1 class="doc-title">网页文档</h1></header>
  <p>网页里的一段话，图片拖到它上面。</p>
  <p>另一段。</p>
</main>
</body>
</html>
`);

// ---- what the tests share ---------------------------------------------------------------------------------------------------------
// A file of the folder as its view names it (data-file).
const relative = (file) => path.relative(roots.docs, file).split(path.sep).join("/");
const hashOf = (window) => window.evaluate(() => decodeURIComponent(location.hash));
const opened = (how, at) => (text) => text.includes(`open (${how}): ${at} opened`);
const clickMenu = (id) => fs.writeFileSync(menuFile, id);
const has = (window, selector) => window.evaluate((selector) => Boolean(document.querySelector(selector)), selector).catch(() => false);
async function until(test, ms = 15_000, every = 100) {
  for (const at = clock() + ms; clock() < at; await sleep(every)) {
    try { if (await test()) return true; } catch {}
  }
  return false;
}
// 文件 › 打开文件… with `file`: its address shown in the window (the log says the file was opened).
async function openFromMenu(file) {
  const mark = logText().length;
  fs.writeFileSync(openFile, `${file}\n`);
  clickMenu("open-file");
  const done = await logged(logFile, (text) => text.slice(mark).includes(`open (menu): ${file} opened`), 30_000);
  return done;
}
// A drop of the system's at (x, y) of the page (CDP: the browser's own drag, so a trusted one), of `paths`.
// `linger`: ms between the drag's coming over and the drop, as a person's drag takes (a document's editor loads the parts that take a drop
// at its dragenter: a drop that follows at once finds none of them yet).
async function drop(window, paths, { x, y }, linger = 0) {
  const cdp = await window.createCDPSession();
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", x, y, data });
  await cdp.send("Input.dispatchDragEvent", { type: "dragOver", x, y, data });
  if (linger) {
    await sleep(linger);
    await cdp.send("Input.dispatchDragEvent", { type: "dragOver", x, y, data });
  }
  await cdp.send("Input.dispatchDragEvent", { type: "drop", x, y, data });
  await cdp.detach();
}
const center = (window, selector) => window.evaluate((selector) => {
  const box = document.querySelector(selector)?.getBoundingClientRect();
  return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + Math.min(box.height / 2, 200)) } : null;
}, selector);
// `read` run in the page's frame (a process of its own: puppeteer sees it as a frame) whose address `looksLike`.
const frameOf = (window, looksLike) => window.frames().find((frame) => looksLike.test(frame.url())) ?? null;
// The page asks the browser for its own full screen as a person's click would: with a user gesture (CDP Runtime.evaluate's userGesture).
async function withGesture(window, expression) {
  const cdp = await window.createCDPSession();
  try {
    const answer = await cdp.send("Runtime.evaluate", { expression, userGesture: true, awaitPromise: true, returnByValue: true });
    return answer.exceptionDetails ? { error: answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text } : { value: answer.result.value };
  } finally {
    await cdp.detach();
  }
}

// A step of a page that may never answer (a frame the browser stalls on) is an answer of its own after `ms`.
const within = (promise, ms, what) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve({ timedOut: what }), ms))]);

let run = null;
const visible = [];
const measured = [];
const measure = (text) => { measured.push(text); say(`  measured: ${text}`); };
try {
  say("the app, started hidden, with nothing to open");
  const where = app.kind === "dev" ? { ...app, programArgs: [`--inspect=${inspectPort}`, ...app.programArgs] } : app;
  run = await launch({ app: where, env, debugPort, origin, logFile, started, label: "start" });
  const { page: workbench } = run;
  check(await workbench.evaluate(() => typeof window.galleryDesktop === "object" && window.galleryDesktop.apiVersion >= 1), "0. the page has the desktop interface (so no native fallback: the reader is pdf.js's)");

  // ---- pdf -----------------------------------------------------------------------------------------------------------------------
  if (only.has("pdf")) {
    say("a PDF opened by 文件 › 打开文件…");
    check(await openFromMenu(files.outline), "1. the PDF was opened");
    check(await until(() => has(workbench, '.file-view[data-kind="pdf"] .pdf-view[data-pages="3"]'), 30_000), "1. its file view: three pages");
    const reader = () => frameOf(workbench, /\/pdf\/[0-9a-f]{16}\/reader\.html$/);
    check(await until(() => reader() !== null, 15_000), "1. the reader's frame is there (a frame of its own)");
    const inReader = async (read, ...rest) => { const frame = reader(); return frame ? frame.evaluate(read, ...rest).catch(() => null) : null; };
    const readerAddress = reader()?.url() ?? "";
    check(readerAddress !== "" && new URL(readerAddress).origin !== origin && new URL(readerAddress).hostname === "127.0.0.1", `1. at the chart sandbox's origin, not the workbench's (${readerAddress})`);
    check((await workbench.evaluate(() => document.querySelector("iframe.pdf-frame")?.getAttribute("sandbox") ?? null)) === "allow-scripts", "1. …in a sandbox of scripts alone");
    check(!(await has(workbench, "iframe.pdf-native")) && !(await has(workbench, ".pdf-native-view")), "1. the browser's own reader is not used (no frame of it)");
    check(await until(async () => ((await inReader(() => document.querySelector('.page[data-page-number="1"] .textLayer')?.textContent ?? "")) ?? "").length > 20, 20_000), "1. the first page's text is laid over it");
    const words = await inReader(() => document.querySelector('.page[data-page-number="1"] .textLayer')?.textContent ?? "");
    check(/needle/i.test(words ?? "") || (words ?? "").length > 20, `1. …words of the file (${JSON.stringify((words ?? "").slice(0, 40))})`);
    check(await until(() => inReader(() => {
      const canvas = document.querySelector('.page[data-page-number="1"] canvas');
      if (!canvas?.width) return false;
      const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      let dark = 0;
      for (let at = 0; at < data.length; at += 4) if (data[at] < 128 && data[at + 3] > 0) dark++;
      return dark > 200;
    }), 15_000), "1. …and the page drawn");
    check((await inReader(() => document.querySelector(".page")?.getAttribute("aria-label"))) === "第 1 页", "1. a page named in the workbench's language");
    // Find: the toolbar's button, the word typed, 1 / 3 and the matches marked in the reader.
    await workbench.click('.file-view-tools button[aria-label="查找"]');
    check(await until(() => has(workbench, ".pdf-find-field"), 5000), "1. find: the bar opened");
    await workbench.click(".pdf-find-field");
    await workbench.keyboard.type("needle");
    const counted = (words) => until(() => workbench.evaluate(() => document.querySelector(".pdf-find-count")?.textContent ?? null).then((now) => now === words), 10_000);
    check(await counted("1 / 3"), "1. find: needle, 1 / 3");
    check(await until(async () => { const now = await inReader(() => ({ all: document.querySelectorAll(".textLayer .highlight").length, now: document.querySelectorAll(".textLayer .highlight.selected").length })); return now?.now === 1 && now.all >= 1; }, 8000), "1. …marked in the page, the current one apart");
    await workbench.keyboard.press("Enter");
    check(await counted("2 / 3"), "1. Enter: the next");
    await workbench.keyboard.press("Escape");
    check(await until(async () => !(await has(workbench, ".pdf-find")), 4000), "1. Esc: the bar closed");
    visible.push(...visibleWindows([run.app.pid]));

    // Chinese in a font the file does not carry: only the character maps the app ships read it.
    check(await openFromMenu(files.chinese), "2. the PDF of Chinese was opened");
    check(await until(async () => ((await inReader(() => document.querySelector('.page[data-page-number="1"] .textLayer')?.textContent ?? "")) ?? "").includes("图片音频视频"), 20_000), "2. its Chinese is read (the character maps are in the app)", JSON.stringify(await inReader(() => document.querySelector(".textLayer")?.textContent ?? "")));

    // The browser's own PDF reader in this window: measured.
    say("the browser's own PDF reader, where the app has no `plugins`");
    check(await openFromMenu(files.looseOutline), "3. a PDF outside every folder was opened (a preview grant)");
    check(await until(async () => /~pv-[a-z2-7]{26}/.test(await hashOf(workbench)), 10_000), "3. its address #~pv-…", await hashOf(workbench));
    const grant = (await hashOf(workbench)).match(/~(pv-[a-z2-7]{26})/)?.[1] ?? null;
    check(await until(() => has(workbench, '.file-view[data-kind="pdf"] .pdf-view[data-pages="3"]'), 30_000), "3. …its pages drawn the same");
    if (grant) {
      const route = `/__gallery/preview/${grant}/file`;
      // What the server says of the file: its policy decides what a frame of it may be.
      const said = await workbench.evaluate(async (route) => {
        const answer = await fetch(route, { headers: { Range: "bytes=0-0" } });
        return { status: answer.status, type: answer.headers.get("content-type"), policy: answer.headers.get("content-security-policy"), nosniff: answer.headers.get("x-content-type-options"), disposition: answer.headers.get("content-disposition") };
      }, route);
      measure(`the file's answer: ${JSON.stringify(said)}`);
      const reachable = (url) => !/\/pdf\/[0-9a-f]{16}\/reader\.html$/.test(url) && url !== workbench.url();
      // A frame like the browser fallback's (PdfView's .pdf-native), but with `sandbox` or another host name where the label says: what it comes to.
      const probe = async (label, address, sandbox) => {
        const mark = logText().length;
        const found = await within(workbench.evaluate(async (address, sandbox) => {
          const frame = document.createElement("iframe");
          frame.className = "viewers-native-probe";
          if (sandbox !== null) frame.setAttribute("sandbox", sandbox);
          frame.referrerPolicy = "no-referrer";
          frame.style.cssText = "position:fixed;left:0;top:0;width:640px;height:480px;z-index:2147483000;border:0;background:#fff";
          frame.src = address;
          const loaded = new Promise((resolve) => { frame.addEventListener("load", () => resolve(true), { once: true }); setTimeout(() => resolve(false), 8000); });
          document.body.append(frame);
          const didLoad = await loaded;
          await new Promise((resolve) => setTimeout(resolve, 3000));
          let type = null;
          try { type = frame.contentDocument ? frame.contentDocument.contentType : "(no document)"; } catch { type = "(another origin)"; }
          return { loaded: didLoad, type };
        }, address, sandbox), 30_000, "the frame's load");
        const frames = workbench.frames().map((frame) => frame.url()).filter(reachable);
        const extension = workbench.frames().find((frame) => frame.url().startsWith("chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai"));
        const inside = extension ? await within(extension.evaluate(() => {
          const viewer = document.querySelector("pdf-viewer");
          return { title: document.title, viewer: Boolean(viewer), embed: Boolean(viewer?.shadowRoot?.querySelector("embed")), pages: viewer?.pageCount ?? viewer?.viewport_?.getPageCount?.() ?? null };
        }).catch((error) => ({ error: String(error.message).slice(0, 80) })), 8000, "the reader's frame") : null;
        await within(workbench.evaluate(() => document.querySelectorAll(".viewers-native-probe").forEach((frame) => frame.remove())), 8000, "the frame taken away");
        const since = logText().slice(mark).split("\n").filter((line) => /download|refus|blocked|plugin|pdf/i.test(line)).slice(0, 3);
        measure(`${label}: ${JSON.stringify({ ...found, frames: frames.slice(0, 5), inside })}${since.length ? ` log: ${JSON.stringify(since)}` : ""}`);
        return { ...found, frames, extension: Boolean(extension), inside };
      };
      measure(`the page says: ${JSON.stringify(await workbench.evaluate(() => ({ pdfViewerEnabled: navigator.pdfViewerEnabled, mimeTypes: [...navigator.mimeTypes].map((each) => each.type), plugins: [...navigator.plugins].map((each) => each.name) })))}`);
      const same = await probe("a frame as the browser fallback makes it (the server's origin, no sandbox attribute)", route, null);
      const opaque = await probe("a frame of an opaque origin (sandbox=\"allow-scripts\", as the chart sandbox's frames are)", route, "allow-scripts");
      const other = await probe("a frame of another origin (the same server by the name localhost)", `http://localhost:${port}${route}`, null);
      check(same.loaded === true && !same.timedOut && !opaque.timedOut && !other.timedOut, "3. the browser's own reader tried in three kinds of frame, measured (and the page stood)", JSON.stringify({ same, opaque, other }));
    }
    visible.push(...visibleWindows([run.app.pid]));
  }

  // ---- media ---------------------------------------------------------------------------------------------------------------------
  if (only.has("media")) {
    say("an MP4 opened by 文件 › 打开文件…");
    const playing = async (selector) => workbench.evaluate(async (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const before = element.currentTime;
      try { await element.play(); } catch (error) { return { error: `${error.name}: ${error.message}` }; }
      // The first play of a codec in a fresh app may take a moment to start its decoder: the clock is waited for, up to 10 s.
      const started = Date.now();
      while (element.currentTime - before < 0.8 && !element.error && Date.now() - started < 10_000) await new Promise((resolve) => setTimeout(resolve, 100));
      return {
        waited: Date.now() - started,
        ran: element.currentTime - before, at: element.currentTime, paused: element.paused, width: element.videoWidth ?? 0, height: element.videoHeight ?? 0,
        duration: element.duration, audioBytes: element.webkitAudioDecodedByteCount ?? null, videoBytes: element.webkitVideoDecodedByteCount ?? null,
        error: element.error ? `${element.error.code} ${element.error.message}` : null,
      };
    }, selector);
    check(await openFromMenu(files.mp4), "4. the MP4 was opened");
    check(await until(() => has(workbench, `.file-view[data-file="${relative(files.mp4)}"][data-state="ready"] video`), 30_000), "4. its file view has the video");
    check(await until(() => workbench.evaluate(() => document.querySelector(".file-view video")?.readyState >= 2), 20_000), "4. …loaded (its first frame)");
    const kinds = await workbench.evaluate(() => {
      const element = document.createElement("video");
      return { h264aac: element.canPlayType('video/mp4; codecs="avc1.42E01E, mp4a.40.2"'), aac: element.canPlayType('audio/mp4; codecs="mp4a.40.2"'), mp3: element.canPlayType("audio/mpeg"), vp9: element.canPlayType('video/webm; codecs="vp9, opus"'), mpeg4: element.canPlayType('video/mp4; codecs="mp4v.20.9, mp4a.40.2"') };
    });
    measure(`canPlayType: ${JSON.stringify(kinds)}`);
    const first = await playing(`.file-view[data-file="${relative(files.mp4)}"] video`);
    check(first && !first.error && first.ran > 0.5, `4. the MP4 plays: currentTime ran ${first?.ran?.toFixed?.(2)} s (the clock waited for ${first?.waited} ms)`, JSON.stringify(first));
    check(first?.width === 320 && first?.height === 240, `4. …its picture 320 by 240 (${first?.width}x${first?.height})`);
    check(first && first.audioBytes > 0 && first.videoBytes > 0, `4. …both the picture and the sound decoded (video ${first?.videoBytes} B, audio ${first?.audioBytes} B)`);
    const length = await workbench.evaluate(() => document.querySelector(".file-view video")?.duration ?? 0);
    check(length > 2.5 && length < 3.5, `4. …three seconds long (${length})`);
    await workbench.evaluate(() => document.querySelector(".file-view video")?.pause());

    say("other videos and sounds, played and measured");
    const others = [["a WebM (VP9 and Opus)", files.webm, "video"], ["a QuickTime file (H.264 and AAC)", files.mov, "video"], ["an MP4 whose picture is MPEG-4 Part 2", files.noPicture, "video"], ["an MP3", files.mp3, "audio"], ["an M4A (AAC)", files.m4a, "audio"]];
    for (const [label, file, element] of others) {
      const opened = await openFromMenu(file);
      // The view of this file (a tab left behind keeps its player until its view is taken away: the one before's is not this file's).
      const view = `.file-view[data-file="${relative(file)}"]`;
      const there = opened && await until(() => has(workbench, `${view}[data-state="ready"] ${element}`), 20_000);
      const result = there ? await playing(`${view} ${element}`) : null;
      const said = await workbench.evaluate((view) => document.querySelector(`${view} .media-card-said`)?.textContent ?? null, view);
      measure(`${label}: ${JSON.stringify({ opened, shown: Boolean(there), result, noPictureCard: said })}`);
      if (element === "audio") check(Boolean(result) && !result.error && result.ran > 0.5, `5. ${label} plays (currentTime ran ${result?.ran?.toFixed?.(2)} s)`, JSON.stringify(result));
      if (file === files.webm || file === files.mov) check(Boolean(result) && !result.error && result.ran > 0.5 && result.width === 320, `5. ${label} plays at 320 wide (ran ${result?.ran?.toFixed?.(2)} s)`, JSON.stringify(result));
      await workbench.evaluate((view) => document.querySelector(`${view} video, ${view} audio`)?.pause(), view);
    }
    visible.push(...visibleWindows([run.app.pid]));
  }

  // ---- open ----------------------------------------------------------------------------------------------------------------------
  if (only.has("open")) {
    say("the open dialog's filter");
    const expected = ["png", "pdf", "mp4"];
    const { EXTENSIONS } = createRequire(import.meta.url)(path.join(desktop, "main", "open.cjs"));
    if (app.kind === "dev") {
      // The development app's main process, through its inspector: the dialog's own options as the menu builds them.
      const target = await fetch(`http://127.0.0.1:${inspectPort}/json/list`, { signal: AbortSignal.timeout(3000) }).then((answer) => answer.json()).catch(() => []);
      const url = target[0]?.webSocketDebuggerUrl;
      let options = null;
      if (url) {
        const socket = new WebSocket(url);
        await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error("the inspector did not open")); });
        let id = 0;
        const waiting = new Map();
        socket.onmessage = (event) => { const answer = JSON.parse(event.data); waiting.get(answer.id)?.(answer); };
        const send = (method, params) => new Promise((resolve) => { id += 1; waiting.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
        // Takes the dialog's answer into a variable of the main process (and the paths the test gives 打开文件… taken away, which the menu
        // would be given in the dialog's place), the menu pressed: the dialog path.
        await send("Runtime.evaluate", { expression: `(() => { const { dialog } = process.mainModule.require("electron"); globalThis.__viewersOptions = null; delete process.env.GALLERY_DESKTOP_TEST_OPEN; dialog.showOpenDialog = async (...args) => { globalThis.__viewersOptions = JSON.stringify(args.at(-1)); return { canceled: true, filePaths: [] }; }; return true; })()`, returnByValue: true });
        clickMenu("open-file");
        for (const at = clock() + 10_000; clock() < at && !options; await sleep(200)) {
          const answer = await send("Runtime.evaluate", { expression: "globalThis.__viewersOptions", returnByValue: true });
          if (answer.result?.result?.value) options = JSON.parse(answer.result.result.value);
        }
        await send("Runtime.evaluate", { expression: `process.env.GALLERY_DESKTOP_TEST_OPEN = ${JSON.stringify(openFile)}`, returnByValue: true }); // as the app was started with it
        socket.close();
      }
      const kinds = options?.filters?.[0]?.extensions ?? [];
      check(Boolean(options), "6. the dialog's options were read from the main process", String(url));
      check(expected.every((each) => kinds.includes(each)), `6. its first filter holds png, pdf and mp4 (${kinds.length} extensions)`);
      check(EXTENSIONS.every((each) => kinds.includes(each.slice(1))), "6. …and every extension the app opens");
      check(options?.filters?.[1]?.extensions?.[0] === "*" && options.properties?.includes("multiSelections"), "6. …a second filter of all files, several files at once", JSON.stringify(options?.filters?.[1]));
    } else {
      // The installed app's inspector is fused off: what its asar holds is read (the code that builds the dialog's filter).
      const asar = createRequire(path.join(desktop, "package.json"))("@electron/asar");
      const archive = path.join(path.dirname(app.program), "resources", "app.asar");
      const opener = asar.extractFile(archive, "main/open.cjs").toString("utf8");
      const index = asar.extractFile(archive, "main/index.cjs").toString("utf8");
      const given = [...(/const EXTENSIONS = Object\.freeze\(\[([\s\S]*?)\]\);\s*\/\*\*/.exec(opener)?.[1] ?? "").matchAll(/"\.([a-z0-9]+)"/g)].map((each) => each[1]);
      check(expected.every((each) => given.includes(each)), `6. the installed app's EXTENSIONS hold png, pdf and mp4 (${given.length} extensions in its asar's main/open.cjs)`);
      check(EXTENSIONS.every((each) => given.includes(each.slice(1))) && given.length === EXTENSIONS.length, "6. …the same ones as this checkout's");
      check(/filters: \[\{ name: words\.openFileKinds, extensions: EXTENSIONS\.map\(\(extension\) => extension\.slice\(1\)\) \}, \{ name: words\.openFileAll, extensions: \["\*"\] \}\]/.test(index), "6. its 打开文件… dialog's first filter is made of them, a second one of all files");
    }
    fs.writeFileSync(openFile, "");

    say("pictures dropped on the window (desktop:drop-files)");
    // Drops on the folder tree now copy into the folder. Test the shell's open action
    // on a non-draggable part of the sidebar header, outside the tree.
    const sidebar = await center(workbench, ".sb-head .sb-new");
    check(Boolean(sidebar), "7. the sidebar header is there to drop on");
    let mark = logText().length;
    await drop(workbench, [files.looseAlpha], sidebar);
    check(await logged(logFile, (text) => text.slice(mark).includes(`open (drop): ${files.looseAlpha} opened`), 30_000), "7. a picture outside every folder, dropped on the sidebar, was opened");
    check(await until(async () => /~pv-[a-z2-7]{26}/.test(await hashOf(workbench)), 10_000), `7. …a preview grant's address (${await hashOf(workbench)})`);
    check(await until(() => has(workbench, '.file-view[data-kind="image"][data-state="ready"] img.image-view-img'), 20_000), "7. …its picture shown in its file view");
    check(await until(() => workbench.evaluate(() => { const image = document.querySelector(".file-view img.image-view-img"); return image?.complete && image.naturalWidth === 96 && image.naturalHeight === 64; }), 10_000), "7. …at its size, 96 by 64");
    await workbench.click('.topbar.tb-file .tb-right > button[aria-haspopup="menu"]');
    check(await until(() => workbench.evaluate(() => document.querySelector(".file-bar-facts")?.textContent.includes("96 × 64")), 5000), "7. …and the top bar menu reports its size");
    await workbench.keyboard.press("Escape");
    check(await until(async () => !(await has(workbench, ".file-bar-facts")), 3000), "7. the menu closes");

    mark = logText().length;
    await drop(workbench, [files.photo], sidebar);
    check(await logged(logFile, (text) => text.slice(mark).includes(`open (drop): ${files.photo} opened`), 30_000), "7. a picture of a folder, dropped on the sidebar, was opened");
    const fileView = `.file-view[data-file="${relative(files.photo)}"][data-kind="image"][data-state="ready"]`;
    check(await until(async () => (await hashOf(workbench)).match(/^#~fp-[a-z2-7]{26}\?file=(.+)$/)?.[1] === relative(files.photo) && await has(workbench, fileView), 10_000), `7. …the folder photo at its own file address (${await hashOf(workbench)})`);
    check(await until(() => workbench.evaluate(() => { const image = document.querySelector('.file-view[data-kind="image"][data-state="ready"] img.image-view-img'); return Boolean(image?.complete && image.naturalWidth === 160 && image.naturalHeight === 120); }), 20_000), "7. …its picture, 160 by 120");

    say("a picture dropped on a document");
    // A Markdown page and a Gallery page (an HTML file): the picture goes in the document and its file beside it, by the editor's own drop;
    // the preload's, which opens files, is never asked (the editor took the drop).
    // The document of the tab shown (a tab left behind keeps its frame): the frame that is on top where its middle is.
    await workbench.evaluate(() => {
      window.__shownFrame = () => [...document.querySelectorAll("iframe.report-frame:not([data-warm])")].find((frame) => { const box = frame.getBoundingClientRect(); return box.width > 0 && document.elementFromPoint(box.left + box.width / 2, box.top + Math.min(box.height / 2, 120)) === frame; }) ?? null;
    });
    const dropOnDocument = async (number, kind, source, marker, picture, inserted) => {
      check(await openFromMenu(source), `${number}. a ${kind} was opened`);
      check(await until(() => workbench.evaluate((marker) => {
        const frame = window.__shownFrame();
        return Boolean(frame?.contentDocument?.querySelector("[data-doc-ready]")) && frame.contentDocument.body.textContent.includes(marker);
      }, marker), 30_000), `${number}. …its document ready`, JSON.stringify(await workbench.evaluate(() => { const frame = window.__shownFrame(); return { ready: Boolean(frame?.contentDocument?.querySelector("[data-doc-ready]")), text: frame?.contentDocument?.body?.textContent?.slice(0, 100) ?? null, src: frame?.src?.slice(-80) ?? null }; })));
      // Over the first paragraph, its lower half (the editor shows where a picture goes between blocks; below the last block it takes none).
      const text = await workbench.evaluate(() => {
        const frame = window.__shownFrame();
        const box = frame?.getBoundingClientRect();
        const paragraph = frame?.contentDocument?.querySelector("main p, body p")?.getBoundingClientRect();
        return box && paragraph ? { x: Math.round(box.left + paragraph.left + Math.min(paragraph.width / 2, 200)), y: Math.round(box.top + paragraph.top + paragraph.height * 0.75) } : null;
      });
      const under = text && await workbench.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.matches("iframe.report-frame:not([data-warm])") ?? false, text);
      check(Boolean(text && under), `${number}. the document's frame is there to drop on (${JSON.stringify(text)})`);
      if (!text || !under) return;
      const mark = logText().length;
      const before = fs.readFileSync(source, "utf8");
      await drop(workbench, [picture], text, 600);
      check(await until(() => inserted.test(fs.readFileSync(source, "utf8")), 20_000), `${number}. dropped on the document: its picture is in the file`, fs.readFileSync(source, "utf8"));
      const written = inserted.exec(fs.readFileSync(source, "utf8"))?.[1];
      check(Boolean(written) && fs.existsSync(path.join(path.dirname(source), ...written.split("/"))), `${number}. …its file beside it (${written})`);
      check(fs.readFileSync(source, "utf8") !== before, `${number}. …the document is changed`);
      await sleep(1500);
      check(!logText().slice(mark).includes(`open (drop): ${picture}`), `${number}. …and never opened (the document's own drop, not the window's)`);
    };
    await dropOnDocument("8", "Markdown page", page, "一段正文，图片拖到它上面", files.looseInsert, /!\[[^\]]*\]\((assets\/image-[^)]*\.png)\)/);
    await dropOnDocument("8b", "Gallery page", gallery, "网页里的一段话，图片拖到它上面", files.looseInsert2, /<img[^>]*\ssrc="(assets\/[^"]*\.png)"/);
    visible.push(...visibleWindows([run.app.pid]));
  }

  // ---- end -----------------------------------------------------------------------------------------------------------------------
  check(visible.length === 0, `9. no window of the app was on the screen${visible.length ? ` (${[...new Set(visible)].join("; ")})` : ""}`);
  await run.browser.disconnect();
  const quitAt = clock();
  fs.writeFileSync(quitFile, "quit");
  for (const until = clock() + 5000; clock() < until && !run.app.exited; await sleep(50));
  check(Boolean(run.app.exited), `9. the app quit ${run.app.exited ? `in ${run.app.exited.at - quitAt} ms` : "NOT within 5 s"}`);
  await sleep(300);
  check(!windows || appProcesses(app.program, [roots.base, `--remote-debugging-port=${debugPort}`]).length === 0, "9. no process of the app is left");
  check(!/uncaughtException|unhandledRejection|showErrorBox|page gone|open: failed/.test(logText()), "9. the app's log has no error");

  // ---- full screen: last, in a second start, which is ended by force ----------------------------------------------------------------
  // The page's full screen is never left here: Electron shows the window it was asked to leave full screen, and the test's window is
  // hidden (`show: false`), so leaving it would put the app's window on the person's screen. The app is ended with the full screen on.
  if (only.has("media")) {
    say("a video full screen, in a second start of the app");
    fs.rmSync(quitFile, { force: true });
    run = await launch({ app: where, env, debugPort, origin, logFile, started, label: "second start" });
    const second = run.page;
    check(await openFromMenu(files.mp4), "10. the MP4 was opened again");
    check(await until(() => has(second, '.file-view[data-kind="video"][data-state="ready"] video'), 30_000), "10. its file view has the video");
    const asked = await withGesture(second, `(async () => { const element = document.querySelector(".file-view video"); await element.requestFullscreen(); return { full: document.fullscreenElement === element, tag: document.fullscreenElement?.tagName ?? null }; })()`);
    check(asked.value?.full === true, "10. the video goes full screen (requestFullscreen with a gesture: the window's `fullscreen` permission)", JSON.stringify(asked));
    const wide = await until(() => second.evaluate(() => innerWidth === screen.width && innerHeight === screen.height), 8000);
    check(wide, `10. …and the window with it (${await second.evaluate(() => `${innerWidth}x${innerHeight} of the screen's ${screen.width}x${screen.height}`)})`);
    await sleep(500);
    const shown = visibleWindows([run.app.pid]);
    check(shown.length === 0, `10. …no window of the app on the screen while it is full${shown.length ? ` (${shown.join("; ")})` : ""}`);
  }
} catch (error) {
  failures.push(`the test itself failed: ${error.stack}`);
  say(`  FAIL ${error.stack}`);
} finally {
  try { await run?.browser.disconnect(); } catch {}
  await cleanUp({ started, app, env, roots, marks: [roots.base, `--remote-debugging-port=${debugPort}`], keep: Boolean(flag("keep")), say });
}
say(failures.length ? `viewers: ${failures.length} FAILED:\n${failures.map((text) => `  - ${text}`).join("\n")}` : "viewers: all passed");
process.exit(failures.length ? 1 : 0);
