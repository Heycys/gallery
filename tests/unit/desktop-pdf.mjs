import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as browser from "../../src/transfer/browser.mjs";
import { OFFLINE_POLICY, policyText } from "../../src/core/security.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// The desktop app's PDF where no Chrome or Edge is found (docs/desktop.md
// "A PDF with no Chrome or Edge"): desktop/main/pdf.cjs prints in a hidden window of the app's own Chromium what
// src/transfer/browser.mjs pdfOf prints in a headless Chrome. The main process is CommonJS in app.asar and cannot import the
// package's modules, so it holds copies: the same text as browser.mjs's of each step run in the page (settle's three waits,
// showEverything, the scrollbar's width, WebRTC taken away), its sizes, the offline policy (src/core/security.mjs), and puppeteer's
// paper sizes in inches (what page.pdf({ format }) gives Chrome). And what it decides without Electron: the paper and scale, and the
// one request the printed page may make. The window itself, with Electron, is desktop/tests/pdf.mjs's.

const require = createRequire(import.meta.url);
const pdf = require("../../desktop/main/pdf.cjs");
const text = (fn) => String(fn).replace(/\s+/g, " ").trim();

for (const name of ["NO_WEBRTC", "FONTS_LOADED", "KIT_DRAWN", "DONE_CHANGING", "SHOW_EVERYTHING", "SCROLLBAR"]) {
  assert.equal(typeof browser[name], "function", `browser.mjs exports ${name}`);
  assert.equal(text(pdf[name]), text(browser[name]), `pdf.cjs's ${name} is browser.mjs's, word for word`);
}
assert.deepEqual(pdf.PAPERS, browser.PAPERS, "the same papers");
assert.deepEqual({ ...pdf.PAPER_WIDTH }, { ...browser.PAPER_WIDTH }, "the same paper widths");
assert.equal(pdf.MARGIN, browser.MARGIN);
assert.equal(pdf.CHANGING, browser.CHANGING);
assert.equal(pdf.OFFLINE_PAGE_POLICY, policyText(OFFLINE_POLICY), "the offline policy of src/core/security.mjs");
assert.equal(pdf.OFFLINE_PAGE_POLICY, browser.OFFLINE_PAGE_POLICY);
// The printed page's own policy (the D5 review): the export's and a sandbox with scripts alone, so that print() (the system's Print
// dialog, on the screen whatever the window, holding the PDF until LONGEST), alert, confirm and prompt do nothing, nor a popup, a
// navigation of the top, a form or a download; allow-same-origin keeps the origin the page has anyway (an opaque one), so that its
// own about:blank frames stay its own as in a headless Chrome. Every frame of it has the same sandbox.
assert.equal(pdf.PRINT_PAGE_POLICY, `${pdf.OFFLINE_PAGE_POLICY}; sandbox allow-scripts allow-same-origin`);
// No name looked up for a dns-prefetch hint, by any page of the app (the D5 review: the network service resolves a hint past the
// session's proxy, webRequest and any CSP): Chromium's setting, the switch index.cjs appends before anything of Electron's runs.
assert.deepEqual([...pdf.NAME_LOOKUPS_OFF], ["blink-settings", "dnsPrefetchingEnabled=false"]);
{
  const index = fs.readFileSync(path.join(projectRoot, "desktop", "main", "index.cjs"), "utf8");
  const at = index.indexOf('app.commandLine.appendSwitch(...require("./pdf.cjs").NAME_LOOKUPS_OFF)');
  assert.ok(at > 0 && at < index.indexOf("app.requestSingleInstanceLock("), "index.cjs appends NAME_LOOKUPS_OFF before the app goes on");
}

// puppeteer's paper sizes (an internal module of puppeteer-core: read by its path, not through the package's exports).
const formats = path.join(projectRoot, "node_modules", "puppeteer-core", "lib", "puppeteer", "common", "PDFOptions.js");
const { paperFormats } = await import(pathToFileURL(formats).href);
for (const paper of pdf.PAPERS) assert.deepEqual(pdf.PAPER_INCHES[paper], paperFormats[paper.toLowerCase()].in, `${paper} in inches, as puppeteer gives Chrome`);

// The paper and the scale, as pdfOf takes them.
assert.deepEqual(pdf.printOptions({ paper: "Letter", scale: 0.8 }), { format: "Letter", factor: 0.8 });
assert.deepEqual(pdf.printOptions({ paper: "B5", scale: 1 }), { format: "A4", factor: 1 }, "an unknown paper: A4");
assert.deepEqual(pdf.printOptions({ paper: "A3", scale: 9 }), { format: "A3", factor: 2 }, "at most 2");
assert.deepEqual(pdf.printOptions({ paper: "A4", scale: 0 }), { format: "A4", factor: 0.1 }, "at least 0.1");
assert.deepEqual(pdf.printOptions({ paper: "A4", scale: "x" }), { format: "A4", factor: 1 }, "not a number: 1");
assert.deepEqual(pdf.printOptions({}), { format: "A4", factor: 1 });
assert.deepEqual(pdf.printOptions({ paper: "toString" }), { format: "A4", factor: 1 }, "no name of an object's");

// What the printed page may load: its own page as the top page, data: and blob:; never a web address, the server, a file.
const page = `${pdf.SCHEME}:0123456789abcdef0123456789abcdef`;
const known = (url) => url === page;
assert.equal(pdf.printRequestAllowed(page, { mainFrame: true, known }), true);
assert.equal(pdf.printRequestAllowed(page, { mainFrame: false, known }), false, "not as a frame or a picture");
assert.equal(pdf.printRequestAllowed(`${pdf.SCHEME}:ffff`, { mainFrame: true, known }), false, "another page of the scheme");
assert.equal(pdf.printRequestAllowed("data:image/png;base64,AAAA", {}), true);
assert.equal(pdf.printRequestAllowed("blob:null/1234", {}), true);
for (const url of ["http://127.0.0.1:8080/", "https://example.com/a.png", "ws://127.0.0.1:1/", "file:///C:/Windows/win.ini", "gallery-print-other:x", "about:blank", "chrome://gpu"]) {
  assert.equal(pdf.printRequestAllowed(url, { mainFrame: true, known: () => true }), false, url);
}
assert.equal(pdf.isPrintWindow({}), false, "a window this module did not make");
