import { showAlternate } from "../menu-alternate.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { doc, foldBars, move, opened, say, state } from "./split-view-nav.mjs";

// The look of a file's two views side by side (pictures only): the document view beside its source, the table beside its raw lines,
// the focus on either, light and dark, at a device scale of 2 (the user's screen); a narrow window, the English interface; where the
// first line of each page stands in its pane at the device scales 1.25, 1.5 and 2 (look-offsets.json: the line beside gone, the source's
// text starts where it does with one pane). GALLERY_TEST_SHOTS=<folder>.

const menuRows = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].map((node) => node.querySelector(".mi-label")?.textContent ?? ""));
async function fromMore(t, waitFor, label) {
  await t.page.mouse.move(5, 600);
  await t.page.click('.tb-right [aria-label="操作"]');
  await waitFor(t, async () => (await menuRows(t)).length > 0, 5000);
  await t.sleep(200);
  await showAlternate(t.page, label);
  const pressed = await t.page.evaluate((label) => {
    const row = [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label);
    row?.click();
    return Boolean(row);
  }, label);
  if (!pressed) await t.page.keyboard.press("Escape");
  return pressed;
}

// The frame shown in pane `pane` of document `id` (face `face`: ?view=, or the document view) once its page is ready.
export async function faceFrame(t, waitFor, pane, id, face = null, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    const handle = await t.page.$(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const src = handle ? await handle.evaluate((node) => node.getAttribute("src") ?? "") : "";
    if (!src.includes(`/generated/${id}.html`) || (face ? !new RegExp(`[?&]view=${face}(?:&|$)`).test(src) : /[?&]view=/.test(src))) return false;
    const frame = await handle.contentFrame();
    const ready = frame ? await frame.evaluate((face) => document.documentElement.hasAttribute("data-doc-ready") && (face ? Boolean(document.querySelector(".cm-content")) : true), face).catch(() => false) : false;
    if (ready) found = frame;
    return ready;
  }, timeout);
  return found;
}

// Pictures of the window at a device scale of 2 (light and dark), the viewport put back after.
export async function shotsAt2(t, name) {
  const folder = process.env.GALLERY_TEST_SHOTS;
  if (!folder) return;
  await fs.mkdir(folder, { recursive: true });
  const viewport = t.page.viewport();
  await t.page.setViewport({ ...viewport, deviceScaleFactor: 2 });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(600);
    await t.page.screenshot({ path: path.join(folder, `${name}-${scheme}.png`), captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.page.setViewport(viewport);
  await t.sleep(300);
}

// A real click inside pane `pane` at the end of the text `words` (a paragraph of the document view, a line of a source), the caret there.
export async function clickAtWords(t, pane, words) {
  const at = await t.page.evaluate((pane, words) => {
    const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const doc = frame?.contentDocument;
    if (!doc) return null;
    const nodes = [...doc.querySelectorAll("main p, main li, .cm-line, .dv-cell")];
    const node = nodes.find((each) => each.textContent.includes(words));
    if (!node) return null;
    const walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let text = null;
    let offset = -1;
    while (walker.nextNode()) {
      const at = walker.currentNode.data.indexOf(words);
      if (at >= 0) { text = walker.currentNode; offset = at + words.length; break; }
    }
    const range = doc.createRange();
    if (text) range.setStart(text, offset), range.setEnd(text, offset);
    else range.selectNodeContents(node);
    const box = [...range.getClientRects()].at(-1) ?? node.getBoundingClientRect();
    const outer = frame.getBoundingClientRect();
    return { x: outer.left + (text ? box.left : box.right - 2), y: outer.top + box.top + box.height / 2 };
  }, pane, words);
  if (!at) return false;
  await t.page.mouse.click(at.x, at.y);
  return true;
}

export async function splitLiveLook(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "live-look", { "甲.md": doc("甲", "甲的第一段，左右两栏都能改。", "第二段。"), "people.csv": "名字,年龄\n甲,30\n乙,40\n" });
  if (!f) return;
  t.check(await fromMore(t, waitFor, "在右侧打开源码"), "更多 › 在右侧打开源码");
  const source = await faceFrame(t, waitFor, "b", f.ids["甲.md"], "source");
  if (!source) return void t.check(false, "甲's source in pane b");
  await t.sleep(2500);
  await shotsAt2(t, "md-beside-focus-source");
  t.check(await clickAtWords(t, "a", "第二段") && await waitFor(t, async () => (await state(t)).focus === "a", 3000), "the focus on the document view", say(await state(t)));
  await t.page.keyboard.type("左栏");
  await t.sleep(2500);
  await shotsAt2(t, "md-beside-focus-document");
  await move(t, "focusPane", "a");
  t.check(await move(t, "unsplit"), "return to the document before switching files");
  await f.made.click("people.csv");
  const table = await faceFrame(t, waitFor, "a", f.ids["people.csv"]);
  if (!table) return void t.check(false, "the table in pane a");
  await t.sleep(800);
  t.check(await fromMore(t, waitFor, "在右侧打开源码"), "the table's 更多 › 在右侧打开源码");
  const raw = await faceFrame(t, waitFor, "b", f.ids["people.csv"], "raw");
  if (!raw) return void t.check(false, "the raw lines in pane b");
  await t.sleep(2500);
  await shotsAt2(t, "csv-beside-focus-raw");
  if (!process.env.GALLERY_TEST_SHOTS) return;
  // the narrow window (each pane at its least) and the English interface, the table beside its raw lines
  const viewport = t.page.viewport();
  await t.page.setViewport({ ...viewport, width: 1000 });
  await t.sleep(1200);
  await shotsAt2(t, "csv-beside-narrow");
  await t.page.setViewport(viewport);
  // where the first line of the page shown in each pane stands (CSS px from the pane's top and left, and in device px), by scale
  const offsets = [];
  await move(t, "focusPane", "a");
  t.check(await move(t, "unsplit"), "return to the document before switching files");
  await f.made.click("甲.md");
  const page = await faceFrame(t, waitFor, "a", f.ids["甲.md"]);
  t.check(Boolean(page), "甲 shown again in pane a");
  t.check(await fromMore(t, waitFor, "在右侧打开源码"), "甲's 更多 › 在右侧打开源码 again");
  const again = await faceFrame(t, waitFor, "b", f.ids["甲.md"], "source");
  await t.sleep(1500);
  for (const scale of [1.25, 1.5, 2]) {
    await t.page.setViewport({ ...viewport, deviceScaleFactor: scale });
    await t.sleep(700);
    const row = { scale };
    for (const [pane, frame, selector] of [["a", page, "main h1, main p"], ["b", again, ".cm-line"]]) {
      if (!frame) continue;
      const box = await frame.evaluate((selector) => {
        const node = document.querySelector(selector);
        const range = document.createRange();
        if (node?.firstChild) range.selectNodeContents(node.firstChild.nodeType === 3 ? node.firstChild : node);
        const rect = node ? [...range.getClientRects()][0] ?? node.getBoundingClientRect() : null;
        return rect ? { top: rect.top, left: rect.left, banner: Boolean(document.querySelector("[data-tv-beside], [data-folder-banner='held']")) } : null;
      }, selector).catch(() => null);
      const outer = await t.page.evaluate((pane) => {
        const view = document.querySelector(`.report-view[data-pane="${pane}"]`)?.getBoundingClientRect();
        return view ? { top: view.top, left: view.left } : null;
      }, pane);
      if (box && outer) row[pane] = { top: +box.top.toFixed(2), left: +box.left.toFixed(2), devTop: +(box.top * scale).toFixed(2), devLeft: +((outer.left + box.left) * scale).toFixed(2), paneLeft: +(outer.left * scale).toFixed(2), banner: box.banner };
    }
    offsets.push(row);
  }
  await t.page.setViewport(viewport);
  await keepTimes("look-offsets", offsets);
  t.check(offsets.every((row) => !row.a?.banner && !row.b?.banner), "no line over either page at any scale", say(offsets));
  // the English interface
  await t.page.evaluate(() => localStorage.setItem("gallery:language", "en"));
  await t.page.reload({ waitUntil: "domcontentloaded" });
  await t.sleep(4000);
  await shotsAt2(t, "md-beside-english");
  await t.page.evaluate(() => localStorage.removeItem("gallery:language"));
}

// ---------- both views write (split-live: src/editor/page/split-follow.mjs, src/workbench/app/state/splitHand.ts) ----------
const gateOf = (frame) => frame.evaluate(() => document.documentElement.dataset.editGate ?? null).catch(() => null);
const roleOf = (frame) => frame.evaluate(() => document.documentElement.dataset.splitRole ?? null).catch(() => null);
const cmText = (frame) => frame.evaluate(() => document.querySelector(".cm-content")?.cmTile?.root?.view?.state.doc.toString() ?? null).catch(() => null);
const mainText = (frame) => frame.evaluate(() => [...document.querySelectorAll("main p")].map((node) => node.textContent)).catch(() => null);
// Nothing on either page says which side writes: no line over the text (the old 在这里编辑, 去另一栏), no 只读 in the top bar.
async function noBanner(t, frames) {
  const lines = [];
  for (const frame of frames) {
    lines.push(...(await frame.evaluate(() => [...document.querySelectorAll("[data-tv-beside], [data-dv-held], [data-folder-banner='held'], [role='note']")].map((node) => node.textContent.trim()).filter((words) => /另一栏|在这里编辑/.test(words))).catch(() => [])));
  }
  const top = await t.page.evaluate(() => [...document.querySelectorAll(".topbar .tb-readonly")].map((node) => node.getAttribute("data-tip") ?? node.textContent));
  return { lines, top };
}
// The end of the block (a paragraph of the document view, a line of a source, a CSV's line) holding `words` in pane `pane`: its
// box's right edge, where a real press puts the caret at its end.
async function endOf(t, pane, words) {
  return t.page.evaluate((pane, words) => {
    const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const doc = frame?.contentDocument;
    const node = doc ? [...doc.querySelectorAll("main p, .cm-line")].find((each) => each.textContent.includes(words)) : null;
    if (!node) return null;
    const range = doc.createRange();
    range.selectNodeContents(node);
    const last = [...range.getClientRects()].at(-1) ?? node.getBoundingClientRect();
    const outer = frame.getBoundingClientRect();
    return { x: outer.left + Math.min(last.right + 1, node.getBoundingClientRect().right - 1), y: outer.top + last.top + last.height / 2 };
  }, pane, words);
}
async function pressEnd(t, pane, words) {
  const at = await endOf(t, pane, words);
  if (!at) return false;
  await t.page.mouse.click(at.x, at.y);
  return true;
}
// In the frame: when the reader's press came, when the page could take keys (the editor's split role "write", a text page's gate
// "edit"), when `needle` stood in its text.
const armTimes = (frame, needle) => frame.evaluate((needle) => {
  const times = { down: 0, ready: 0, landed: 0 };
  window.__live = times;
  const root = document.documentElement;
  const ready = () => root.dataset.splitRole === "write" && (root.dataset.editGate === undefined || root.dataset.editGate === "edit");
  const text = () => (document.querySelector(".cm-content") ?? document.querySelector("main") ?? document.body)?.textContent ?? "";
  addEventListener("pointerdown", (event) => { if (event.isTrusted && !times.down) times.down = Date.now(); }, { capture: true, once: true });
  const look = () => {
    if (!times.down) return;
    if (!times.ready && ready()) times.ready = Date.now();
    if (!times.landed && text().includes(needle)) times.landed = Date.now();
  };
  new MutationObserver(look).observe(root, { attributes: true, subtree: true, childList: true, characterData: true });
}, needle).catch(() => null);
const timesOf = (frame) => frame.evaluate(() => window.__live ?? null).catch(() => null);
const took = (times) => (times?.down && times.ready && times.landed ? { ready: times.ready - times.down, landed: times.landed - times.down } : null);
// What a scenario measured, for the progress notes (GALLERY_TEST_SHOTS's folder, or none).
async function keepTimes(name, rows) {
  const folder = process.env.GALLERY_TEST_SHOTS;
  if (!folder) return;
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, `${name}-times.json`), JSON.stringify(rows, null, 2));
}

// splitLiveMarkdown: a Markdown's document view beside its source, both written in turn:
//   - opened (更多 › 在右侧打开源码, the focus on the source): the source edits, the document view follows (data-split-role), nothing
//     says so on either page (no line over the text, no 只读 in the top bar);
//   - words typed in the source, the document view pressed and typed in at once: both in the file, in their places, each view
//     showing the other's; the handover timed (the press to the page taking keys, the press to the first key in its text);
//   - five switches back and forth, a character typed in each at once: all in the file in order;
//   - an Agent's write (a paragraph added) as the reader switches: the Agent's paragraph and the reader's character both kept.
export async function splitLiveMarkdown(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "live-md", { "甲.md": doc("甲", "第一段。", "第二段。") });
  if (!f) return;
  t.check(await fromMore(t, waitFor, "在右侧打开源码"), "更多 › 在右侧打开源码");
  const source = await faceFrame(t, waitFor, "b", f.ids["甲.md"], "source");
  const page = await faceFrame(t, waitFor, "a", f.ids["甲.md"]);
  if (!source || !page) return void t.check(false, "the source in pane b, the document view in pane a");
  t.check(await waitFor(t, async () => (await gateOf(source)) === "edit" && (await roleOf(page)) === "follow", 6000), "the source writes, the document view follows", say({ gate: await gateOf(source), role: await roleOf(page) }));
  const banner = await noBanner(t, [source, page]);
  t.check(banner.lines.length === 0 && banner.top.length === 0, "nothing says which side writes", say(banner));
  const rows = [];

  // Typed in the source, then the document view pressed and typed in at once.
  t.check(await pressEnd(t, "b", "第一段。"), "the end of the source's line 第一段。 pressed");
  // (Chinese alone: the editor puts a space between Chinese and a Latin letter or digit typed beside it, as ever.)
  await t.page.keyboard.type("右一");
  await armTimes(page, "左");
  t.check(await pressEnd(t, "a", "第二段。"), "the document view's 第二段。 pressed at once");
  await t.page.keyboard.type("左一");
  t.check(await waitFor(t, async () => { const text = await f.read("甲.md"); return text.includes("第一段。右一") && text.includes("第二段。左一"); }, 10000), "both in the file, in their places", await f.read("甲.md"));
  let times = took(await timesOf(page));
  rows.push({ to: "document", ...times });
  t.check(Boolean(times), "the handover to the document view timed", say(await timesOf(page)));
  t.check(await waitFor(t, async () => ((await cmText(source)) ?? "").includes("第二段。左一"), 8000), "the source shows the document view's words", say(await cmText(source)));
  t.check(await waitFor(t, async () => (await gateOf(source)) === "read:split" && (await roleOf(page)) === "write", 4000), "the document view writes now, the source follows", say({ gate: await gateOf(source), role: await roleOf(page) }));

  // Five switches, a character typed at once in each.
  const expect = { b: "第一段。右一", a: "第二段。左一" };
  const marks = "子丑寅卯辰";
  for (let at = 0; at < 5; at++) {
    const pane = at % 2 === 0 ? "b" : "a";
    const frame = pane === "b" ? source : page;
    await armTimes(frame, `${expect[pane]}${marks[at]}`);
    if (!(await pressEnd(t, pane, expect[pane]))) { t.check(false, `switch ${at + 1}: ${pane} pressed`); break; }
    await t.page.keyboard.type(marks[at]);
    expect[pane] += marks[at];
    await waitFor(t, async () => Boolean(took(await timesOf(frame))), 4000);
    rows.push({ to: pane === "b" ? "source" : "document", ...took(await timesOf(frame)) });
  }
  t.check(await waitFor(t, async () => { const text = await f.read("甲.md"); return text.includes(expect.b) && text.includes(expect.a); }, 10000), "five switches: every character in the file, in order", say({ expect, file: await f.read("甲.md") }));
  t.check(await waitFor(t, async () => { const shown = await mainText(page); const text = await cmText(source); return Boolean(shown?.includes(expect.a) && shown.some((words) => words === expect.b) && text?.includes(expect.a) && text.includes(expect.b)); }, 8000), "both views show all of it", say({ page: await mainText(page), source: await cmText(source) }));

  // An Agent writes the file as the reader switches to the document view.
  await waitFor(t, async () => (await f.read("甲.md")).includes(expect.b), 5000);
  t.check(await pressEnd(t, "a", expect.a), "the document view pressed");
  const before = await f.read("甲.md");
  await fs.writeFile(f.file("甲.md"), `${before.trimEnd()}\n\n第三段（Agent）。\n`);
  await t.page.keyboard.type("巳");
  expect.a += "巳";
  t.check(await waitFor(t, async () => { const text = await f.read("甲.md"); return text.includes(expect.a) && text.includes("第三段（Agent）。") && text.includes(expect.b); }, 12000), "the Agent's paragraph and the reader's character both in the file", await f.read("甲.md"));
  // and back to the source with the Agent writing again
  t.check(await pressEnd(t, "b", expect.b), "the source pressed");
  const again = await f.read("甲.md");
  await fs.writeFile(f.file("甲.md"), `${again.trimEnd()}\n\n第四段（Agent）。\n`);
  await t.page.keyboard.type("午");
  expect.b += "午";
  t.check(await waitFor(t, async () => { const text = await f.read("甲.md"); return text.includes(expect.b) && text.includes("第四段（Agent）。") && text.includes(expect.a) && text.includes("第三段（Agent）。"); }, 12000), "again: the Agent's paragraph and the reader's character both in the file", await f.read("甲.md"));
  t.check(await waitFor(t, async () => { const shown = await mainText(page); return Boolean(shown?.includes("第四段（Agent）。") && shown.includes(expect.b)); }, 10000), "the document view shows it all", say(await mainText(page)));
  const final = await f.read("甲.md");
  t.check((final.match(/第三段（Agent）。/g) ?? []).length === 1 && (final.match(/第四段（Agent）。/g) ?? []).length === 1, "nothing written twice", final);
  t.check((await noBanner(t, [source, page])).lines.length === 0, "still nothing said on either page");
  await keepTimes("md", rows);
  const worst = rows.filter(Boolean).reduce((most, row) => Math.max(most, row.ready ?? 0), 0);
  t.check(rows.length === 6 && rows.every((row) => row.ready !== undefined), "every handover timed", say(rows));
  // A bound against a swap that hangs (a refusal's 8 s, a command's 5 s), not the target (200 ms, met on a quiet machine: the numbers
  // in the progress notes): a swap waits for the other pane's save, which took 1.7 s once with four browser runs at a time.
  t.check(worst < 3000, "each handover done within 3 s (the target is 200 ms: the numbers in the progress notes)", say(rows));
}

const cellOf = (frame, place, col) => frame.evaluate(({ place, col }) => document.querySelector(`.dv-row[data-place="${place}"] .dv-cell[data-col="${col}"]`)?.textContent ?? null, { place, col }).catch(() => null);
// A real press on the table's cell (row `place`, column `col`) in pane `pane`.
async function pressCell(t, pane, place, col) {
  const at = await t.page.evaluate((pane, place, col) => {
    const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const cell = frame?.contentDocument?.querySelector(`.dv-row[data-place="${place}"] .dv-cell[data-col="${col}"]`);
    if (!cell) return null;
    const box = cell.getBoundingClientRect();
    const outer = frame.getBoundingClientRect();
    return { x: outer.left + box.left + box.width / 2, y: outer.top + box.top + box.height / 2 };
  }, pane, place, col);
  if (!at) return false;
  await t.page.mouse.click(at.x, at.y);
  return true;
}

// splitLiveTable: a CSV's table beside its raw lines, both written in turn: the raw lines edit (the focus there), the table follows
// and shows each of their writes; the table pressed and typed in at once (a cell's value replaced): its write waits for the edit
// right and goes, the raw lines show it; back and forth three times; nothing says which side writes.
export async function splitLiveTable(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "live-csv", { "说明.md": doc("说明", "旁边是一张表。"), "people.csv": "名字,年龄\n甲,30\n乙,40\n" });
  if (!f) return;
  await f.made.click("people.csv");
  const table = await faceFrame(t, waitFor, "a", f.ids["people.csv"]);
  if (!table) return void t.check(false, "the table in pane a");
  t.check(await waitFor(t, async () => (await cellOf(table, 0, 1)) === "30", 8000), "the table: 甲's 年龄 30");
  t.check(await fromMore(t, waitFor, "在右侧打开源码"), "更多 › 在右侧打开源码");
  const raw = await faceFrame(t, waitFor, "b", f.ids["people.csv"], "raw");
  if (!raw) return void t.check(false, "the raw lines in pane b");
  t.check(await waitFor(t, async () => (await gateOf(raw)) === "edit" && (await roleOf(table)) === "follow", 6000), "the raw lines write, the table follows", say({ gate: await gateOf(raw), role: await roleOf(table) }));
  const banner = await noBanner(t, [raw, table]);
  t.check(banner.lines.length === 0 && banner.top.length === 0, "nothing says which side writes", say(banner));
  const rows = [];

  t.check(await pressEnd(t, "b", "甲,30"), "the raw line 甲,30 pressed at its end");
  await t.page.keyboard.type("1");
  t.check(await waitFor(t, async () => (await cellOf(table, 0, 1)) === "301", 8000), "the table shows the raw lines' write (甲 301)", String(await cellOf(table, 0, 1)));
  await armTimes(table, "丙");
  t.check(await pressCell(t, "a", 1, 0), "the table's 乙 pressed");
  await t.page.keyboard.type("丙");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => { const text = await f.read("people.csv"); return text.includes("甲,301") && text.includes("丙,40"); }, 10000), "both in the file", await f.read("people.csv"));
  rows.push({ to: "table", ...took(await timesOf(table)) });
  t.check(await waitFor(t, async () => ((await cmText(raw)) ?? "").includes("丙,40"), 8000), "the raw lines show the table's write", say(await cmText(raw)));
  t.check(await waitFor(t, async () => (await gateOf(raw)) === "read:split" && (await roleOf(table)) === "write", 4000), "the table writes now, the raw lines follow", say({ gate: await gateOf(raw), role: await roleOf(table) }));

  // Back and forth: the raw lines, the table, the raw lines.
  await armTimes(raw, "丙,400");
  t.check(await pressEnd(t, "b", "丙,40"), "the raw line 丙,40 pressed");
  await t.page.keyboard.type("0");
  await waitFor(t, async () => Boolean(took(await timesOf(raw))), 4000);
  rows.push({ to: "raw", ...took(await timesOf(raw)) });
  await armTimes(table, "丁");
  t.check(await pressCell(t, "a", 0, 0), "the table's 甲 pressed");
  await t.page.keyboard.type("丁");
  await t.page.keyboard.press("Enter");
  await waitFor(t, async () => Boolean(took(await timesOf(table))), 4000);
  rows.push({ to: "table", ...took(await timesOf(table)) });
  await armTimes(raw, "丁,3012");
  t.check(await pressEnd(t, "b", "301"), "the raw line of 301 pressed");
  await t.page.keyboard.type("2");
  await waitFor(t, async () => Boolean(took(await timesOf(raw))), 4000);
  rows.push({ to: "raw", ...took(await timesOf(raw)) });
  t.check(await waitFor(t, async () => (await f.read("people.csv")) === "名字,年龄\n丁,3012\n丙,400\n", 10000), "the file: every edit, in order", say(await f.read("people.csv")));
  t.check(await waitFor(t, async () => (await cellOf(table, 0, 0)) === "丁" && (await cellOf(table, 0, 1)) === "3012" && (await cellOf(table, 1, 1)) === "400", 8000), "the table shows it all", say([await cellOf(table, 0, 0), await cellOf(table, 0, 1), await cellOf(table, 1, 1)]));
  t.check((await noBanner(t, [raw, table])).lines.length === 0, "still nothing said on either page");
  await keepTimes("csv", rows);
  t.check(rows.every((row) => row.ready !== undefined), "every handover timed", say(rows));
}

// splitLiveIme: an input method's composition begun at once in the pane that follows, as it is pressed (Input.imeSetComposition,
// then the chosen words): the document view beside its source, and the other way; what was chosen in the file where the caret was.
export async function splitLiveIme(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "live-ime", { "甲.md": doc("甲", "第一段。", "第二段。") });
  if (!f) return;
  t.check(await fromMore(t, waitFor, "在右侧打开源码"), "更多 › 在右侧打开源码");
  const source = await faceFrame(t, waitFor, "b", f.ids["甲.md"], "source");
  const page = await faceFrame(t, waitFor, "a", f.ids["甲.md"]);
  if (!source || !page) return void t.check(false, "the source in pane b, the document view in pane a");
  t.check(await waitFor(t, async () => (await gateOf(source)) === "edit" && (await roleOf(page)) === "follow", 6000), "the source writes, the document view follows");
  const client = await t.page.createCDPSession();
  const compose = async (letters, chosen) => {
    for (let at = 1; at <= letters.length; at++) {
      await client.send("Input.imeSetComposition", { text: letters.slice(0, at), selectionStart: at, selectionEnd: at });
      await t.sleep(30);
    }
    await client.send("Input.insertText", { text: chosen });
  };
  const rows = [];
  // the document view pressed, composing at once
  await armTimes(page, "第二段。中文");
  t.check(await pressEnd(t, "a", "第二段。"), "the document view's 第二段。 pressed");
  await compose("zhongwen", "中文");
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes("第二段。中文"), 10000), "the composed words in the file where the caret was", await f.read("甲.md"));
  t.check(await waitFor(t, async () => !/zhong/.test((await f.read("甲.md")) + JSON.stringify(await mainText(page))), 4000), "no letters of the composition left", say(await mainText(page)));
  rows.push({ to: "document", ...took(await timesOf(page)) });
  // the source pressed, composing at once
  await armTimes(source, "第一段。输入");
  t.check(await pressEnd(t, "b", "第一段。"), "the source's 第一段。 pressed");
  await compose("shuru", "输入");
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes("第一段。输入"), 10000), "the composed words in the file there too", await f.read("甲.md"));
  rows.push({ to: "source", ...took(await timesOf(source)) });
  t.check(await waitFor(t, async () => { const text = await f.read("甲.md"); return text === "# 甲\n\n第一段。输入\n\n第二段。中文\n"; }, 6000), "the file: both, nothing else", say(await f.read("甲.md")));
  await client.detach();
  await keepTimes("ime", rows);
}

// splitLiveSamePlace: the same paragraph typed by turns from both sides, each press at once after the other side's last key, once
// that side writes (its save still on its way as the swap begins: the swap's receipt written, the news of that write maybe not yet
// at the page pressed): a Markdown's document view beside its source, six turns at the end of 第二段。; every character in the file
// in the order typed, both views showing it, no card on the document view (the words put in the paragraph as it was before the
// other side's last write met it as someone else's write, on a card, before the editor took the file in first: split-role's written).
const writesNow = (frame) => frame.evaluate(() => { const root = document.documentElement; return root.dataset.splitRole === "write" && (root.dataset.editGate === undefined || root.dataset.editGate === "edit"); }).catch(() => false);
export async function splitLiveSamePlace(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "live-same", { "甲.md": doc("甲", "第一段。", "第二段。") });
  if (!f) return;
  t.check(await fromMore(t, waitFor, "在右侧打开源码"), "更多 › 在右侧打开源码");
  const source = await faceFrame(t, waitFor, "b", f.ids["甲.md"], "source");
  const page = await faceFrame(t, waitFor, "a", f.ids["甲.md"]);
  if (!source || !page) return void t.check(false, "the source in pane b, the document view in pane a");
  t.check(await waitFor(t, async () => (await gateOf(source)) === "edit" && (await roleOf(page)) === "follow", 6000), "the source writes, the document view follows");
  let expect = "第二段。";
  const marks = "甲乙丙丁戊己";
  for (let at = 0; at < marks.length; at++) {
    const pane = at % 2 === 0 ? "b" : "a";
    if (!(await pressEnd(t, pane, "第二段"))) { t.check(false, `turn ${at + 1}: ${pane} pressed`); break; }
    await t.page.keyboard.type(marks[at]);
    expect += marks[at];
    const frame = pane === "b" ? source : page;
    t.check(await waitFor(t, () => writesNow(frame), 4000), `turn ${at + 1}: ${pane} writes`);
  }
  t.check(await waitFor(t, async () => (await f.read("甲.md")) === `# 甲\n\n第一段。\n\n${expect}\n`, 12000), "every character in the file, in the order typed", say({ expect, file: await f.read("甲.md") }));
  t.check(await waitFor(t, async () => (await mainText(page))?.includes(expect) && ((await cmText(source)) ?? "").includes(expect), 8000), "both views show it", say({ page: await mainText(page), source: await cmText(source) }));
  t.check((await page.evaluate(() => document.querySelectorAll(".ge-conflict").length).catch(() => -1)) === 0, "no card on the document view");
}

// splitLiveSameRow: a CSV's rows typed by turns in its raw lines and in its table, each press at once after the other side's last key
// once that side writes (its save still on its way: the swap's receipt written): 甲's line in the raw lines (30 → 301), its 名字 in the
// table (丁: the same row), its line again (3012), 乙's 年龄 in the table (9); the file every edit, in order, the table showing it, no
// card. (The same cell typed from both sides within that moment is a card: the table's write names the cell as it showed it.)
export async function splitLiveSameRow(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "live-row", { "说明.md": doc("说明", "旁边是一张表。"), "people.csv": "名字,年龄\n甲,30\n乙,40\n" });
  if (!f) return;
  await f.made.click("people.csv");
  const table = await faceFrame(t, waitFor, "a", f.ids["people.csv"]);
  if (!table) return void t.check(false, "the table in pane a");
  t.check(await waitFor(t, async () => (await cellOf(table, 0, 1)) === "30", 8000), "the table: 甲's 年龄 30");
  t.check(await fromMore(t, waitFor, "在右侧打开源码"), "更多 › 在右侧打开源码");
  const raw = await faceFrame(t, waitFor, "b", f.ids["people.csv"], "raw");
  if (!raw) return void t.check(false, "the raw lines in pane b");
  t.check(await waitFor(t, async () => (await gateOf(raw)) === "edit" && (await roleOf(table)) === "follow", 6000), "the raw lines write, the table follows");
  const turns = [
    ["b", async () => pressEnd(t, "b", ",30"), "1"],
    ["a", async () => pressCell(t, "a", 0, 0), "丁"],
    ["b", async () => pressEnd(t, "b", ",301"), "2"],
    ["a", async () => pressCell(t, "a", 1, 1), "9"],
  ];
  for (const [pane, press, key] of turns) {
    if (!(await press())) { t.check(false, `${pane} pressed for ${key}`); break; }
    await t.page.keyboard.type(key);
    if (pane === "a") await t.page.keyboard.press("Enter");
    t.check(await waitFor(t, () => writesNow(pane === "a" ? table : raw), 4000), `${key}: ${pane} writes`);
  }
  t.check(await waitFor(t, async () => (await f.read("people.csv")) === "名字,年龄\n丁,3012\n乙,9\n", 12000), "the file: every edit, in order", say(await f.read("people.csv")));
  t.check(await waitFor(t, async () => (await cellOf(table, 0, 0)) === "丁" && (await cellOf(table, 0, 1)) === "3012" && (await cellOf(table, 1, 1)) === "9", 8000), "the table shows it", say([await cellOf(table, 0, 0), await cellOf(table, 0, 1), await cellOf(table, 1, 1)]));
  t.check((await table.evaluate(() => document.querySelectorAll(".ge-conflict").length).catch(() => -1)) === 0, "no card on the table");
}

// ---------- the visual check's and the review's cases (2026-12-17): what the reader does in the pane that follows is never lost ----------
// The document view beside its source (更多 › 在右侧打开源码: the source writes, the document view follows).
async function mdBeside(t, helpers, name, paragraphs = ["第一段。", "第二段。"]) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, name, { "甲.md": doc("甲", ...paragraphs) });
  if (!f) return null;
  t.check(await fromMore(t, waitFor, "在右侧打开源码"), "更多 › 在右侧打开源码");
  const source = await faceFrame(t, waitFor, "b", f.ids["甲.md"], "source");
  const page = await faceFrame(t, waitFor, "a", f.ids["甲.md"]);
  if (!source || !page) return void t.check(false, "the source in pane b, the document view in pane a");
  t.check(await waitFor(t, async () => (await gateOf(source)) === "edit" && (await roleOf(page)) === "follow", 6000), "the source writes, the document view follows");
  return { f, source, page };
}
// Requests `test` picks held back for `ms` or until ms() resolves (or failed: ms "fail"), till off() or stop(); the rest go as ever. (A page's save often
// goes only as the handover asks for it, after the press: held till the words are seen in the file.)
async function holdBack(t, test, ms) {
  let on = true;
  const held = (request) => {
    if (request.isInterceptResolutionHandled()) return;
    if (on && test(request)) {
      if (ms === "fail") return void request.abort().catch(() => {});
      if (typeof ms === "function") return void ms().then(() => request.continue()).catch(() => {});
      return void setTimeout(() => request.continue().catch(() => {}), ms);
    }
    request.continue().catch(() => {});
  };
  await t.page.setRequestInterception(true);
  t.page.on("request", held);
  return {
    // (the ones on their way go on, as they would)
    off() { on = false; },
    async stop() {
      on = false;
      t.page.off("request", held);
      await t.page.setRequestInterception(false).catch(() => {});
    },
  };
}
const posted = (request, route) => request.method() === "POST" && request.url().includes(route);
const toastWords = (t) => t.page.evaluate(() => [...document.querySelectorAll(".toast.show")].map((node) => node.textContent).join(" | "));
const NOT_WRITTEN = "另一栏还没交出编辑";
const cards = (frame) => frame.evaluate(() => document.querySelectorAll(".ge-conflict").length).catch(() => -1);

// splitLiveReloadPress (the review's R7): the document view, following, shown anew by the source's write (a paragraph and a code
// block put in at once, as a paste: more than words, which the editor shows by loading itself anew; its next page held back 1.5 s on
// its way), pressed and typed in meanwhile: the old page takes the keys (the workbench leaves it usable), hands them to the next
// page, which writes them where the caret was; the source pressed and typed in after: its words too. Before, the old page was inert
// as it went: the press fell on the workbench, the keys were lost. (The source pressed 300 ms after: a press back on a pane within
// the tens of ms it hands in, its frame inert, is lost: workbench.md "Not yet".)
export async function splitLiveReloadPress(t, helpers) {
  const { waitFor } = helpers;
  const m = await mdBeside(t, helpers, "live-reload");
  if (!m) return;
  const { f } = m;
  const id = f.ids["甲.md"];
  const slow = await holdBack(t, (request) => request.method() === "GET" && request.url().includes(`/generated/${id}.html`) && !/[?&]view=/.test(request.url()), 1500);
  try {
    t.check(await pressEnd(t, "b", "第二段。"), "the source's 第二段。 pressed");
    const client = await t.page.createCDPSession();
    await client.send("Input.insertText", { text: "\n\n第三段\n\n```js\nlet a = 1;\n```" });
    await client.detach();
    t.check(await waitFor(t, async () => (await f.read("甲.md")).includes("let a = 1;"), 8000), "第三段 and the code in the file", await f.read("甲.md"));
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector('.report-view[data-pane="a"] > iframe.report-frame[data-pending]'))), 8000), "the document view shown anew: its next page loading behind");
    t.check(await t.page.evaluate(() => document.querySelector('.report-view[data-pane="a"] > iframe.report-frame:not([data-pending])')?.inert === false), "the old page left usable meanwhile");
    t.check(await pressEnd(t, "a", "第一段。"), "the old page's 第一段。 pressed meanwhile");
    await t.page.keyboard.type("甲乙");
    await t.sleep(300);
    t.check(await pressEnd(t, "b", "第三段"), "the source's 第三段 pressed after");
    await t.page.keyboard.type("丙");
    slow.off();
    t.check(await waitFor(t, async () => { const text = await f.read("甲.md"); return text.includes("第一段。甲乙") && text.includes("第三段丙"); }, 12000), "the words typed in the old page and in the source: both in the file", await f.read("甲.md"));
  } finally {
    await slow.stop();
  }
  const page = await faceFrame(t, waitFor, "a", id);
  t.check(Boolean(page) && await waitFor(t, async () => { const shown = await mainText(page); return Boolean(shown?.includes("第一段。甲乙") && shown.includes("第三段丙")); }, 8000), "the document view shows both", say(page ? await mainText(page) : null));
  t.check((await f.read("甲.md")).match(/甲乙/g)?.length === 1, "written once", await f.read("甲.md"));
}

// splitLiveCarry (R8): the source writes a paragraph and a code block (more than words: the document view is shown anew) and the
// document view is pressed and typed in at once, before its page goes: the right asked for, the page told to write as it goes (it
// answers so), the words it took carried to the next page (written as it goes, taken as they come: the next page started before),
// which writes them once told to. Before, the next page looked for them before the old one had carried them, and never again.
export async function splitLiveCarry(t, helpers) {
  const { waitFor } = helpers;
  const m = await mdBeside(t, helpers, "live-carry");
  if (!m) return;
  const { f } = m;
  t.check(await pressEnd(t, "b", "第二段。"), "the source's 第二段。 pressed");
  const client = await t.page.createCDPSession();
  await client.send("Input.insertText", { text: "\n\n第三段\n\n```js\nlet a = 1;\n```" });
  await client.detach();
  t.check(await pressEnd(t, "a", "第一段。"), "the document view's 第一段。 pressed at once");
  await t.page.keyboard.type("甲");
  t.check(await waitFor(t, async () => { const text = await f.read("甲.md"); return text.includes("第一段。甲") && text.includes("let a = 1;"); }, 10000), "the source's paragraph and code, and the reader's 甲, all in the file", await f.read("甲.md"));
  const page = await faceFrame(t, waitFor, "a", f.ids["甲.md"]);
  t.check(Boolean(page) && await waitFor(t, async () => (await mainText(page))?.includes("第一段。甲"), 6000), "the document view shows it", say(page ? await mainText(page) : null));
  t.check(Boolean(page) && await waitFor(t, () => writesNow(page), 4000), "the document view writes now");
}

// splitLiveRepress (R9): pressed again while the right is on its way (the other side's save held back 2.5 s): the keys from then on
// at the new caret, the ones before at the first; the source pressed at 第一段。 and typed in, then at 第二段。: both in their
// places; and the other way (the source's save held back, the document view pressed twice). Before, the second press left the field
// the keys went to without the keyboard: what came after was lost.
export async function splitLiveRepress(t, helpers) {
  const { waitFor } = helpers;
  const m = await mdBeside(t, helpers, "live-repress");
  if (!m) return;
  const { f, page, source } = m;
  // the document view takes the right first (左 at 第二段。)
  t.check(await pressEnd(t, "a", "第二段。"), "the document view's 第二段。 pressed");
  await t.page.keyboard.type("左");
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes("第二段。左"), 8000) && await waitFor(t, () => writesNow(page), 4000), "左 in the file, the document view writes", await f.read("甲.md"));
  // its next save held back 2.5 s; the source pressed at 第一段。, typed in, pressed again at 第二段。 200 ms later
  let slow = await holdBack(t, (request) => posted(request, "/edit/commit"), 2500);
  try {
    t.check(await pressEnd(t, "a", "第二段。左"), "the document view's 第二段。左 pressed");
    await t.page.keyboard.type("左");
    await t.sleep(250); // (its autosave sends it: held back)
    t.check(await pressEnd(t, "b", "第一段。"), "the source's 第一段。 pressed");
    await t.page.keyboard.type("甲");
    await t.sleep(200);
    t.check(await pressEnd(t, "b", "第二段。"), "the source's 第二段。 pressed again");
    await t.page.keyboard.type("乙");
    t.check(await waitFor(t, async () => { const text = await f.read("甲.md"); return text.includes("第一段。甲") && text.includes("第二段。左左乙"); }, 12000), "甲 at 第一段。, 乙 after the document view's 左左", say(await f.read("甲.md")));
  } finally {
    await slow.stop();
  }
  t.check(await waitFor(t, () => writesNow(source), 4000), "the source writes");
  // The file can land before the following pane shows the first two edits. Verify
  // the actual click targets before starting a separate handover in the other
  // direction. Once 右 is typed below the two presses still have their original
  // timing, including the immediate typing after each press.
  const caughtUp = await waitFor(t, async () => Boolean(await endOf(t, "a", "第一段。甲") && await endOf(t, "a", "第二段。左左乙")), 6000);
  t.check(caughtUp, "both changes visible in the following document before the next save");
  if (!caughtUp) return;
  // the other way: the source's save held back, the document view pressed twice
  slow = await holdBack(t, (request) => posted(request, "/folder/source-edit"), 2500);
  try {
    t.check(await pressEnd(t, "b", "第二段。左左乙"), "the source's 第二段 line pressed");
    await t.page.keyboard.type("右");
    await t.sleep(250);
    t.check(await pressEnd(t, "a", "第一段。甲"), "the document view's 第一段。甲 pressed");
    await t.page.keyboard.type("丑");
    await t.sleep(200);
    t.check(await pressEnd(t, "a", "第二段。左左乙"), "the document view's 第二段 pressed again");
    await t.page.keyboard.type("丙");
    t.check(await waitFor(t, async () => { const text = await f.read("甲.md"); return text.includes("第一段。甲丑") && text.includes("第二段。左左乙右丙"); }, 12000), "丑 at 第一段。甲, 丙 after the source's 右", say(await f.read("甲.md")));
  } finally {
    await slow.stop();
  }
  t.check(await waitFor(t, async () => (await f.read("甲.md")) === "# 甲\n\n第一段。甲丑\n\n第二段。左左乙右丙\n", 6000), "the file: all of it, nothing else", say(await f.read("甲.md")));
  t.check((await cards(page)) === 0, "no card on the document view");
}

// splitLiveRefused (R10): the source holding a card (its batch met another program's write of the same line: its save held back
// 1.5 s, the file written meanwhile), the document view pressed and typed in: the swap refused (the card), the document view's claim
// given up at once, what was typed said (另一栏还没交出编辑…), never written. Before, the page went on asking till CLAIM_FOR.
export async function splitLiveRefused(t, helpers) {
  const { waitFor } = helpers;
  const m = await mdBeside(t, helpers, "live-refused");
  if (!m) return;
  const { f, source } = m;
  const slow = await holdBack(t, (request) => posted(request, "/folder/source-edit"), 1500);
  try {
    t.check(await pressEnd(t, "b", "第一段。"), "the source's 第一段。 pressed");
    await t.page.keyboard.type("右");
    await t.sleep(300);
    await fs.writeFile(f.file("甲.md"), "# 甲\n\n第一段。（外部）\n\n第二段。\n");
    t.check(await waitFor(t, async () => (await source.evaluate(() => document.querySelectorAll(".tv-conflicts .ge-conflict").length).catch(() => 0)) > 0, 10000), "the source's card: its batch met the other write");
  } finally {
    await slow.stop();
  }
  t.check(await pressEnd(t, "a", "第二段。"), "the document view's 第二段。 pressed");
  const pressed = Date.now();
  await t.page.keyboard.type("左左");
  t.check(await waitFor(t, async () => (await toastWords(t)).includes(NOT_WRITTEN) && (await toastWords(t)).includes("左左"), 4000), "said at once: the words typed not written", await toastWords(t));
  t.check(Date.now() - pressed < 5000, "said before CLAIM_FOR", String(Date.now() - pressed));
  t.check(!(await f.read("甲.md")).includes("左左"), "never written", await f.read("甲.md"));
  const closed = await t.page.evaluate(async () => {
    (await import("/src/workbench/app/state/splitNav.ts")).focusPane("b");
    return (await import("/src/workbench/app/state/sourceView.ts")).leaveSource();
  });
  const now = await state(t);
  t.check(!closed && now.focus === "b" && now.other?.pane === "a" && await source.evaluate(() => Boolean(document.querySelector(".tv-conflicts .ge-conflict"))), "exiting with an unresolved conflict keeps the source and its card", say(now));
}

// splitLiveSlowSave (R11): the source's save held back 2.5 s (its first answer to the handover stored, its second nothing), the
// document view pressed at once after and typed in at the same place: the editor waits for the news of that write before it puts the
// words in (the swap's written: the source wrote in the handover), so no card, every character in order. Three turns.
export async function splitLiveSlowSave(t, helpers) {
  const { waitFor } = helpers;
  const m = await mdBeside(t, helpers, "live-slow");
  if (!m) return;
  const { f, page, source } = m;
  let expect = "第二段。";
  for (const [mine, theirs] of [["甲", "乙"], ["丙", "丁"], ["戊", "己"]]) {
    const slow = await holdBack(t, (request) => posted(request, "/folder/source-edit"), 2500);
    try {
      if (!(await pressEnd(t, "b", "第二段"))) { t.check(false, `${mine}: the source pressed`); break; }
      await t.page.keyboard.type(mine);
      await t.sleep(150);
      if (!(await pressEnd(t, "a", "第二段"))) { t.check(false, `${theirs}: the document view pressed`); break; }
      await t.page.keyboard.type(theirs);
      expect += mine + theirs;
      t.check(await waitFor(t, async () => (await f.read("甲.md")).includes(expect), 12000), `${mine}${theirs}: in the file in order`, say({ expect, file: await f.read("甲.md") }));
    } finally {
      await slow.stop();
    }
    t.check(await waitFor(t, () => writesNow(page), 4000), `${theirs}: the document view writes`);
  }
  t.check((await cards(page)) === 0, "no card on the document view");
  t.check(await waitFor(t, async () => ((await cmText(source)) ?? "").includes(expect), 8000), "the source shows it all", say(await cmText(source)));
}

// Keep the actual save request in flight while the reader clicks back. Exercise both directions, with one writer throughout.
export async function splitLiveBackSaving(t, helpers) {
  const { waitFor } = helpers;
  const m = await mdBeside(t, helpers, "live-back-saving");
  if (!m) return;
  const { f, page, source } = m;
  const expect = { a: "第二段。", b: "第一段。" };
  const exact = async () => (await f.read("甲.md")) === `# 甲\n\n${expect.b}\n\n${expect.a}\n`;
  const turn = async (back, go, frame, other, route, first, mark) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let pending = false;
    const slow = await holdBack(t, (request) => posted(request, route), () => {
      pending = true;
      return gate;
    });
    try {
      t.check(await pressEnd(t, back, expect[back]), `${back}: press in the writer`);
      await t.page.keyboard.type(first);
      const line = expect[back] + first;
      t.check(await pressEnd(t, go, expect[go]), `${go}: press the other pane`);
      t.check(await waitFor(t, () => pending, 3000), `${back}: save request held back`);
      await t.sleep(100);
      t.check(await pressEnd(t, back, line), `${back}: press back while the request is outstanding`);
      await t.page.keyboard.type(mark);
      t.check(await frame.evaluate(() => document.hasFocus()), `${back}: the writer received the click`);
      t.check((await writesNow(frame)) && !(await writesNow(other)), `${back}: no second writer`);
      t.check(await exact(), `${back}: neither edit has reached the file yet`);
      expect[back] = line + mark;
      slow.off();
      release();
      t.check(await waitFor(t, exact, 10000), `${back}: both edits in order and nothing else`, say(await f.read("甲.md")));
      t.check(await waitFor(t, () => writesNow(frame), 4000), `${back}: the same pane writes again`);
    } finally {
      release();
      await slow.stop();
    }
  };
  await turn("b", "a", source, page, "/folder/source-edit", "一", "右");
  t.check(await pressEnd(t, "a", expect.a), "switch to the document view");
  await t.page.keyboard.type("中");
  expect.a += "中";
  t.check(await waitFor(t, async () => (await writesNow(page)) && (await exact()), 8000), "document view took over and saved");
  await turn("a", "b", page, source, "/edit/commit", "二", "左");
}

// splitLiveBackSoon (R12): a character typed in the pane that writes, the pane that follows pressed at once (nothing typed: the swap
// waits for the news of that write before the page pressed writes), then 100 ms after that press the first pane pressed back and a
// character typed: the pane left usable once it answered it follows (no longer inert till the whole swap ended, 200 ms and more), so
// the press and the key land in it, and it takes the right back. Twice from the source, twice from the document view.
export async function splitLiveBackSoon(t, helpers) {
  const { waitFor } = helpers;
  const m = await mdBeside(t, helpers, "live-back");
  if (!m) return;
  const { f, page, source } = m;
  const expect = { a: "第二段。", b: "第一段。" };
  const frameOf = (pane) => (pane === "a" ? page : source);
  const turn = async (go, back, first, mark) => {
    if (!(await pressEnd(t, back, expect[back]))) return void t.check(false, `${mark}: ${back} pressed`);
    await t.page.keyboard.type(first);
    expect[back] += first;
    if (!(await pressEnd(t, go, expect[go]))) return void t.check(false, `${mark}: ${go} pressed`);
    await t.sleep(100);
    if (!(await pressEnd(t, back, expect[back]))) return void t.check(false, `${mark}: ${back} pressed back`);
    await t.page.keyboard.type(mark);
    expect[back] += mark;
    t.check(await waitFor(t, async () => (await f.read("甲.md")).includes(expect[back]), 10000), `${mark}: typed at once after pressing back 100 ms after, in the file`, say({ expect, file: await f.read("甲.md") }));
    t.check(await waitFor(t, () => writesNow(frameOf(back)), 4000), `${mark}: ${back} writes again`);
  };
  await turn("a", "b", "一", "右");
  await turn("a", "b", "二", "又");
  // the document view takes the right, then the same from it
  t.check(await pressEnd(t, "a", expect.a), "the document view pressed");
  await t.page.keyboard.type("中");
  expect.a += "中";
  t.check(await waitFor(t, () => writesNow(page), 4000), "the document view writes");
  await turn("b", "a", "三", "左");
  await turn("b", "a", "四", "再");
  t.check(await waitFor(t, async () => (await f.read("甲.md")) === `# 甲\n\n${expect.b}\n\n${expect.a}\n`, 8000), "the file: every character, nothing else", say({ expect, file: await f.read("甲.md") }));
}

// splitLiveRefusedTyping (the visual check's V1, V4): the document view's words not written (its saves failing), the source pressed:
// the swap refused (said under the source); typed in the source slowly after, a character each 150 ms, twelve: each said with all
// of them (the same notice, with 下载成文件), none lost. The document's warning stays on both panes' strips (the dot of the one shared tab) and on the shared tab
// when folded, even with focus on the source. The server back and the source pressed again: all twelve put in where they were typed.
export async function splitLiveRefusedTyping(t, helpers) {
  const { waitFor } = helpers;
  const m = await mdBeside(t, helpers, "live-refused-typing", ["丁的第一段。", "丁的第二段。"]);
  if (!m) return;
  const { f, page, source } = m;
  t.check(await pressEnd(t, "a", "丁的第二段。"), "the document view pressed");
  await t.page.keyboard.type("左");
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes("丁的第二段。左"), 8000), "左 in the file: the document view writes", await f.read("甲.md"));
  const before = await f.read("甲.md");
  const warning = "离线：修改暂存在浏览器";
  // Each pane's bar is a strip of the one shared tab since 0.5.2 (not the plain bar with its saved-state words): the state is the dot after the tab's name.
  const badges = () => t.page.evaluate(() => ["a", "b"].map((pane) => {
    const bar = document.querySelector(`.report-pane[data-pane="${pane}"] > .topbar.tb-tabbed`);
    if (!bar) return null;
    const dot = bar.querySelector(".doc-tab.active .doc-tab-dot");
    const visible = Boolean(dot) && dot.getClientRects().length > 0 && getComputedStyle(dot).visibility === "visible";
    return { dot: Boolean(dot), text: dot?.getAttribute("aria-label") ?? null, warn: Boolean(dot?.classList.contains("warn")), visible };
  }));
  const warned = async () => (await badges()).every((badge) => badge?.dot && badge.visible && badge.warn && badge.text === warning);
  const fail = await holdBack(t, (request) => posted(request, "/edit/commit"), "fail");
  const typed = "一二三四五六七八九十甲乙";
  try {
    t.check(await pressEnd(t, "a", "丁的第二段。左"), "the document view pressed again");
    await t.page.keyboard.type("离线");
    t.check(await waitFor(t, warned, 8000), "the failed save is visible on both panes' strips", say(await badges()));
    t.check(await pressEnd(t, "b", "丁的第一段。"), "the source pressed");
    t.check(await waitFor(t, async () => (await state(t)).focus === "b", 3000), "the focus on the source");
    await t.sleep(600);
    t.check(await warned(), "both strips still warn with focus on the source", say(await badges()));
    for (const ch of typed) {
      await t.page.keyboard.type(ch);
      await t.sleep(150);
    }
    t.check(await waitFor(t, async () => (await toastWords(t)).includes(`${NOT_WRITTEN}，这里打的字没有写进去：${typed}`), 4000), "all twelve said, in one notice", await toastWords(t));
    t.check(await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].some((node) => node.textContent === "下载成文件")), "下载成文件 offered");
    t.check(!((await cmText(source)) ?? "").includes("一二"), "nothing typed in the source's own text", say(await cmText(source)));
    t.check(await writesNow(page) && await roleOf(source) === "follow" && await f.read("甲.md") === before, "refused handover keeps the document as writer and the file unchanged");
    // One shared tab only appears when folded. Its dot must carry the same warning from the hidden document view.
    const wide = await foldBars(t, waitFor);
    t.check(await t.page.evaluate((warning) => {
      const dot = document.querySelector('.report-pane[data-pane="b"] .doc-tab.active .doc-tab-dot.warn');
      return dot?.getAttribute("aria-label") === warning && dot.getClientRects().length > 0;
    }, warning), "folded: the visible source tab still warns of the document's failed save");
    await wide();
    t.check(await waitFor(t, warned, 3000), "both strips still warn after unfolding", say(await badges()));
  } finally {
    await fail.stop();
  }
  // the server back: the document view's words written; the source pressed again at its line's end: all of it put in
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes("丁的第二段。左离线"), 12000), "the document view's words written once the server is back", await f.read("甲.md"));
  t.check(await pressEnd(t, "b", "丁的第一段。"), "the source pressed again");
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes(`丁的第一段。${typed}`), 10000), "the right come: all twelve in the file where they were typed", await f.read("甲.md"));
  t.check((await f.read("甲.md")) === doc("甲", `丁的第一段。${typed}`, "丁的第二段。左离线"), "each side's text saved exactly once, in its own paragraph", await f.read("甲.md"));
  // Saved is no dot at all on a strip: both strips clear the warning.
  t.check(await waitFor(t, async () => (await badges()).every((badge) => badge && !badge.dot), 5000), "both strips clear the warning (saved: no dot)", say(await badges()));
  t.check(await waitFor(t, async () => !(await toastWords(t)).includes(NOT_WRITTEN), 4000), "the notice taken away", await toastWords(t));
  const errors = t.takeErrors().filter((text) => !/Failed to load resource: net::ERR_FAILED/.test(text)); // (the commits failed on purpose)
  t.check(errors.length === 0, "no page errors but the commits failed on purpose", errors.join(" | "));
}

// splitLiveTableFocus (V2): a CSV's table beside its raw lines: the table's 新建一行 pressed while it follows (its own field for keys its
// document's focus from then on), the raw lines written, then a cell of the table double-clicked and typed in: the keys go to the table
// (the frame given the keyboard, not only its field: it was its document's focus already, and a focus() of it did nothing), the raw
// lines' text untouched (an Enter there split their header line).
export async function splitLiveTableFocus(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "live-table-focus", { "说明.md": doc("说明", "旁边是一张表。"), "people.csv": "名字,年龄\n甲,30\n乙,40\n" });
  if (!f) return;
  await f.made.click("people.csv");
  const table = await faceFrame(t, waitFor, "a", f.ids["people.csv"]);
  if (!table) return void t.check(false, "the table in pane a");
  t.check(await waitFor(t, async () => (await cellOf(table, 0, 1)) === "30", 8000), "the table");
  t.check(await fromMore(t, waitFor, "在右侧打开源码"), "更多 › 在右侧打开源码");
  const raw = await faceFrame(t, waitFor, "b", f.ids["people.csv"], "raw");
  if (!raw) return void t.check(false, "the raw lines in pane b");
  t.check(await waitFor(t, async () => (await gateOf(raw)) === "edit" && (await roleOf(table)) === "follow", 6000), "the raw lines write, the table follows");
  // the table's 新建一行 pressed while it follows (its own field for keys its document's focus from then on)
  const add = await t.page.evaluate(() => {
    const frame = document.querySelector('.report-view[data-pane="a"] > iframe.report-frame:not([data-pending])');
    const node = frame?.contentDocument?.querySelector("button.dv-new");
    if (!node) return null;
    const box = node.getBoundingClientRect();
    const outer = frame.getBoundingClientRect();
    return { x: outer.left + box.left + Math.min(20, box.width / 2), y: outer.top + box.top + box.height / 2 };
  });
  if (!add) return void t.check(false, "the table's 新建一行");
  await t.page.mouse.click(add.x, add.y);
  t.check(await waitFor(t, async () => (await f.read("people.csv")) === "名字,年龄\n甲,30\n乙,40\n,\n", 10000), "新建一行: a row at the end of the file", say(await f.read("people.csv")));
  // Here the first cell has already opened before we switch. Exercise the opposite order below.
  t.check(await waitFor(t, () => table.evaluate(() => document.hasFocus() && document.activeElement?.matches(".dv-editor")), 6000), "新建一行 opened the new row's field");
  t.check(await pressEnd(t, "b", "乙,40"), "the raw line 乙,40 pressed");
  await t.page.keyboard.type("1");
  t.check(await waitFor(t, async () => (await f.read("people.csv")).includes("乙,401"), 10000) && await waitFor(t, () => writesNow(raw), 4000), "the raw lines' edit in the file, the raw lines write", await f.read("people.csv"));
  t.check(await table.evaluate(() => !document.hasFocus() && document.activeElement?.classList.contains("dv-type-catch")).catch(() => false), "the table's field for keys still its document's focus (the frame without the keyboard)", await table.evaluate(() => document.activeElement?.className ?? null).catch(() => null));
  const at = await t.page.evaluate(() => {
    const frame = document.querySelector('.report-view[data-pane="a"] > iframe.report-frame:not([data-pending])');
    const cell = frame?.contentDocument?.querySelector('.dv-row[data-place="1"] .dv-cell[data-col="0"]');
    if (!cell) return null;
    const box = cell.getBoundingClientRect();
    const outer = frame.getBoundingClientRect();
    return { x: outer.left + box.left + box.width / 2, y: outer.top + box.top + box.height / 2 };
  });
  if (!at) return void t.check(false, "the table's 乙");
  await t.page.mouse.click(at.x, at.y, { clickCount: 2 });
  await t.sleep(150);
  t.check(await table.evaluate(() => document.hasFocus()).catch(() => false), "the table's frame has the keyboard");
  await t.page.keyboard.type("戊");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => /\n乙?戊,401\n/.test(await f.read("people.csv")), 10000), "the double-clicked cell typed in, in the file", say(await f.read("people.csv")));
  t.check((await f.read("people.csv")).endsWith("\n,\n"), "新建一行's row still at the end", say(await f.read("people.csv")));
  t.check((await f.read("people.csv")).startsWith("名字,年龄\n"), "the header line untouched", say(await f.read("people.csv")));
  t.check(!((await cmText(raw)) ?? "").includes("戊\n") && !((await cmText(raw)) ?? "").startsWith("名字\n"), "nothing typed in the raw lines' own text", say(await cmText(raw)));

  // The file can be written before the response reaches the table. A press in the raw lines
  // during that interval must not be overtaken by the new row's delayed first-cell editor.
  const before = await f.read("people.csv");
  await table.evaluate(() => {
    const send = window.fetch;
    window.fetch = async (...args) => {
      const response = await send(...args);
      if (String(args[0]).endsWith("/folder/data-edit") && JSON.parse(args[1].body).op?.kind === "insert") {
        window.fetch = send;
        await new Promise((release) => { window.__giveRowAnswer = release; });
      }
      return response;
    };
  });
  try {
    await table.click("button.dv-new");
    t.check(await waitFor(t, () => table.evaluate(() => Boolean(window.__giveRowAnswer))), "second row added, answer held");
    t.check((await f.read("people.csv")) === before + ",\n", "a second blank row on disk");
    t.check(await pressEnd(t, "b", "甲,30"), "moved back to the raw lines before the answer");
    t.check(await raw.evaluate(() => document.hasFocus()), "raw lines have the keyboard before the answer");
  } finally {
    await table.evaluate(() => window.__giveRowAnswer?.());
  }
  t.check(await waitFor(t, () => table.evaluate(() => Boolean(document.querySelector('.dv-row[data-place="3"]')))), "the new row on screen too");
  await table.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))));
  t.check(await waitFor(t, () => writesNow(raw), 5000), "the raw lines have the write side after the answer");
  t.check(await raw.evaluate(() => document.hasFocus()), "the delayed row did not take the keyboard back");
  await t.page.keyboard.type("2");
  const expected = before.replace("甲,30\n", "甲,302\n") + ",\n";
  // Windows can briefly refuse an open while the raw lines replace the file. Keep polling within the same deadline.
  let observed;
  const saved = await waitFor(t, async () => {
    observed = await f.read("people.csv").catch((error) => {
      if (error.code === "EBUSY" && error.syscall === "open") return null;
      throw error;
    });
    return observed === expected;
  }, 10000);
  t.check(saved, "the key saved in the raw line, both new rows still empty", say(observed));
}
