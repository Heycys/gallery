import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { hashOf } from "../../../src/editor/source.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { open as openData, pressIn } from "./folder-data.mjs";
import { docRow, webFrames } from "./folder-web.mjs";

// The receipt a page answers prepare-close with (src/shared/save-receipt.mjs; docs/workbench.md "Workbench → document"): its outcome (written,
// stored, held, unstored, nothing) and the version of the file it last confirmed.
//   saveReceiptEditor   a Gallery document's editor in a workbench (the stand-in shell of openWorkbench): nothing (the version it
//                       opened on, the file's), written (words typed: the version of the file with them), stored (the server away:
//                       the words in the crash buffer, the version the one it last knew), unstored (the browser's storage refusing
//                       too), held (the same words the Agent changed: a card, its words in the crash buffer); all back in the file
//                       once the server and the storage are
//   saveReceiptPages    in the workbench itself, a folder's plain text, CSV and plain web page, each: asked as the workbench asks
//                       (from its window), nothing and then written (a web page: nothing), with the version the page stands by
//                       (a text's the DocumentService's of the file's bytes now, a CSV's its own; a web page not edited none); the
//                       desktop app's close (window.galleryDesktop's onPrepareClose, here a stand-in: session/guard.ts closeReport)
//                       of a text with words typed answering saved, the receipt's outcome with it
// What a page asked to go answered before the receipt (`canClose`, `stored`, `reason`, the words given back) the old scenarios hold:
// workbenchSession, workbenchLeave, folderTextQuota, folderTextTierUnkept, folderDataConflictCard.

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

// A frame's text block holding `text`: the caret right after `after` in it (as the harness's t.caret, in the frame).
async function caretIn(frame, text, after) {
  return frame.evaluate((text, after) => {
    const host = [...document.querySelectorAll("[data-ge-block], [data-ge-new]")].find((node) => node.textContent.includes(text) && node.getClientRects().length > 0);
    if (!host) return false;
    host.scrollIntoView({ block: "center" });
    globalThis.__galleryPrepareNear?.(host);
    host.focus();
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const at = node.data.indexOf(after);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at + after.length);
      range.collapse(true);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return true;
    }
    return false;
  }, text, after);
}
// The frame's commits failing as if the server could not be reached (true), or going through again (as the harness's t.offline).
const offlineIn = (frame, on) => frame.evaluate((on) => {
  window.__realFetch ??= window.fetch;
  window.fetch = on ? (url, init) => (String(url).includes("/__gallery/edit/commit") ? Promise.reject(new TypeError("Failed to fetch")) : window.__realFetch(url, init)) : window.__realFetch;
}, on);
// The frame's localStorage refusing every write (full), or taking them again.
const storageFullIn = (frame, on) => frame.evaluate((on) => {
  window.__realSetItem ??= Storage.prototype.setItem;
  Storage.prototype.setItem = on ? function setItem() { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); } : window.__realSetItem;
}, on);
const saveState = (frame) => frame.evaluate(() => document.documentElement.getAttribute("data-ge-save"));
const said = (receipt) => JSON.stringify(receipt);

export async function saveReceiptEditor(t, { openWorkbench, waitFor, paragraph, other }) {
  const w = await openWorkbench(t);
  await w.next("ready");
  const frame = w.frame();
  const version = async () => hashOf(await t.read());

  // nothing: the version it opened on, the file's.
  let receipt = await w.command("prepare-close");
  t.check(receipt.ok === true && receipt.canClose === true && receipt.outcome === "nothing" && receipt.stored === true, "nothing typed: nothing", said(receipt));
  t.check(/^[0-9a-f]{16}$/.test(receipt.version ?? "") && receipt.version === await version(), "its version the file's", said(receipt));
  const opened = receipt.version;

  // written: the words in the file, its version the file's with them.
  t.check(await caretIn(frame, other, "阅读排版"), "the caret in a paragraph");
  await t.type("（写进）");
  await w.state((message) => message.state.pending);
  receipt = await w.command("prepare-close");
  const text = await t.read();
  t.check(receipt.outcome === "written" && receipt.stored === true && text.includes("阅读排版（写进）"), "typed: written, the words in the file", said(receipt));
  t.check(receipt.version === hashOf(text) && receipt.version !== opened, "its version the file's now", said(receipt));
  const written = receipt.version;

  // stored: the server away, the words in the crash buffer, the version the one it last knew.
  await offlineIn(frame, true);
  t.page.offline = true;
  t.check(await caretIn(frame, other, "（写进）"), "the caret after them");
  await t.type("（没连上）");
  await w.state((message) => message.state.pending);
  receipt = await w.command("prepare-close");
  t.check(receipt.outcome === "stored" && receipt.stored === true && receipt.canClose === true && !(await t.read()).includes("（没连上）"), "the server away: stored, not in the file", said(receipt));
  t.check(receipt.version === written, "its version the one it last knew", said(receipt));
  const buffered = await frame.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(":pending:")).map((key) => localStorage.getItem(key)).join(""));
  t.check(buffered.includes("（没连上）"), "the words in the crash buffer");

  // unstored: the browser's storage refusing the buffer too.
  await storageFullIn(frame, true);
  t.check(await caretIn(frame, other, "（没连上）"), "the caret after them");
  await t.type("（存不下）");
  await t.sleep(300);
  receipt = await w.command("prepare-close");
  t.check(receipt.outcome === "unstored" && receipt.stored === false && receipt.version === written, "the storage refusing too: unstored", said(receipt));

  // The server and the storage back: all of it in the file, nothing left.
  await storageFullIn(frame, false);
  await offlineIn(frame, false);
  await t.combo("Control", "s");
  t.check(await waitFor(t, async () => (await t.read()).includes("阅读排版（写进）（没连上）（存不下）"), 15000), "back: all of it in the file", (await t.read()).match(/阅读排版[^<]*/)?.[0]);
  await waitFor(t, async () => (await saveState(frame)) === "saved", 8000);
  receipt = await w.command("prepare-close");
  t.check(receipt.outcome === "nothing" && receipt.version === await version(), "asked again: nothing, the file's version", said(receipt));

  // held: the reader and the Agent changing the same words (the harness's conflict), the card's words in the crash buffer.
  await offlineIn(frame, true);
  t.check(await caretIn(frame, paragraph, "直接打开的独立"), "the caret in another paragraph");
  await t.type("网页");
  await t.agentEdit((before) => before.replace("即可直接打开的独立 HTML。", "即可直接打开的单文件 HTML。"));
  await offlineIn(frame, false);
  await t.combo("Control", "s");
  t.check(await waitFor(t, async () => (await saveState(frame)) === "held", 15000), "a card", await saveState(frame));
  receipt = await w.command("prepare-close");
  t.check(receipt.outcome === "held" && receipt.stored === true && (await t.read()).includes("单文件 HTML。"), "the same words changed: held, the file the Agent's", said(receipt));
  t.check(/^[0-9a-f]{16}$/.test(receipt.version ?? ""), "a version it stands by", said(receipt));
  const kept = await frame.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(":pending:")).map((key) => localStorage.getItem(key)).join(""));
  t.check(kept.includes("网页"), "the card's words in the crash buffer");
}

// The session's `ready` messages heard in the workbench's window, by the window that sent them (askToGo names the page by them), and a
// stand-in for the desktop app's bridge that keeps the workbench's close (window.__closeReport): before the workbench loads.
async function listenAsShell(page) {
  await page.evaluateOnNewDocument(() => {
    if (window !== window.top) return;
    window.__readies = [];
    addEventListener("message", (event) => {
      if (event.data?.protocol === "gallery/session" && event.data.type === "ready") window.__readies.push({ slug: event.data.slug, source: event.source });
    });
    window.galleryDesktop = { onPrepareClose(handler) { window.__closeReport = handler; return () => {}; } };
  });
}
// prepare-close asked of the page in `frame` as the workbench asks it (from its window, the page named as it said in its ready):
// its reply.
async function askToGo(frame, fields = {}) {
  const element = await frame.frameElement();
  return element.evaluate((iframe, fields) => new Promise((resolve) => {
    const target = iframe.contentWindow;
    const slug = window.__readies.findLast((entry) => entry.source === target)?.slug;
    if (!slug) return resolve({ ok: false, reason: "no ready" });
    const id = `receipt-${Math.random().toString(36).slice(2)}`;
    const heard = (event) => {
      if (event.source !== target || event.data?.type !== "reply" || event.data.id !== id) return;
      clearTimeout(timer);
      removeEventListener("message", heard);
      resolve(event.data);
    };
    const timer = setTimeout(() => {
      removeEventListener("message", heard);
      resolve({ ok: false, reason: "no reply" });
    }, 20000);
    addEventListener("message", heard);
    target.postMessage({ protocol: "gallery/session", v: 2, type: "command", id, name: "prepare-close", slug, ...fields }, location.origin);
  }), fields);
}
// The shown page's frame of the folder whose document is `name` and that `ready` finds something in.
async function shownFrame(t, waitFor, folder, name, ready) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      const element = await each.frameElement().catch(() => null);
      if (!element || !(await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false))) continue;
      if (await each.evaluate((name, ready) => document.title === name && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(ready)), name, ready).catch(() => false)) found = each;
    }
    return Boolean(found);
  }, 15000);
  return found;
}

export async function saveReceiptPages(t, helpers) {
  const { openHome, waitFor, workbenchPost } = helpers;
  await listenAsShell(t.page);
  const folder = { root: path.join(t.root, "receipts"), id: null };
  await fs.mkdir(folder.root, { recursive: true });
  const file = (name) => path.join(folder.root, name);
  await fs.writeFile(file("a.txt"), "一\n二\n");
  await fs.writeFile(file("w.html"), `<!doctype html><html><head><meta charset="utf-8"><title>网页</title></head><body><p id="x1">甲</p><p id="other">别的</p></body></html>\n`);
  // The CSV last: its page opened by folder-data.mjs's open, which registers the folder and opens the workbench again.
  await fs.writeFile(file("t.csv"), "id,city\r\n1,上海\r\n2,北京\r\n");

  // A CSV: nothing, its own version; a field typed into and left open, written as the page goes, the version after that write.
  const data = await openData(t, helpers, folder, "t.csv");
  t.check(Boolean(data), "the CSV's page");
  if (!data) return;
  t.check(await t.page.evaluate(() => typeof window.__closeReport === "function"), "the workbench took the shell's close");
  let receipt = await askToGo(data);
  t.check(receipt.ok === true && receipt.outcome === "nothing" && receipt.stored === true && typeof receipt.version === "string" && receipt.version.length > 0, "CSV, nothing typed: nothing, its version", said(receipt));
  const read = receipt.version;
  const cell = '.dv-row[data-place="0"] .dv-cell[data-col="1"]';
  await pressIn(t, data, cell, { dx: 12 });
  t.check(await waitFor(t, () => data.evaluate((selector) => Boolean(document.querySelector(`${selector} .dv-editor`)), cell), 3000), "a cell's field open");
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("市");
  receipt = await askToGo(data);
  const csv = await fs.readFile(file("t.csv"), "utf8");
  t.check(receipt.outcome === "written" && receipt.stored === true && csv === "id,city\r\n1,上海市\r\n2,北京\r\n", "a field open with words: written as the page goes", said({ receipt, csv }));
  t.check(typeof receipt.version === "string" && receipt.version !== read, "its version the one after that write", said(receipt));

  // A plain text: nothing, the DocumentService's version of its bytes; words typed and the desktop app's close: saved, written.
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "a.txt"));
  const text = await shownFrame(t, waitFor, folder, "a.txt", "[data-tv-editor] .cm-content");
  t.check(Boolean(text), "the text's page");
  if (!text) return;
  receipt = await askToGo(text);
  t.check(receipt.ok === true && receipt.outcome === "nothing" && receipt.stored === true && receipt.version?.source === `h:${sha(await fs.readFile(file("a.txt")))}`, "text, nothing typed: nothing, the version of its bytes", said(receipt));
  await text.focus(".cm-content");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("End");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type("三");
  const verdict = await t.page.evaluate(() => window.__closeReport({ within: 5000 }));
  t.check(verdict.saved === true && verdict.kept === true && verdict.reason === "" && verdict.outcome === "written", "the desktop app's close of words typed: saved, its outcome written", said(verdict));
  const words = await fs.readFile(file("a.txt"));
  t.check(words.toString("utf8") === "一\n二\n三", "the words in the file", JSON.stringify(words.toString("utf8")));
  receipt = await askToGo(text);
  t.check(receipt.outcome === "nothing" && receipt.version?.source === `h:${sha(words)}`, "asked again: nothing, the version of its bytes now", said(receipt));

  // A plain web page: not edited, no version; its words edited in place (hi-inplace, a double-click) and the page asked to go:
  // written first, `written`, no version.
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "w.html"));
  const doc = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id.split("/")[1] ?? null, docRow(folder, "w.html"));
  const web = await webFrames(t, waitFor, folder, doc, { ready: false });
  t.check(Boolean(web), "the web page's frames");
  if (!web) return;
  receipt = await askToGo(web.host);
  t.check(receipt.ok === true && receipt.outcome === "nothing" && receipt.version === null, "web page not edited: nothing, no version", said(receipt));
  const box = await (await web.inner.frameElement()).boundingBox();
  const at = await web.inner.evaluate(() => {
    const rect = document.querySelector("#x1").getBoundingClientRect();
    return { x: rect.left + 4, y: rect.top + rect.height / 2 };
  });
  await t.page.mouse.click(box.x + at.x, box.y + at.y, { count: 2 });
  t.check(await waitFor(t, () => web.inner.evaluate(() => document.activeElement?.id === "x1" && document.activeElement.isContentEditable).catch(() => false), 4000), "the web page's words double-clicked: edited in place");
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("乙");
  receipt = await askToGo(web.host);
  t.check(receipt.ok === true && receipt.outcome === "written" && receipt.version === null, "asked to go while edited: written first, no version", said(receipt));
  t.check((await fs.readFile(file("w.html"), "utf8")).includes('<p id="x1">甲乙</p>'), "the words in the file");
}
