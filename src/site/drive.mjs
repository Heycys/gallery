// A Chrome of its own on a built site, for the build's first frames (./first.mjs) and the probe (./probe.mjs): the site served as GitHub
// Pages serves one (./serve.mjs), everything a page, a worker or the service worker complains of written down, all of it gone at the end.
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findBrowser } from "../transfer/browser.mjs";
import { serveSite } from "./serve.mjs";

const puppeteer = createRequire(import.meta.url)("puppeteer-core");
// Puppeteer turns these off by default, and no visitor's Chrome does: a sandboxed frame (a chart's) in a process of its own, with what only
// happens then (./browser/caret.mjs), and the scrollbars, which take room on Windows and Linux.
const AS_A_VISITOR = "--enable-features=IsolateSandboxedIframes";
const NOT_A_VISITORS = ["--hide-scrollbars"];
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** What `look()` gives, once it gives something. */
export async function until(look, what, most = 8000) {
  for (const from = performance.now(); performance.now() - from < most; await wait(50)) { const found = await look(); if (found) return found; }
  throw new Error(`not seen in ${most / 1000} s: ${what}`);
}

// ---------- the window in the page ----------

/** The document's page that is shown, in the workbench's. */
export const FRAME = ".report-view > iframe.report-frame:not([data-pending]):not([data-warm]):not([data-site-going])";
export const live = async (page) => (await page.$(".gallery-live")).contentFrame();
export const doc = async (page) => (await (await live(page)).$(FRAME))?.contentFrame() ?? null;
/** Where `element`, a handle in one of the window's pages, is on the site's page: at `at` in it, or behind the last of its words ("end"). The window may be drawn smaller than it is
 * laid out, which a driver of a browser does not count; and what is under the screen's edge no visitor can press. */
export async function spot(element, at = [.5, .5]) {
  const { x, y, seen, words } = await element.evaluate((element, at) => {
    const words = (element.getAttribute("aria-label") ?? element.textContent).trim().slice(0, 30);
    if (!element.getClientRects().length) return { words }; // (drawn anew since it was looked for)
    element.scrollIntoView({ block: "nearest" });
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(element);
    const box = at === "end" ? [...range.getClientRects()].at(-1) : element.getBoundingClientRect();
    let [x, y] = at === "end" ? [box.right - 1, box.top + box.height / 2] : [box.left + box.width * at[0], box.top + box.height * at[1]];
    let view = element.ownerDocument.defaultView;
    for (; !view.frameElement.matches(".gallery-live, .gallery-first"); view = view.parent) { const frame = view.frameElement.getBoundingClientRect(); x += frame.left; y += frame.top; }
    const outer = view.frameElement.parentElement;
    const size = Number(view.parent.getComputedStyle(outer).getPropertyValue("--gallery-scale")) || 1;
    const { left, top } = outer.getBoundingClientRect();
    return { x: left + x * size, y: top + y * size, seen: x > 0 && y > 0 && x < view.innerWidth && y < view.innerHeight, words };
  }, at);
  if (!seen) throw new Error(`"${words}" is out of sight`);
  return [x, y];
}

/** `run({ page, browser, url, said, asked, open, anew })` with a page not yet anywhere; `most`: seconds before all of it is ended. `anew()`: from then on the site is one that was published after
 * the pages now open: what lies under a build's own name (g/, p/) is not there any more, and its service worker is another. */
export async function drive(folder, run, { port = Number(process.env.GALLERY_SITE_PORT) || 5200, base = "/gallery/", width = 1440, height = 1000, scale = 1, mobile = false, line = null, most = 120, args = [] } = {}) {
  const asked = [];
  let later = null;
  const anew = () => {
    const worker = `${fs.readFileSync(path.join(folder, "sw.js"), "utf8")}//`;
    later = (name) => (name === `${base}sw.js` ? { status: 200, headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "max-age=600" }, body: worker } : /^[gp]\//.test(name.slice(base.length)) ? { status: 404, headers: { "content-type": "text/html; charset=utf-8" }, body: "Not found" } : null);
  };
  const server = await serveSite(folder, { port, base, line, instead: (name) => later?.(name), log: (status, name, bytes) => asked.push({ status, name, bytes, at: performance.now() }) });
  const profile = fs.mkdtempSync(path.join(process.env.GALLERY_SITE_TEMP ?? os.tmpdir(), "gallery-site-chrome-"));
  const browser = await puppeteer.launch({ executablePath: findBrowser(), headless: true, userDataDir: profile, protocolTimeout: 60000, ignoreDefaultArgs: NOT_A_VISITORS, args: ["--no-first-run", "--no-default-browser-check", AS_A_VISITOR, ...args] });
  const said = [];
  const hear = (who, thing) => {
    thing.on("console", (message) => { if (["error", "warn", "assert"].includes(message.type())) said.push(`${who} ${message.type()}: ${message.text().slice(0, 400)}${/^Failed to load/.test(message.text()) ? ` ${message.location()?.url}` : ""}`); });
    thing.on(who === "page" ? "pageerror" : "error", (error) => said.push(`${who} threw: ${String(error?.stack ?? error).slice(0, 600)}`));
  };
  browser.on("targetcreated", async (target) => { if (target.type() === "service_worker") { const worker = await target.worker().catch(() => null); if (worker) hear("service worker", worker); } });
  const open = async () => {
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: scale, isMobile: mobile, hasTouch: mobile });
    hear("page", page);
    page.on("workercreated", (worker) => hear("worker", worker));
    page.on("response", (answer) => { if (answer.status() >= 400) said.push(`${answer.status()} ${answer.request().method()} ${answer.url()}`); });
    page.on("request", (request) => { const url = new URL(request.url()); if (/^http/.test(url.protocol) && url.port !== String(port)) said.push(`asked elsewhere: ${request.url()}`); });
    page.on("dialog", (dialog) => { said.push(`dialog: ${dialog.type()} ${dialog.message()}`); void dialog.accept().catch(() => {}); });
    return page;
  };
  const late = setTimeout(() => { console.error(`over its ${most} s`); void browser.close().catch(() => {}).then(() => process.exit(3)); }, most * 1000);
  try {
    return await run({ page: await open(), browser, url: `http://localhost:${port}${base}`, said, asked, open, anew });
  } finally {
    clearTimeout(late);
    await browser.close().catch(() => {});
    server.close();
    server.closeAllConnections();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
  }
}
