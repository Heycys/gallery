"use strict";
// A PDF made by the app itself where no Chrome or Edge is found (docs/desktop.md
// "A PDF with no Chrome or Edge"). The server makes a PDF in a headless Chrome or Edge (src/transfer/browser.mjs pdfOf); without one
// its export answers reason "browser", and the workbench asks the app (window.galleryDesktop.printPdf) to print the same offline HTML
// the export makes: here, in a hidden window of the app's own Chromium, the same steps pdfOf takes in its page.
//
// The window is the document's alone and reaches nothing: its own session in memory (partition "gallery-print", nothing kept on disk,
// no cookie or cache shared with the workbench), the HTML answered from memory at an address of a scheme of its own (an opaque
// origin, as setContent's page), its CSP the offline policy (OFFLINE_POLICY) and a sandbox (PRINT_PAGE_POLICY: no print(), no
// alert, no popup, in every frame of it), every request but that one page and data: and blob: cancelled (webRequest), the
// session's proxy a port nobody listens on, loopback included, and WebRTC's UDP through it alone (the export's OFFLINE_ARGUMENTS for
// this session; their --host-resolver-rules, which Electron has for the whole app alone, are NAME_LOOKUPS_OFF here: no page of the
// app looks a name up for a dns-prefetch hint), WebRTC taken away before the page's scripts run; no preload, sandboxed, no Node; no
// permission, no device, no download, no dialog, no new window, no navigation of the page or of a frame of it. Never shown, never
// focused, not in the taskbar; destroyed once printed (or after LONGEST). One PDF at a time.
//
// The steps run in the page are copies of src/transfer/browser.mjs's (settle's three waits, showEverything, the scrollbar's width),
// its sizes too: tests/unit/desktop-pdf.mjs holds them to be the same text, and PAPER_INCHES to be puppeteer's paper formats.
const crypto = require("node:crypto");

const PARTITION = "gallery-print"; // no "persist:": in memory
const SCHEME = "gallery-print";
const LARGEST = 512 * 1024 * 1024; // the HTML's length at most (an export embeds its pictures)
const LONGEST = 180_000; // one PDF, from the window made to the file
const LOADING = 60_000; // the page's load (pdfOf's setContent)
const WAIT = 15_000; // settle's waits but the last (pdfOf's default)

/** The paper sizes an export offers (src/transfer/browser.mjs PAPERS). */
const PAPERS = ["A4", "A3", "Letter", "Legal", "Tabloid"];
/** How long the PDF waits for the page to stop changing (browser.mjs CHANGING). */
const CHANGING = 600;
// Each paper's width in CSS pixels and the margin on either side (browser.mjs PAPER_WIDTH, MARGIN).
const PAPER_WIDTH = Object.freeze({ A4: 793.7, A3: 1122.5, Letter: 816, Legal: 816, Tabloid: 1056 });
const MARGIN = 96;
// Each paper in inches, as puppeteer's page.pdf({ format }) gives Chrome (puppeteer-core's paperFormats).
const PAPER_INCHES = Object.freeze({
  A4: { width: 8.2677, height: 11.6929 }, A3: { width: 11.6929, height: 16.5354 },
  Letter: { width: 8.5, height: 11 }, Legal: { width: 8.5, height: 14 }, Tabloid: { width: 11, height: 17 },
});
/** The offline policy of the printed page (src/core/security.mjs policyText(OFFLINE_POLICY), browser.mjs OFFLINE_PAGE_POLICY). */
const OFFLINE_PAGE_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; frame-src https: data: blob:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
/**
 * The printed page's CSP (its response's header: a <meta> CSP cannot sandbox): the offline policy and a sandbox with scripts
 * (the D5 review). With no allow-modals a page's print() does nothing: Chromium answers it with the system's Print dialog, a window
 * of the app's main process on the person's screen whatever this window is (offscreen, hidden), and the page waits on it, so the
 * PDF was held until LONGEST and 打印 pressed in it would have printed the document on paper; alert, confirm and prompt do nothing
 * either (disableDialogs besides), nor a popup, a navigation of the top by a frame, a form, a download. allow-same-origin keeps the
 * origin the page has anyway (the scheme's, an opaque one), so that its own about:blank frames stay its own, as in pdfOf's page.
 * Every frame of it, about:blank and srcdoc ones too, has the same sandbox.
 */
const PRINT_PAGE_POLICY = `${OFFLINE_PAGE_POLICY}; sandbox allow-scripts allow-same-origin`;
/**
 * No name looked up for a dns-prefetch hint, by any page of the app (the D5 review): Chromium's renderer setting, read from this
 * switch after a window's preferences, which index.cjs appends before anything else of Electron's runs (every renderer is given the
 * browser's switch). The network service resolves a hint itself, past the session's proxy, webRequest and any CSP: a printed page's
 * <link rel=dns-prefetch>, its own or one its script adds, in the page or in a frame of it, had a name of its making (the document's
 * words in it) asked of the DNS server. pdfOf's browser maps every name to none (--host-resolver-rules=MAP * ~NOTFOUND), which
 * Electron has for the whole app alone, and the app reaches the web (a document's https frames, GitHub for updates). A hint is only
 * a hint. A <link rel=preconnect> connects nothing in Electron (its session's "preconnect" event alone); a ping is a request.
 */
const NAME_LOOKUPS_OFF = Object.freeze(["blink-settings", "dnsPrefetchingEnabled=false"]);

// ---- copies of src/transfer/browser.mjs's steps in the page (tests/unit/desktop-pdf.mjs: the same text) -------------------------
const NO_WEBRTC = () => {
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "RTCRtpSender", "RTCRtpReceiver", "RTCIceCandidate", "RTCSessionDescription"]) {
    try {
      delete globalThis[name];
      Object.defineProperty(globalThis, name, { value: undefined, writable: false, configurable: false });
    } catch {}
  }
};
const FONTS_LOADED = (ms) => Promise.race([
  Promise.resolve(document.fonts?.ready).then(() => true),
  new Promise((resolve) => setTimeout(() => resolve(false), ms)),
]);
const KIT_DRAWN = (ms) => new Promise((resolve) => {
  const started = Date.now();
  const check = () => {
    if (!globalThis.DocKit || document.documentElement.hasAttribute("data-doc-drawn")) {
      globalThis.DocCode?.colorAll?.(); // its code blocks colored too, which the kit does once the page is idle (code.js)
      resolve(true);
    }
    else if (Date.now() - started > ms) resolve(false);
    else setTimeout(check, 50);
  };
  check();
});
const DONE_CHANGING = (ms) => new Promise((resolve) => {
  const look = () => [
    document.documentElement.scrollHeight,
    ...[...document.querySelectorAll("[style]")].map((element) => element.getAttribute("style")),
    // The stylesheets the page's scripts made and adopted, which no element shows: the kit lays its
    // flowcharts out in one (their rows, widths and arrows), worked out again as their width changes.
    ...[...(document.adoptedStyleSheets ?? [])].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)),
    ...[...document.querySelectorAll("svg, canvas")].map((drawing) => drawing.outerHTML.length),
    [...document.images].filter((image) => image.complete).length,
  ].join("|");
  const started = Date.now();
  let last = look();
  let same = 0;
  const check = () => {
    const now = look();
    same = now === last ? same + 1 : 0;
    last = now;
    if (same >= 3) resolve(true);
    else if (Date.now() - started > ms) resolve(false);
    else setTimeout(check, 100);
  };
  setTimeout(check, 100);
});
const SHOW_EVERYTHING = () => {
  document.documentElement.setAttribute("data-doc-theme", "light");
  for (const area of document.querySelectorAll("[data-doc-sheets]")) {
    const row = area.querySelector(":scope > .doc-sheet-tabs");
    if (!row) continue;
    for (const tab of row.querySelectorAll(":scope > .doc-sheet-tab")) {
      const key = tab.getAttribute("data-sheet-tab");
      const panel = [...area.querySelectorAll(":scope > [data-doc-sheet]")].find((each) => each.getAttribute("data-doc-sheet") === key);
      if (!panel) continue;
      panel.hidden = false;
      panel.removeAttribute("aria-hidden");
      panel.style.setProperty("display", "block", "important");
      const label = row.cloneNode(false);
      label.removeAttribute("id");
      label.removeAttribute("role");
      label.style.setProperty("break-after", "avoid");
      const pill = tab.cloneNode(true);
      pill.removeAttribute("id");
      pill.setAttribute("aria-selected", "true");
      pill.classList.add("is-active");
      label.append(pill);
      panel.before(label);
    }
    row.style.setProperty("display", "none", "important");
  }
  for (const details of document.querySelectorAll("details")) details.open = true;
  window.dispatchEvent(new Event("resize"));
};
const SCROLLBAR = () => Math.max(0, innerWidth - document.documentElement.clientWidth);
// -----------------------------------------------------------------------------------------------------------------------------------

/** The paper and scale a PDF is printed with, as pdfOf takes them: an unknown paper is A4, the scale between 0.1 and 2 (else 1). */
function printOptions({ paper, scale } = {}) {
  const format = PAPERS.includes(paper) ? paper : "A4";
  const number = Number(scale);
  return { format, factor: Number.isFinite(number) ? Math.min(2, Math.max(0.1, number)) : 1 };
}

/**
 * Whether the printed page may load `url` (webRequest): data: and blob:, and a page being printed (`known(url)`) as the top page
 * (`mainFrame`); nothing else.
 */
function printRequestAllowed(url, { mainFrame = false, known = () => false } = {}) {
  if (/^(?:data|blob):/i.test(String(url))) return true;
  return Boolean(mainFrame) && String(url).startsWith(`${SCHEME}:`) && Boolean(known(url));
}

const printWindows = new WeakSet();
/**
 * Whether `window` is a print window of this module's: never a Gallery window (index.cjs galleryWindows): the menu, the server's address,
 * a second start, closing and quitting (close.cjs) skip it, and it ends with the last Gallery window (index.cjs endPrinting).
 */
const isPrintWindow = (window) => printWindows.has(window);

/**
 * The printer: `log`; `words` (what a failure says); `refused(text)`: a log that does not fill up (log.cjs quiet). printPdf({ html,
 * paper, scale }) resolves to the PDF (a Buffer), or rejects with an Error whose message a person reads.
 */
function createPrinter({ log, refused = log }) {
  const electron = require("electron");
  const pages = new Map(); // the address of a page being printed → its HTML (answered once)
  let ses = null;
  let queue = Promise.resolve();

  async function printSession() {
    if (ses) return ses;
    const made = electron.session.fromPartition(PARTITION, { cache: false });
    made.protocol.handle(SCHEME, (request) => {
      const html = pages.get(request.url);
      if (typeof html !== "string") return new Response("", { status: 404 });
      pages.set(request.url, null); // once
      return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": PRINT_PAGE_POLICY, "cache-control": "no-store" } });
    });
    made.webRequest.onBeforeRequest((details, callback) => {
      const ok = printRequestAllowed(details.url, { mainFrame: details.resourceType === "mainFrame", known: (url) => pages.has(url) });
      if (!ok) refused(`pdf: the printed page's request of ${described(details.url)} refused`);
      callback({ cancel: !ok });
    });
    made.setPermissionRequestHandler((_contents, permission, callback) => {
      refused(`pdf: permission ${permission} refused to the printed page`);
      callback(false);
    });
    made.setPermissionCheckHandler(() => false);
    made.setDevicePermissionHandler(() => false);
    made.setDisplayMediaRequestHandler((_request, callback) => callback(null));
    made.on("will-download", (event) => event.preventDefault());
    made.setSpellCheckerEnabled(false);
    // The export's OFFLINE_ARGUMENTS for this session alone: a proxy nobody listens on, loopback through it too, WebRTC's UDP only
    // through it (so none). Its name lookups: NAME_LOOKUPS_OFF, the app's.
    await made.setProxy({ proxyRules: "http://127.0.0.1:9", proxyBypassRules: "<-loopback>" });
    ses = made;
    return ses;
  }

  function printPdf(options) {
    const run = queue.then(() => print(options));
    queue = run.catch(() => {});
    return run;
  }

  async function print({ html, paper, scale } = {}) {
    if (typeof html !== "string" || !html) throw new Error("no HTML to print");
    if (html.length > LARGEST) throw new Error(`the page is larger than ${LARGEST / 1024 / 1024} MB`);
    const { format, factor } = printOptions({ paper, scale });
    const started = Date.now();
    log(`pdf: printing ${html.length} characters (${format}, scale ${factor})`);
    const session = await printSession();
    const address = `${SCHEME}:${crypto.randomBytes(16).toString("hex")}`;
    pages.set(address, html);
    const window = new electron.BrowserWindow({
      show: false, width: 1200, height: 900, useContentSize: true, focusable: false, skipTaskbar: true, title: "Gallery PDF",
      webPreferences: {
        session, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
        // Offscreen: its frames come steadily (60 a second), as a headless Chrome's do. A hidden window of the screen's, once resized
        // (layOutForPrint), draws about one frame a second, so the kit's drawing again at the paper's width (a chart, a flowchart: a
        // requestAnimationFrame) came after settle() had seen the page still and was not printed (a chart cut at its right edge).
        offscreen: true,
        webviewTag: false, webSecurity: true, allowRunningInsecureContent: false, spellcheck: false, backgroundThrottling: false,
        disableDialogs: true, navigateOnDragDrop: false, autoplayPolicy: "document-user-activation-required", enableWebSQL: false,
      },
    });
    printWindows.add(window);
    const contents = window.webContents;
    let timer = null;
    try {
      // The page's sandbox has no allow-popups (window.open answers null before this is asked); this refuses besides.
      contents.setWindowOpenHandler(() => {
        refused("pdf: the printed page's window.open refused");
        return { action: "deny" };
      });
      const stay = (what) => (event) => {
        event.preventDefault();
        refused(`pdf: the printed page's ${what} to ${described(event.url)} refused`);
      };
      contents.on("will-navigate", stay("navigation"));
      contents.on("will-redirect", stay("redirect"));
      contents.on("will-frame-navigate", (event) => {
        if (event.isMainFrame) return; // the top page's own: will-navigate's
        stay("frame's navigation")(event);
      });
      contents.on("will-attach-webview", (event) => event.preventDefault());
      contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
      contents.setAudioMuted(true);
      const finished = new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`the PDF took longer than ${LONGEST / 1000} s`)), LONGEST);
      });
      const made = (async () => {
        // A page first (about:blank: no request, no navigation of the page's), so that the window has its renderer: DevTools commands
        // sent to a window that never loaded anything wait for one that never comes.
        await withTimeout(window.loadURL("about:blank"), LOADING, "the print window did not start");
        const debug = contents.debugger;
        debug.attach("1.3");
        const send = (method, params = {}) => debug.sendCommand(method, params);
        await send("Page.enable");
        // pdfOf's page: WebRTC gone before the document's scripts run; reduced motion, the light scheme; a 1200x900 window.
        await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${NO_WEBRTC})();` });
        await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: "light" }] });
        await send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false, screenOrientation: { angle: 0, type: "portraitPrimary" } });
        await withTimeout(window.loadURL(address), LOADING, `the page did not load in ${LOADING / 1000} s`);
        const late = [];
        const settle = async () => {
          const within = (wait, ms) => contents.executeJavaScript(`(${wait})(${ms})`).catch((error) => error.message);
          const reached = (what, done, ms) => { if (done !== true) late.push(`${what} (${done === false ? `not in ${ms / 1000}s` : done})`); };
          reached("the fonts loaded", await within(FONTS_LOADED, WAIT), WAIT);
          reached("the kit's first drawing done (data-doc-drawn)", await within(KIT_DRAWN, WAIT), WAIT);
          reached("the page done changing", await within(DONE_CHANGING, CHANGING), CHANGING);
        };
        await settle();
        // showEverything
        await contents.executeJavaScript(`(${SHOW_EVERYTHING})()`);
        await settle();
        // layOutForPrint: the print media, the window as wide as the paper prints across at the scale
        await send("Emulation.setEmulatedMedia", { media: "print" });
        const bar = Number(await contents.executeJavaScript(`(${SCROLLBAR})()`)) || 0;
        const width = (PAPER_WIDTH[format] - 2 * MARGIN) / factor;
        await send("Emulation.setDeviceMetricsOverride", { width: Math.floor(width) + bar, height: 900, deviceScaleFactor: 1, mobile: false, screenOrientation: { angle: 0, type: "portraitPrimary" } });
        await settle();
        // page.pdf: its fonts in, then printed as puppeteer asks Chrome (tagged, the background, 1 inch margins)
        await contents.executeJavaScript("document.fonts.ready.then(() => true)").catch(() => {});
        const data = await contents.printToPDF({
          landscape: false, displayHeaderFooter: false, printBackground: true, scale: factor, pageSize: PAPER_INCHES[format],
          margins: { top: 1, bottom: 1, left: 1, right: 1 }, preferCSSPageSize: false, generateTaggedPDF: true, generateDocumentOutline: false,
        });
        log(`pdf: printed ${data.length} bytes (${format}, scale ${factor}) in ${Date.now() - started} ms${late.length ? `; went on without: ${[...new Set(late)].join("; ")}` : ""}`);
        return data;
      })();
      return await Promise.race([made, finished]);
    } catch (error) {
      log(`pdf: not printed (${format}, scale ${factor}) after ${Date.now() - started} ms: ${error.message}`);
      throw error;
    } finally {
      clearTimeout(timer);
      pages.delete(address);
      try { contents.debugger.detach(); } catch {}
      if (!window.isDestroyed()) window.destroy();
    }
  }

  return { printPdf };
}

function withTimeout(promise, ms, message) {
  let timer = null;
  return Promise.race([promise, new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

// An address as the log says it (rules.cjs described: its origin, or only its scheme).
function described(address) {
  return require("./rules.cjs").described(address);
}

module.exports = {
  createPrinter, isPrintWindow, printOptions, printRequestAllowed, PAPERS, CHANGING, PAPER_WIDTH, MARGIN, PAPER_INCHES, OFFLINE_PAGE_POLICY,
  PRINT_PAGE_POLICY, NAME_LOOKUPS_OFF, NO_WEBRTC, FONTS_LOADED, KIT_DRAWN, DONE_CHANGING, SHOW_EVERYTHING, SCROLLBAR, PARTITION, SCHEME,
};
