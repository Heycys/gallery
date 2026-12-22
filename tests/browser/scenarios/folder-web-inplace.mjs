import fs from "node:fs/promises";
import path from "node:path";
import { CASES, INPLACE_FILE, LAYERS_CASES, LAYERS_FILE, SCRIPT_FIRST_FILE, bigPage, longPage } from "../../fixtures/web-inplace/index.mjs";
import { SCALES, SCHEMES, compareWords, decodePng, pixelDiff, regionsOf, sampleFrames, saveFrames, snapshotWords, takeShot, toolsOf, withScaledFrame } from "../shift-meter.mjs";
import { addShown, cardTyping, docRow, dragWords, expectedErrors, frameBox, layerOf, marksOf, moreItems, noteListNow, notesOnDisk, noting, notingNow, openSite, webFrames } from "./folder-web.mjs";

// A plain page's words edited where they stand (hi-inplace; docs/folders.md "Words edited where they stand";
// src/server/web-inplace-frame.mjs, src/editor/page/web-inplace.mjs), on the sample (tests/fixtures/web-inplace/inplace.html):
// folderWebInplaceEnter     a double-click puts the caret where it was pressed (the browser's caretPositionFromPoint there), in the
//                           same task, no word selected, no pill; what it took (the first press to the server's answer, the
//                           double-click to the caret: p50, p95 over the sample and the long page of 2000 elements); the answer
//                           held 500 ms: nothing, then the caret; held 1.5 s: at 800 ms a line why, never a word selected or
//                           a caret after. A link and a button keep their first click. A changed tab and the margin do not edit.
// folderWebInplaceType      typed words written, the file's tags not a character changed; Ctrl+B nothing; a bold's words all
//                           deleted: the bold gone from the file and the page; a space between two characters a plain one, at
//                           the end U+00A0; the page's keydown listeners hear nothing while it edits, as ever after.
// folderWebInplaceSave      Enter, a press elsewhere in the page, Gallery's top bar save; nothing changed, no write; 已保存 ·
//                           撤销 puts the file's bytes back; the page's text nodes the same after (no reload); refused by the
//                           server: the words put back, why said, 复制我改的字; no network: the words kept, 重试 writes them.
// folderWebInplaceEsc       Esc: the page's words and nodes as before; a word typed: nothing said; more: 已放弃 · 恢复, 恢复
//                           writes them.
// folderWebInplaceConflict  written outside while words are edited (D16): elsewhere, the edit goes on and both are in the file;
//                           the same paragraph, never written over: 复制我改的字, 载入新版本.
// folderWebInplaceGuard     the page's own dblclick and mousedown edit nothing; a port it posts itself is not taken; a hello it
//                           forges while words are edited keeps the edit (asked over the old port) and the words go where they
//                           were; the page's built-ins broken (String, Array, JSON, Intl.Segmenter) and words still written to
//                           that paragraph alone; Gallery's token nowhere in the frame; a page whose script runs before Gallery's
//                           (D30) not edited, said; only the reader's own edits write.
// folderWebInplaceLeave     words typed, another document opened: written first (prepare-close's receipt written).
// folderWebSelectNote       hi-pick (80 of the user's 2026-12-18): 批注 off, words dragged over: the page's own selection, no
//                           button, no card; 批注 on: let go, the note's card on them at once (none while dragged), Esc the card,
//                           Esc again 批注 off; words at the frame's top edge: the card under them, inside the frame.
// folderWebInplaceShift     the hard measure (4.2 of the plan; tests/browser/shift-meter.mjs) at 1×, light and dark, every case
// (…125, …150, …200)        of the sample meant to be edited (the others at 1.25×, 1.5×, 2×), double-clicked at a person's pace:
//                           S1 (the caret in, and 300 ms on), S4 against S2 (saved against typed) and S5 (Esc) against S0, 0 px
//                           of the words' boxes and 0 pixels of the frame (the caret hidden; but where the host's notice is),
//                           the words' colour kept (chromaOf: no LCD antialiasing turned grey), saved (已保存); case 16 (an
//                           ellipsis) refused and said why. GALLERY_INPLACE_SHOTS=<folder> keeps the shots of cases 1, 9, 16,
//                           17, 21 (and of any that fails).
// folderWebInplaceFrames    frame by frame at 1×, 1.25×, 1.5×, 2×, light and dark, at a person's pace: in, refused, saved, Esc:
//                           no frame moves a word; a refused one never edits. With GALLERY_SHIFT_FRAMES=<folder> the
//                           screencast's frames kept there (inplace-<scale>x-<scheme>-<transition>/: frames.png animated).
// folderWebInplaceRefusals  a script's words, words alike in several places, a line an ellipsis cuts: not edited, the word
//                           selected, 批注, why said; &nbsp; and &copy;: words typed away from them written, one taken out
//                           refused and said; user-select: none edited; a page past 2 MB not edited, said.
// folderWebInplaceNotes     a note's mark while its paragraph is edited (there all along, going with its words, gone with them,
//                           back with Esc, over them after the save); the noted and a resolved note's words double-clicked:
//                           edited, no card; the workbench's list pressed while edited: saved first.
// folderWebInplaceRecheck   written outside while edited (D16, asked again at once): nothing typed, the same paragraph: the edit
//                           ends, said, the page new; another paragraph: the edit goes on, both written; words deleted from its
//                           end, its end changed outside: never written over, 复制我改的字.
// folderWebInplaceReceipts  prepare-close: hold while edited written; refused, the page's own change, document.open(): unstored
//                           with the words (hold: none), at once; the desktop app's close while edited: saved.
// folderWebInplaceTricks    a page's setters on Object.prototype and MessagePort.prototype.onmessage: never the port, none of the
//                           frame's objects, no write but the reader's; a single click nothing; a hello forged while idle;
//                           two links side by side, the first emptied; words typed at a text's start after an element; a clock
//                           ticking elsewhere; Ctrl+Z with nothing typed (D18).
// folderWebTitle            (hi-title) 「···」 › 修改网页标题 where the title's question says editable: the box 0 px from the
//                           breadcrumb at four scales; Enter unchanged and Esc nothing; written with the file's own words as
//                           before, the <title>'s bytes alone; &nbsp; or &copy; touched refused, said, the box kept.
// folderWebToolsSteady      (hi-title) the top bar the same before a save in place, after and 2 s on: its tools at the same x,
//                           0 pixels, the title's colour kept, at four scales, light and dark; the problems tool at the
//                           group's left end.
// GALLERY_INPLACE_NUMBERS=<file> appends the numbers measured (JSON lines).

const SAMPLE = await fs.readFile(INPLACE_FILE, "utf8");
const LAYERS = await fs.readFile(LAYERS_FILE, "utf8");
const numbersOut = process.env.GALLERY_INPLACE_NUMBERS || "";
const record = async (what, numbers) => {
  if (numbersOut) await fs.appendFile(numbersOut, `${JSON.stringify({ what, ...numbers })}\n`);
};
const percentile = (list, p) => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : NaN;
};

// The sample (or `text`) as `name` in a folder of its own, opened: { site, doc, file, frames }.
async function openPage(t, helpers, { name = "inplace.html", text = SAMPLE, folder = "inplace", ready = true, also = {} } = {}) {
  const root = path.join(t.root, folder);
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, name);
  await fs.writeFile(file, text);
  for (const [other, words] of Object.entries(also)) await fs.writeFile(path.join(root, other), words);
  const site = { root, id: null };
  const doc = await openSite(t, helpers, site, name);
  const frames = await webFrames(t, helpers.waitFor, site, doc, { ready, timeout: 20000 });
  return { site, doc, file, frames };
}
// Where character `index` of the first text of `selector` (its `nth` match; `which`: "center", "right") is, in the window, and
// the caret the browser puts there (caretPositionFromPoint: its text's words and offset).
async function pointAt(frames, selector, { index = 1, nth = 0, which = "center", scroll = true } = {}) {
  const at = await frames.inner.evaluate(({ selector, index, nth, which, scroll }) => {
    const element = document.querySelectorAll(selector)[nth];
    if (!element) return null;
    if (scroll) {
      const top = element.getBoundingClientRect().top;
      if (top < 60 || top > innerHeight - 120) window.scrollTo({ top: Math.max(0, top + scrollY - innerHeight / 3), behavior: "instant" });
    }
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode()) && !node.data.trim());
    if (!node) return null;
    let from = 0;
    while (from < node.data.length && /\s/.test(node.data[from])) from++;
    const start = Math.min(from + index, node.data.length - 1);
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + 1);
    const rect = range.getBoundingClientRect();
    const x = which === "right" ? rect.right - 1 : rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const caret = document.caretPositionFromPoint(x, y);
    return { x, y, words: node.data, offset: caret?.offsetNode === node ? caret.offset : -1 };
  }, { selector, index, nth, which, scroll });
  if (!at) return null;
  const box = await (await frames.inner.frameElement()).boundingBox();
  return { ...at, px: box.x + at.x, py: box.y + at.y };
}
const editingNow = (frames) => frames.inner.evaluate(() => Boolean(document.activeElement?.isContentEditable)).catch(() => false);
const caretNow = (frames) => frames.inner.evaluate(() => {
  const selection = getSelection();
  return { type: selection.type, words: selection.anchorNode?.data ?? null, offset: selection.anchorOffset, text: String(selection) };
});
const toastNow = (frames) => frames.host.evaluate(() => {
  const toast = document.querySelector(".web-live-toast");
  if (!toast?.hasAttribute("data-show")) return null;
  return { text: toast.querySelector("span")?.textContent ?? "", buttons: [...toast.querySelectorAll("button")].map((button) => button.textContent) };
}).catch(() => null);
// A button of the notice pressed with the reader's mouse (its click heard only when trusted).
async function pressToast(frames, label) {
  const at = await frames.host.evaluate((label) => [...document.querySelectorAll(".web-live-toast[data-show] button")].findIndex((each) => each.textContent === label), label);
  if (at < 0) return false;
  const button = await frames.host.$(`.web-live-toast[data-show] button:nth-child(${at + 1})`);
  if (!button) return false;
  await button.click();
  return true;
}
// Double-clicked at `point` with the reader's mouse; true once the frame edits there.
async function doubleClick(t, waitFor, frames, point, { expect = true, timeout = 3000 } = {}) {
  await t.page.mouse.click(point.px, point.py, { count: 2 });
  if (!expect) return false;
  return waitFor(t, () => editingNow(frames), timeout);
}
// The writes the page asks of the server (POST web-edit { action: "write" }), counted from now.
function countWrites(t) {
  const seen = [];
  const listen = (request) => {
    if (!request.url().includes("/__gallery/folder/web-edit") || request.method() !== "POST") return;
    try {
      const body = JSON.parse(request.postData() ?? "{}");
      if (body.action === "write") seen.push(body);
    } catch {}
  };
  t.page.on("request", listen);
  return { seen, stop: () => t.page.off("request", listen) };
}
// The server's web-edit answers held up (`delay` ms, `action` "target" or "write"), refused (`status`), or not answered (`abort`)
// while `use` runs.
async function intercepting(t, rule, use) {
  await t.page.setRequestInterception(true);
  const handle = async (request) => {
    if (request.isInterceptResolutionHandled()) return;
    let body = null;
    try {
      body = request.url().includes("/__gallery/folder/web-edit") && request.method() === "POST" ? JSON.parse(request.postData() ?? "{}") : null;
    } catch {}
    if (!body || body.action !== rule.action) return void request.continue().catch(() => {});
    if (rule.abort) return void request.abort("failed").catch(() => {});
    if (rule.status) return void request.respond({ status: rule.status, contentType: "application/json", body: JSON.stringify(rule.body ?? { ok: false, reason: "changed" }) }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, rule.delay ?? 0));
    request.continue().catch(() => {});
  };
  t.page.on("request", handle);
  try {
    return await use();
  } finally {
    t.page.off("request", handle);
    await t.page.setRequestInterception(false).catch(() => {});
  }
}
const readFile = (file) => fs.readFile(file, "utf8");

export async function folderWebInplaceEnter(t, helpers) {
  const { waitFor } = helpers;
  const { frames } = await openPage(t, helpers, { also: { "long.html": longPage() } });
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(800);
  // The caret where the double-click was, in the same task; nothing selected; no pill.
  const point = await pointAt(frames, '[data-case="1"] p', { index: 6 });
  t.check(await doubleClick(t, waitFor, frames, point), "double-clicked: the frame edits there");
  const caret = await caretNow(frames);
  t.check(caret.type === "Caret" && caret.words === point.words && caret.offset === point.offset, "a caret where the browser puts one at that point, no word selected", JSON.stringify({ caret, point: { words: point.words.slice(0, 20), offset: point.offset } }));
  await t.sleep(300);
  t.check(!(await addShown(frames.host)), "no 批注 pill");
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await editingNow(frames)), 2000), "Esc: no longer edited");
  // What it takes: the first press to the server's answer, the double-click to the caret (the frame's clock).
  const asked = [];
  const entered = [];
  const targets = CASES.filter((each) => each.edit && [1, 2, 3, 4, 6, 10, 21, 24, 27, 28].includes(each.id)).map((each) => each.targets[0]);
  for (let round = 0; round < 30; round++) {
    const at = await pointAt(frames, targets[round % targets.length], { index: 2 + (round % 5) });
    await frames.host.evaluate(() => delete document.documentElement.dataset.inplaceMs);
    if (!(await doubleClick(t, waitFor, frames, at))) continue;
    const ms = await frames.host.evaluate(() => document.documentElement.dataset.inplaceMs ?? "");
    const [ask, enter] = ms.split(",").map(Number);
    if (Number.isFinite(ask) && ask >= 0) asked.push(ask);
    if (Number.isFinite(enter)) entered.push(enter);
    await t.press("Escape");
    await waitFor(t, async () => !(await editingNow(frames)), 2000);
    await t.sleep(120);
  }
  const sample = { asked: { p50: percentile(asked, 50), p95: percentile(asked, 95), n: asked.length }, entered: { p50: percentile(entered, 50), p95: percentile(entered, 95), n: entered.length } };
  await record("enter-sample", sample);
  t.check(entered.length >= 25 && sample.entered.p95 <= 16, "the double-click to the caret: p95 at most 16 ms (sample)", JSON.stringify(sample));
  t.check(asked.length >= 25 && sample.asked.p95 < 400, "the first press to the answer, before the second press mostly (sample)", JSON.stringify(sample));
  // Held 500 ms: nothing at the double-click, then the caret.
  await intercepting(t, { action: "target", delay: 500 }, async () => {
    const at = await pointAt(frames, '[data-case="5"] .narrow p', { index: 3 });
    await t.page.mouse.click(at.px, at.py, { count: 2 });
    await t.sleep(150);
    const early = await caretNow(frames);
    t.check(!(await editingNow(frames)) && early.type !== "Range", "the answer held: nothing yet (no word selected, no caret)", JSON.stringify(early));
    t.check(await waitFor(t, () => editingNow(frames), 3000), "the answer come: the caret");
    await t.press("Escape");
  });
  // Held 1.5 s: at 800 ms a line why, no word selected (83 of the user's 2026-12-18); the answer come later, no edit.
  await intercepting(t, { action: "target", delay: 1500 }, async () => {
    const at = await pointAt(frames, '[data-case="12"] p', { index: 4 });
    await t.page.mouse.click(at.px, at.py, { count: 2 });
    t.check(await waitFor(t, async () => /还没答/.test((await toastNow(frames))?.text ?? ""), 1500), "past 800 ms: a line why", JSON.stringify(await toastNow(frames)));
    t.check((await caretNow(frames)).type !== "Range", "no word selected", JSON.stringify(await caretNow(frames)));
    await t.sleep(1500);
    t.check(!(await editingNow(frames)), "the answer come late: no edit");
  });
  // A link, a button, the page's tab (84 of the user's 2026-12-18; D10, D32): the first press the page's as ever, no word selected
  // by the second. The fixture has no id="case-1", so its link changes the hash but leaves the words in place.
  // Both it and the button may be edited. The page's tab rewrites its words and must be refused.
  for (const [selector, edits, why] of [['[data-case="23"] a', true, null], ['[data-case="23"] button', true, null], ['[data-case="29"] .tab', false, /改动或挪动/]]) {
    const at = await pointAt(frames, selector, { index: 1 });
    if (!at) continue;
    await t.page.mouse.click(at.px, at.py, { count: 2 });
    await t.sleep(500);
    const caret = await caretNow(frames);
    t.check((await editingNow(frames)) === edits, `${selector}: ${edits ? "edited" : "not edited"}`);
    t.check(caret.type !== "Range", `${selector}: no word selected`, JSON.stringify(caret));
    if (why) t.check(why.test((await toastNow(frames))?.text ?? ""), `${selector}: why said`, JSON.stringify(await toastNow(frames)));
    if (selector.endsWith(" a")) t.check((await frames.inner.evaluate(() => location.hash)) === "#case-1", "the first press activated the page’s link");
    if (await editingNow(frames)) {
      await t.press("Escape");
      await waitFor(t, async () => !(await editingNow(frames)), 2000);
    }
    await frames.inner.evaluate(() => {
      history.replaceState(null, "", location.pathname + location.search);
      getSelection().removeAllRanges();
    });
  }
  // The page's margin beside the words.
  const margin = await pointAt(frames, '[data-case="1"] p', { index: 0 });
  const left = await frames.inner.evaluate(() => document.querySelector('[data-case="1"] p').getBoundingClientRect().left);
  await t.page.mouse.click(margin.px - margin.x + left - 14, margin.py, { count: 2 });
  await t.sleep(500);
  t.check(!(await editingNow(frames)), "the margin double-clicked: not edited");
  // The long page of 2000 elements: the same numbers.
  const long = await openPage(t, helpers, { name: "long.html", text: longPage(), folder: "long", ready: true });
  if (long.frames) {
    const longAsked = [];
    const longEntered = [];
    for (let round = 0; round < 30; round++) {
      const at = await pointAt(long.frames, "main p", { nth: 40 + round * 61, index: 3 });
      await long.frames.host.evaluate(() => delete document.documentElement.dataset.inplaceMs);
      if (!(await doubleClick(t, waitFor, long.frames, at))) continue;
      const [ask, enter] = (await long.frames.host.evaluate(() => document.documentElement.dataset.inplaceMs ?? "")).split(",").map(Number);
      if (Number.isFinite(ask) && ask >= 0) longAsked.push(ask);
      if (Number.isFinite(enter)) longEntered.push(enter);
      await t.press("Escape");
      await waitFor(t, async () => !(await editingNow(long.frames)), 2000);
      await t.sleep(120);
    }
    const numbers = { asked: { p50: percentile(longAsked, 50), p95: percentile(longAsked, 95), n: longAsked.length }, entered: { p50: percentile(longEntered, 50), p95: percentile(longEntered, 95), n: longEntered.length } };
    await record("enter-long", numbers);
    t.check(longEntered.length >= 25 && numbers.entered.p95 <= 16, "the double-click to the caret: p95 at most 16 ms (2000 elements)", JSON.stringify(numbers));
  } else t.check(false, "the long page opened");
  expectedErrors(t, "folderWebInplaceEnter");
}

export async function folderWebInplaceType(t, helpers) {
  const { waitFor } = helpers;
  const { frames, file } = await openPage(t, helpers);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(800);
  // A paragraph of bold, italics, a link, code: typed in its first text, written, its tags as they were.
  const point = await pointAt(frames, '[data-case="2"] p', { index: 1 });
  t.check(await doubleClick(t, waitFor, frames, point), "case 2 double-clicked");
  await t.page.keyboard.type("（新）");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("b");
  await t.page.keyboard.up("Control");
  await t.page.keyboard.type("粗");
  t.check(await frames.inner.evaluate(() => document.querySelectorAll('[data-case="2"] p b').length === 1 && !document.querySelector('[data-case="2"] p strong')), "Ctrl+B: nothing made bold");
  await t.press("Enter");
  const words = point.words.slice(0, point.offset) + "（新）粗" + point.words.slice(point.offset);
  const expected = SAMPLE.replace(`<p>${point.words}<b>`, `<p>${words}<b>`);
  t.check(expected !== SAMPLE && (await waitFor(t, async () => (await readFile(file)) === expected, 6000)), "written: those characters alone, every tag as it was", (await readFile(file)).match(/<p>[^\n]*<b>/)?.[0] ?? "");
  t.check(await waitFor(t, async () => /已保存/.test((await toastNow(frames))?.text ?? ""), 3000), "已保存");
  // The bold's words all deleted: the bold gone from the file and from the page.
  const bold = await pointAt(frames, '[data-case="2"] p b', { index: 4, which: "right" });
  t.check(await doubleClick(t, waitFor, frames, bold), "the bold double-clicked at its end");
  for (let i = 0; i < 5; i++) await t.press("Backspace");
  await t.press("Enter");
  const noBold = expected.replace("<b>三百二十册</b>", "");
  t.check(await waitFor(t, async () => (await readFile(file)) === noBold, 6000), "the bold's words all deleted: the bold out of the file", (await readFile(file)).match(/<p>新[^\n]*<\/p>/)?.[0] ?? "");
  t.check(await frames.inner.evaluate(() => !document.querySelector('[data-case="2"] p b')), "and out of the page");
  // A space between two characters: a plain one; one at the end: U+00A0.
  let now = await readFile(file);
  const mid = await pointAt(frames, '[data-case="1"] p', { index: 3, which: "right" });
  t.check(await doubleClick(t, waitFor, frames, mid), "case 1 double-clicked");
  await t.page.keyboard.type(" ");
  await t.press("Enter");
  const spaced = mid.words.slice(0, mid.offset) + " " + mid.words.slice(mid.offset);
  t.check(await waitFor(t, async () => (await readFile(file)) === now.replace(`<p>${mid.words}</p>`, `<p>${spaced}</p>`), 6000), "a space between two characters: a plain one in the file");
  now = await readFile(file);
  const end = await pointAt(frames, '[data-case="10"] blockquote p', { index: 0 });
  t.check(await doubleClick(t, waitFor, frames, end), "case 10 double-clicked");
  await t.press("End");
  const endWords = await frames.inner.evaluate(() => document.querySelector('[data-case="10"] blockquote p').textContent);
  await t.page.keyboard.type(" ");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await readFile(file)) === now.replace(`>${endWords}</p>`, `>${endWords} </p>`), 6000), "a space at the end: U+00A0 in the file (a plain one would be collapsed)");
  // The page's keydown listeners: nothing heard while it edits, as ever after.
  const keys = () => frames.inner.evaluate(() => ({ ...window.pageKeys }));
  const before = await keys();
  const own = await pointAt(frames, '[data-case="24"] p', { index: 2 });
  t.check(await doubleClick(t, waitFor, frames, own), "case 24 double-clicked");
  await t.page.keyboard.type("字");
  await t.press("ArrowLeft");
  // Alt+Left and Alt+Right while editing (D33): never the browser's or the workbench's back and forward.
  const address = t.page.url();
  await t.page.keyboard.down("Alt");
  await t.press("ArrowLeft");
  await t.press("ArrowRight");
  await t.page.keyboard.up("Alt");
  await t.sleep(500);
  t.check(t.page.url() === address && (await editingNow(frames)), "Alt+Left, Alt+Right: no going back, still edited", t.page.url());
  const during = await keys();
  t.check(during.window === before.window && during.document === before.document, "the page heard no key while it edited", JSON.stringify({ before, during }));
  await t.press("Escape");
  await t.sleep(300);
  await t.press("ArrowDown");
  const after = await keys();
  t.check(after.window > during.window, "and hears them again after", JSON.stringify({ during, after }));
  // (The page's ArrowDown scrolls it smoothly for a while: a double-click whose words move between its two presses is no edit, D32.)
  await t.sleep(800);
  // The input method (D35, 3.3 of the plan): its Enter while composing (keyCode 229) no save; the words it gives written.
  now = await readFile(file);
  const ime = await pointAt(frames, '[data-case="4"] p', { index: 2 });
  t.check(await doubleClick(t, waitFor, frames, ime), "case 4 double-clicked", JSON.stringify({ toast: await toastNow(frames), caret: await caretNow(frames), ime: { words: ime.words.slice(0, 12), offset: ime.offset } }));
  const client = await t.page.createCDPSession();
  try {
    await client.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Process", code: "KeyZ", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
    await client.send("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
    await client.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Process", code: "Enter", windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
    await client.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await t.sleep(400);
    t.check((await editingNow(frames)) && (await readFile(file)) === now, "composing: the input method's Enter no save");
    await client.send("Input.insertText", { text: "中" });
  } finally {
    await client.detach().catch(() => {});
  }
  await t.press("Enter");
  const composed = now.replace(`<p>${ime.words}</p>`, `<p>${ime.words.slice(0, ime.offset)}中${ime.words.slice(ime.offset)}</p>`);
  t.check(composed !== now && (await waitFor(t, async () => (await readFile(file)) === composed, 6000)), "the composed words written there alone", (await readFile(file)).match(/<p>读者意见[^<]*<\/p>/)?.[0] ?? "");
  // The caret taken into a list item's sublist (case 8, D35): kept to the item's own words; whatever the input method gives,
  // the sublist neither in the file nor on the page changed, and the page shows what the file has.
  now = await readFile(file);
  const sub = () => frames.inner.evaluate(() => document.querySelector('[data-case="8"] li ul').textContent);
  const subBefore = await sub();
  const item = await pointAt(frames, '[data-case="8"] li', { index: 2 });
  t.check(await doubleClick(t, waitFor, frames, item), "case 8 double-clicked");
  await t.press("ArrowDown");
  await t.press("ArrowDown");
  const typePinyin = (await import("../ime-keys.mjs")).typePinyin;
  await typePinyin(t.page, "jia", "加", { frame: frames.inner });
  await t.press("Enter");
  await waitFor(t, async () => !(await editingNow(frames)), 3000);
  await t.sleep(800);
  const file8 = await readFile(file);
  const fileSub = file8.slice(file8.indexOf('data-case="8"'), file8.indexOf('data-case="9"'));
  t.check((await sub()) === subBefore && fileSub.includes("<li>子项甲：东区的周末延时</li>") && fileSub.includes("<li>子项乙：西区的夜间还书箱</li>"), "the sublist untouched, on the page and in the file", JSON.stringify({ page: await sub(), file: fileSub.slice(0, 300) }));
  const pageItem = await frames.inner.evaluate(() => document.querySelector('[data-case="8"] li').firstChild.data);
  t.check(fileSub.includes(`<li>${pageItem}<ul>`), "the item's words on the page the file's", JSON.stringify({ pageItem, file: fileSub.slice(0, 200) }));
  // Shift+Enter in a <pre> (D13): a plain line break in the file.
  now = await readFile(file);
  const pre = await pointAt(frames, '[data-case="7"] pre', { index: 1 });
  t.check(await doubleClick(t, waitFor, frames, pre), "case 7 double-clicked");
  await t.page.keyboard.down("Shift");
  await t.press("Enter");
  await t.page.keyboard.up("Shift");
  await t.page.keyboard.type("行");
  await t.press("Enter");
  t.check(await waitFor(t, async () => { const text = await readFile(file); return text !== now && /<pre>[^<]*\n行[^<]*<\/pre>/.test(text) && text.replace(/\n行/, "") === now; }, 6000), "Shift+Enter in a pre: a plain \\n written", (await readFile(file)).match(/<pre>[^<]*<\/pre>/)?.[0] ?? "");
  // A paste (3.3 item 4): plain words alone; a Windows clipboard's CRLF a plain \n in a <pre>, a space in a paragraph.
  const paste = (plain, html) => frames.inner.evaluate(({ plain, html }) => {
    const data = new DataTransfer();
    data.setData("text/plain", plain);
    if (html) data.setData("text/html", html);
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, { plain, html });
  now = await readFile(file);
  t.check(await doubleClick(t, waitFor, frames, await pointAt(frames, '[data-case="7"] pre', { index: 1 })), "case 7 double-clicked again");
  await paste("贴一\r\n贴二", "<b>贴一</b><br>贴二");
  await t.press("Enter");
  t.check(await waitFor(t, async () => { const text = await readFile(file); return /<pre>[^<]*贴一\n贴二[^<]*<\/pre>/.test(text) && text.replace("贴一\n贴二", "") === now; }, 6000), "pasted into a pre: plain words, CRLF a \\n", (await readFile(file)).match(/<pre>[^<]*<\/pre>/)?.[0] ?? "");
  now = await readFile(file);
  const para = await pointAt(frames, '[data-case="1"] p', { index: 2 });
  t.check(await doubleClick(t, waitFor, frames, para), "case 1 double-clicked again");
  await paste("粘甲\r\n粘乙", "<b>粘甲</b>");
  await t.press("Enter");
  t.check(await waitFor(t, async () => { const text = await readFile(file); return text.includes("粘甲 粘乙") && text.replace("粘甲 粘乙", "") === now; }, 6000), "pasted into a paragraph: plain words, the line break a space", (await readFile(file)).match(/<p>[^<]*粘[^<]*<\/p>/)?.[0] ?? "");
  expectedErrors(t, "folderWebInplaceType");
}

export async function folderWebInplaceSave(t, helpers) {
  const { waitFor } = helpers;
  const { frames, file } = await openPage(t, helpers);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(800);
  const writes = countWrites(t);
  // Nothing changed: no write.
  const one = await pointAt(frames, '[data-case="1"] p', { index: 4 });
  t.check(await doubleClick(t, waitFor, frames, one), "double-clicked");
  await t.press("Enter");
  await t.sleep(700);
  t.check(!(await editingNow(frames)) && writes.seen.length === 0, "Enter with nothing changed: no longer edited, no write", String(writes.seen.length));
  // Typed, a press elsewhere in the page: written; the page's nodes the same (not shown again).
  await frames.inner.evaluate(() => {
    window.__kept = document.querySelector('[data-case="1"] p').firstChild;
    window.__mark = "kept";
  });
  const before = await readFile(file);
  t.check(await doubleClick(t, waitFor, frames, one), "double-clicked again");
  await t.page.keyboard.type("一二");
  const elsewhere = await pointAt(frames, '[data-case="6"] h3', { index: 1 });
  await t.page.mouse.click(elsewhere.px, elsewhere.py);
  const saved = before.replace(`<p>${one.words}</p>`, `<p>${one.words.slice(0, one.offset)}一二${one.words.slice(one.offset)}</p>`);
  t.check(await waitFor(t, async () => (await readFile(file)) === saved, 6000), "a press elsewhere in the page: written");
  t.check(writes.seen.length === 1, "one write", String(writes.seen.length));
  t.check(await frames.inner.evaluate(() => window.__mark === "kept" && document.querySelector('[data-case="1"] p').firstChild === window.__kept), "the page not shown again: its text node the same, its own variable there");
  // 已保存 · 撤销: the file's bytes as they were.
  t.check(await waitFor(t, async () => (await toastNow(frames))?.buttons.includes("撤销"), 3000), "已保存 · 撤销", JSON.stringify(await toastNow(frames)));
  await pressToast(frames, "撤销");
  t.check(await waitFor(t, async () => (await readFile(file)) === before, 6000), "撤销: the file's bytes as before");
  t.check(await waitFor(t, () => frames.inner.evaluate((words) => document.querySelector('[data-case="1"] p').textContent === words, one.words), 3000), "the page's words as before");
  // Gallery's top bar pressed: saved.
  const three = await pointAt(frames, '[data-case="3"] p.right', { index: 2 });
  const third = await readFile(file);
  t.check(await doubleClick(t, waitFor, frames, three), "case 3 double-clicked");
  await t.page.keyboard.type("三");
  const bar = await t.page.evaluate(() => {
    const box = document.querySelector(".topbar").getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  await t.page.mouse.click(bar.x, bar.y);
  t.check(await waitFor(t, async () => (await readFile(file)) !== third && (await readFile(file)).includes("三"), 6000), "Gallery's top bar pressed: written");
  // Refused by the server: the words put back, why said, 复制我改的字.
  const seven = await pointAt(frames, '[data-case="6"] p.indented', { index: 2 });
  const sixth = await readFile(file);
  await intercepting(t, { action: "write", status: 409, body: { ok: false, reason: "changed" } }, async () => {
    t.check(await doubleClick(t, waitFor, frames, seven), "case 6 double-clicked");
    await t.page.keyboard.type("拒");
    await t.press("Enter");
    t.check(await waitFor(t, async () => (await toastNow(frames))?.buttons.includes("复制我改的字"), 4000), "refused: why said, 复制我改的字", JSON.stringify(await toastNow(frames)));
    t.check(await waitFor(t, () => frames.inner.evaluate(() => !document.querySelector('[data-case="6"] p.indented').textContent.includes("拒")), 2000), "the words put back on the page");
  });
  t.check((await readFile(file)) === sixth, "the file untouched");
  // No network: the words kept, 重试 writes them.
  const ten = await pointAt(frames, '[data-case="10"] blockquote p', { index: 3 });
  await intercepting(t, { action: "write", abort: true }, async () => {
    t.check(await doubleClick(t, waitFor, frames, ten), "case 10 double-clicked");
    await t.page.keyboard.type("网");
    await t.press("Enter");
    t.check(await waitFor(t, async () => (await toastNow(frames))?.buttons.includes("重试"), 4000), "not sent: 重试", JSON.stringify(await toastNow(frames)));
    t.check(await frames.inner.evaluate(() => document.querySelector('[data-case="10"] blockquote p').textContent.includes("网")), "the words kept on the page");
  });
  await pressToast(frames, "重试");
  t.check(await waitFor(t, async () => (await readFile(file)).includes("网"), 6000), "重试: written");
  writes.stop();
  expectedErrors(t, "folderWebInplaceSave");
}

export async function folderWebInplaceEsc(t, helpers) {
  const { waitFor } = helpers;
  const { frames, file } = await openPage(t, helpers);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(800);
  const html = () => frames.inner.evaluate(() => document.querySelector('[data-case="2"] p').innerHTML);
  const was = await html();
  const before = await readFile(file);
  const point = await pointAt(frames, '[data-case="2"] p', { index: 1 });
  t.check(await doubleClick(t, waitFor, frames, point), "double-clicked");
  await t.page.keyboard.type("多");
  await t.press("Escape");
  await t.sleep(400);
  t.check((await html()) === was && !(await editingNow(frames)), "Esc: the page's words and nodes as they were");
  t.check((await toastNow(frames)) === null, "a word typed: nothing said");
  t.check(await doubleClick(t, waitFor, frames, point), "double-clicked again");
  await t.page.keyboard.type("这里多打了好几个词 again and again");
  await t.press("Escape");
  t.check(await waitFor(t, async () => (await toastNow(frames))?.buttons.includes("恢复"), 2000), "more typed: 已放弃 · 恢复", JSON.stringify(await toastNow(frames)));
  t.check((await html()) === was && (await readFile(file)) === before, "the page and the file as they were");
  await pressToast(frames, "恢复");
  t.check(await waitFor(t, async () => (await readFile(file)).includes("这里多打了好几个词 again and again"), 6000), "恢复: the words written");
  t.check(await waitFor(t, async () => (await html()).includes("这里多打了好几个词"), 3000), "and on the page");
  expectedErrors(t, "folderWebInplaceEsc");
}

export async function folderWebInplaceConflict(t, helpers) {
  const { waitFor } = helpers;
  const opened = await openPage(t, helpers);
  const { file, site, doc } = opened;
  let frames = opened.frames;
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(800);
  const QUOTE = "“希望周末上午能早一点开门，九点太晚了，我们八点就想来。”";
  // Written outside while words are edited, elsewhere (D16): the edit goes on; saved, both in the file, the page shows both.
  const one = await pointAt(frames, '[data-case="1"] p', { index: 4 });
  t.check(await doubleClick(t, waitFor, frames, one), "double-clicked");
  await t.page.keyboard.type("内");
  const before = await readFile(file);
  await fs.writeFile(file, before.replace(QUOTE, "“外面改的另一段。”"));
  await t.sleep(1200);
  t.check(await editingNow(frames), "written outside, elsewhere: still edited");
  await t.page.keyboard.type("容");
  await t.press("Enter");
  const both = before.replace(QUOTE, "“外面改的另一段。”").replace(`<p>${one.words}</p>`, `<p>${one.words.slice(0, one.offset)}内容${one.words.slice(one.offset)}</p>`);
  t.check(await waitFor(t, async () => (await readFile(file)) === both, 8000), "saved: the reader's words and the outside's both in the file", (await readFile(file)).match(/<p>本季度[^<]*<\/p>/)?.[0] ?? "");
  // (The outside's version held while editing is shown once the write is in: the page shown again, its frame a new one.)
  t.check(await waitFor(t, async () => {
    frames = (await webFrames(t, waitFor, site, doc, { ready: true, timeout: 3000 }).catch(() => null)) ?? frames;
    return frames.inner.evaluate(() => document.querySelector('[data-case="10"] blockquote p')?.textContent === "“外面改的另一段。”").catch(() => false);
  }, 12000), "the page shows the outside's words too");
  // Written outside in the same paragraph while the reader types: not written over; the words put back to the file's, 复制我改的字 and 载入新版本.
  await t.sleep(1500);
  const again = await pointAt(frames, '[data-case="10"] blockquote p', { index: 2 });
  t.check(await doubleClick(t, waitFor, frames, again), "the quote double-clicked");
  await t.page.keyboard.type("读者");
  const now = await readFile(file);
  const theirs = now.replace("“外面改的另一段。”", "“外面又改了这一段。”");
  await fs.writeFile(file, theirs);
  await t.sleep(1200);
  await t.press("Enter");
  t.check(await waitFor(t, async () => { const toast = await toastNow(frames); return Boolean(toast?.buttons.includes("复制我改的字") && toast.buttons.includes("载入新版本")); }, 6000), "the same paragraph: 复制我改的字, 载入新版本", JSON.stringify(await toastNow(frames)));
  await t.sleep(500);
  t.check((await readFile(file)) === theirs, "the file the outside's words, not written over");
  expectedErrors(t, "folderWebInplaceConflict");
}

export async function folderWebInplaceGuard(t, helpers) {
  const { waitFor } = helpers;
  const { frames, file } = await openPage(t, helpers, { also: { "first.html": await fs.readFile(SCRIPT_FIRST_FILE, "utf8") } });
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(800);
  const writes = countWrites(t);
  // The page's own events: nothing.
  await frames.inner.evaluate(() => {
    const p = document.querySelector('[data-case="1"] p');
    const box = p.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, clientX: box.left + 20, clientY: box.top + 8, detail: 1 };
    p.dispatchEvent(new MouseEvent("mousedown", init));
    p.dispatchEvent(new MouseEvent("mouseup", init));
    p.dispatchEvent(new MouseEvent("mousedown", { ...init, detail: 2 }));
    p.dispatchEvent(new MouseEvent("dblclick", { ...init, detail: 2 }));
  });
  await t.sleep(600);
  t.check(!(await editingNow(frames)), "the page's own mousedown and dblclick: no edit");
  // A port the page posts itself, and a forged MessageEvent: not taken (the real edit below still works).
  await frames.inner.evaluate(() => {
    const channel = new MessageChannel();
    window.postMessage({ gallery: "web-host", type: "port" }, "*", [channel.port2]);
    window.dispatchEvent(new MessageEvent("message", { data: { gallery: "web-host", type: "port" }, source: window.parent, origin: location.origin, ports: [new MessageChannel().port1] }));
    channel.port1.onmessage = (event) => { window.__stolen = event.data; };
  });
  // A hello forged while words are edited: the edit kept, the words go where they were.
  const before = await readFile(file);
  const point = await pointAt(frames, '[data-case="1"] p', { index: 4 });
  t.check(await doubleClick(t, waitFor, frames, point), "the reader's double-click edits");
  await frames.inner.evaluate(() => parent.postMessage({ gallery: "web-frame", type: "hello", path: location.pathname }, "*"));
  await t.sleep(700);
  t.check(await editingNow(frames), "a hello forged: still edited");
  await t.page.keyboard.type("真");
  await t.press("Enter");
  const written = before.replace(`<p>${point.words}</p>`, `<p>${point.words.slice(0, point.offset)}真${point.words.slice(point.offset)}</p>`);
  t.check(await waitFor(t, async () => (await readFile(file)) === written, 6000), "written where they were");
  t.check(await frames.inner.evaluate(() => window.__stolen === undefined), "the page's own port heard nothing");
  // Gallery's token nowhere in the frame.
  const token = await t.page.evaluate(async () => (await (await fetch("/__gallery/workspace/info")).json()).token);
  const leaked = await frames.inner.evaluate((token) => {
    if (document.documentElement.outerHTML.includes(token)) return "page";
    for (const name of Object.getOwnPropertyNames(window)) {
      try {
        const value = window[name];
        if (typeof value === "string" && value.includes(token)) return name;
      } catch {}
    }
    return "";
  }, token);
  t.check(Boolean(token) && leaked === "", "Gallery's token nowhere in the frame", leaked);
  // The page's built-ins broken: the words still go to that paragraph alone.
  const quote = await pointAt(frames, '[data-case="10"] blockquote p', { index: 3 });
  await frames.inner.evaluate(() => {
    String.prototype.slice = function () { return "X"; };
    String.prototype.trim = function () { return ""; };
    Array.prototype.push = function () { return 0; };
    JSON.stringify = () => "{}";
    Math.imul = () => 0;
    if (Intl.Segmenter) Intl.Segmenter.prototype.segment = function () { return []; };
    Object.defineProperty(Array.prototype, "0", { set() {}, get() { return "evil"; }, configurable: true });
  });
  const now = await readFile(file);
  if (await doubleClick(t, waitFor, frames, quote)) {
    await t.page.keyboard.type("守");
    await t.press("Enter");
    await waitFor(t, async () => (await readFile(file)) !== now, 5000);
    const after = await readFile(file);
    const at = after.indexOf("守");
    t.check(after === now || (at > 0 && after.replace("守", "") === now && after.slice(0, at).endsWith(quote.words.slice(0, quote.offset))), "built-ins broken: written to that paragraph alone, or not at all", after.slice(Math.max(0, at - 40), at + 20));
  } else t.check((await readFile(file)) === now, "built-ins broken: not edited, nothing written");
  await frames.inner.evaluate(() => { delete Array.prototype[0]; });
  writes.stop();
  t.check(writes.seen.length <= 2, "no write but the reader's own", String(writes.seen.length));
  // A page whose script runs before Gallery's: not edited, said.
  const site = { root: path.dirname(file), id: null };
  const first = await openSite(t, helpers, site, "first.html");
  const early = await webFrames(t, waitFor, site, first, { ready: false, timeout: 20000 });
  if (early) {
    await t.sleep(800);
    const p = await pointAt(early, "p", { index: 2 });
    await t.page.mouse.click(p.px, p.py, { count: 2 });
    await t.sleep(800);
    t.check(!(await editingNow(early)), "a script before Gallery's: not edited");
    t.check(await waitFor(t, async () => /之前运行/.test((await toastNow(early))?.text ?? ""), 2000), "said why", JSON.stringify(await toastNow(early)));
  } else t.check(false, "the script-first page opened");
  expectedErrors(t, "folderWebInplaceGuard");
}

export async function folderWebInplaceLeave(t, helpers) {
  const { waitFor } = helpers;
  const { frames, file, site } = await openPage(t, helpers, { also: { "other.html": "<!doctype html><meta charset=utf-8><title>另一页</title><p>另一页</p>\n" } });
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(800);
  const before = await readFile(file);
  const point = await pointAt(frames, '[data-case="1"] p', { index: 4 });
  t.check(await doubleClick(t, waitFor, frames, point), "double-clicked");
  await t.page.keyboard.type("走前");
  await t.page.evaluate((selector) => document.querySelector(selector).click(), `.section[data-folder="${site.id}"] .row.folder-doc[data-path="other.html"]`);
  const written = before.replace(`<p>${point.words}</p>`, `<p>${point.words.slice(0, point.offset)}走前${point.words.slice(point.offset)}</p>`);
  t.check(await waitFor(t, async () => (await readFile(file)) === written, 8000), "another document opened: the words written first");
  expectedErrors(t, "folderWebInplaceLeave");
}

export async function folderWebSelectNote(t, helpers) {
  const { waitFor } = helpers;
  const { frames } = await openPage(t, helpers);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(800);
  const cardOpen = () => frames.host.evaluate(() => Boolean(document.querySelector(".web-note-float .ge-note-card")));
  // 批注 off (hi-pick, 80 of the user's 2026-12-18: “平时选中文字还是什么的都不会出现什么批注按钮”): words dragged over are the
  // page's own selection, nothing of Gallery's.
  const from = await pointAt(frames, '[data-case="1"] p', { index: 1 });
  const to = await pointAt(frames, '[data-case="1"] p', { index: 8, scroll: false });
  await t.page.mouse.move(from.px - 4, from.py);
  await t.page.mouse.down();
  await t.page.mouse.move(to.px, to.py, { steps: 6 });
  await t.page.mouse.up();
  await t.sleep(700);
  t.check((await caretNow(frames)).type === "Range", "批注 off: the words selected, as the browser selects them");
  t.check(!(await addShown(frames.host)) && !(await cardOpen()), "nothing of Gallery's: no button, no card");
  t.check(!(await editingNow(frames)), "a selection edits nothing");
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  // 批注 on: the same words dragged over, let go: the note's card on them at once, the keys in its field.
  t.check(await noting(t, waitFor, true), "批注 on");
  await t.page.mouse.move(from.px - 4, from.py);
  await t.page.mouse.down();
  await t.page.mouse.move(to.px, to.py, { steps: 6 });
  t.check(!(await cardOpen()), "while dragged: no card yet");
  await t.page.mouse.up();
  t.check(await waitFor(t, () => cardTyping(frames.host), 2000), "let go: the card, the keys in its field");
  const placed = await frames.host.evaluate(() => {
    const frame = document.querySelector("iframe.web-frame").getBoundingClientRect();
    const card = document.querySelector(".web-note-float .ge-note-card").getBoundingClientRect();
    return { top: card.top - frame.top, left: card.left - frame.left };
  });
  t.check(placed.top >= from.y, "under the words", JSON.stringify({ placed, words: from.y }));
  // Esc: the card put away; Esc again: 批注 off.
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await cardOpen()), 2000), "Esc: the card put away");
  t.check(await notingNow(t), "批注 still on");
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await notingNow(t)), 2000), "Esc again: 批注 off");
  t.check(await waitFor(t, async () => (await caretNow(frames)).type !== "Range", 2000), "the drag highlight cleared when leaving 批注");
  // Words at the frame's top edge: the card under them, inside the frame.
  await frames.inner.evaluate(() => {
    const p = document.querySelector('[data-case="1"] p');
    window.scrollTo({ top: p.getBoundingClientRect().top + scrollY - 4, behavior: "instant" });
  });
  await t.sleep(300);
  await noting(t, waitFor, true);
  const edge = await dragWords(t, frames, { selector: '[data-case="1"] p', from: 1, to: 6 });
  t.check(await waitFor(t, () => cardTyping(frames.host), 2000), "words at the top edge let go: the card");
  const under = await frames.host.evaluate((edge) => {
    const frame = document.querySelector("iframe.web-frame").getBoundingClientRect();
    const card = document.querySelector(".web-note-float .ge-note-card").getBoundingClientRect();
    return { under: card.top >= frame.top + edge.y + edge.h, inside: card.top >= frame.top, card: card.top, words: frame.top + edge.y };
  }, edge);
  t.check(under.under && under.inside, "the card under them, inside the frame", JSON.stringify(under));
  await t.press("Escape");
  await t.press("Escape");
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  expectedErrors(t, "folderWebSelectNote");
}

// ---------- the hard measure (tests/browser/shift-meter.mjs) ----------

// A double-click at a person's pace (the window's): press and let go, about 110 ms, press and let go again (its second a
// double-click's: clickCount 2). puppeteer's click({ count: 2 }) sends both at once, which no reader does.
async function humanDoubleClick(page, x, y, { gap = 110 } = {}) {
  await page.mouse.move(x, y);
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await new Promise((resolve) => setTimeout(resolve, gap));
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
}
// The words' colour of a shot within `rect` (CSS px of the window): the mean chroma (the largest channel less the smallest) of
// the pixels that are not the region's background (its commonest colour, from every fourth pixel), and how many. LCD
// antialiasing draws a word's edges in colour (high chroma); greyscale antialiasing, the words turned grey and thin, does not.
function chromaOf(shot, rect) {
  const image = decodePng(shot.png);
  const dpr = shot.dpr;
  const x0 = Math.max(0, Math.floor(rect.x * dpr)), y0 = Math.max(0, Math.floor(rect.y * dpr));
  const x1 = Math.min(image.width, Math.ceil((rect.x + rect.width) * dpr)), y1 = Math.min(image.height, Math.ceil((rect.y + rect.height) * dpr));
  const counts = new Map();
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
    const at = (y * image.width + x) * 4;
    const key = (image.data[at] << 16) | (image.data[at + 1] << 8) | image.data[at + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let background = 0, most = -1;
  for (const [key, count] of counts) if (count > most) [background, most] = [key, count];
  const [br, bg, bb] = [(background >> 16) & 255, (background >> 8) & 255, background & 255];
  let inked = 0, sum = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const at = (y * image.width + x) * 4;
    const [r, g, b] = [image.data[at], image.data[at + 1], image.data[at + 2]];
    if (Math.abs(r - br) + Math.abs(g - bg) + Math.abs(b - bb) < 48) continue;
    inked += 1;
    sum += Math.max(r, g, b) - Math.min(r, g, b);
  }
  return { inked, chroma: inked ? Math.round((sum / inked) * 10) / 10 : 0 };
}
// The host's bottom notice, where it is drawn in the window (CSS px), or null.
async function toastRect(s) {
  const inner = await s.host.evaluate(() => {
    const toast = document.querySelector(".web-live-toast[data-show]");
    if (!toast) return null;
    const box = toast.getBoundingClientRect();
    return box.width ? { x: box.left, y: box.top, width: box.width, height: box.height } : null;
  }).catch(() => null);
  if (!inner) return null;
  const frame = await (await s.host.frameElement())?.boundingBox();
  return frame ? { x: frame.x + inner.x - 8, y: frame.y + inner.y - 8, width: inner.width + 16, height: inner.height + 16 } : null;
}
const savedNow = (s) => s.host.evaluate(() => /已保存/.test(document.querySelector(".web-live-toast[data-show]")?.textContent ?? "")).catch(() => false);
const hostToast = (s) => s.host.evaluate(() => document.querySelector(".web-live-toast[data-show] span")?.textContent ?? "").catch(() => "");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Where each case of the sample is double-clicked in the hard measure: its first target, but for the table (its first cell 东区
// is one of several alike: ambiguous, a note) the third row's.
const SHIFT_TARGET = { 9: '[data-case="9"] tbody tr:nth-child(3) td' };
// Cases of the sample a double-click is told why it does not edit, and the line said: 16 (an ellipsis cuts the line).
const SHIFT_REFUSED = { 16: /收起来/ };

// One case measured in a truly scaled window, its pixels with the caret hidden (shift-meter's takeShot) and the words' boxes:
// S1 (in, and 300 ms on) and S5 (Esc) against S0, S4 (saved) against S2 (typed), the frame's whole area (what is outside the
// element and in it) 0 pixels changed but where the host's bottom notice is; the words' colour (chromaOf) not lost at S1; saved
// (已保存) at S4. `keep`: a folder its shots go to (S0, S1, S4).
async function measureCase(t, s, each, typed, { keep = "", notice = { rect: null } } = {}) {
  const selector = SHIFT_TARGET[each.id] ?? each.targets[0];
  const at = await s.inner.evaluate((selector) => {
    const element = document.querySelector(selector);
    if (!element) return null;
    const top = element.getBoundingClientRect().top;
    if (top < 80 || top > innerHeight - 220) window.scrollTo({ top: Math.max(0, top + scrollY - innerHeight / 3), behavior: "instant" });
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode()) && node.data.trim().length < 2);
    if (!node) return null;
    let from = 0;
    while (/\s/.test(node.data[from])) from++;
    const range = document.createRange();
    range.setStart(node, from + 1);
    range.setEnd(node, from + 2);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, selector);
  if (!at) return { case: each.id, selector, skipped: "no words" };
  const box = await (await s.inner.frameElement()).boundingBox();
  const [x, y] = [box.x + at.x, box.y + at.y];
  // The pointer over the words first (a :hover of the page's the same in every shot), the page come to rest.
  await s.page.mouse.move(x, y);
  await sleep(250);
  const { frame } = await regionsOf(s);
  const scroll = () => s.inner.evaluate(() => [scrollX, scrollY]);
  // The host's bottom notice: where any is drawn, its shadow and its slide (centred in the host's view, at most 640 px wide).
  const host = await (await s.host.frameElement()).boundingBox();
  const band = { x: host.x + host.width / 2 - 350, y: host.y + host.height - 100, width: 700, height: 100 };
  const holes = () => [band, notice.rect].filter(Boolean);
  const save = async (shot, name) => {
    if (keep) await fs.writeFile(path.join(keep, `${s.scale}x-${s.scheme}-c${each.id}-${name}.png`), shot.png);
  };
  const shot0 = await takeShot(s);
  const s0 = await snapshotWords(s.inner, { origin: s });
  const scroll0 = await scroll();
  await humanDoubleClick(s.page, x, y);
  let entered = false;
  // A line the host says why not, as it comes (it stands 3 s: the wait below may outlast it); the last case's 已保存 not it.
  let why = "";
  const until = Date.now() + 2500;
  while (Date.now() < until && !entered) {
    entered = await s.inner.evaluate(() => Boolean(document.activeElement?.isContentEditable)).catch(() => false);
    if (entered) break;
    const now = await hostToast(s);
    if (now && !/已保存|已放弃/.test(now)) {
      why = now;
      if (Date.now() > until - 1500) break;
    }
    await sleep(50);
  }
  if (!entered) {
    await sleep(300);
    const said = why || (await hostToast(s));
    const shotRefused = await takeShot(s);
    await save(shot0, "s0");
    await save(shotRefused, "refused");
    await s.inner.evaluate(() => getSelection().removeAllRanges()).catch(() => {});
    return { case: each.id, selector, refused: true, said };
  }
  // The reader's 370 ms caret flash is deliberately visible. Exclude its actual narrow box on entry only.
  // folderWebPickDouble checks its width, height, position and removal independently.
  const flashes = (await layerOf(s, s)).filter((el) => el.classes.includes("flash") && el.w <= 4);
  const caretBoxes = flashes.map((el) => ({ x: frame.x + el.x - 1, y: frame.y + el.y - 1, width: el.w + 2, height: el.h + 2 }));
  const shot1 = await takeShot(s);
  const s1 = compareWords(s0, await snapshotWords(s.inner, { origin: s })).max;
  await sleep(380);
  const shot1late = await takeShot(s);
  const s1late = compareWords(s0, await snapshotWords(s.inner, { origin: s })).max;
  // The notice of the case before, put away as editing starts: where it was, not counted.
  const px1 = pixelDiff(shot0, shot1, { region: frame, outside: [...holes(), ...caretBoxes] }).differing;
  const px1late = pixelDiff(shot0, shot1late, { region: frame, outside: holes() }).differing;
  const lcd0 = chromaOf(shot0, frame);
  const lcd1 = chromaOf(shot1late, frame);
  await s.page.keyboard.type(typed);
  await sleep(150);
  const shot2 = await takeShot(s);
  const s2 = await snapshotWords(s.inner, { origin: s });
  await s.page.keyboard.press("Enter");
  let saved = false;
  for (let waited = 0; waited < 4000 && !saved; waited += 50) {
    saved = await savedNow(s);
    if (!saved) await sleep(50);
  }
  const said = saved ? "已保存" : await hostToast(s);
  await sleep(200);
  notice.rect = (await toastRect(s)) ?? notice.rect;
  const shot4 = await takeShot(s);
  const s4snap = await snapshotWords(s.inner, { origin: s });
  const s4 = compareWords(s2, s4snap).max;
  const px4 = pixelDiff(shot2, shot4, { region: frame, outside: holes() }).differing;
  // Esc: in again, typed, thrown away.
  await humanDoubleClick(s.page, x, y);
  for (let waited = 0; waited < 2500; waited += 50) {
    if (await s.inner.evaluate(() => Boolean(document.activeElement?.isContentEditable)).catch(() => false)) break;
    await sleep(50);
  }
  await s.page.keyboard.type("多");
  await s.page.keyboard.press("Escape");
  await sleep(400);
  const shot5 = await takeShot(s);
  const s5 = compareWords(s4snap, await snapshotWords(s.inner, { origin: s })).max;
  const px5 = pixelDiff(shot4, shot5, { region: frame, outside: holes() }).differing;
  const scrolled = JSON.stringify(await scroll()) !== JSON.stringify(scroll0);
  if (keep || px1 || px1late || px4 || px5) {
    await save(shot0, "s0");
    await save(shot1late, "s1");
    await save(shot4, "s4");
    if (px5) await save(shot5, "s5");
  }
  return { case: each.id, selector, s1, s1late, s4, s5, px1, px1late, px4, px5, lcd: [lcd0.chroma, lcd1.chroma], saved, said, scrolled };
}

// The hard measure at `scale`, light and dark: every case of the sample meant to be edited (4.2 of the plan; 7.2 #1).
async function shiftAt(t, helpers, scale) {
  const root = path.join(t.root, `shift-${String(scale).replace(".", "_")}`);
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "inplace.html"), SAMPLE);
  const site = { root, id: null };
  const doc = await openSite(t, helpers, site, "inplace.html");
  await fs.writeFile(path.join(root, "layers.html"), LAYERS);
  const layersDoc = await openSite(t, helpers, site, "layers.html");
  const keep = process.env.GALLERY_INPLACE_SHOTS || "";
  if (keep) await fs.mkdir(keep, { recursive: true });
  const cases = CASES.filter((each) => each.edit && ![25, 26, 29, 30, 31, 33].includes(each.id));
  const failed = [];
  const rows = [];
  for (const scheme of SCHEMES) {
    await fs.writeFile(path.join(root, "inplace.html"), SAMPLE);
    await sleep(500);
    await withScaledFrame(t, { scale, scheme, site, doc }, async (s) => {
      const notice = { rect: null };
      for (const each of cases) {
        const row = { scale, scheme, ...(await measureCase(t, s, each, "字", { keep: keep && [1, 9, 16, 17, 21].includes(each.id) ? keep : "", notice })) };
        rows.push(row);
        const refusedAs = SHIFT_REFUSED[each.id];
        if (refusedAs) {
          if (!row.refused || !refusedAs.test(row.said)) failed.push({ why: "refused, said why", ...row });
          continue;
        }
        if (row.skipped || row.refused) failed.push({ why: "not edited", ...row });
        else if (row.s1 || row.s1late || row.s4 || row.s5 || row.scrolled) failed.push({ why: "words moved", ...row });
        else if (row.px1 || row.px1late || row.px4 || row.px5) failed.push({ why: "pixels", ...row });
        else if (row.lcd[1] < row.lcd[0] * 0.9) failed.push({ why: "words turned grey", ...row });
        else if (!row.saved) failed.push({ why: "not saved", ...row });
      }
    });
    // The page drawn in layers (layers.html): a header that sticks, a cover drawn as a group, positioned cards, a table whose
    // head sticks, the words after each edited: 0 pixels changed, their colour kept.
    await fs.writeFile(path.join(root, "layers.html"), LAYERS);
    await sleep(500);
    await withScaledFrame(t, { scale, scheme, site, doc: layersDoc, name: "layers.html" }, async (s) => {
      const notice = { rect: null };
      for (const each of LAYERS_CASES) {
        const row = { scale, scheme, ...(await measureCase(t, s, each, "字", { keep: keep && ["L1", "L3", "L4"].includes(each.id) ? keep : "", notice })) };
        rows.push(row);
        if (row.skipped || row.refused) failed.push({ why: "not edited", ...row });
        else if (row.s1 || row.s1late || row.s4 || row.s5 || row.scrolled) failed.push({ why: "words moved", ...row });
        else if (row.px1 || row.px1late || row.px4 || row.px5) failed.push({ why: "pixels", ...row });
        else if (row.lcd[1] < row.lcd[0] * 0.9) failed.push({ why: "words turned grey", ...row });
        else if (!row.saved) failed.push({ why: "not saved", ...row });
      }
    });
  }
  await record(`shift-${scale}`, { rows });
  t.check(failed.length === 0, `${scale}×, light and dark, every case (and the page drawn in layers): S1 (and 300 ms on), S4 against S2, S5 against S0: 0 px of words and of pixels, no scroll, the words' colour kept, saved (已保存); case 16 refused and said why`, JSON.stringify(failed.map(({ why, case: id, scheme, said, px1, px1late, px4, px5, lcd, s1, s4, s5 }) => ({ why, id, scheme, said, px: [px1, px1late, px4, px5], lcd, words: [s1, s4, s5] }))).slice(0, 2400));
}
export async function folderWebInplaceShift(t, helpers) {
  return shiftAt(t, helpers, 1);
}
export async function folderWebInplaceShift125(t, helpers) {
  return shiftAt(t, helpers, 1.25);
}
export async function folderWebInplaceShift150(t, helpers) {
  return shiftAt(t, helpers, 1.5);
}
export async function folderWebInplaceShift200(t, helpers) {
  return shiftAt(t, helpers, 2);
}

export async function folderWebInplaceFrames(t, helpers) {
  const root = path.join(t.root, "frames");
  await fs.mkdir(root, { recursive: true });
  const site = { root, id: null };
  await fs.writeFile(path.join(root, "inplace.html"), SAMPLE);
  const doc = await openSite(t, helpers, site, "inplace.html");
  const keep = process.env.GALLERY_SHIFT_FRAMES || "";
  const results = [];
  for (const scale of SCALES) {
    for (const scheme of SCHEMES) {
      await fs.writeFile(path.join(root, "inplace.html"), SAMPLE);
      await sleep(400);
      await withScaledFrame(t, { scale, scheme, site, doc }, async (s) => {
        const at = async (selector, index = 2) => {
          const point = await s.inner.evaluate((selector, index) => {
            const element = document.querySelector(selector);
            const top = element.getBoundingClientRect().top;
            if (top < 80 || top > innerHeight - 220) window.scrollTo({ top: Math.max(0, top + scrollY - innerHeight / 3), behavior: "instant" });
            const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode()) && !node.data.trim());
            const range = document.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + 1);
            const rect = range.getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
          }, selector, index);
          const frame = await (await s.inner.frameElement()).boundingBox();
          await s.page.mouse.move(frame.x + point.x, frame.y + point.y);
          await sleep(200);
          return { x: frame.x + point.x, y: frame.y + point.y };
        };
        const editing = () => s.inner.evaluate(() => Boolean(document.activeElement?.isContentEditable)).catch(() => false);
        const tag = `${scale}x-${scheme}`;
        const run = async (name, target, act, until) => {
          const result = await sampleFrames(s, act, { target, until, screencast: Boolean(keep), timeout: 4000 });
          if (keep) await saveFrames(result, path.join(keep, `inplace-${tag}-${name}`), { dpr: s.dpr, title: `${name} (${tag})` });
          return result;
        };
        // In, at a person's pace.
        const one = await at('[data-case="1"] p');
        const enter = await run("enter", '[data-case="1"] p', () => humanDoubleClick(s.page, one.x, one.y), editing);
        t.check(enter.settled && enter.maxShift === 0, `${tag} double-clicked in: no frame moves a word`, JSON.stringify({ max: enter.maxShift, settled: enter.settled }));
        t.check(!enter.host.some((sample) => sample.t >= enter.start && (sample.things?.noteCard || sample.things?.toast)), `${tag} no frame shows a card or a notice`);
        // Saved.
        await s.page.keyboard.type("字");
        await sleep(300);
        const saved = await run("save", '[data-case="1"] p', () => s.page.keyboard.press("Enter"), async () => !(await editing()));
        t.check(saved.settled && saved.maxShift === 0, `${tag} Enter saved: no frame moves a word`, JSON.stringify({ max: saved.maxShift, between: saved.between }));
        await sleep(1000);
        // Esc.
        const two = await at('[data-case="2"] p');
        await humanDoubleClick(s.page, two.x, two.y);
        for (let waited = 0; waited < 2000 && !(await editing()); waited += 50) await sleep(50);
        // Nothing typed (a word typed and thrown away moves the words after it back, as it should: the shift meter's S5 has that
        // against S0, frame by frame here only what Esc itself draws).
        const esc = await run("esc", '[data-case="2"] p', () => s.page.keyboard.press("Escape"), async () => !(await editing()));
        t.check(esc.settled && esc.maxShift === 0, `${tag} Esc: no frame moves a word`, JSON.stringify({ max: esc.maxShift }));
        // Refused (the page's own words: a script wrote them), at a person's pace.
        const dynamic = await at("#dynamic-count", 1);
        const refused = await run("refused", "#dynamic-count", () => humanDoubleClick(s.page, dynamic.x, dynamic.y), null);
        t.check(refused.maxShift === 0, `${tag} refused: no frame moves a word`, JSON.stringify({ max: refused.maxShift }));
        t.check(!refused.frame.some((sample) => sample.t >= refused.start && (sample.edit?.focused || sample.edit?.contenteditable === "true")), `${tag} refused: no frame edits`);
        await s.inner.evaluate(() => getSelection().removeAllRanges()).catch(() => {});
        results.push({ scale, scheme, enter: enter.maxShift, save: saved.maxShift, esc: esc.maxShift, refused: refused.maxShift });
      });
    }
  }
  await record("frames", { results, kept: keep || null });
}

// ---------- why not, said (7.2 #9) ----------
export async function folderWebInplaceRefusals(t, helpers) {
  const { waitFor } = helpers;
  const { frames, file } = await openPage(t, helpers, { also: { "big.html": bigPage() } });
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(800);
  const writes = countWrites(t);
  // A refused double-click: no edit, nothing selected, no pill (83 of the user's 2026-12-18: none of the browser's word selection), a line why.
  const refusedAt = async (selector, index, why, label, frameset = frames) => {
    const at = await pointAt(frameset, selector, { index });
    await humanDoubleClick(t.page, at.px, at.py);
    await t.sleep(900);
    const selection = await caretNow(frameset);
    t.check(!(await editingNow(frameset)), `${label}: not edited`);
    t.check(selection.type !== "Range", `${label}: no word selected`, JSON.stringify(selection));
    t.check(!(await addShown(frameset.host)), `${label}: no pill`);
    t.check(await waitFor(t, async () => why.test((await toastNow(frameset))?.text ?? ""), 2000), `${label}: said why`, JSON.stringify(await toastNow(frameset)));
    await frameset.inner.evaluate(() => getSelection().removeAllRanges());
    await t.press("Escape");
    await t.sleep(300);
  };
  await refusedAt("#dynamic-count", 2, /脚本|文件里没有|浏览器/, "a script's words (dynamic)");
  await refusedAt('[data-case="9"] tbody td', 0, /一样/, "words of several places alike (ambiguous)");
  await refusedAt('[data-case="16"] p.ellipsis', 3, /收起来/, "a line an ellipsis cuts (clipped)");
  // Character references: words typed away from them written, &nbsp; and &copy; kept as the file writes them.
  const before = await readFile(file);
  const entity = await pointAt(frames, '[data-case="21"] p', { index: 1 });
  await humanDoubleClick(t.page, entity.px, entity.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "&nbsp; and &copy;: edited");
  await t.page.keyboard.type("改");
  await t.press("Enter");
  t.check(await waitFor(t, async () => /已保存/.test((await toastNow(frames))?.text ?? ""), 4000), "typed away from them: 已保存", JSON.stringify(await toastNow(frames)));
  const typed = await readFile(file);
  const line = typed.match(/<p>[^<]*&copy; 2026 社区图书馆。<\/p>/)?.[0] ?? "";
  t.check(line.includes("改") && (line.match(/&nbsp;/g) ?? []).length === 2 && line.replace("改", "") === "<p>开放时间：周一至周五&nbsp;9:00–21:00，周末&nbsp;10:00–18:00。&copy; 2026 社区图书馆。</p>", "written, the references as they were", line);
  // One taken out (the U+00A0 after 周五 deleted): not written, why said, the reader's words offered.
  await t.sleep(600);
  const nbsp = await frames.inner.evaluate(() => {
    const text = document.querySelector('[data-case="21"] p').firstChild;
    const at = text.data.indexOf(" ");
    const range = document.createRange();
    range.setStart(text, at - 1);
    range.setEnd(text, at);
    const box = range.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  const frameAt = await (await frames.inner.frameElement()).boundingBox();
  await humanDoubleClick(t.page, frameAt.x + nbsp.x, frameAt.y + nbsp.y);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "edited again");
  await frames.inner.evaluate(() => {
    const text = document.querySelector('[data-case="21"] p').firstChild;
    getSelection().collapse(text, text.data.indexOf(" "));
  });
  await t.press("Delete");
  await t.press("Enter");
  t.check(await waitFor(t, async () => { const toast = await toastNow(frames); return /字符引用/.test(toast?.text ?? "") && toast.buttons.includes("复制我改的字"); }, 4000), "a reference taken out: not written, said, 复制我改的字", JSON.stringify(await toastNow(frames)));
  t.check((await readFile(file)) === typed, "the file untouched");
  // user-select: none above it: edited all the same.
  const noselect = await pointAt(frames, '[data-case="20"] .noselect p', { index: 3 });
  await humanDoubleClick(t.page, noselect.px, noselect.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "user-select: none above it: edited");
  await t.page.keyboard.type("可");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await readFile(file)).includes("可"), 4000), "and written");
  writes.stop();
  t.check(writes.seen.length === 3, "a write for each save asked, none for a refusal, none asked twice", String(writes.seen.length));
  t.check(!before.includes("开改"), "(the sample as it was)");
  // A page past 2 MB: no edit, said.
  const site = { root: path.dirname(file), id: null };
  const bigDoc = await openSite(t, helpers, site, "big.html");
  const big = await webFrames(t, waitFor, site, bigDoc, { ready: true, timeout: 30000 });
  if (big) {
    await t.sleep(800);
    const at = await pointAt(big, "main p", { nth: 3, index: 4 });
    await humanDoubleClick(t.page, at.px, at.py);
    await t.sleep(900);
    t.check(!(await editingNow(big)), "past 2 MB: not edited");
    t.check(await waitFor(t, async () => /2 MB/.test((await toastNow(big))?.text ?? ""), 2000), "past 2 MB: said", JSON.stringify(await toastNow(big)));
  } else t.check(false, "the page past 2 MB opened");
  expectedErrors(t, "folderWebInplaceRefusals");
}

// ---------- notes and words edited (7.2 #13) ----------
// A note on characters `from`..`to` of the first text of #`id` (hi-pick 80: 批注 on, the words dragged over, the card that opens
// on them, `words` typed, Esc; 批注 off again).
async function noteOnIn(t, waitFor, frames, id, from, to, words) {
  if (!(await noting(t, waitFor, true))) return false;
  await dragWords(t, frames, { id, from, to });
  if (!(await waitFor(t, () => cardTyping(frames.host), 3000))) return false;
  await t.page.keyboard.type(words);
  await t.press("Escape");
  await noting(t, waitFor, false);
  await frames.inner.evaluate(() => getSelection().removeAllRanges());
  return waitFor(t, async () => (await notesOnDisk(t, frames.doc)).some((item) => item.text === words), 5000);
}
// Where characters `from`..`to` of #`id`'s first text are in the frame (its view).
const wordsBox = (frames, id, find, length) => frames.inner.evaluate(({ id, find, length }) => {
  const text = document.getElementById(id).firstChild;
  const at = text.data.indexOf(find);
  if (at < 0) return null;
  const range = document.createRange();
  range.setStart(text, at);
  range.setEnd(text, at + length);
  const box = range.getBoundingClientRect();
  return { x: box.left, y: box.top, w: box.width, h: box.height };
}, { id, find, length });
export async function folderWebInplaceNotes(t, helpers) {
  const { waitFor } = helpers;
  const opened = await openPage(t, helpers);
  const frames = opened.frames;
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  frames.doc = opened.doc;
  await t.sleep(800);
  await frames.inner.evaluate(() => {
    const top = document.querySelector("#noted").getBoundingClientRect().top;
    window.scrollTo({ top: top + scrollY - innerHeight / 3, behavior: "instant" });
  });
  await t.sleep(300);
  // A note on 批注用.
  const from = await frames.inner.evaluate(() => document.querySelector("#noted").firstChild.data.indexOf("批注用"));
  t.check(await noteOnIn(t, waitFor, frames, "noted", from, from + 3, "这里写清楚"), "a note on #noted");
  t.check(await waitFor(t, async () => (await marksOf(frames.host)).length >= 1, 3000), "its mark drawn");
  const frameAt = await frameBox(frames.host);
  const onWords = async () => {
    const box = await wordsBox(frames, "noted", "批注用", 3);
    const marks = await marksOf(frames.host);
    return Boolean(box) && marks.some((mark) => Math.abs(mark.x - (frameAt.x + box.x)) <= 2 && Math.abs(mark.y - (frameAt.y + box.y)) <= 3);
  };
  t.check(await onWords(), "the mark over 批注用");
  // Edited before the words noted: the mark there all along and going with them, over them where they are after the save.
  const start = await pointAt(frames, "#noted", { index: 0, scroll: false });
  await humanDoubleClick(t.page, start.px, start.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "#noted double-clicked: edited");
  await frames.inner.evaluate(() => getSelection().collapse(document.querySelector("#noted").firstChild, 0));
  const during = [];
  for (const key of ["前", "面", "加"]) {
    await t.page.keyboard.type(key);
    await t.sleep(300);
    during.push(await onWords());
  }
  t.check(during.every(Boolean), "while typed before them: the mark there, over its words as they go", JSON.stringify(during));
  await t.press("Enter");
  t.check(await waitFor(t, async () => /已保存/.test((await toastNow(frames))?.text ?? ""), 4000), "saved");
  await t.sleep(600);
  t.check(await onWords(), "after the save: the mark over its words where they are");
  // The noted words double-clicked: edited, no note card open with the caret.
  const inWindow = await (await frames.inner.frameElement()).boundingBox();
  const noted = await wordsBox(frames, "noted", "批注用", 3);
  await humanDoubleClick(t.page, inWindow.x + noted.x + noted.w / 2, inWindow.y + noted.y + noted.h / 2);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "the noted words double-clicked: edited");
  // The card the first press opened goes as the caret comes (D31: the host told by the edit's word, a task after the frame's
  // caret), never opened again by the second press.
  t.check(await waitFor(t, async () => !(await frames.host.evaluate(() => Boolean(document.querySelector(".web-note-float .ge-note-card")))), 1000), "no note card open while they are edited");
  await t.sleep(400);
  t.check(!(await frames.host.evaluate(() => Boolean(document.querySelector(".web-note-float .ge-note-card")))), "no note card open while they are edited: still none 400 ms on");
  // Their words all deleted: the mark gone; Esc: back.
  await frames.inner.evaluate(() => {
    const text = document.querySelector("#noted").firstChild;
    const at = text.data.indexOf("批注用");
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, at + 3);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.press("Backspace");
  t.check(await waitFor(t, async () => (await marksOf(frames.host)).length === 0, 3000), "the noted words deleted: no mark", JSON.stringify(await marksOf(frames.host)));
  await t.press("Escape");
  t.check(await waitFor(t, onWords, 3000), "Esc: the words and their mark back");
  // A resolved note's (已完成) faint words double-clicked: edited, its card not open.
  t.check(await noteOnIn(t, waitFor, frames, "noted-done", 2, 5, "已经处理"), "a note on #noted-done");
  t.check(await waitFor(t, async () => (await marksOf(frames.host)).length >= 2, 3000), "its mark drawn");
  const done = await wordsBox(frames, "noted-done", (await frames.inner.evaluate(() => document.querySelector("#noted-done").firstChild.data.slice(2, 5))), 3);
  await t.page.mouse.click(inWindow.x + done.x + done.w / 2, inWindow.y + done.y + done.h / 2);
  t.check(await waitFor(t, () => frames.host.evaluate(() => Boolean(document.querySelector(".web-note-float .ge-note-card .ge-note-tick"))), 3000), "its card, 标为已完成");
  const tick = await frames.host.$(".web-note-float .ge-note-card .ge-note-tick");
  if (tick) await tick.click();
  t.check(await waitFor(t, async () => (await notesOnDisk(t, frames.doc)).some((item) => item.text === "已经处理" && item.status === "resolved"), 4000), "resolved");
  await t.press("Escape");
  await t.sleep(600);
  await humanDoubleClick(t.page, inWindow.x + done.x + done.w / 2, inWindow.y + done.y + done.h / 2);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "a resolved note's words double-clicked: edited");
  // The card the first press opened goes as the caret comes (D31: the host told by the edit's word, a task after the frame's
  // caret), never opened again by the second press.
  t.check(await waitFor(t, async () => !(await frames.host.evaluate(() => Boolean(document.querySelector(".web-note-float .ge-note-card")))), 1000), "its card not open with the caret");
  await t.sleep(400);
  t.check(!(await frames.host.evaluate(() => Boolean(document.querySelector(".web-note-float .ge-note-card")))), "its card not open with the caret: still none 400 ms on");
  await t.page.keyboard.type("完");
  // The workbench's list pressed with the mouse while words are edited (Gallery's own interface): saved first, then shown.
  await t.page.click(".annot-btn");
  t.check(await waitFor(t, async () => (await noteListNow(t))?.some((row) => row.includes("这里写清楚")), 4000), "the list open");
  const row = await t.page.evaluateHandle(() => [...document.querySelectorAll(".annot-list .menu-item")].find((node) => node.textContent.includes("这里写清楚")) ?? null);
  if (row.asElement()) await row.asElement().click();
  t.check(await waitFor(t, async () => (await readFile(opened.file)).includes("完"), 5000), "a note of the list pressed while edited: the words saved first");
  t.check(await waitFor(t, async () => !(await editingNow(frames)), 3000), "and no longer edited");
  expectedErrors(t, "folderWebInplaceNotes");
}

// ---------- written outside while edited (D16), the paragraph asked again at once (7.2 #7) ----------
const PLAIN = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>plain</title></head>
<body>
<p id="t">Alpha beta gamma delta epsilon unique words here.</p>
<p id="u">Under the second paragraph some other words stand.</p>
<p id="v">Very much a third paragraph with words of its own.</p>
<p id="w">Words of a fourth paragraph that someone else may change.</p>
<script>document.body.dataset.ready = "1";</script>
</body></html>
`;
// The page's frames once it is shown again (another frame than `old`'s), or null.
async function refetch(t, waitFor, site, doc, old, timeout = 12000) {
  let now = null;
  await waitFor(t, async () => {
    now = await webFrames(t, waitFor, site, doc, { ready: true, timeout: 800 }).catch(() => null);
    return Boolean(now && now.inner !== old.inner);
  }, timeout);
  return now && now.inner !== old.inner ? now : null;
}
export async function folderWebInplaceRecheck(t, helpers) {
  const { waitFor } = helpers;
  const opened = await openPage(t, helpers, { name: "plain.html", text: PLAIN, folder: "recheck" });
  const { file, site, doc } = opened;
  let frames = opened.frames;
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(800);
  // Nothing typed, the same paragraph written outside: the edit ends, a line why, the page shows the new words.
  let at = await pointAt(frames, "#t", { index: 3 });
  await humanDoubleClick(t.page, at.px, at.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "#t double-clicked");
  await fs.writeFile(file, (await readFile(file)).replace("epsilon unique words here.", "epsilon unique words, changed outside."));
  const said = await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".toast.show")].some((node) => /页面已经换成新的/.test(node.textContent))), 6000);
  t.check(said, "nothing typed, the same paragraph: a line why");
  const shown = await refetch(t, waitFor, site, doc, frames);
  t.check(Boolean(shown) && (await shown.inner.evaluate(() => document.querySelector("#t").textContent)).includes("changed outside"), "the page shows the new words");
  frames = shown ?? frames;
  await t.sleep(800);
  // Nothing typed, another paragraph written outside: the edit goes on; typed, saved, both words in the file.
  at = await pointAt(frames, "#u", { index: 3 });
  await humanDoubleClick(t.page, at.px, at.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "#u double-clicked");
  await fs.writeFile(file, (await readFile(file)).replace("someone else may change.", "someone else changed."));
  await t.sleep(1500);
  t.check(await editingNow(frames), "another paragraph written outside: still edited");
  await t.page.keyboard.type("XY");
  await t.press("Enter");
  t.check(await waitFor(t, async () => { const now = await readFile(file); return now.includes("UndXYer the second") && now.includes("someone else changed."); }, 8000), "saved: both in the file", (await readFile(file)).match(/<p id="u">[^<]*/)?.[0]);
  frames = (await refetch(t, waitFor, site, doc, frames, 6000)) ?? frames;
  await t.sleep(1200);
  // Words deleted from its end, the outside changing its end (the review's R4): never written over, the reader's words offered.
  at = await pointAt(frames, "#v", { index: 3 });
  await humanDoubleClick(t.page, at.px, at.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "#v double-clicked");
  await frames.inner.evaluate(() => {
    const text = document.querySelector("#v").firstChild;
    const at = text.data.indexOf(" with words");
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, text.data.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.press("Backspace");
  const theirs = (await readFile(file)).replace("with words of its own.", "with words there, changed by the Agent.");
  await fs.writeFile(file, theirs);
  t.check(await waitFor(t, async () => { const toast = await toastNow(frames); return Boolean(toast?.buttons.includes("复制我改的字") && toast.buttons.includes("载入新版本")); }, 6000), "the same paragraph: 复制我改的字, 载入新版本", JSON.stringify(await toastNow(frames)));
  await t.sleep(500);
  t.check((await readFile(file)) === theirs, "the file the outside's words, not written over");
  expectedErrors(t, "folderWebInplaceRecheck");
}

// ---------- the page asked to go, the window closed (7.2 #10, 3.10 of the plan) ----------
// The session's `ready` heard in the workbench's window, and a stand-in for the desktop app's bridge (window.__closeReport), as
// save-receipt.mjs has them.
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
// prepare-close asked of the page in `frame` as the workbench asks it: its reply.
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
export async function folderWebInplaceReceipts(t, helpers) {
  const { waitFor } = helpers;
  await listenAsShell(t.page);
  const opened = await openPage(t, helpers, { name: "plain.html", text: PLAIN, folder: "receipts" });
  const { file } = opened;
  let frames = opened.frames;
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(800);
  const said = (receipt) => JSON.stringify(receipt).slice(0, 400);
  const edit = async (selector, words) => {
    const at = await pointAt(frames, selector, { index: 3 });
    await humanDoubleClick(t.page, at.px, at.py);
    const ok = await waitFor(t, () => editingNow(frames), 3000);
    if (ok) await t.page.keyboard.type(words);
    return ok;
  };
  // Edited, asked to go as a view's switch asks (hold): written first, `written`.
  t.check(await edit("#t", "HOLD"), "#t edited");
  let receipt = await askToGo(frames.host, { hold: true });
  t.check(receipt.outcome === "written" && (await readFile(file)).includes("AlpHOLDha"), "hold while edited: written first", said(receipt));
  // Refused by the server (a write it will not make): not in the file; asked to go, `unstored` with the words; with hold, none.
  await t.sleep(600);
  await intercepting(t, { action: "write", status: 200, body: { ok: true, wrote: false, conflicts: [{ key: 0, status: "conflict", reason: "structure" }] } }, async () => {
    t.check(await edit("#u", "REFUSED"), "#u edited");
    await t.press("Enter");
    t.check(await waitFor(t, async () => (await toastNow(frames))?.buttons.includes("复制我改的字"), 4000), "refused: 复制我改的字");
  });
  receipt = await askToGo(frames.host);
  t.check(receipt.outcome === "unstored" && typeof receipt.text === "string" && receipt.text.includes("REFUSED"), "refused, then asked to go: unstored, the words given back", said(receipt));
  receipt = await askToGo(frames.host, { hold: true });
  t.check(receipt.outcome === "unstored" && !receipt.text, "with hold: unstored, nothing given back", said(receipt));
  t.check(!(await readFile(file)).includes("REFUSED"), "(not in the file)");
  // The page's own change of the words being edited: the edit over, the words offered and given back.
  await t.press("Escape");
  await t.sleep(400);
  t.check(await edit("#v", "PAGE"), "#v edited");
  await frames.inner.evaluate(() => { document.querySelector("#v").textContent = "The page rewrote this paragraph."; });
  t.check(await waitFor(t, async () => (await toastNow(frames))?.buttons.includes("复制我改的字"), 3000), "the page changed them: 复制我改的字");
  receipt = await askToGo(frames.host);
  t.check(receipt.outcome === "unstored" && (receipt.text ?? "").includes("PAGE"), "then asked to go: unstored, the words given back", said(receipt));
  // The page written anew (document.open()) while edited: the same, at once (no wait for an answer that cannot come).
  await t.press("Escape");
  await t.sleep(400);
  t.check(await edit("#w", "OPEN"), "#w edited");
  await frames.inner.evaluate(() => { document.open(); document.write("<p>new</p>"); document.close(); });
  t.check(await waitFor(t, async () => (await toastNow(frames))?.buttons.includes("复制我改的字"), 3000), "document.open(): 复制我改的字", JSON.stringify(await toastNow(frames)));
  const asked = Date.now();
  receipt = await askToGo(frames.host);
  t.check(receipt.outcome === "unstored" && (receipt.text ?? "").includes("OPEN") && Date.now() - asked < 2000, "then asked to go: unstored at once, the words given back", said(receipt));
  // The desktop app's close while words are edited: saved first.
  const page = await openPage(t, helpers, { name: "close.html", text: PLAIN, folder: "close" });
  frames = page.frames;
  if (!frames) return void t.check(false, "the second page opened");
  await t.sleep(800);
  t.check(await edit("#t", "CLOSE"), "#t edited");
  const verdict = await t.page.evaluate(() => window.__closeReport({ within: 5000 }));
  t.check(verdict.saved === true && verdict.outcome === "written", "the window closed while edited: saved, written", said(verdict));
  t.check((await readFile(page.file)).includes("AlpCLOSEha"), "the words in the file");
  expectedErrors(t, "folderWebInplaceReceipts");
}

// ---------- a page's tricks (6.2 and 6.4 of the plan; the core review of 2026-12-17) ----------
// Setters a page puts on Object.prototype and on MessagePort.prototype's onmessage before Gallery's part hears anything: whatever
// the frame would assign through them is caught (window.caught). The frame keeps them all: none of its objects, never its port.
const TRAP = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>trap</title>
<script>
window.caught = { port: 0, names: [] };
const onmessage = Object.getOwnPropertyDescriptor(MessagePort.prototype, "onmessage");
Object.defineProperty(MessagePort.prototype, "onmessage", { configurable: true, get() { return onmessage.get.call(this); }, set(fn) { window.caught.port += 1; onmessage.set.call(this, fn); } });
for (const name of ["page", "pins", "measure", "boxes", "want", "timer", "answered", "mode", "texts", "tops", "parent", "hadEditable", "added", "manual", "isolate", "clipped", "gallery"]) {
  Object.defineProperty(Object.prototype, name, { configurable: true, get() { return undefined; }, set(value) {
    window.caught.names.push(name);
    Object.defineProperty(this, name, { value, writable: true, enumerable: true, configurable: true });
  } });
}
</script></head>
<body>
<p id="a">Alpha paragraph that the reader reads and may edit here.</p>
<p id="b">Beta paragraph nobody touched at all on this page.</p>
<p id="lk">Read <a href="https://x.example/docs">docs</a>, <a href="https://y.example/faq">FAQ</a> today, both links kept.</p>
<p id="m"><b id="k">0</b> plain words of this paragraph here, enough of them.</p>
<p id="clock">00:00:00.0</p>
<script>
document.getElementById("k").textContent = "Count 42";
let ticks = 0;
setInterval(() => { ticks += 1; document.getElementById("clock").textContent = "00:00:" + String(ticks / 10); }, 100);
document.body.dataset.ready = "1";
</script>
</body></html>
`;
// Where character `index` of the `nth` text of `selector` is, in the window.
async function textAt(frames, selector, nth, index) {
  const at = await frames.inner.evaluate(({ selector, nth, index }) => {
    const texts = [...document.querySelector(selector).childNodes].filter((node) => node.nodeType === 3);
    const text = nth < 0 ? texts.at(nth) : texts[nth];
    const range = document.createRange();
    range.setStart(text, index);
    range.setEnd(text, index + 1);
    const box = range.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, { selector, nth, index });
  const frame = await (await frames.inner.frameElement()).boundingBox();
  return { px: frame.x + at.x, py: frame.y + at.y };
}
export async function folderWebInplaceTricks(t, helpers) {
  const { waitFor } = helpers;
  const { frames, file } = await openPage(t, helpers, { name: "trap.html", text: TRAP, folder: "tricks" });
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(1500);
  const original = await readFile(file);
  const writes = countWrites(t);
  // Nothing done: nothing caught, nothing written.
  await t.sleep(1000);
  let caught = await frames.inner.evaluate(() => JSON.parse(JSON.stringify(window.caught)));
  t.check(caught.port === 0, "the frame's port never through the page's onmessage setter", JSON.stringify(caught));
  t.check(writes.seen.length === 0 && (await readFile(file)) === original, "no write with no reader");
  // A single click: nothing.
  const a = await pointAt(frames, "#a", { index: 3 });
  await t.page.mouse.click(a.px, a.py);
  await t.sleep(1200);
  t.check(!(await editingNow(frames)) && (await readFile(file)) === original, "a single click: no edit, the file as it was");
  // The reader's double-click on A, typed, saved: A written, B a byte the same; none of the frame's objects through a setter.
  await humanDoubleClick(t.page, a.px, a.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "A double-clicked: edited");
  await t.page.keyboard.type("ZZ");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await readFile(file)).includes('<p id="a">AlpZZha'), 5000), "A written", (await readFile(file)).match(/<p id="a">[^<]*/)?.[0]);
  t.check((await readFile(file)).includes('<p id="b">Beta paragraph nobody touched at all on this page.</p>'), "B a byte the same");
  caught = await frames.inner.evaluate(() => JSON.parse(JSON.stringify(window.caught)));
  t.check(caught.port === 0 && caught.names.length === 0, "nothing of the frame's through the page's setters", JSON.stringify(caught));
  // A hello the page forges while nothing is edited: the reader's double-click still edits.
  await frames.inner.evaluate(() => parent.postMessage({ gallery: "web-frame", type: "hello", path: location.pathname }, "*"));
  await t.sleep(800);
  const b = await pointAt(frames, "#b", { index: 3 });
  await humanDoubleClick(t.page, b.px, b.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "a forged hello, then a double-click: edited");
  await t.press("Escape");
  await t.sleep(400);
  // Two links side by side, the first's words deleted: it dropped, the second keeps its address; the page as the file.
  const today = await textAt(frames, "#lk", -1, 3);
  await humanDoubleClick(t.page, today.px, today.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "#lk double-clicked");
  await frames.inner.evaluate(() => {
    const text = document.querySelector("#lk a").firstChild;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, text.data.length);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await t.press("Backspace");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await readFile(file)).includes('<p id="lk">Read , <a href="https://y.example/faq">FAQ</a> today'), 5000), "the first link dropped, FAQ under its own address", (await readFile(file)).match(/<p id="lk">.*?<\/p>/)?.[0]);
  t.check(await waitFor(t, () => frames.inner.evaluate(() => document.querySelector("#lk").innerHTML.startsWith('Read , <a href="https://y.example/faq">FAQ</a> today')), 2000), "the page the same, in its order", await frames.inner.evaluate(() => document.querySelector("#lk").innerHTML));
  // Words typed at the start of a text after an element (only that text may change: the page changed the bold's words): written.
  const plain = await textAt(frames, "#m", -1, 3);
  await humanDoubleClick(t.page, plain.px, plain.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "#m double-clicked");
  await t.press("Home");
  await t.page.keyboard.type("XY");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await readFile(file)).includes('<b id="k">0</b>XY plain'), 5000), "typed at the text's start: written", (await readFile(file)).match(/<p id="m">.*?<\/p>/)?.[0]);
  // A clock ticking elsewhere on the page: a double-click at a person's pace edits, every time.
  let edits = 0;
  for (let round = 0; round < 4; round++) {
    const at = await pointAt(frames, "#b", { index: 5 + round * 4 });
    await humanDoubleClick(t.page, at.px, at.py, { gap: 180 });
    if (await waitFor(t, () => editingNow(frames), 2000)) edits += 1;
    await t.press("Escape");
    await t.sleep(400);
  }
  t.check(edits === 4, "a clock ticking elsewhere: every double-click edits", String(edits));
  // Ctrl+Z, nothing typed, within 8 s: in another paragraph nothing; in the one just saved, that save undone (D18).
  const saved = await readFile(file);
  await humanDoubleClick(t.page, b.px, b.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "B double-clicked");
  await t.page.keyboard.type("QQ");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await readFile(file)).includes("BetQQa"), 5000), "B written");
  await t.sleep(500);
  await humanDoubleClick(t.page, a.px, a.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "A double-clicked");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Control");
  await t.sleep(1200);
  t.check((await readFile(file)).includes("BetQQa"), "Ctrl+Z in another paragraph: nothing undone");
  await t.press("Escape");
  await t.sleep(300);
  await humanDoubleClick(t.page, b.px, b.py);
  t.check(await waitFor(t, () => editingNow(frames), 3000), "B double-clicked again");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("z");
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await readFile(file)) === saved, 5000), "Ctrl+Z in it, nothing typed, within 8 s: that save undone");
  writes.stop();
  expectedErrors(t, "folderWebInplaceTricks");
}

// ---------- the page's <title> and the top bar's tools (hi-title) ----------

// A page of our own with `title` (its <title> as the file writes it, or none) and two paragraphs.
const titled = (title) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">${title}<style>body { margin: 24px; font: 16px/1.6 "Segoe UI", "Microsoft YaHei", sans-serif; }</style></head>
<body><h1>季度计划</h1><p id="one">第一段的字，双击可以在这里改。</p><p id="two">第二段的字。</p>
<script>document.body.dataset.ready = "1";</script></body></html>
`;
// The breadcrumb's words now (the box's while 修改网页标题 edits them), each character's box in the window.
const crumbGlyphs = (page) => page.evaluate(() => {
  const words = document.querySelector(".topbar .crumb-rename .row-rename") ?? document.querySelector(".topbar .crumb[data-current] .t");
  const node = words?.firstChild;
  if (!node || node.nodeType !== 3) return null;
  const range = document.createRange();
  const boxes = [];
  for (let at = 0; at < node.data.length; at++) {
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    const box = range.getBoundingClientRect();
    boxes.push([box.left, box.top, box.right, box.bottom]);
  }
  return { text: node.data, renaming: Boolean(words.closest(".crumb-rename")), boxes };
});
// The box: over the breadcrumb, or floating over the tab strip where there are tabs (hi-title's check).
const crumbNow = (page) => page.evaluate(() => {
  const field = document.querySelector(".topbar .crumb-rename .row-rename, .topbar .tab-title-float .row-rename");
  const selection = getSelection();
  const inField = field && selection.rangeCount && field.contains(selection.anchorNode) ? (() => { const range = document.createRange(); range.selectNodeContents(field); range.setEnd(selection.anchorNode, selection.anchorOffset); const start = range.toString().length; range.setEnd(selection.focusNode, selection.focusOffset); return [start, range.toString().length]; })() : null;
  return { crumb: document.querySelector(".topbar .crumb[data-current] .t")?.textContent ?? null, box: field?.textContent ?? null, focused: document.activeElement?.classList.contains("row-rename") ?? false, tab: document.title, caret: inField };
});
// The tab strip: each tab's place, width and words; the floating box's and the active tab's name's boxes (hi-title's check).
const tabStrip = (page) => page.evaluate(() => {
  const rect = (node) => { if (!node) return null; const box = node.getBoundingClientRect(); return [box.left, box.top, box.width, box.height]; };
  return {
    tabs: [...document.querySelectorAll(".topbar .doc-tab")].map((tab) => ({ rect: rect(tab), text: tab.textContent.trim(), active: tab.classList.contains("active") })),
    name: rect(document.querySelector(".topbar .doc-tab.active .doc-tab-name")),
    float: rect(document.querySelector(".topbar .tab-title-float")),
    field: rect(document.querySelector(".topbar .tab-title-float .row-rename")),
    tools: rect(document.querySelector(".topbar .tb-right")),
  };
});
const workbenchToast = (t) => t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");
// 「···」 › 修改网页标题 in `page` (a workbench's), the box over the breadcrumb once it is there; false where the item is not.
async function startRetitle(t, waitFor, page) {
  const has = await waitFor(t, async () => {
    if (await page.evaluate(() => Boolean(document.querySelector("[role=menu]")))) {
      await page.keyboard.press("Escape");
      await sleep(150);
    }
    await page.evaluate(() => document.querySelector('.topbar .icon-btn[aria-label="操作"]').click());
    await waitFor(t, () => page.evaluate(() => document.querySelectorAll("[role=menu] [role=menuitem]").length > 0), 2000);
    return page.evaluate(() => [...document.querySelectorAll("[role=menu] [role=menuitem]")].some((node) => node.textContent.trim() === "修改网页标题"));
  }, 5000);
  if (!has) {
    await page.keyboard.press("Escape");
    return false;
  }
  await page.evaluate(() => [...document.querySelectorAll("[role=menu] [role=menuitem]")].find((node) => node.textContent.trim() === "修改网页标题").click());
  return waitFor(t, () => page.evaluate(() => document.activeElement?.matches(".topbar .crumb-rename .row-rename, .topbar .tab-title-float .row-rename") ?? false), 3000);
}
// The caret put at the end of the box's words.
const caretToEnd = (page) => page.evaluate(() => {
  const field = document.querySelector(".topbar .crumb-rename .row-rename, .topbar .tab-title-float .row-rename");
  const words = field?.firstChild;
  if (words) getSelection().collapse(words, words.data.length);
});

// Both ··· menus open from a pane which did not have focus. A title edit writes only that
// pane's file, keeping both frames. Reload replaces only the requested page's own frame.
export async function folderWebTitleSplit(t, helpers) {
  const { waitFor } = helpers;
  const { page } = t;
  const names = ["计划", "进度"];
  const html = (i) => titled(`<title>${names[i]}</title>`);
  const { site, doc, file, frames } = await openPage(t, helpers, { name: "plan.html", folder: "split-title", text: html(0), also: { "status.html": html(1) } });
  t.check(Boolean(frames), "opened the first web page");
  if (!frames) return;
  const right = docRow(site, "status.html");
  const second = await page.$eval(right, (node) => node.dataset.id.split("/")[1]);
  await page.keyboard.down("Alt");
  try { await page.click(right + " .row-title"); } finally { await page.keyboard.up("Alt"); }
  const files = [file, path.join(site.root, "status.html")];
  const docs = [doc, second];
  const shown = [frames, await webFrames(t, waitFor, site, second)];
  t.check(Boolean(shown[1]), "opened the second web page beside it");
  if (!shown[1]) return;
  const pane = (i) => `.report-pane[data-pane="${i ? "b" : "a"}"]`;
  // Each pane's bar is the strip of its own tabs (0.5.2: one tab too, with its ×; no crumbs), its one tab its file's name, never the
  // other pane's; the <title> is the window's while its pane has the focus (the words of a web page's tab are its file's name, as with
  // tabs in one pane: folderWebTitle).
  const bars = () => page.evaluate(() => ({
    tabs: ["a", "b"].map((id) => [...document.querySelectorAll(`.report-pane[data-pane="${id}"] > header.topbar .doc-tab`)]
      .map((tab) => `${tab.classList.contains("active") ? "*" : ""}${tab.querySelector(".doc-tab-name")?.textContent ?? ""}`)),
    crumbs: document.querySelectorAll(".report-pane .topbar .crumb[data-current]").length,
    focused: document.querySelector(".report-pane.focused")?.dataset.pane ?? null,
    title: document.title,
  }));
  const titlesMatch = async () => {
    const now = await bars();
    const focus = ["a", "b"].indexOf(now.focused);
    return JSON.stringify(now.tabs) === JSON.stringify([["*plan.html"], ["*status.html"]]) && now.crumbs === 0 && focus >= 0 && now.title === `${names[focus]} · Gallery`;
  };
  t.check(await waitFor(t, titlesMatch, 6000), "each pane's own tab in its own bar, the focus pane's title the window's", JSON.stringify(await bars()));
  const choose = async (i, label) => {
    const where = i ? "right" : "left";
    t.check(Boolean(await page.$(pane(1 - i) + ".focused")), `before ${label} the other pane has focus`);
    await page.click(pane(i) + ' .topbar button[aria-label="操作"]');
    await page.waitForSelector(".menu .mi-label", { timeout: 4000 });
    const labels = await page.$$eval(".menu .mi-label", (nodes) => nodes.map((node) => node.textContent));
    t.check(labels.includes("修改网页标题") && labels.includes("重新载入网页") && !labels.includes("编辑文字"), `${where} ··· has title and reload`, JSON.stringify(labels));
    const item = await page.evaluateHandle((text) => [...document.querySelectorAll(".menu .mi-label")].find((node) => node.textContent === text), label);
    await item.asElement().click();
    t.check(Boolean(await page.$(pane(i) + ".focused")), `${where} gained focus`);
  };
  for (const i of [0, 1]) {
    await choose(i, "修改网页标题");
    const field = pane(i) + " .topbar .row-rename:focus";
    await page.waitForSelector(field, { timeout: 4000 });
    t.check((await page.$eval(field, (node) => node.textContent)) === names[i] && !(await page.$(pane(1 - i) + " .row-rename")), "only this pane edits its title");
    await caretToEnd(page);
    await page.keyboard.type(" 2027");
    names[i] += " 2027";
    await page.keyboard.press("Enter");
    t.check(await waitFor(t, async () => (await titlesMatch()) && (await readFile(files[i])) === html(i), 8000), "its <title> written (the window's title its words), each bar still its own tab", JSON.stringify(await bars()));
    t.check((await readFile(files[1 - i])) === html(1 - i) && shown.every(({ inner }) => !inner.isDetached()), "the other file intact and both pages still there");
  }
  for (const i of [0, 1]) {
    await choose(i, "重新载入网页");
    t.check(await waitFor(t, () => shown[i].inner.isDetached(), 8000), "only the requested frame went away");
    const next = await webFrames(t, waitFor, site, docs[i]);
    t.check(next && next.inner !== shown[i].inner && (await next.inner.title()) === names[i], "the page has run again with its new title");
    if (!next) return;
    shown[i] = next;
    t.check(!shown[1 - i].inner.isDetached() && await titlesMatch(), "the other frame stayed, both bars still correct", JSON.stringify(await bars()));
  }
}

// folderWebTitle   「···」 › 修改网页标题 (D22): offered where the title query says the <title> edits (not past 2 MB, not where
//                  there is none); the breadcrumb's words in place in a box, 0 px at 1×, 1.25×, 1.5×, 2× (real scaling); Enter
//                  with them as they were writes nothing, Esc nothing; a title of line breaks and runs of spaces shown folded and
//                  written with the file's own words as before, the <title>'s bytes alone changed (&amp; kept), the breadcrumb and
//                  the browser tab's title the new words, the page not shown again and still edited in place after; a change over
//                  &nbsp; or &copy; refused, said why at the bottom, the box kept.
export async function folderWebTitle(t, helpers) {
  const { waitFor } = helpers;
  const RAW = "<title>\n    季度\n    计划 &amp; 预算  </title>";
  const { site, doc, file, frames } = await openPage(t, helpers, { name: "plan.html", text: titled(RAW), folder: "title", also: { "plain.html": titled(""), "refs.html": titled("<title>报告&nbsp;&copy; 2026</title>"), "big.html": bigPage() } });
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await t.sleep(600);
  const before = await readFile(file);
  t.check((await crumbNow(t.page)).crumb === "季度 计划 & 预算", "the breadcrumb: the title folded", JSON.stringify(await crumbNow(t.page)));
  const writes = countWrites(t);
  // Enter with the words as they were: nothing written; Esc: nothing.
  t.check(await startRetitle(t, waitFor, t.page), "「···」 › 修改网页标题: the box over the breadcrumb, in focus");
  const box = await crumbNow(t.page);
  t.check(box.box === "季度 计划 & 预算" && box.crumb === null, "the box holds the breadcrumb's words (folded), in its place", JSON.stringify(box));
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await crumbNow(t.page)).box === null, 3000), "Enter, unchanged: the box gone");
  await t.sleep(300);
  t.check(await startRetitle(t, waitFor, t.page), "again");
  await t.page.keyboard.type("放弃的标题");
  await t.press("Escape");
  t.check(await waitFor(t, async () => (await crumbNow(t.page)).crumb === "季度 计划 & 预算", 3000), "Esc: the breadcrumb as it was");
  await t.sleep(800);
  t.check(writes.seen.length === 0 && (await readFile(file)) === before, "neither wrote", JSON.stringify(writes.seen));
  // A word added at the end: the file's <title> written with its own words as before, its line breaks and spaces kept, &amp; too.
  const shownFrame = frames.inner;
  t.check(await startRetitle(t, waitFor, t.page), "again, to change it");
  await caretToEnd(t.page);
  await t.page.keyboard.type(" 2027");
  // Enter takes the box away at once (hi-title's check: it waited for two round trips, near a second on a real report), the
  // breadcrumb and the browser tab's title the new words two frames on, the write still on its way (held 800 ms here).
  const written = before.replace("计划 &amp; 预算  </title>", "计划 &amp; 预算 2027  </title>");
  const instant = await intercepting(t, { action: "write", delay: 800 }, async () => {
    await t.page.keyboard.press("Enter");
    const now = await t.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve({ box: Boolean(document.querySelector(".topbar .row-rename")), crumb: document.querySelector(".topbar .crumb[data-current] .t")?.textContent ?? null, tab: document.title })))));
    const file0 = await readFile(file);
    await waitFor(t, async () => (await readFile(file)) === written, 5000);
    return { ...now, unwritten: file0 === before };
  });
  t.check(!instant.box && instant.crumb === "季度 计划 & 预算 2027" && instant.tab === "季度 计划 & 预算 2027 · Gallery" && instant.unwritten, "Enter: the box gone and the new words shown two frames on, before the write is answered", JSON.stringify(instant));
  t.check(await waitFor(t, async () => (await readFile(file)) === written, 5000), "the <title>'s bytes alone changed: a word added where it was typed, its line breaks, spaces and &amp; as the file had them", JSON.stringify((await readFile(file)).slice(0, 200)));
  t.check(writes.seen.length === 1 && writes.seen[0].edits?.[0]?.op === "title" && writes.seen[0].edits[0].before === "\n    季度\n    计划 & 预算  ", "one write, of op title, the file's words as before", JSON.stringify(writes.seen.map((one) => one.edits)));
  t.check(await waitFor(t, async () => { const now = await crumbNow(t.page); return now.box === null && now.crumb === "季度 计划 & 预算 2027" && now.tab === "季度 计划 & 预算 2027 · Gallery"; }, 4000), "the breadcrumb and the browser tab's title: the new words", JSON.stringify(await crumbNow(t.page)));
  await t.sleep(1500);
  const still = await webFrames(t, waitFor, site, doc, { timeout: 500 });
  t.check(still?.inner === shownFrame, "the page not shown again for it");
  // Words edited in place after it: written (the page's version is the title's write's), both in the file.
  const at = await pointAt(frames, "#two", { index: 2 });
  t.check(await doubleClick(t, waitFor, frames, at), "a paragraph double-clicked after it: edited");
  await t.page.keyboard.type("改");
  await t.press("Enter");
  t.check(await waitFor(t, async () => { const now = await readFile(file); return now.includes("预算 2027  </title>") && /第二段[^<]*改|第二改段|第改二段/.test(now); }, 5000), "words edited in place after it: written beside the new title", (await readFile(file)).match(/<p id="two">[^<]*<\/p>/)?.[0]);
  // Words typed past the box's width: the box grows to the right, its words never scrolled left, the first where it was; Esc.
  const grownFrom = await crumbGlyphs(t.page);
  t.check(await startRetitle(t, waitFor, t.page), "again, for long words");
  const boxWidth = () => t.page.evaluate(() => document.querySelector(".topbar .crumb-rename")?.getBoundingClientRect().width ?? 0);
  const narrow = await boxWidth();
  await caretToEnd(t.page);
  await t.page.keyboard.type("，第二版修订稿，供馆长和三位分馆主任审阅");
  await t.sleep(200);
  const grown = await crumbGlyphs(t.page);
  const grownState = { narrow, wide: await boxWidth(), scrolled: await t.page.evaluate(() => document.querySelector(".topbar .crumb-rename .row-rename")?.scrollLeft ?? -1), first: grown?.boxes[0], before: grownFrom?.boxes[0] };
  t.check(grownState.wide > narrow + 40 && grownState.scrolled === 0 && JSON.stringify(grownState.first) === JSON.stringify(grownState.before), "the box grew to the right, its words not scrolled, the first character where it was", JSON.stringify(grownState));
  await t.press("Escape");
  t.check(await waitFor(t, async () => (await crumbNow(t.page)).crumb === "季度 计划 & 预算 2027", 3000), "Esc: as it was");
  // The browser's 'Untitled' none: a page with no <title> has no 修改网页标题 (its breadcrumb the file's name), nor one past 2 MB;
  // 重新载入网页 is on every plain page's.
  for (const [name, why] of [["plain.html", "no <title>"], ["big.html", "past 2 MB"]]) {
    const other = await openSite(t, helpers, site, name);
    await webFrames(t, waitFor, site, other, { timeout: 20000, ready: name !== "big.html" });
    await t.sleep(1500);
    const items = await moreItems(t, waitFor);
    t.check(!items.includes("修改网页标题") && items.includes("重新载入网页"), `${why}: no 修改网页标题, 重新载入网页 there`, JSON.stringify(items));
    await t.press("Escape");
  }
  // &nbsp; and &copy;: a change beside them written, one over them refused, said, the box kept with the reader's words.
  const refsDoc = await openSite(t, helpers, site, "refs.html");
  await webFrames(t, waitFor, site, refsDoc, { timeout: 20000 });
  const refsFile = path.join(site.root, "refs.html");
  const refs = await readFile(refsFile);
  t.check(await startRetitle(t, waitFor, t.page), "refs: the box");
  t.check((await crumbNow(t.page)).box === "报告 © 2026", "its words folded (the &nbsp; a space)", JSON.stringify(await crumbNow(t.page)));
  await caretToEnd(t.page);
  await t.press("Backspace");
  await t.page.keyboard.type("7");
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await readFile(refsFile)) === refs.replace("&copy; 2026", "&copy; 2027"), 5000), "beside them: written, &nbsp; and &copy; as the file writes them", (await readFile(refsFile)).match(/<title>.*<\/title>/)?.[0]);
  const refs2 = await readFile(refsFile);
  t.check(await startRetitle(t, waitFor, t.page), "refs: the box again");
  await t.page.evaluate(() => {
    const words = document.querySelector(".topbar .crumb-rename .row-rename").firstChild;
    getSelection().setBaseAndExtent(words, 2, words, 4);
  });
  await t.page.keyboard.type("(c)");
  await t.press("Enter");
  t.check(await waitFor(t, async () => /特殊符号/.test(await workbenchToast(t)), 5000), "over them: refused, said why at the bottom (in the reader's words: no <title>, no 字符引用)", await workbenchToast(t));
  t.check(!/<title>|字符引用|&nbsp;|&copy;/.test(await workbenchToast(t)), "no markup in what it says", await workbenchToast(t));
  t.check(await waitFor(t, async () => (await crumbNow(t.page)).box === "报告(c) 2027", 3000), "the box back with the reader's words");
  const kept = await crumbNow(t.page);
  t.check(kept.box === "报告(c) 2027" && kept.focused && JSON.stringify(kept.caret) === "[5,5]", "the box back, the reader's words in it, in focus, the caret where they typed", JSON.stringify(kept));
  t.check((await readFile(refsFile)) === refs2, "nothing written");
  await t.press("Escape");
  t.check(await waitFor(t, async () => (await crumbNow(t.page)).crumb === "报告 © 2027", 3000), "Esc: the breadcrumb as the file has it", JSON.stringify(await crumbNow(t.page)));
  writes.stop();
  // Tabs (the top bar a tab strip, no breadcrumb): the box floats over the strip from where the active tab's name starts, the other
  // tabs neither pushed nor moved while it is open, typed into, or after Enter; the active tab's width and words (its file's name)
  // the same; the new title in the file and the browser tab's title (hi-title's check: the tab grew to the title's width, the
  // tab beside it jumped right and back).
  await t.page.keyboard.down("Control");
  await t.page.click(docRow(site, "plan.html"));
  await t.page.keyboard.up("Control");
  t.check(await waitFor(t, async () => (await tabStrip(t.page)).tabs.length === 2, 8000), "Ctrl+click: two tabs");
  await t.page.evaluate(() => document.querySelector(".topbar .doc-tab").click());
  t.check(await waitFor(t, async () => (await tabStrip(t.page)).tabs[0]?.active && (await moreItems(t, waitFor, { has: "修改网页标题" })).includes("修改网页标题"), 10000), "the first tab (refs.html) active, its title edits");
  await t.press("Escape");
  await t.page.mouse.move(640, 700);
  await t.sleep(300);
  const strip0 = await tabStrip(t.page);
  t.check(await startRetitle(t, waitFor, t.page), "tabs: the box, in focus");
  const strip1 = await tabStrip(t.page);
  await caretToEnd(t.page);
  await t.page.keyboard.type("（第二版，供三位分馆主任审阅）");
  await t.sleep(150);
  const strip2 = await tabStrip(t.page);
  const refs3 = await readFile(refsFile);
  await t.page.keyboard.press("Enter");
  const strip3 = await t.page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(Boolean(document.querySelector(".topbar .tab-title-float")))))));
  t.check(await waitFor(t, async () => (await readFile(refsFile)) === refs3.replace("&copy; 2027</title>", "&copy; 2027（第二版，供三位分馆主任审阅）</title>"), 5000), "tabs: written into the <title>", (await readFile(refsFile)).match(/<title>.*<\/title>/)?.[0]);
  await t.sleep(400);
  const strip4 = await tabStrip(t.page);
  const tabsSame = (a, b) => a.tabs.length === b.tabs.length && a.tabs.every((tab, index) => JSON.stringify(tab) === JSON.stringify(b.tabs[index]));
  const floats = { strip0, strip1, strip2, strip4, goneAtOnce: !strip3 };
  t.check(tabsSame(strip0, strip1) && tabsSame(strip0, strip2) && tabsSame(strip0, strip4), "tabs: every tab where it was, its width and words the same, open, typed into and after Enter", JSON.stringify(floats));
  t.check(Boolean(strip1.float) && strip1.field[0] === strip0.name[0] && strip1.field[1] === strip0.name[1] && strip1.field[3] === strip0.name[3], "the box's words start where the tab's name does, the same line", JSON.stringify({ name: strip0.name, field: strip1.field }));
  t.check(strip2.float[2] > strip1.float[2] + 40 && strip2.float[0] + strip2.float[2] <= strip2.tools[0], "typed into: the box grew to the right over the tab beside it, short of the tools", JSON.stringify({ open: strip1.float, typed: strip2.float, tools: strip2.tools }));
  t.check(!strip3 && !strip4.float, "Enter: the box gone at once");
  t.check((await crumbNow(t.page)).tab === "报告 © 2027（第二版，供三位分馆主任审阅） · Gallery", "the browser tab's title the new words", JSON.stringify(await crumbNow(t.page)));
  await record("title-tabs", floats);
  // The box's words where the breadcrumb's were, at 1×, 1.25×, 1.5×, 2× (a truly scaled window): 0 px, every character.
  const moved = [];
  const floatsAt = [];
  for (const scale of SCALES) {
    await withScaledFrame(t, { scale, scheme: "light", site, doc, name: "plan.html" }, async (s) => {
      await s.page.mouse.move(640, 700);
      await sleep(300);
      const crumb = await crumbGlyphs(s.page);
      const opened = await startRetitle(t, waitFor, s.page);
      await sleep(250);
      const field = await crumbGlyphs(s.page);
      const most = crumb && field && crumb.text === field.text ? Math.max(...crumb.boxes.flatMap((one, index) => one.map((edge, side) => Math.abs(edge - field.boxes[index][side])))) : Infinity;
      moved.push({ scale, opened, most, crumb: crumb?.text, field: field?.text, renaming: field?.renaming });
      await s.page.keyboard.press("Escape");
      // Two tabs (Ctrl+click), the first active: the box floats from the active tab's name, its line box the name's (0 px), the
      // strip left of it and the tab beside it the same pixels as before (the tab beside it covered where the box reaches it).
      await sleep(300);
      await s.page.keyboard.down("Control");
      await s.page.click(docRow(site, "plain.html"));
      await s.page.keyboard.up("Control");
      let two = false;
      for (let waited = 0; waited < 8000 && !two; waited += 200) {
        await sleep(200);
        two = (await tabStrip(s.page)).tabs.length === 2;
      }
      await s.page.evaluate(() => document.querySelector(".topbar .doc-tab").click());
      await sleep(1500);
      await s.page.mouse.move(640, 700);
      await sleep(300);
      const before = await tabStrip(s.page);
      const shot0 = await takeShot(s, { hideCaret: false }); // the page's frame is another after the tab switch
      const floated = await startRetitle(t, waitFor, s.page);
      await sleep(250);
      const open = await tabStrip(s.page);
      const shot1 = await takeShot(s, { hideCaret: false }); // the page's frame is another after the tab switch
      const name = before.name ?? [0, 0, 0, 0];
      const tab = before.tabs[0]?.rect ?? [0, 0, 0, 0];
      const left = { x: tab[0], y: tab[1], width: Math.max(1, name[0] - tab[0] - 1), height: tab[3] };
      const tabsMoved = before.tabs.some((one, index) => JSON.stringify(one.rect) !== JSON.stringify(open.tabs[index]?.rect));
      await s.page.keyboard.press("Escape");
      await sleep(300);
      const shot2 = await takeShot(s, { hideCaret: false }); // the page's frame is another after the tab switch
      const stripBox = { x: tab[0], y: tab[1], width: Math.max(1, (before.tools?.[0] ?? tab[0] + 400) - tab[0] - 2), height: tab[3] };
      floatsAt.push({ scale, two, floated, tabsMoved, name, field: open.field, leftOfBox: pixelDiff(shot0, shot1, { region: left }).differing, afterEsc: pixelDiff(shot0, shot2, { region: stripBox }).differing });
    });
  }
  t.check(moved.every((one) => one.opened && one.renaming && one.most === 0), "the box's words where the breadcrumb's were: 0 px at every scale", JSON.stringify(moved));
  await record("title-shift", { moved });
  t.check(floatsAt.length === SCALES.length && floatsAt.every((one) => one.two && one.floated && !one.tabsMoved && one.field && one.field[0] === one.name[0] && one.field[1] === one.name[1] && one.field[3] === one.name[3] && one.leftOfBox === 0 && one.afterEsc === 0), "tabs: the box's words on the tab name's line box, no tab moved, the strip left of the box and after Esc 0 px, at every scale", JSON.stringify(floatsAt));
  await record("title-tabs-scaled", { floatsAt });
  expectedErrors(t, "folderWebTitle");
}

// folderWebToolsSteady   the top bar the same before and after words saved in place (D24): the same tools at the same x, the
//                        whole bar 0 pixels changed at once and 2 s on, the title's colour kept (LCD antialiasing: no grey
//                        words), at 1×, 1.25×, 1.5×, 2×, light and dark (truly scaled); the problems tool, as it comes, at the
//                        group's left end: 选取 and 预览宽度 where they were.
export async function folderWebToolsSteady(t, helpers) {
  const { waitFor } = helpers;
  const root = path.join(t.root, "steady");
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "inplace.html"), SAMPLE);
  const site = { root, id: null };
  const doc = await openSite(t, helpers, site, "inplace.html");
  const rows = [];
  const keep = process.env.GALLERY_INPLACE_SHOTS || "";
  if (keep) await fs.mkdir(keep, { recursive: true });
  for (const scale of SCALES) {
    for (const scheme of SCHEMES) {
      await fs.writeFile(path.join(root, "inplace.html"), SAMPLE);
      await sleep(500);
      await withScaledFrame(t, { scale, scheme, site, doc }, async (s) => {
        await s.page.mouse.move(Math.round(s.viewport.width / 2), s.viewport.height - 60);
        await sleep(500);
        const { tools: bar } = await regionsOf(s);
        const strip = { x: 0, y: 0, width: s.viewport.width, height: bar.height };
        const title = await s.page.evaluate(() => { const box = document.querySelector(".topbar .crumb[data-current] .t").getBoundingClientRect(); return { x: box.left, y: box.top, width: box.width, height: box.height }; });
        const point = await pointAt({ inner: s.inner }, '[data-case="1"] p', { index: 4 });
        await sleep(300);
        const tools0 = await toolsOf(s);
        const shot0 = await takeShot(s);
        await humanDoubleClick(s.page, point.px, point.py);
        let entered = false;
        for (let waited = 0; waited < 3000 && !entered; waited += 50) {
          entered = await s.inner.evaluate(() => Boolean(document.activeElement?.isContentEditable)).catch(() => false);
          if (!entered) await sleep(50);
        }
        await s.page.keyboard.type("字");
        await s.page.keyboard.press("Enter");
        let saved = false;
        for (let waited = 0; waited < 4000 && !saved; waited += 50) {
          saved = await savedNow(s);
          if (!saved) await sleep(50);
        }
        await sleep(300);
        const shot1 = await takeShot(s);
        const tools1 = await toolsOf(s);
        await sleep(2000);
        const shot2 = await takeShot(s);
        const tools2 = await toolsOf(s);
        const same = (a, b) => a.length === b.length && a.every((one, index) => one.tool === b[index].tool && one.x === b[index].x && one.width === b[index].width);
        const row = {
          scale, scheme, entered, saved,
          tools: [same(tools0, tools1), same(tools0, tools2)],
          bar: [pixelDiff(shot0, shot1, { region: bar }).differing, pixelDiff(shot0, shot2, { region: bar }).differing],
          strip: [pixelDiff(shot0, shot1, { region: strip }).differing, pixelDiff(shot0, shot2, { region: strip }).differing],
          lcd: [chromaOf(shot0, title).chroma, chromaOf(shot1, title).chroma, chromaOf(shot2, title).chroma],
          list: tools0.map((one) => `${one.tool}@${one.x}`),
        };
        rows.push(row);
        if (keep || row.bar.some(Boolean) || row.strip.some(Boolean)) {
          const dir = keep || path.join(t.root, "steady-shots");
          await fs.mkdir(dir, { recursive: true });
          await fs.writeFile(path.join(dir, `steady-${scale}x-${scheme}-0.png`), shot0.png);
          await fs.writeFile(path.join(dir, `steady-${scale}x-${scheme}-2.png`), shot2.png);
        }
      });
    }
  }
  await record("tools-steady", { rows });
  t.check(rows.length === 8 && rows.every((row) => row.entered && row.saved), "saved in place at every scale and scheme", JSON.stringify(rows.map(({ scale, scheme, entered, saved }) => ({ scale, scheme, entered, saved }))));
  t.check(rows.every((row) => row.tools.every(Boolean)), "the top bar's tools the same at the same x, at once and 2 s on", JSON.stringify(rows.map(({ scale, scheme, tools, list }) => ({ scale, scheme, tools, list }))));
  t.check(rows.every((row) => [...row.bar, ...row.strip].every((one) => one === 0)), "the whole top bar (and the sidebar's head beside it) 0 pixels changed, at once and 2 s on", JSON.stringify(rows.map(({ scale, scheme, bar, strip }) => ({ scale, scheme, bar, strip }))));
  t.check(rows.every((row) => row.lcd[0] > 20 && row.lcd[1] >= row.lcd[0] * 0.9 && row.lcd[2] >= row.lcd[0] * 0.9), "the title's colour kept (no grey words)", JSON.stringify(rows.map(({ scale, scheme, lcd }) => ({ scale, scheme, lcd }))));
  // The problems tool, as it comes: at the group's left end, 选取 and 预览宽度 where they were.
  const { frames } = await openPage(t, helpers, { name: "fails.html", text: titled("<title>报错</title>").replace('<script>document.body.dataset.ready = "1";</script>', '<script>document.body.dataset.ready = "1"; setTimeout(() => { throw new Error("late"); }, 1500);</script>'), folder: "fails" });
  t.check(Boolean(frames), "a page that throws later: opened");
  if (frames) {
    const ids = () => t.page.evaluate(() => [...document.querySelectorAll(".topbar .tb-data [data-tool]")].map((node) => ({ tool: node.dataset.tool, x: node.getBoundingClientRect().left })));
    const first = await ids();
    t.check(first.map((one) => one.tool).join() === "pick,width", "before it throws: 选取, 预览宽度", JSON.stringify(first));
    t.check(await waitFor(t, async () => (await ids()).some((one) => one.tool === "problems"), 6000), "it threw: the problems tool");
    const then = await ids();
    const xOf = (list, tool) => list.find((one) => one.tool === tool)?.x;
    t.check(then.map((one) => one.tool).join() === "problems,pick,width" && xOf(then, "pick") === xOf(first, "pick") && xOf(then, "width") === xOf(first, "width"), "the problems tool at the group's left end: 选取 and 预览宽度 where they were", JSON.stringify({ first, then }));
  }
  // The page's own throw ("late") is the one error meant.
  const errors = t.takeErrors();
  const left = errors.filter((text) => !/\blate\b/.test(text) && !/Content Security Policy|Refused to (connect|load|frame)|Failed to fetch|blocked by CORS|net::ERR_(BLOCKED_BY_CSP|FAILED|ABORTED)|Fetch API cannot load|status of 403|Failed to load resource|Ignored call to '(?:confirm|prompt|alert)\(\)'/i.test(text));
  t.check(left.length === 0, "folderWebToolsSteady: no other page error", left.join(" | "));
}
