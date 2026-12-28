import { showAlternate } from "../menu-alternate.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { askedOf, bySide, doc, keysIn, move, opened, origin, panes, pressAtEnd, pressClose, say, shots, state } from "./split-view-nav.mjs";

// One file in two panes (SV6 of the split view's plan: src/workbench/app/state/splitNav.ts openToSide, navigation.ts goTo's
// sideBySide and ownIntent, split.ts reconcile, features/topbar/sideFaces.ts, state/splitHand.ts; the pages' side: text-view/gate.mjs,
// src/editor/page/split-follow.mjs, data-view/table-here.mjs, shared/handover.mjs draftsGate "raw"; docs/workbench.md "Split view, one
// file twice", "Split view, the writer follows the focus"). A browser told it is the desktop app's window (split-view-nav.mjs fakeDesktop).
// splitSameFileGate:
//   - a Markdown document, 更多 › 在右侧打开源码: its source in the right pane, the focus there; the document view's page stays (not
//     loaded again, never asked to leave), a strip of the one tab in each pane's bar (plain bars until 0.5.2); the source writes (`edit`, can be typed in), the document view
//     follows (its root's data-split-role), no line on either page; words typed in the document view are in the file and the source shows
//     them (it follows now);
//   - another file opened in the focus pane: its own tab, source dismissed, the original view retained in the previous tab;
//     the table cannot open its raw view beside it until only one tab remains;
//   - a CSV's table, 更多 › 在右侧打开源码: its raw lines in the other pane, writing, the table following, nothing said in the top bar;
//     the table's side closed: the raw lines still edit, the words typed then written;
//   - the table opened in another window of the browser: the raw lines read within 4 s; that window closed: they edit again.
// splitSameFileMoved: the document beside its source moved to another folder and back (the tab follows its file: the other pane, the
//   same tab, follows the new entry too, split.ts reconcile; the move opens the new entry in the focus pane's view, commands.ts
//   moveFolderEntryAcross), with the focus on either view: both pages on the new entry, none 找不到, the focus where it was.
// GALLERY_TEST_SHOTS=<folder>: pictures (light and dark): the document beside its source, the table beside its raw lines.

const gateOf = (frame) => frame.evaluate(() => document.documentElement.dataset.editGate ?? null).catch(() => null);
const roleOf = (frame) => frame.evaluate(() => document.documentElement.dataset.splitRole ?? null).catch(() => null);
// A line about the other pane on the page (none since split-live: the pane beside just follows).
const besideLine = (frame) => frame.evaluate(() => {
  const line = document.querySelector("[data-tv-beside], [data-dv-held], [data-folder-banner='held']");
  return line ? line.textContent : null;
}).catch(() => null);
const canType = (frame) => frame.evaluate(() => document.querySelector(".cm-content")?.getAttribute("aria-readonly") === "false").catch(() => false);
const textIn = (frame) => frame.evaluate(() => document.querySelector(".cm-content")?.cmTile?.root?.view?.state.doc.toString() ?? null).catch(() => null);
const selectWords = (frame, words) => frame.evaluate((words) => {
  const view = document.querySelector(".cm-content")?.cmTile?.root?.view;
  const at = view ? view.state.doc.toString().indexOf(words) : -1;
  if (at < 0) return false;
  view.focus();
  view.dispatch({ selection: { anchor: at, head: at + words.length } });
  return true;
}, words);
const cellText = (frame, place, col) => frame.evaluate(({ place, col }) => document.querySelector(`.dv-row[data-place="${place}"] .dv-cell[data-col="${col}"]`)?.textContent ?? null, { place, col }).catch(() => null);

// The frame shown in pane `pane` of document `id` (face `face`: ?view=, or the document view) once its page is ready.
async function faceFrame(t, waitFor, pane, id, face = null, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    const handle = await t.page.$(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const src = handle ? await handle.evaluate((node) => node.getAttribute("src") ?? "") : "";
    if (!src.includes(`/generated/${id}.html`) || (face ? !src.endsWith(`?view=${face}`) : src.includes("?view="))) return false;
    const frame = await handle.contentFrame();
    const ready = frame ? await frame.evaluate((face) => document.documentElement.hasAttribute("data-doc-ready") && (face ? Boolean(document.querySelector(".cm-content")) : true), face).catch(() => false) : false;
    if (ready) found = frame;
    return ready;
  }, timeout);
  if (found) {
    await found.evaluate(() => {
      if (window.__asked !== undefined) return;
      window.__asked = 0;
      window.addEventListener("message", (event) => {
        if (event.data?.type === "command" && event.data.name === "prepare-close") window.__asked += 1;
      }, true);
    }).catch(() => {});
  }
  return found;
}

const menuRows = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].map((node) => node.querySelector(".mi-label")?.textContent ?? ""));
// The top bar's 更多, its row `label` pressed; what it listed.
async function fromMore(t, waitFor, label, pane = null) {
  await t.page.mouse.move(5, 600);
  await t.page.click((pane ? `.report-pane[data-pane="${pane}"] ` : "") + '.tb-right [aria-label="操作"]');
  await waitFor(t, async () => (await menuRows(t)).length > 0, 5000);
  await t.sleep(200);
  await showAlternate(t.page, label);
  const rows = await menuRows(t);
  const pressed = await t.page.evaluate((label) => {
    const row = [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label);
    row?.click();
    return Boolean(row);
  }, label);
  if (!pressed) await t.page.keyboard.press("Escape");
  return { rows, pressed };
}

// Both ways out of a paired source return to the existing document. A separate file in the other pane stays put.
export async function splitSourceClose(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "exit-source", { "甲.md": doc("甲", "原文。"), "乙.md": doc("乙", "另一个文件。") });
  if (!f) return;
  const id = f.ids["甲.md"], slug = f.entries["甲.md"], second = f.entries["乙.md"];
  const original = await origin(f.a);
  const pair = async () => {
    t.check((await fromMore(t, waitFor, "在右侧打开源码")).pressed, "open the source on the right");
    const source = await faceFrame(t, waitFor, "b", id, "source");
    t.check(source && await waitFor(t, async () => (await gateOf(source)) === "edit" && (await roleOf(source)) === "write", 6000), "source ready to edit");
    return source;
  };
  const returned = async () => {
    t.check(await waitFor(t, async () => {
      const now = await state(t);
      return !now.other && now.focus === "a" && now.current === slug && now.tabs.length === 1 && !now.hash.includes("?view=") && (await panes(t)).length === 1 && !await t.page.$(".tb-source-chip");
    }, 7000), "only the original tab, address and document pane remain", say(await state(t)));
    t.check((await origin(f.a)) === original && (await roleOf(f.a)) === "write", "same document frame, ready to edit");
  };
  const source = await pair();
  if (!source) return;
  t.check(await selectWords(source, "原文"), "select source words");
  await t.page.keyboard.type("改过的原文");
  await t.page.click('.report-pane[data-pane="b"] .tb-source-chip');
  await returned();
  t.check((await f.read("甲.md")).includes("改过的原文") && await waitFor(t, () => f.a.evaluate(() => document.body.innerText.includes("改过的原文")), 5000), "the pending edit is in the file and visible in the original");
  if (!await pair()) return;
  await move(t, "swapSides");
  await move(t, "focusPane", "a");
  t.check((await fromMore(t, waitFor, "退出源码视图", "b")).pressed, "exit from the other bar's menu after swapping sides");
  await returned();
  if (!await pair()) return;
  t.check(await t.page.evaluate(async slug => (await import("/src/workbench/app/state/navigation.ts")).openReport(slug, { intent: "new" }), second), "another tab from the source side");
  const now = await state(t);
  t.check(!now.other && now.focus === "a" && now.active === second && say(now.tabs) === say([slug, second]), "the extra tab cancels the paired source", say(now));
  t.check(await move(t, "openToSide", { kind: "document", slug }), "open the first document opposite the second");
  const secondFrame = await faceFrame(t, waitFor, "a", f.ids["乙.md"]);
  const first = await faceFrame(t, waitFor, "b", id);
  if (!secondFrame || !first) return void t.check(false, "two document panes");
  const secondOrigin = await origin(secondFrame);
  t.check((await fromMore(t, waitFor, "切换为源码视图", "b")).pressed && Boolean(await faceFrame(t, waitFor, "b", id, "source")), "ordinary same-tab source in a two-document split");
  await t.page.click('.report-pane[data-pane="b"] .tb-source-chip');
  t.check(Boolean(await faceFrame(t, waitFor, "b", id)) && (await state(t)).other?.slug === second && await origin(secondFrame) === secondOrigin, "exit keeps the unrelated pane intact");
}

// splitCloseLastSame (排查记录 5.3, 0.5.2): one file in both panes (the document view and its source, one tab in the window): each pane's top bar
// is a strip of that one tab with its ×, and the × closes that side, as 关闭左侧 and 关闭右侧 do (the window keeps its one tab: closeTab never closes the last
// one). The source's ×: the source goes, the document view alone (its page the same, not asked to leave, the address no longer the source's); again
// with the × of the document view's side: the split ended, one pane, the tab kept.
export async function splitCloseLastSame(t, helpers) {
  const { waitFor } = helpers;
  const f = await opened(t, helpers, "close-last-same", { "甲.md": doc("甲", "原文。") });
  if (!f) return;
  const id = f.ids["甲.md"], slug = f.entries["甲.md"];
  const original = await origin(f.a);
  const pair = async (label) => {
    t.check(await move(t, "openToSide", { kind: "document", slug, face: "source" }), `${label}: the source opened to the side`);
    const source = await faceFrame(t, waitFor, "b", id, "source");
    t.check(Boolean(source), `${label}: the source shown in b`);
    const now = await state(t);
    t.check(now.other?.slug === slug && say(now.tabs) === say([slug]) && now.bars.length === 2 && now.bars.every((bar) => !bar.plain && bar.tabs.length === 1 && bar.close),
      `${label}: one tab, a strip of it with its × in each pane's bar`, say(now));
    return source;
  };
  if (!(await pair("first"))) return;
  t.check(await pressClose(t, "b"), "the × of the source's strip pressed");
  t.check(await waitFor(t, async () => {
    const now = await state(t);
    return !now.other && say(now.tabs) === say([slug]) && now.current === slug && !now.hash.includes("?view=") && (await panes(t)).length === 1;
  }, 8000), "the split ended: the document view alone, the one tab kept, the address the document's", say(await state(t)));
  t.check((await origin(f.a)) === original, "the document view's page the same one, not loaded again", say({ original, now: await origin(f.a), asked: await askedOf(f.a) }));
  t.check((await state(t)).bars.every((bar) => bar.plain), "one pane with one tab: the plain bar again", say((await state(t)).bars));

  if (!(await pair("second"))) return;
  t.check(await pressClose(t, "a"), "the × of the document view's strip pressed");
  t.check(await waitFor(t, async () => {
    const now = await state(t);
    return !now.other && now.tabs.length === 1 && (await panes(t)).length === 1;
  }, 8000), "the split ended: one pane, the tab kept", say(await state(t)));
}

export async function splitSameFileGate(t, helpers) {
  const { waitFor } = helpers;
  const people = "名字,年龄\n甲,30\n乙,40\n";
  const f = await opened(t, helpers, "same-file", { "甲.md": doc("甲", "甲的第一段。"), "people.csv": people });
  if (!f) return;
  const 甲 = f.entries["甲.md"];
  const originDoc = await origin(f.a);
  // Count actual holds, not just requests. A close or a second unlocked hand-in would be unsafe.
  await f.a.evaluate(() => {
    window.__handIns = [];
    window.addEventListener("message", ({ data }) => {
      if (data?.type !== "command" || data.name !== "prepare-close") return;
      window.__handIns.push(data.hold !== true || data.ending ? "close" : window.frameElement.inert ? "confirm" : "save");
    }, true);
  });

  // ---------- the document view and its source side by side ----------
  const more = await fromMore(t, waitFor, "在右侧打开源码");
  t.check(more.pressed, "更多 has 在右侧打开源码", say(more.rows));
  const source = await faceFrame(t, waitFor, "b", f.ids["甲.md"], "source");
  if (!source) return void t.check(false, "甲's source shown in pane b");
  let now = await state(t);
  t.check(now.focus === "b" && now.other?.pane === "a" && now.other.slug === 甲 && now.current === 甲 && say(now.tabs) === say([甲]) && now.drawn.length === 2 && now.bars.length === 2 && now.bars.every(bar => !bar.plain && bar.tabs.length === 1 && bar.close), "the source the focus pane, the document view the other, one tab with a strip of it in each bar", say(now));
  t.check(/\?view=source/.test(now.hash), "the address the source's", now.hash);
  t.check(await waitFor(t, async () => (await gateOf(source)) === "edit" && (await roleOf(source)) === "write", 6000), "the source writes: the focus is there", say([await gateOf(source), await roleOf(source)]));
  t.check(await waitFor(t, async () => (await roleOf(f.a)) === "follow", 6000), "the document view follows", String(await roleOf(f.a)));
  const steps = await f.a.evaluate(() => window.__handIns);
  t.check((await origin(f.a)) === originDoc && (await askedOf(f.a)) === 2 && say(steps) === say(["save", "confirm"]),
    "the document stays loaded: a live save then a locked confirmation, never a close", say(steps));
  t.check(await canType(source), "the source can be typed in");
  t.check((await besideLine(source)) === null && (await besideLine(f.a)) === null, "no line about the other side on either page", say([await besideLine(source), await besideLine(f.a)]));
  const sides = await bySide(t);
  t.check(sides.length === 2 && sides[0].pane === "a" && sides[1].pane === "b", "the document view on the left, its source on the right", say(sides));
  await shots(t, "split-same-doc-source");

  // Words typed in the document view (pane a, pressed: it writes, the source follows): in the file, and shown by the source.
  const originSource = await origin(source);
  t.check(await pressAtEnd(t, "a", "甲的第一段") && (await state(t)).focus === "a", "the caret in the document view: the focus with it");
  await t.page.keyboard.type("并排写");
  t.check(await waitFor(t, async () => (await f.read("甲.md")).includes("甲的第一段。并排写"), 10000), "written to the file");
  t.check(await waitFor(t, async () => ((await textIn(source)) ?? "").includes("并排写"), 8000), "the source shows them", say(await textIn(source)));
  t.check((await roleOf(source)) === "follow" && (await gateOf(source)) === "read:split", "the source follows now", say([await roleOf(source), await gateOf(source)]));
  t.check((await origin(f.a)) === originDoc && (await origin(source)) === originSource, "no page loaded again");
  t.check((await keysIn(t)) !== "b", "the keyboard not left in the source", say(await keysIn(t)));
  // Opening the source again, by any way (the address): the focus moves there, no second page of it.
  t.check(await move(t, "openToSide", { kind: "document", slug: 甲, face: "source" }), "the source to the side again");
  t.check(await waitFor(t, async () => (await state(t)).focus === "b", 3000) && (await origin(source)) === originSource, "only the focus moved", say(await state(t)));
  await move(t, "focusPane", "a");
  t.check(await waitFor(t, async () => (await roleOf(f.a)) === "write" && (await roleOf(source)) === "follow", 6000), "the focus back on the document view: it writes again, the source follows", say([await roleOf(f.a), await roleOf(source)]));

  // ---------- opening another file dismisses the paired source ----------
  await f.made.click("people.csv");
  const table = await faceFrame(t, waitFor, "a", f.ids["people.csv"]);
  if (!table) return void t.check(false, "the CSV's table shown in pane a");
  now = await state(t);
  t.check(now.focus === "a" && now.current === f.entries["people.csv"] && !now.other && say(now.tabs) === say([甲, f.entries["people.csv"]]), "one pane, CSV active, both tabs retained", say(now));
  t.check((await panes(t)).length === 1 && source.isDetached(), "the source frame really left");
  const originalTab = await t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/tabs.ts")).tabsStore.get().tabs.find((tab) => tab.target.slug === slug)?.target ?? null, 甲);
  t.check(originalTab?.slug === 甲 && !originalTab.face, "the previous tab remembers the document view", say(originalTab));
  t.check((await f.read("甲.md")).includes("并排写"), "the write survived closing the paired source");

  // ---------- multiple tabs: no entry via tab menu, 更多, or a stale command ----------
  t.check(await waitFor(t, async () => (await cellText(table, 0, 1)) === "30", 8000), "the table: 甲's 年龄 30");
  const originTable = await origin(table);
  await t.page.click('.topbar .doc-tab.active', { button: "right" });
  await waitFor(t, async () => (await menuRows(t)).length > 0, 5000);
  const rows = await menuRows(t);
  t.check(!rows.includes("在右侧打开源码") && rows.includes("关闭其他标签页"), "only regular tab actions", say(rows));
  await t.page.keyboard.press("Escape");
  await waitFor(t, async () => (await menuRows(t)).length === 0, 3000);
  const blocked = await fromMore(t, waitFor, "在右侧打开源码");
  t.check(!blocked.pressed && blocked.rows.includes("切换为源码视图"), "no alternate source action, same-tab switch still available", say(blocked));
  t.check(!await move(t, "openToSide", { kind: "document", slug: f.entries["people.csv"], face: "raw" }) && !(await state(t)).other, "a stale command cannot open it either");
  await t.page.click('.topbar .doc-tab.active', { button: "right" });
  await waitFor(t, async () => (await menuRows(t)).includes("关闭其他标签页"), 5000);
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find(node => node.querySelector(".mi-label")?.textContent === "关闭其他标签页")?.click());
  t.check(await waitFor(t, async () => (await state(t)).tabs.length === 1, 5000), "one tab again");

  // ---------- the table and its raw lines side by side ----------
  const rawMore = await fromMore(t, waitFor, "在右侧打开源码");
  t.check(rawMore.pressed, "更多 has 在右侧打开源码", say(rawMore.rows));
  const raw = await faceFrame(t, waitFor, "b", f.ids["people.csv"], "raw");
  if (!raw) return void t.check(false, "the raw lines shown in pane b");
  now = await state(t);
  t.check(now.focus === "b" && now.other?.pane === "a" && now.other.slug === f.entries["people.csv"] && now.current === f.entries["people.csv"], "the raw lines the focus pane, the table the other", say(now));
  t.check((await origin(table)) === originTable && (await askedOf(table)) <= 1, "the table's page stays (asked at most to hand in)", say([await askedOf(table)]));
  t.check(await waitFor(t, async () => (await gateOf(raw)) === "edit" && (await roleOf(raw)) === "write", 6000), "the raw lines write: the focus is there", say([await gateOf(raw), await roleOf(raw)]));
  t.check(await waitFor(t, async () => (await roleOf(table)) === "follow", 6000), "the table follows", String(await roleOf(table)));
  t.check(await canType(raw), "the raw lines can be typed in");
  t.check((await besideLine(raw)) === null && (await besideLine(table)) === null, "no line about the other side", say([await besideLine(raw), await besideLine(table)]));
  const topbarSays = await t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.getAttribute("data-tip") ?? null);
  t.check(topbarSays === null, "the top bar says nothing of 只读", say(topbarSays));
  await shots(t, "split-same-table-raw");

  // The table's side closed: the raw lines edit within 3 s, what is typed written.
  const closing = Date.now();
  await move(t, "closeSide", "a");
  await waitFor(t, async () => (await state(t)).other === null, 5000);
  const closed = Date.now();
  t.check(await waitFor(t, async () => (await gateOf(raw)) === "edit", 3000), "the table gone: the raw lines still edit", `${String(await gateOf(raw))} after ${Date.now() - closed} ms (the side closed in ${closed - closing} ms)`);
  t.check(await canType(raw), "and can be typed in");
  t.check(await selectWords(raw, "30"), "甲's 30 selected");
  await t.page.keyboard.type("31");
  t.check(await waitFor(t, async () => (await f.read("people.csv")).includes("甲,31"), 10000), "written: 甲,31");

  // ---------- the table in another window ----------
  const tableUrl = await t.page.evaluate(() => document.querySelector(".report-view iframe.report-frame:not([data-pending])")?.src?.replace(/\?view=raw$/, "") ?? null);
  const other = tableUrl ? await t.page.browserContext().newPage() : null;
  if (other) {
    await other.goto(tableUrl, { waitUntil: "domcontentloaded" });
    t.check(await waitFor(t, async () => (await gateOf(raw)) === "read:table-open", 4000), "the table opened in another window: the raw lines read", String(await gateOf(raw)));
    t.check(await waitFor(t, async () => (await besideLine(raw)) === null, 2000), "no line about the other side (it is not beside it)");
    await other.close();
    t.check(await waitFor(t, async () => (await gateOf(raw)) === "edit", 5000), "that window closed: they edit again", String(await gateOf(raw)));
  } else t.check(false, "the table's address");
  t.check((await panes(t)).length >= 1, "the window still there");
}

// splitSameFileMoved: the document beside its source, moved to another folder (the sidebar's move across folders), the focus on the
// document view, words just typed in it: both panes on the new entry (the document view and the source, one tab), not 找不到; moved
// back with the focus on the source: both again on the first folder's entry, the words in the file.
export async function splitSameFileMoved(t, helpers) {
  const { openHome, waitFor, workbenchPost } = helpers;
  const there = { root: path.join(t.root, "same-moved-to"), id: null, state: null };
  await fs.mkdir(there.root, { recursive: true });
  await fs.writeFile(path.join(there.root, "已有.md"), "# 已有\n");
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, there)).status === 200, "another folder registered");
  const f = await opened(t, helpers, "same-moved", { "甲.md": doc("甲", "甲的第一段。") });
  if (!f) return;
  const id = f.ids["甲.md"];
  const run = (name, ...args) => t.page.evaluate(async (name, args) => { await (await import("/src/workbench/app/workspace/commands.ts"))[name](...args); }, name, args);
  const missing = () => t.page.evaluate(() => [...document.querySelectorAll(".report-pane .tab-missing h1")].map((node) => node.textContent));
  // Both panes on `folder`'s entry of 甲: the document view in one, the source in the other, one tab; the frames.
  const bothOn = async (folder, label) => {
    const entry = `~${folder}/${id}`;
    let now = null;
    const ok = await waitFor(t, async () => {
      now = await state(t);
      return now.other?.slug === entry && now.current === entry && say(now.tabs) === say([entry]);
    }, 12000);
    t.check(ok, `${label}: the split and its one tab on the new entry`, say(now));
    // Each pane's page (the one shown, its page ready) loaded from the new entry: the old pages leave first, so wait for it.
    const views = {};
    const shownIn = async (pane) => {
      const handle = await t.page.$(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
      const src = handle ? await handle.evaluate((node) => node.getAttribute("src") ?? "") : "";
      const frame = src.includes(`/~${folder}/generated/${id}.html`) ? await handle.contentFrame() : null;
      const ready = frame ? await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready")).catch(() => false) : false;
      return ready ? { face: /\?view=source$/.test(src) ? "source" : "document", url: frame.url() } : { src };
    };
    const loaded = await waitFor(t, async () => {
      for (const pane of ["a", "b"]) views[pane] = await shownIn(pane);
      return Boolean(views.a.face && views.b.face);
    }, 15000);
    t.check(loaded, `${label}: both pages from the folder it is in now`, say(views));
    t.check(views.a.face && views.b.face && views.a.face !== views.b.face, `${label}: the document view in one pane, the source in the other`, say(views));
    t.check((await missing()).length === 0, `${label}: no pane says it is gone`, say(await missing()));
    return views;
  };

  const opening = await fromMore(t, waitFor, "在右侧打开源码");
  t.check(opening.pressed, "更多 › 在右侧打开源码", say(opening.rows));
  if (!(await faceFrame(t, waitFor, "b", id, "source"))) return void t.check(false, "甲's source shown in pane b");

  // Moved with the focus on the document view, words just typed in it.
  t.check(await pressAtEnd(t, "a", "甲的第一段") && (await state(t)).focus === "a", "the caret in the document view");
  await t.page.keyboard.type("移走前");
  await run("moveFolderEntryAcross", f.made.folder.id, { doc: id }, there.id, "");
  const moved = path.join(there.root, "甲.md");
  t.check(await waitFor(t, async () => (await fs.readFile(moved, "utf8").catch(() => "")).includes("甲的第一段。移走前"), 10000), "the words in the moved file", await fs.readFile(moved, "utf8").catch(String));
  await bothOn(there.id, "moved");
  t.check((await state(t)).focus === "a", "moved: the focus still on the document view", say(await state(t)));

  // Moved back with the focus on the source.
  const sourcePane = (await t.page.evaluate(() => [...document.querySelectorAll(".report-view[data-pane]")].find((node) => /\?view=source$/.test(node.querySelector(":scope > iframe.report-frame:not([data-pending])")?.getAttribute("src") ?? ""))?.dataset.pane ?? null));
  if (sourcePane && sourcePane !== (await state(t)).focus) await move(t, "focusPane", sourcePane);
  t.check(Boolean(sourcePane) && (await state(t)).focus === sourcePane, "the focus on the source", say([sourcePane, await state(t)]));
  await run("moveFolderEntryAcross", there.id, { doc: id }, f.made.folder.id, "");
  t.check(await waitFor(t, async () => (await f.read("甲.md").catch(() => "")).includes("甲的第一段。移走前"), 10000), "back in the first folder with the words");
  const back = await bothOn(f.made.folder.id, "moved back");
  t.check((await state(t)).focus === sourcePane && back[sourcePane]?.face === "source", "moved back: the focus still on the source, in its pane", say([sourcePane, await state(t), back]));
}
