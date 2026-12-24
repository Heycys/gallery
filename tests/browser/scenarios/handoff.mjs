import fs from "node:fs/promises";
import path from "node:path";
import { caretAtEnd, editorText, offlineIn, recordToasts, settledOf, shownFrame, sourceFolder, stamp, storageFullIn, toastsSeen, toggle, unwrittenSaid } from "./source-view.mjs";
import { asKind, makeData, open as openData, pressIn } from "./folder-data.mjs";
import { openSite, webFrames, write as writeFile } from "./folder-web.mjs";

// Handing a file over as the reader changes views (B2; docs/workbench.md "Handing a file over"): one view writes at a time.
// handoffStored     switching views alone writes nothing; the server away as the reader goes to the source view: switched, read only
//                   (its gate read:stored, the frame's data-hand), the line saying the words wait, its 回到文档视图写进去 back to the
//                   document view, which writes them; the source then edits (gate edit).
// handoffHeld       a conflict's card standing, or words kept nowhere (the storage full, the server away): the view not changed,
//                   said, by the top bar's switch and by the address alike (the address back, no 没有找到).
// handoffAgentWrote a batch on its way as the reader switches: waited for (the switch busy meanwhile, faded from the press on: words
//                   not written yet, the visual check of 2026-12-16; no 150 ms wait as for a handover with nothing to wait for; on every frame till the
//                   pressed one, none gone between), the source view showing the
//                   words as it opens; an Agent's write during that wait: the file and the source view hold both, nothing written
//                   over it; the source back to the document view as the Agent writes: the Agent's shown, nothing written.
// handoffTwoDrafts  the document view open in another window: the source view reads (editor-open), edits once it closed; a crash
//                   buffer left (the workbench reloaded, no hand): the source reads (drafts); words a closed source view left too:
//                   the document view goes first (the review's medium: the two views' buttons no longer send the reader round and
//                   round), its line's 回到文档视图写进去 writing the crash buffer, the source view's words not; then held read only
//                   (?hold=source&why=drafts) for those, their card on it; its 回到源码视图写进去: a source view that may write (gate
//                   edit), the words on its own kept card (B3: 找回 offered), the switch back refused while the card stands; 丢掉
//                   there: the document view edits, the dropped words never written.
// handoffDataStay   a CSV's table, 原文 pressed: a conflict's card: not switched, said to settle the card (never the storage), the
//                   card still there and 保留我的 writing it; words typed for a row not read yet (its window held): not switched, said
//                   they wait for the row, never dropped to a card (页面就关了), written once the row came.
// handoffWebInplace a plain page's heading double-clicked and typed in where it stands, 更多 › 切换为源码视图 (hi-inplace, 3.10 of
//                   its plan): no 待保存 by the file's name while it is edited (nor the top bar's tools moved), the switch saves the
//                   words first (prepare-close's hold) and is made, nothing said, nothing given back as a file.

const SHOTS = process.env.GALLERY_HANDOFF_SHOTS ?? "";
async function shots(t, name, frame = null) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.sleep(600);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-light.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await frame?.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))).catch(() => {});
  await t.sleep(500);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-dark.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

const TEXT = `# 长文\n\n${Array.from({ length: 12 }, (_, index) => `段落 ${index + 1}：一些字。`).join("\n\n")}\n`;
const gateOf = (frame) => frame.evaluate(() => document.documentElement.dataset.editGate ?? null).catch(() => null);
const handOfShown = (t) => t.page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending])")?.getAttribute("data-hand") ?? null);
// The top bar's 源码 × (only in the source view, the user 2026-12-16: none in the document view, null) and whether it waits for a
// handover (B2; on the way there it stands faded, not pressed, as 更多 › 切换为源码视图 waits).
const pressed = (t) => t.page.evaluate(() => document.querySelector('.topbar button[data-face="source"]')?.getAttribute("aria-pressed") ?? null);
const busy = (t) => t.page.evaluate(() => document.querySelector('.topbar button[data-face="source"]')?.getAttribute("aria-busy") === "true");
// The frame of doc `id`'s document view in the report area (its address the plain one, or ?hold= where it is held) once ready.
async function documentFrame(t, waitFor, id, { held = null, timeout = 15000 } = {}) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (frame.isDetached() || frame.parentFrame() !== t.page.mainFrame()) continue;
      const url = frame.url();
      if (!url.includes(`/generated/${id}.html`) || url.includes("?view=")) continue;
      if (held !== null && url.includes("?hold=") !== held) continue;
      const shown = await frame.evaluate(() => window.frameElement && !window.frameElement.hasAttribute("data-pending") && document.documentElement.hasAttribute("data-doc-ready")).catch(() => false);
      if (shown) {
        found = frame;
        return true;
      }
    }
    return false;
  }, timeout);
  return found;
}
// Commits of the frame held back `ms` before they go (a batch on its way as the reader switches).
const slowCommits = (frame, ms) => frame.evaluate((ms) => {
  window.__realFetch ??= window.fetch;
  window.fetch = (url, init) => (String(url).includes("/__gallery/edit/commit") ? new Promise((resolve) => setTimeout(resolve, ms)).then(() => window.__realFetch(url, init)) : window.__realFetch(url, init));
}, ms);

async function opened(t, { openHome, waitFor, workbenchPost }, name) {
  const made = await sourceFolder(t, { openHome, workbenchPost }, name, { "长文.md": TEXT });
  const file = path.join(made.root, "长文.md");
  await made.click("长文.md");
  const id = await made.idOf("长文.md");
  let doc = await shownFrame(t, waitFor, id);
  t.check(Boolean(doc), "the document view shows");
  if (!doc) return null;
  await t.sleep(1500); // what the document page keeps as it opens, settled
  doc = await shownFrame(t, waitFor, id);
  return doc ? { ...made, file, id, doc, inFile: async (words) => (await fs.readFile(file, "utf8")).includes(words) } : null;
}

export async function handoffStored(t, { openHome, waitFor, workbenchPost }) {
  const at = await opened(t, { openHome, waitFor, workbenchPost }, "stored");
  if (!at) return;
  const { file, id, inFile } = at;
  // Switching views alone writes nothing.
  const before = await settledOf(t, file, id);
  for (const on of [false, true, false, true]) {
    t.check(await toggle(t, "source", on), `源码 pressed (${on ? "back" : "there"})`);
    t.check(Boolean(on ? await shownFrame(t, waitFor, id) : await shownFrame(t, waitFor, id, "source")), on ? "the document view" : "the source view");
    await t.sleep(400);
  }
  t.check((await stamp(file)) === before.file, "views switched four times: the file's bytes and time unchanged");
  let doc = await shownFrame(t, waitFor, id);
  if (!doc) return void t.check(false, "the document view again");
  await t.sleep(800);
  doc = await shownFrame(t, waitFor, id);
  // The server away: the words in the crash buffer (stored), the switch made, the source view read only and saying so.
  await recordToasts(t);
  await offlineIn(doc, true);
  t.check(await caretAtEnd(doc, "段落 5："), "the caret at the end of 段落 5");
  await t.page.keyboard.type("断网时打的字");
  await t.sleep(400);
  t.check(await toggle(t, "source", false), "源码 pressed with the server away");
  const source = await shownFrame(t, waitFor, id, "source");
  t.check(Boolean(source), "switched: the source view");
  if (!source) return;
  const hand = await handOfShown(t);
  t.check(/"grant":"read"/.test(hand ?? "") && /"why":"stored"/.test(hand ?? ""), "the frame handed read (stored)", String(hand));
  t.check(await waitFor(t, async () => (await gateOf(source)) === "read:stored", 5000), "its gate: read, stored", String(await gateOf(source)));
  t.check(!(await editorText(source)).includes("断网时打的字") && !(await inFile("断网时打的字")), "the words neither in the source nor in the file");
  t.check(await waitFor(t, async () => /回到文档视图/.test((await unwrittenSaid(source)) ?? ""), 8000), "the line saying they wait", String(await unwrittenSaid(source)));
  const button = () => source.evaluate(() => [...document.querySelectorAll("[data-tv-unwritten] button")].map((node) => node.textContent).join(","));
  t.check((await button()) === "回到文档视图写进去", "its button 回到文档视图写进去", await button());
  await shots(t, "handoff-stored", source);
  // Its button: the document view, which writes them.
  await source.evaluate(() => document.querySelector("[data-tv-unwritten] button").click());
  const back = await shownFrame(t, waitFor, id);
  t.check(Boolean(back) && (await pressed(t)) === null, "the button: the document view");
  t.check(await waitFor(t, () => inFile("断网时打的字"), 15000), "the document view wrote them into the file");
  if (!back) return;
  await t.sleep(800);
  t.check(await toggle(t, "source", false), "源码 pressed again");
  const after = await shownFrame(t, waitFor, id, "source");
  t.check(Boolean(after) && (await waitFor(t, async () => (await editorText(after))?.includes("断网时打的字"), 8000)), "the source with the words");
  if (after) {
    t.check(await waitFor(t, async () => (await gateOf(after)) === "edit", 8000), "nothing waits, no editor tab open: its gate edit", String(await gateOf(after)));
    t.check((await unwrittenSaid(after)) === null, "no line", String(await unwrittenSaid(after)));
  }
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function handoffHeld(t, { openHome, waitFor, workbenchPost }) {
  const at = await opened(t, { openHome, waitFor, workbenchPost }, "held");
  if (!at) return;
  const { file, id, folder, doc } = at;
  await recordToasts(t);
  // A conflict: the reader's words and the Agent's in the same paragraph, the reader's written as the server is back.
  await offlineIn(doc, true);
  t.check(await caretAtEnd(doc, "段落 3："), "the caret at the end of 段落 3");
  await t.page.keyboard.type("读者改的");
  await t.sleep(500);
  await fs.writeFile(file, TEXT.replace("段落 3：一些字。", "段落 3：Agent 改过的字。"));
  await t.sleep(1500);
  await offlineIn(doc, false);
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("KeyS");
  await t.page.keyboard.up("Control");
  const card = () => doc.evaluate(() => document.documentElement.getAttribute("data-ge-save")).catch(() => null);
  t.check(await waitFor(t, async () => (await card()) === "held", 15000), "a card stands", String(await card()));
  // The top bar's switch: not switched, said why.
  t.check(await toggle(t, "source", false), "源码 pressed with a card standing");
  t.check(await waitFor(t, async () => (await toastsSeen(t)).some((words) => /卡片/.test(words)), 8000), "said: settle the card first", JSON.stringify(await toastsSeen(t)));
  await t.sleep(1500);
  t.check((await pressed(t)) === null && !(await t.page.evaluate(() => location.hash)).includes("?view="), "still the document view, its address", await t.page.evaluate(() => location.hash));
  t.check(Boolean(await shownFrame(t, waitFor, id, null, 2000)) && !(await shownFrame(t, waitFor, id, "source", 1000)), "no source view shown");
  t.check((await card()) === "held", "the card still on the page (it was not readied to go)", String(await card()));
  await shots(t, "handoff-held", doc);
  // The address asking for the source view: the same, the address back, never 没有找到.
  await t.page.evaluate(({ folder, id }) => { location.hash = `#~${folder}/${id}?view=source`; }, { folder: folder.id, id });
  t.check(await waitFor(t, async () => !(await t.page.evaluate(() => location.hash)).includes("?view="), 8000), "the address back to the document view", await t.page.evaluate(() => location.hash));
  t.check(!(await toastsSeen(t)).some((words) => /没有找到/.test(words)), "never 没有找到", JSON.stringify(await toastsSeen(t)));
  // The words kept nowhere (the server away, the browser's storage full): not switched either.
  const keep = await shownFrame(t, waitFor, id);
  if (!keep) return void t.check(false, "the document view");
  await offlineIn(keep, true);
  await storageFullIn(keep);
  t.check(await caretAtEnd(keep, "段落 7："), "the caret at the end of 段落 7");
  await t.page.keyboard.type("存不下的字");
  await t.sleep(400);
  t.check(await toggle(t, "source", false), "源码 pressed with the storage full");
  t.check(await waitFor(t, async () => (await toastsSeen(t)).some((words) => /没能留下/.test(words) && /先不换/.test(words)), 6000), "said: kept nowhere, not switched", JSON.stringify(await toastsSeen(t)));
  await t.sleep(1000);
  t.check((await pressed(t)) === null, "still the document view");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function handoffAgentWrote(t, { openHome, waitFor, workbenchPost }) {
  const at = await opened(t, { openHome, waitFor, workbenchPost }, "agent");
  if (!at) return;
  const { file, id, inFile } = at;
  let doc = at.doc;
  // A batch on its way (its commit 2.5 s late): the switch waits for it, busy meanwhile; the source shows the words as it opens.
  await slowCommits(doc, 3500);
  t.check(await caretAtEnd(doc, "段落 4："), "the caret at the end of 段落 4");
  await t.page.keyboard.type("在途的字");
  t.check(await toggle(t, "source", false), "源码 pressed with the batch on its way");
  // The faded 源码 × from the press on (its words not written yet: a wait sure to come), not 150 ms later.
  const fadedAt = await t.page.evaluate(() => new Promise((resolve) => {
    const step = () => {
      if (document.querySelector('.topbar .tb-source-chip[aria-busy="true"]')) return resolve(Math.round(performance.now() - window.__pressedAt));
      if (performance.now() - window.__pressedAt > 1500) return resolve(null);
      requestAnimationFrame(step);
    };
    step();
  }));
  t.check(fadedAt !== null && fadedAt < 120, "the faded 源码 × within 120 ms of the press (words to write: no 150 ms wait)", String(fadedAt));
  // From the faded to the pressed: a 源码 × on every frame (none gone as the handover is over and the address not yet changed).
  await t.page.evaluate(() => {
    const gaps = [];
    window.__chipGaps = gaps;
    const step = () => {
      const chip = document.querySelector(".topbar .tb-source-chip");
      if (!chip) gaps.push(Math.round(performance.now() - window.__pressedAt));
      if (chip?.getAttribute("aria-pressed") === "true" || performance.now() - window.__pressedAt > 12000) return;
      requestAnimationFrame(step);
    };
    step();
  });
  await t.sleep(400);
  t.check(await busy(t), "the switch busy as it waits");
  if (SHOTS) {
    // The top bar as it waits (light, then dark at once: the wait is short).
    const clip = { x: 760, y: 0, width: 520, height: 46 };
    await t.page.screenshot({ path: path.join(SHOTS, "handoff-busy-light.png"), clip });
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await t.sleep(150);
    await t.page.screenshot({ path: path.join(SHOTS, "handoff-busy-dark.png"), clip });
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  }
  const source = await shownFrame(t, waitFor, id, "source", 10000);
  t.check(Boolean(source), "the source view once written");
  if (!source) return;
  const gaps = await t.page.evaluate(() => window.__chipGaps);
  t.check(gaps.length === 0, "a 源码 × on every frame from the faded to the pressed", JSON.stringify(gaps.slice(0, 5)));
  t.check((await editorText(source))?.includes("在途的字"), "its words in the source as it opens (written first)", (await editorText(source))?.slice(0, 120));
  t.check(await inFile("在途的字") && !(await busy(t)), "in the file; the switch no longer busy");
  t.check((await unwrittenSaid(source)) === null, "no line: nothing waits");
  // An Agent's write as the batch waits: both in the file and the source, nothing written over the Agent's.
  t.check(await toggle(t, "source", true), "源码 pressed: the document view");
  doc = await shownFrame(t, waitFor, id);
  if (!doc) return void t.check(false, "the document view again");
  await t.sleep(800);
  await slowCommits(doc, 2500);
  t.check(await caretAtEnd(doc, "段落 8："), "the caret at the end of 段落 8");
  await t.page.keyboard.type("第二次在途");
  t.check(await toggle(t, "source", false), "源码 pressed with the batch on its way");
  await t.sleep(600);
  await fs.writeFile(file, `${await fs.readFile(file, "utf8")}\nAgent 交接时写的一段。\n`);
  const during = await shownFrame(t, waitFor, id, "source", 12000);
  t.check(Boolean(during), "the source view");
  if (!during) return;
  t.check(await waitFor(t, async () => {
    const shown = (await editorText(during)) ?? "";
    return shown.includes("Agent 交接时写的一段。") && shown.includes("第二次在途");
  }, 10000), "the source view: the Agent's and the reader's", (await editorText(during))?.slice(-160));
  const text = await fs.readFile(file, "utf8");
  t.check(text.includes("Agent 交接时写的一段。") && text.includes("第二次在途"), "the file: both", text.slice(-160));
  // The source back to the document view as the Agent writes: the Agent's shown, nothing written over it.
  await t.sleep(1500);
  const agent = `${await fs.readFile(file, "utf8")}\nAgent 又写的一段。\n`;
  await fs.writeFile(file, agent);
  t.check(await toggle(t, "source", true), "源码 pressed: the document view as the Agent writes");
  const back = await shownFrame(t, waitFor, id);
  t.check(Boolean(back) && (await waitFor(t, () => back.evaluate(() => document.body.textContent.includes("Agent 又写的一段。")).catch(() => false), 10000)), "the document view shows the Agent's");
  await t.sleep(2000);
  t.check((await fs.readFile(file, "utf8")) === agent, "the file the Agent's bytes, nothing written over them");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function handoffTwoDrafts(t, { openHome, waitFor, workbenchPost }) {
  const at = await opened(t, { openHome, waitFor, workbenchPost }, "drafts");
  if (!at) return;
  const { file, id, folder, inFile } = at;
  // The document view open in another window: the source view reads (editor-open), and edits once it closed.
  const other = await t.page.browserContext().newPage();
  await other.goto(`${t.page.url().split("#")[0]}#~${folder.id}/${id}`, { waitUntil: "load" });
  const otherReady = await waitFor(t, async () => {
    for (const frame of other.frames()) {
      if (frame.url().includes(`/generated/${id}.html`) && (await frame.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => false))) return true;
    }
    return false;
  }, 20000);
  t.check(otherReady, "the document view in another window");
  await t.page.bringToFront();
  t.check(await toggle(t, "source", false), "源码 pressed");
  let source = await shownFrame(t, waitFor, id, "source");
  if (!source) return void t.check(false, "the source view");
  await t.sleep(5000);
  t.check((await gateOf(source)) === "read:editor-open", "the document view open in another window: read (editor-open)", String(await gateOf(source)));
  await other.close();
  t.check(await waitFor(t, async () => (await gateOf(source)) === "edit", 8000), "that window closed: edit", String(await gateOf(source)));
  // A crash buffer left (the server away as the reader switched; the workbench loaded again: no hand): the source reads (drafts).
  t.check(await toggle(t, "source", true), "源码 pressed: the document view");
  const doc = await shownFrame(t, waitFor, id);
  if (!doc) return void t.check(false, "the document view");
  await t.sleep(800);
  await offlineIn(doc, true);
  t.check(await caretAtEnd(doc, "段落 6："), "the caret at the end of 段落 6");
  await t.page.keyboard.type("残留的字");
  await t.sleep(400);
  t.check(await toggle(t, "source", false), "源码 pressed with the server away");
  t.check(Boolean(await shownFrame(t, waitFor, id, "source")), "the source view");
  await t.page.reload();
  source = await shownFrame(t, waitFor, id, "source");
  if (!source) return void t.check(false, "reloaded: the source view");
  t.check((await handOfShown(t)) === null, "reloaded: no hand");
  t.check(await waitFor(t, async () => (await gateOf(source)) === "read:drafts", 8000), "a crash buffer left: read (drafts)", String(await gateOf(source)));
  t.check(await waitFor(t, async () => /回到文档视图/.test((await unwrittenSaid(source)) ?? ""), 8000), "the line saying they wait");
  // Words a source view no longer open left too (as B3's leaves them): the document view goes first, its crash buffer written,
  // the source view's words not; never a round from one view's button to the other's and back (the review's medium).
  const keptKey = `gallery-text-kept:${id}:gone1:left`;
  await source.evaluate((key, id) => localStorage.setItem(key, JSON.stringify({ v: 1, slug: id, page: "gone1", kind: "left", at: Date.now(), base: "", after: "", text: "源码视图留下的字" })), keptKey, id);
  await source.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: null })));
  await t.sleep(2500);
  t.check((await gateOf(source)) === "read:drafts", "both left: the source view reads (the document view goes first)", String(await gateOf(source)));
  const sourceButton = () => source.evaluate(() => [...document.querySelectorAll("[data-tv-unwritten] button")].map((node) => node.textContent).join(","));
  t.check((await sourceButton()) === "回到文档视图写进去", "its line's 回到文档视图写进去", await sourceButton());
  await source.evaluate(() => document.querySelector("[data-tv-unwritten] button").click());
  t.check(await waitFor(t, () => inFile("残留的字"), 20000), "its button: the document view, which wrote its crash buffer (it goes first)");
  t.check(!(await inFile("源码视图留下的字")) && (await t.page.evaluate((key) => localStorage.getItem(key), keptKey)) !== null, "the source view's words not written, still kept");
  // Its own written, the document view held read only for the source view's words (as it opens again).
  const held = await documentFrame(t, waitFor, id, { held: true, timeout: 20000 });
  t.check(Boolean(held), "then the document view held read only (?hold=source)", held?.url());
  if (!held) return;
  t.check(held.url().includes("hold=source") && held.url().includes("why=drafts"), "held for the source view's drafts", held.url());
  const banner = () => held.evaluate(() => document.querySelector('[data-folder-banner="held"]')?.textContent ?? null).catch(() => null);
  t.check(/源码视图留下了/.test((await banner()) ?? "") && /回到源码视图写进去/.test((await banner()) ?? ""), "its line: why, and 回到源码视图写进去", String(await banner()));
  const cardText = () => held.evaluate(() => document.querySelector('.tv-conflicts [data-tv-card="kept"]')?.textContent ?? "").catch(() => "");
  t.check(await waitFor(t, async () => (await cardText()).includes("源码视图留下的字"), 8000), "the source view's words on its card", await cardText());
  t.check(!(await held.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")).catch(() => true)), "no editor");
  await shots(t, "handoff-two-drafts", held);
  const fixed = await stamp(file);
  await t.sleep(2000);
  t.check((await stamp(file)) === fixed && !(await inFile("源码视图留下的字")), "held: nothing more written");
  // Its 回到源码视图写进去: a source view that may write them (gate edit), never one that sends the reader back.
  await held.evaluate(() => document.querySelector('[data-folder-banner="held"] button')?.click());
  const there = await shownFrame(t, waitFor, id, "source");
  t.check(Boolean(there), "its button: the source view");
  if (!there) return;
  t.check(await waitFor(t, async () => (await gateOf(there)) === "edit", 8000), "the source view may write (gate edit), not read:drafts", String(await gateOf(there)));
  t.check((await unwrittenSaid(there)) === null, "no line sending the reader back", String(await unwrittenSaid(there)));
  // The source view edits (B3): its kept card there, 找回 offered; the switch back refused while it stands (a card: B2's stay).
  const keptActs = () => there.evaluate(() => [...document.querySelectorAll('.tv-conflicts [data-tv-card="kept"] [data-tv-act]')].map((node) => node.dataset.tvAct).join(",")).catch(() => "");
  t.check(await waitFor(t, async () => (await keptActs()).startsWith("restore,drop"), 8000), "the source view shows them on its kept card, 找回 offered", await keptActs());
  await recordToasts(t);
  t.check(await toggle(t, "source", true), "源码 pressed with the card standing");
  t.check(await waitFor(t, async () => (await toastsSeen(t)).some((words) => /卡片/.test(words)), 8000), "said: settle the card first", JSON.stringify(await toastsSeen(t)));
  t.check((await pressed(t)) === "true" && Boolean(await shownFrame(t, waitFor, id, "source", 3000)), "still the source view");
  // 丢掉 on the source view's card: the document view edits; the dropped words never written.
  await there.evaluate(() => document.querySelector('.tv-conflicts [data-tv-card="kept"] [data-tv-act="drop"]').click());
  t.check(await waitFor(t, async () => (await keptActs()) === "", 6000), "dropped: no card");
  t.check(await toggle(t, "source", true), "源码 pressed: the document view");
  const editing = await documentFrame(t, waitFor, id, { held: false, timeout: 20000 });
  const framesSaid = async () => JSON.stringify(await Promise.all(t.page.frames().filter((frame) => !frame.isDetached() && frame.parentFrame() === t.page.mainFrame()).map(async (frame) => ({ url: frame.url(), state: await frame.evaluate(() => ({ pending: window.frameElement?.hasAttribute("data-pending"), ready: document.documentElement.hasAttribute("data-doc-ready"), editing: document.documentElement.hasAttribute("data-ge-editing") })).catch((error) => String(error)) }))));
  t.check(Boolean(editing), "dropped: the document view, not held", await framesSaid());
  await t.sleep(1500);
  t.check(!(await inFile("源码视图留下的字")) && (await t.page.evaluate((key) => localStorage.getItem(key), keptKey)) === null, "the dropped ones gone, not written");
  t.check(await inFile("残留的字"), "the document view's words stay written");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

// ---------- pages that edit otherwise: a plain page's words edited in place (hi-inplace), a data file's cells (the review's high) ----------

const shownSrc = (t) => t.page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending])")?.src.replace("?ahead", "") ?? "");

const CARD_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>页</title></head><body><h2 id="x1">基础版</h2><p id="x2">别的字</p><script>document.body.dataset.ready = "1";</script></body></html>\n`;
// What the top bar says by the file's name (the session's badge) and where its tools stand (id@x).
const topNow = (t) => t.page.evaluate(() => ({
  badge: document.querySelector(".topbar .session-badge")?.textContent ?? null,
  tools: [...document.querySelectorAll(".topbar .tb-data [data-tool]")].map((node) => `${node.dataset.tool}@${Math.round(node.getBoundingClientRect().left * 10) / 10}`),
}));

export async function handoffWebInplace(t, helpers) {
  const { waitFor } = helpers;
  const site = { root: path.join(t.root, "webinplace"), id: null };
  const file = path.join(site.root, "页.html");
  await writeFile(file, CARD_PAGE);
  const doc = await openSite(t, helpers, site, "页.html");
  const frames = await webFrames(t, waitFor, site, doc);
  t.check(Boolean(frames), "opened");
  if (!frames) return;
  await recordToasts(t);
  t.check(await waitFor(t, async () => (await topNow(t)).tools.some((tool) => tool.startsWith("width@")), 8000), "the top bar's tools", JSON.stringify(await topNow(t)));
  await t.sleep(600);
  const before = await topNow(t);
  t.check(before.badge === null, "nothing waits: no word by the file's name", JSON.stringify(before));
  // The heading double-clicked: the caret in it, where it stands.
  const box = await (await frames.inner.frameElement()).boundingBox();
  const at = await frames.inner.evaluate(() => {
    const text = document.querySelector("#x1").firstChild;
    const range = document.createRange();
    range.setStart(text, 1);
    range.setEnd(text, 2);
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await t.page.mouse.click(box.x + at.x, box.y + at.y, { count: 2 });
  t.check(await waitFor(t, () => frames.inner.evaluate(() => document.activeElement?.id === "x1" && document.activeElement.isContentEditable).catch(() => false), 4000), "double-clicked: edited where it stands");
  await t.sleep(400);
  t.check((await topNow(t)).badge === null, "editing, nothing typed: no word by the file's name", JSON.stringify(await topNow(t)));
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("（改）");
  await t.sleep(600);
  const typed = await topNow(t);
  t.check(typed.badge === null, "typed: still no word by the file's name (no 待保存 while words are edited in place)", JSON.stringify(typed));
  t.check(typed.tools.join() === before.tools.join(), "the top bar's tools where they stood", `${before.tools} -> ${typed.tools}`);
  // 更多 › 切换为源码视图 over them: the words saved first (prepare-close's hold), then switched; nothing said, nothing given back.
  t.check(await toggle(t, "source", false), "更多 › 切换为源码视图", await t.page.evaluate(() => window.__toggleSaid ?? ""));
  const written = CARD_PAGE.replace("基础版</h2>", "基础版（改）</h2>");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === written, 8000), "the words written as the switch asked", await fs.readFile(file, "utf8"));
  const source = await shownFrame(t, waitFor, doc, "source", 12000);
  t.check(Boolean(source), "switched", await shownSrc(t));
  t.check(!(await toastsSeen(t)).some((words) => /先不换|刚才那个网页/.test(words)), "no toast of words not switched or given back", JSON.stringify(await toastsSeen(t)));
  const errors = t.takeErrors().filter((text) => !/Content Security Policy|Refused to|Failed to load resource|status of 4\d\d/i.test(text));
  t.check(errors.length === 0, "no page error", errors.join(" | ").slice(0, 400));
}

export async function handoffDataStay(t, helpers) {
  const { waitFor } = helpers;
  const folder = await makeData(t, "datastay");
  const file = path.join(folder.root, "orders.csv");
  const frame = await openData(t, helpers, folder, "orders.csv");
  t.check(Boolean(frame), "the CSV's table");
  if (!frame) return;
  await recordToasts(t);
  // A conflict's card: the same cell written outside while its field was open.
  t.check(await asKind(t, waitFor, frame, 1), "城市 as words");
  const cell = '.dv-row[data-place="4"] .dv-cell[data-col="1"]';
  await pressIn(t, frame, cell, { dx: 12 });
  t.check(await waitFor(t, () => frame.evaluate((selector) => Boolean(document.querySelector(`${selector} .dv-editor`)), cell), 3000), "its field open");
  await t.page.keyboard.press("End");
  await t.page.keyboard.type("B");
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("\r\n5,北京,", "\r\n5,外部的城市,"));
  await t.sleep(1200);
  await t.page.keyboard.press("Enter");
  const card = () => frame.evaluate(() => document.querySelector(".ge-conflicts .ge-conflict p")?.textContent ?? null).catch(() => null);
  t.check(await waitFor(t, async () => /第 5 行/.test((await card()) ?? ""), 5000), "a conflict's card", String(await card()));
  t.check(await toggle(t, "raw", false), "原文 pressed with the card standing");
  t.check(await waitFor(t, async () => (await toastsSeen(t)).some((words) => /先不换|再换/.test(words)), 8000), "said: not switched", JSON.stringify(await toastsSeen(t)));
  const said = (await toastsSeen(t)).find((words) => /先不换|再换/.test(words)) ?? "";
  t.check(/卡片/.test(said) && !/存储空间|没能留下/.test(said), "said: settle the card first, never that the storage is full", said);
  await t.sleep(1000);
  t.check(!(await shownSrc(t)).includes("?view=raw"), "still the table", await shownSrc(t));
  t.check(/第 5 行/.test((await card()) ?? ""), "the card still there");
  await frame.evaluate(() => [...document.querySelectorAll(".ge-conflict .ge-btn")].find((node) => node.textContent === "保留我的")?.click());
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")).includes("\r\n5,北京B,"), 5000), "保留我的: written (the page edits on)");
  // Words typed for a row not read yet (its window held): not switched, said they wait for it, never dropped; written once it came.
  const root = path.join(t.root, "datawait");
  const rows = path.join(root, "rows.csv");
  const text = `${["编号,名称,城市", ...Array.from({ length: 1500 }, (_, at) => `${at + 1},名${at + 1},${["上海", "北京", "广州"][at % 3]}`)].join("\r\n")}\r\n`;
  await writeFile(rows, text);
  const big = await openData(t, helpers, { root, id: null }, "rows.csv");
  t.check(Boolean(big), "1,500 rows");
  if (!big) return;
  await recordToasts(t);
  await pressIn(t, big, '.dv-row[data-place="1"] .dv-cell[data-col="1"]', { dx: 12 });
  await waitFor(t, () => big.evaluate(() => Boolean(document.querySelector(".dv-cell.editing .dv-editor"))), 3000);
  await t.page.keyboard.press("Escape");
  await big.evaluate(() => {
    window.__realFetch = window.fetch.bind(window);
    window.__held = [];
    window.__hold = true;
    window.fetch = (url, options) => (window.__hold && String(url).includes("/__gallery/folder/rows") ? new Promise((resolve) => window.__held.push(() => resolve(window.__realFetch(url, options)))) : window.__realFetch(url, options));
  });
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("ArrowDown");
  await t.page.keyboard.up("Control");
  for (let up = 0; up < 3; up++) await t.page.keyboard.press("ArrowUp");
  const cursorAt = () => big.evaluate(() => {
    const at = document.querySelector(".dv-cell[data-cursor]");
    return at ? `${at.closest(".dv-row").dataset.place}:${at.dataset.col}` : null;
  });
  t.check(await waitFor(t, async () => (await cursorAt()) === "1496:1", 3000), "Ctrl+↓ and ↑ three times: row 1,497, not read (held)", String(await cursorAt()));
  await t.page.keyboard.type("ab");
  const waiting = () => big.evaluate(() => {
    const at = document.querySelector('.dv-row.wait[data-place="1496"] .dv-cell[data-col="1"]');
    return at ? { typed: at.querySelector(".dv-typed")?.textContent ?? null, mark: at.querySelector(".dv-wait-mark")?.textContent ?? null } : null;
  }).catch(() => null);
  t.check(await waitFor(t, async () => (await waiting())?.typed === "ab", 3000), "the waiting cell: ab, 等待中", JSON.stringify(await waiting()));
  t.check(await toggle(t, "raw", false), "原文 pressed with the words waiting for their row");
  t.check(await waitFor(t, async () => (await toastsSeen(t)).some((words) => /先不换/.test(words)), 8000), "said: not switched", JSON.stringify(await toastsSeen(t)));
  const waits = (await toastsSeen(t)).find((words) => /先不换/.test(words)) ?? "";
  t.check(/稍等/.test(waits) && !/存储空间|没能留下|页面就关了/.test(waits), "said to wait a moment", waits);
  await t.sleep(1000);
  t.check(!(await shownSrc(t)).includes("?view=raw"), "still the table");
  const still = await waiting();
  t.check(still?.typed === "ab" && still.mark === "等待中", "the words still waiting for their row", JSON.stringify(still));
  t.check(!(await big.evaluate(() => Boolean(document.querySelector(".ge-conflicts .ge-conflict"))).catch(() => true)), "never dropped to a card (页面就关了)");
  await big.evaluate(() => {
    window.__hold = false;
    for (const go of window.__held.splice(0)) go();
  });
  t.check(await waitFor(t, () => big.evaluate(() => document.querySelector(".dv-cell.editing .dv-editor")?.value === "ab"), 6000), "its row came: the field open with ab");
  await big.focus(".dv-cell.editing .dv-editor");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(rows, "utf8")).includes("\r\n1497,ab,"), 6000), "ab written into row 1,497");
}
