// The split view's two panes (SV3 of the split view's plan: src/workbench/app/features/report/ReportView.tsx ReportPanes, PaneView,
// SplitDivider; split.css; state/splitNav.ts focusPane, openToSide; docs/workbench.md "Split view"). A browser told it is the desktop app's
// window as doc-tabs-warm.mjs tells it; a folder of Markdown documents; the second pane opened through the workbench's own module
// (openToSide, one instance with the app's: no entry to it yet, those come with SV5).
// - splitPanesBasic: two panes, the first page left where it was (not loaded again, the same timeOrigin), both pages connected,
//   each in its slot; a press in a pane's page gives it the focus (the active tab, what is open, the face of the session; no line over
//   either pane, the user's 2026-12-16: the active tab tells which has the focus),
//   no page loaded again, no step of history; words typed in each pane in its own file; a toast said by a pane stands under it, one
//   said by nobody in the window's middle; the divider dragged (each pane at least 360 px), a double click back to half; the sides
//   swapped (order only, nothing loaded); a card open in one pane lifts that pane alone over the dim; a record's bar not borrowed.
// - splitNarrowCollapse: the window narrowed to 700: only the focus pane shown, the other one hidden but alive (its page not loaded
//   again, the words typed in it still there, inert, as wide as it was); widened: both back. The line under the top bar (topbar.css
//   .tb-split and .scrolled) is --borSec in both themes: always there under each of two panes side by side; one pane, or one shown alone when
//   folded, has it only once scrolled, a tab strip or not (the user's 2026-12-28).
// - splitWarmBudget: the pages kept out of sight dropped as the window splits; web pages in a pane: the one
//   shown kept, none behind it.
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { sourceFolder } from "./source-view.mjs";
import { windowShot } from "./file-view.mjs";

const WINDOWS_BUTTONS = 137; // Windows: the three buttons' room at the right (doc-tabs-bar.mjs)

async function fakeDesktop(t) {
  await t.page.evaluateOnNewDocument((buttons) => {
    if (window !== window.top) return;
    window.galleryDesktop = { titleBar: "overlay", platform: "win32", setTitleBar() {}, confirmClose: async () => true };
    const area = Object.assign(new EventTarget(), { visible: true, getTitlebarAreaRect: () => new DOMRect(0, 0, innerWidth - buttons, 44) });
    Object.defineProperty(navigator, "windowControlsOverlay", { configurable: true, get: () => area });
  }, WINDOWS_BUTTONS);
}

// Pictures (GALLERY_TEST_SHOTS=<folder>), light and dark.
async function shots(t, name) {
  const folder = process.env.GALLERY_TEST_SHOTS;
  if (!folder) return;
  await fs.mkdir(folder, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(500);
    await windowShot(t, { path: path.join(folder, `${name}-${scheme}.png`), captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

const SPLIT = "/src/workbench/app/state/splitNav.ts";
// The second pane opened to the side with the document of entry `slug` (its sidebar row's, ~fp-<folder>/<doc id>).
const openToSide = (t, slug) => t.page.evaluate(async (module, slug) => (await import(module)).openToSide({ kind: "document", slug }), SPLIT, slug);
// What the workbench holds: the split, what is open, the active tab's key, the session's face and each pane's.
const state = (t) => t.page.evaluate(async () => {
  const { splitStore } = await import("/src/workbench/app/state/split.ts");
  const { navStore } = await import("/src/workbench/app/state/navigation.ts");
  const { tabsStore, tabKey } = await import("/src/workbench/app/state/tabs.ts");
  const { paneState, sessionStore } = await import("/src/workbench/app/session/panes.ts");
  const split = splitStore.get();
  const tabs = tabsStore.get();
  const active = tabs.tabs.find((tab) => tab.id === tabs.active);
  return {
    focus: split.focus, other: split.other ? { pane: split.other.pane, slug: split.other.target.slug } : null, left: split.left, ratio: split.ratio, folded: split.folded,
    current: navStore.get().current?.slug ?? null, active: active ? tabKey(active.target) : null, tabs: tabs.tabs.length,
    session: sessionStore.get().slug, a: { slug: paneState("a").slug, connected: paneState("a").connected }, b: { slug: paneState("b").slug, connected: paneState("b").connected },
  };
});
// Each pane as drawn: its slot, place, width, visibility, inert, any line over it (::before; none since 2026-12-16), the page shown in it (its file id) and loading ones.
const panes = (t) => t.page.evaluate(() => [...document.querySelectorAll(".report-panes > .report-pane")].map((node) => {
  const box = node.getBoundingClientRect();
  const shown = node.querySelector(":scope > .report-view > iframe.report-frame:not([data-pending])");
  return {
    area: Math.round(node.parentElement.getBoundingClientRect().width),
    pane: node.dataset.pane, left: Math.round(box.left), width: Math.round(box.width), visibility: getComputedStyle(node).visibility, inert: node.inert,
    line: getComputedStyle(node, "::before").height, page: /\/generated\/([^/?#]+)\.html/.exec(shown?.getAttribute("src") ?? "")?.[1] ?? null,
    pending: node.querySelectorAll("iframe.report-frame[data-pending]").length, mark: shown?.dataset.testMark ?? "",
  };
}));
// The frame of the page shown in pane `pane`, its file `id`, once it is ready; null when none in time.
async function paneFrame(t, waitFor, pane, id, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    const handle = await t.page.$(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const src = handle ? await handle.evaluate((node) => node.getAttribute("src") ?? "") : "";
    if (!src.includes(`/generated/${id}.html`)) return false;
    const frame = await handle.contentFrame();
    const ready = frame ? await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector("html[data-ge-save]"))).catch(() => false) : false;
    if (ready) found = frame;
    return ready;
  }, timeout);
  return found;
}
const markPane = (t, pane, mark) => t.page.evaluate((pane, mark) => {
  const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
  if (frame) frame.dataset.testMark = mark;
  return Boolean(frame);
}, pane, mark);
// A real press at the end of the paragraph of the page in pane `pane` holding `words` (where it is on the window).
async function pressAtEnd(t, pane, words) {
  const at = await t.page.evaluate((pane, words) => {
    const frame = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`);
    const node = [...(frame?.contentDocument?.querySelectorAll("main p") ?? [])].find((each) => each.textContent.includes(words));
    if (!frame || !node) return null;
    const outer = frame.getBoundingClientRect();
    const range = frame.contentDocument.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()];
    const last = rects.at(-1);
    return last ? { x: outer.left + last.right - 2, y: outer.top + last.top + last.height / 2 } : null;
  }, pane, words);
  if (!at) return false;
  await t.page.mouse.click(at.x, at.y);
  await t.sleep(150);
  await t.page.keyboard.press("End");
  return true;
}
const origin = (frame) => frame.evaluate(() => performance.timeOrigin);
// The line under the top bar (topbar.css ::after): marked side by side (.tb-split) or scrolled, its opacity, how it is drawn (shape:
// the gradient with its colour taken out, height, place), its colour and --borSec's.
const barLine = (t, pane) => t.page.evaluate((pane) => {
  const bar = document.querySelector(pane ? `.report-pane[data-pane="${pane}"] > .topbar` : ".report-pane.focused > .topbar");
  const after = getComputedStyle(bar, "::after");
  const probe = document.body.appendChild(document.createElement("i"));
  probe.style.color = "var(--borSec)";
  const quiet = getComputedStyle(probe).color;
  probe.remove();
  const colour = /rgba?\([^)]*\)/;
  return {
    split: bar.classList.contains("tb-split"), tabbed: bar.classList.contains("tb-tabbed"), scrolled: bar.classList.contains("scrolled"), opacity: after.opacity,
    shape: [after.backgroundImage.replace(colour, "C"), after.height, after.bottom, after.left, after.right].join(" "),
    colour: after.backgroundImage.match(colour)?.[0] ?? null, quiet,
  };
}, pane);
// The window's colour scheme (prefers-color-scheme), the fades given time to end.
const scheme = async (t, value) => { await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value }]); await t.sleep(400); };
// Waited for its fade (.15s) to end at `opacity`.
const lineIs = (t, waitFor, opacity, pane) => waitFor(t, async () => (await barLine(t, pane)).opacity === opacity, 3000);
// The page shown in pane `pane` scrolled to `y`; where it is then.
const scrollPane = (t, pane, y) => t.page.evaluate((pane, y) => {
  const view = document.querySelector(`.report-view[data-pane="${pane}"] > iframe.report-frame:not([data-pending])`).contentWindow;
  view.scrollTo(0, y);
  return view.scrollY;
}, pane, y);
// One of the workbench's navigation functions (state/navigation.ts), as Vite serves it.
const call = (t, name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);

async function twoPanes(t, { openHome, waitFor, workbenchPost }, name, files) {
  await fakeDesktop(t);
  await t.page.setViewport({ width: 1400, height: 820 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, name, files);
  // Chromium in the harness has no env(titlebar-area-width), even with a mock overlay.
  await t.page.evaluate(buttons => document.documentElement.style.setProperty("--frame-right", buttons + "px"), WINDOWS_BUTTONS);
  const names = Object.keys(files);
  for (const file of names) await t.page.waitForSelector(`.section[data-folder="${made.folder.id}"] .row.folder-doc[data-path="${file}"]`, { timeout: 10000 });
  const ids = {};
  const entries = {};
  for (const file of names) {
    ids[file] = await made.idOf(file);
    entries[file] = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, `.section[data-folder="${made.folder.id}"] .row.folder-doc[data-path="${file}"]`);
  }
  return { made, ids, entries };
}

export async function splitPanesBasic(t, helpers) {
  const { waitFor } = helpers;
  const { made, ids, entries } = await twoPanes(t, helpers, "split", { "甲.md": "# 甲\n\n甲的第一段。\n\n甲的第二段。\n", "乙.md": "# 乙\n\n乙的第一段。\n\n乙的第二段。\n" });
  const fileA = path.join(made.root, "甲.md");
  const fileB = path.join(made.root, "乙.md");
  await made.click("甲.md");
  let a = await paneFrame(t, waitFor, "a", ids["甲.md"]);
  if (!a) return void t.check(false, "甲 shown in pane a");
  await t.sleep(1200); // the page may load itself again as it opens
  a = await paneFrame(t, waitFor, "a", ids["甲.md"]);
  await markPane(t, "a", "甲");
  const originA = await origin(a);
  let now = await panes(t);
  t.check(now.length === 1 && now[0].pane === "a" && now[0].line === "auto" && (await t.page.$$(".split-divider")).length === 0, "one pane: slot a, no focus line, no divider", JSON.stringify(now));
  await shots(t, "single-pane");

  // 乙 to the side: a second pane in slot b, the focus there; 甲's page left as it was.
  t.check(await openToSide(t, entries["乙.md"]), "乙 opened to the side");
  const b = await paneFrame(t, waitFor, "b", ids["乙.md"]);
  t.check(Boolean(b), "乙 shown in pane b");
  if (!b) return;
  const originB = await origin(b);
  let held = await state(t);
  t.check(held.focus === "b" && held.other?.pane === "a" && held.current?.endsWith(ids["乙.md"]) && held.active?.endsWith(ids["乙.md"]) && held.tabs === 2 && held.session === held.current,
    "the focus pane is b, showing 乙 in its own tab; the other is a", JSON.stringify(held));
  t.check(await waitFor(t, async () => { const s = await state(t); return s.a.connected && s.b.connected && s.a.slug.endsWith(ids["甲.md"]) && s.b.slug.endsWith(ids["乙.md"]); }, 8000), "both panes' sessions connected, each its page", JSON.stringify(await state(t)));
  now = await panes(t);
  const [left, right] = [...now].sort((x, y) => x.left - y.left);
  t.check(now.length === 2 && left.pane === "a" && right.pane === "b" && Math.abs(left.width - right.width) <= 1 && left.page === ids["甲.md"] && right.page === ids["乙.md"] && left.mark === "甲",
    "a left, b right, half each, 甲's own page still in a", JSON.stringify(now));
  t.check(right.line === "auto" && left.line === "auto", "no line over either pane (the focus told by the active tab)", JSON.stringify(now));
  t.check((await origin(a)) === originA && (await t.page.$$(".split-divider")).length === 1, "甲's page not loaded again; a divider between");
  const steps = await t.page.evaluate(() => history.length);
  await shots(t, "split-two-panes");

  // A press in 甲's page: the focus to a, nothing loaded, no step of history.
  t.check(await pressAtEnd(t, "a", "甲的第一段"), "a press at the end of 甲's first paragraph");
  t.check(await waitFor(t, async () => (await state(t)).focus === "a", 3000), "the focus moved to a", JSON.stringify(await state(t)));
  held = await state(t);
  t.check(held.current?.endsWith(ids["甲.md"]) && held.active?.endsWith(ids["甲.md"]) && held.session === held.current && held.other?.pane === "b" && held.other.slug.endsWith(ids["乙.md"]),
    "what is open, the active tab and the session's face are 甲's; b the other pane", JSON.stringify(held));
  now = await panes(t);
  t.check(now.every((pane) => pane.line === "auto" && !pane.pending), "still no line over either pane; nothing loading", JSON.stringify(now));
  await t.page.keyboard.type("左栏的字");
  // A press in 乙's page, words there too.
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press at the end of 乙's first paragraph");
  t.check(await waitFor(t, async () => (await state(t)).focus === "b", 3000), "the focus back on b");
  await t.page.keyboard.type("右栏的字");
  t.check(await waitFor(t, async () => (await fs.readFile(fileA, "utf8")).includes("甲的第一段。左栏的字"), 6000), "a's words in 甲's file", await fs.readFile(fileA, "utf8"));
  t.check(await waitFor(t, async () => (await fs.readFile(fileB, "utf8")).includes("乙的第一段。右栏的字"), 6000), "b's words in 乙's file", await fs.readFile(fileB, "utf8"));
  t.check((await origin(a)) === originA && (await origin(b)) === originB, "neither page loaded again");
  t.check((await t.page.evaluate(() => history.length)) === steps, "no step of the window's history for the focus moving", `${steps} → ${await t.page.evaluate(() => history.length)}`);

  // A toast said by pane a stands under a; one said by nobody in the window's middle.
  const toastAt = (pane) => t.page.evaluate(async (pane) => {
    const { toast } = await import("/src/workbench/app/components/Toast.tsx");
    toast(pane ? `第 ${pane} 栏说的` : "工作台说的", pane ? { pane } : {});
    await new Promise((resolve) => setTimeout(resolve, 250));
    const box = document.querySelector(".toast.show").getBoundingClientRect();
    const of = pane ? document.querySelector(`.report-pane[data-pane="${pane}"]`).getBoundingClientRect() : { left: 0, right: innerWidth };
    return Math.round((box.left + box.right) / 2 - (of.left + of.right) / 2);
  }, pane);
  t.check(Math.abs(await toastAt("a")) <= 2, "a toast said by pane a: in the middle under a");
  t.check(Math.abs(await toastAt(null)) <= 2, "a toast said by nobody: in the window's middle");

  // The divider dragged right: the ratio follows, clamped so that the right pane keeps 360 px; a double click: half again.
  const divider = async () => t.page.evaluate(() => { const box = document.querySelector(".split-divider").getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; });
  let at = await divider();
  await t.page.mouse.move(at.x, at.y);
  await t.page.mouse.down();
  await t.page.mouse.move(at.x + 120, at.y, { steps: 4 });
  // Only the line held shows: the sidebar's own edge stays quiet meanwhile, and the other way round.
  const lines = () => t.page.evaluate(() => Object.fromEntries([["split", ".split-divider"], ["sidebar", ".sb-resizer"]].map(([name, at]) => [name, getComputedStyle(document.querySelector(at), "::after").backgroundColor !== "rgba(0, 0, 0, 0)"])));
  await t.sleep(250);
  let shown = await lines();
  t.check(shown.split && !shown.sidebar, "the split's line dragged: it shows, the sidebar's does not", JSON.stringify(shown));
  if (process.env.GALLERY_TEST_SHOTS) await t.page.screenshot({ path: `${process.env.GALLERY_TEST_SHOTS}/split-line.png` });
  await t.page.mouse.up();
  held = await state(t);
  now = await panes(t);
  const wide = now.find((pane) => pane.pane === "a").width;
  t.check(held.ratio > 0.55 && held.ratio < 0.75 && Math.abs(wide - (left.width + 120)) <= 3, "dragged 120 px right: a wider by as much", JSON.stringify({ held, now }));
  at = await divider();
  await t.page.mouse.move(at.x, at.y);
  await t.page.mouse.down();
  await t.page.mouse.move(at.x + 900, at.y, { steps: 4 });
  await t.page.mouse.up();
  now = await panes(t);
  t.check(Math.abs(now.find((pane) => pane.pane === "b").width - 360) <= 1, "dragged far: b keeps 360 px", JSON.stringify(now));
  at = await divider();
  await t.page.mouse.click(at.x, at.y, { count: 2 });
  await t.sleep(100);
  held = await state(t);
  now = await panes(t);
  t.check(held.ratio === 0.5 && Math.abs(now[0].width - now[1].width) <= 1, "a double click: half and half", JSON.stringify({ held, now }));
  const edge = await t.page.evaluate(() => { const box = document.querySelector(".sb-resizer").getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; });
  await t.page.mouse.move(edge.x, edge.y);
  await t.page.mouse.down();
  await t.page.mouse.move(edge.x + 40, edge.y, { steps: 4 });
  await t.sleep(250);
  shown = await lines();
  t.check(shown.sidebar && !shown.split, "the sidebar's edge dragged: it shows, the split's line does not", JSON.stringify(shown));
  await t.page.mouse.move(edge.x, edge.y, { steps: 4 });
  await t.page.mouse.up();
  await t.page.mouse.move(edge.x + 300, edge.y);
  await t.sleep(250);
  shown = await lines();
  t.check(!shown.sidebar && !shown.split, "let go: neither shows", JSON.stringify(shown));
  t.check((await origin(a)) === originA && (await origin(b)) === originB && (await panes(t)).every((pane) => !pane.pending), "nothing loaded again by the drags");

  // The sides swapped (the kernel's swapped): b on the left, the ratio 1 − r, the frames not moved, nothing loaded.
  await t.page.evaluate(async () => {
    const { splitStore, swapped } = await import("/src/workbench/app/state/split.ts");
    splitStore.set({ ...splitStore.get(), ratio: 0.6 });
    splitStore.set(swapped(splitStore.get()));
  });
  await t.sleep(150);
  held = await state(t);
  now = [...(await panes(t))].sort((x, y) => x.left - y.left);
  t.check(held.left === "b" && Math.abs(held.ratio - 0.4) < 1e-9 && now[0].pane === "b" && now[1].pane === "a" && now[0].width < now[1].width, "swapped: b on the left at 0.4", JSON.stringify({ held, now }));
  t.check((await origin(a)) === originA && (await origin(b)) === originB && (await t.page.evaluate(() => [...document.querySelectorAll(".report-panes > *")].map((node) => node.dataset.pane ?? "divider").join())) === "a,divider,b", "the frames not moved in the DOM, not loaded again");

  // A card open in pane a (its session says one is): that pane alone lifted over the dim; closed: neither.
  const lifted = () => t.page.evaluate(() => ({ body: document.body.classList.contains("card-open"), dim: Boolean(document.querySelector(".card-underlay")), a: getComputedStyle(document.querySelector('.report-view[data-pane="a"]')).zIndex, b: getComputedStyle(document.querySelector('.report-view[data-pane="b"]')).zIndex }));
  await t.page.evaluate(async () => {
    const { paneStore } = await import("/src/workbench/app/session/panes.ts");
    paneStore("a").set((s) => ({ ...s, card: true }));
  });
  await t.sleep(100);
  let card = await lifted();
  t.check(card.body && card.dim && card.a === "901" && card.b === "auto", "a card in a: a lifted over the dim, b under it", JSON.stringify(card));
  await t.page.evaluate(async () => {
    const { paneStore } = await import("/src/workbench/app/session/panes.ts");
    paneStore("a").set((s) => ({ ...s, card: undefined }));
  });
  t.check(await waitFor(t, async () => { const c = await lifted(); return !c.body && !c.dim && c.a === "auto"; }, 2000), "closed: neither lifted, no dim", JSON.stringify(await lifted()));

  // A record's details lending their bar from pane a: not taken while split (the page draws its own), nothing in the top bar.
  const lent = await t.page.evaluate(() => {
    const frame = document.querySelector('.report-view[data-pane="a"] > iframe.report-frame:not([data-pending])');
    const kept = frame.dispatchEvent(new CustomEvent("gallery-record-band", { bubbles: true, cancelable: true, detail: { key: "k", open: true, width: 320, tools: [{ tool: "close", icon: "x", words: "收起" }] } }));
    return { kept, band: Boolean(document.querySelector(".record-band")) };
  });
  t.check(lent.kept && !lent.band, "a record's bar not borrowed while split", JSON.stringify(lent));
  t.check(await fs.readFile(fileA, "utf8").then((text) => text.includes("左栏的字")) && await fs.readFile(fileB, "utf8").then((text) => text.includes("右栏的字")), "both files still hold their words");
}

export async function splitNarrowCollapse(t, helpers) {
  const { waitFor } = helpers;
  // Pages long enough to scroll (the line under the top bar).
  const filler = (who) => Array.from({ length: 40 }, (_, i) => `${who}的填充第 ${i + 1} 段。`).join("\n\n");
  const { made, ids, entries } = await twoPanes(t, helpers, "narrow", { "甲.md": `# 甲\n\n甲的第一段。\n\n${filler("甲")}\n`, "乙.md": `# 乙\n\n乙的第一段。\n\n${filler("乙")}\n` });
  await made.click("甲.md");
  if (!(await paneFrame(t, waitFor, "a", ids["甲.md"]))) return void t.check(false, "甲 shown");
  await t.sleep(1200);
  const a = await paneFrame(t, waitFor, "a", ids["甲.md"]);
  const originA = await origin(a);
  // One pane: no line at the top, the line once scrolled (the user's 2026-11-17 look), none back at the top.
  t.check((await scrollPane(t, "a", 0)) === 0 && (await lineIs(t, waitFor, "0")) && !(await barLine(t)).split, "one pane at its top: no line under the top bar", JSON.stringify(await barLine(t)));
  t.check((await scrollPane(t, "a", 300)) > 0 && (await lineIs(t, waitFor, "1")) && (await barLine(t)).scrolled, "one pane scrolled down: the line", JSON.stringify(await barLine(t)));
  const scrolledShape = (await barLine(t)).shape;
  const quietLine = {};
  for (const value of ["light", "dark"]) {
    await scheme(t, value);
    const line = await barLine(t);
    quietLine[value] = line.colour;
    t.check(line.colour === line.quiet, `one pane scrolled down, ${value}: the line in --borSec`, JSON.stringify(line));
  }
  await scheme(t, "light");
  await scrollPane(t, "a", 0);
  t.check(await lineIs(t, waitFor, "0"), "one pane back at its top: no line", JSON.stringify(await barLine(t)));
  t.check(await openToSide(t, entries["乙.md"]), "乙 opened to the side");
  const b = await paneFrame(t, waitFor, "b", ids["乙.md"]);
  if (!b) return void t.check(false, "乙 shown in b");
  // Each side has one tab, and (0.5.2) a strip of it, and two panes side by side always have the line, at the top too; scrolling a page changes nothing.
  for (const pane of ["a", "b"]) {
    t.check(await scrollPane(t, pane, 0) === 0 && await lineIs(t, waitFor, "1", pane) && (await barLine(t, pane)).split && (await barLine(t, pane)).tabbed,
      `pane ${pane} starts at the top with its line`, JSON.stringify(await barLine(t, pane)));
  }
  for (const [value, pane, other] of [["light", "b", "a"], ["dark", "a", "b"]]) {
    await scheme(t, value);
    const line = await barLine(t, pane);
    t.check(line.colour === quietLine[value] && line.shape === scrolledShape && line.tabbed,
      `the same thin line as a single pane, ${value}`, JSON.stringify(line));
    t.check(await scrollPane(t, pane, 300) > 0 && await lineIs(t, waitFor, "1", pane) && (await barLine(t, other)).opacity === "1", `${pane} scrolled down: both lines still there`);
    await scrollPane(t, pane, 0);
    t.check(await lineIs(t, waitFor, "1", pane), `${pane} back at the top: the line stays`);
  }
  await scheme(t, "light");
  // Words typed in a (the focus there), then the focus back on b.
  t.check(await pressAtEnd(t, "a", "甲的第一段"), "a press in a");
  await t.page.keyboard.type("折叠前的字");
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in b");
  t.check(await waitFor(t, async () => (await state(t)).focus === "b", 3000), "the focus on b");
  const before = await panes(t);
  const widthA = before.find((pane) => pane.pane === "a").width;

  // Narrowed to 700: only b shown, a hidden but alive.
  await t.page.setViewport({ width: 700, height: 820 });
  t.check(await waitFor(t, async () => (await state(t)).folded, 3000), "folded", JSON.stringify(await state(t)));
  // The sidebar may still be sliding closed. Read both widths in the same frame.
  let now = await panes(t);
  const hidden = now.find((pane) => pane.pane === "a");
  const shown = now.find((pane) => pane.pane === "b");
  const area = shown.area;
  t.check(shown.visibility === "visible" && Math.abs(shown.width - area) <= 1 && hidden.visibility === "hidden" && hidden.inert && Math.abs(hidden.width - widthA) <= 1 && shown.line === "auto",
    "b fills the area, a hidden, inert, as wide as before, no focus line", JSON.stringify({ now, area, widthA }));
  t.check((await t.page.$$(".split-divider")).length === 0, "no divider while folded");
  t.check((await lineIs(t, waitFor, "0")) && (await barLine(t)).tabbed && !(await barLine(t)).split && !(await barLine(t)).scrolled,
    "folded, b alone at its top: no line under the strip", JSON.stringify(await barLine(t)));
  t.check((await origin(a)) === originA && (await a.evaluate(() => document.body.textContent.includes("甲的第一段。折叠前的字"))), "a's page not loaded again, its words still in it");
  await shots(t, "split-folded");

  // Widened: both back, as they were.
  await t.page.setViewport({ width: 1400, height: 820 });
  t.check(await waitFor(t, async () => !(await state(t)).folded, 3000), "not folded once wide again");
  now = await panes(t);
  t.check(now.every((pane) => pane.visibility === "visible" && !pane.inert) && Math.abs(now[0].width - now[1].width) <= 1 && (await t.page.$$(".split-divider")).length === 1, "both panes back, half each, the divider between", JSON.stringify(now));
  t.check((await lineIs(t, waitFor, "1")) && (await barLine(t)).split && (await barLine(t)).tabbed, "side by side again with one tab each: the line at the top", JSON.stringify(await barLine(t)));
  t.check((await origin(a)) === originA, "a's page still the one it was");
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(made.root, "甲.md"), "utf8")).includes("折叠前的字"), 6000), "a's words in its file");
  // Closing the split leaves both tabs in one pane: the line goes at once, and comes with scrolling alone.
  await t.page.evaluate(async (module) => (await import(module)).closeSide("a"), SPLIT);
  t.check(await waitFor(t, async () => (await state(t)).other === null, 3000), "a closed: one pane", JSON.stringify(await state(t)));
  t.check((await state(t)).tabs === 2 && (await scrollPane(t, "b", 0)) === 0 && await lineIs(t, waitFor, "0") && (await barLine(t)).tabbed && !(await barLine(t)).split,
    "one pane with two tabs at the top: no line", JSON.stringify({ state: await state(t), line: await barLine(t) }));
  const kept = await t.page.evaluate(async () => (await import("/src/workbench/app/state/tabs.ts")).tabsStore.get().active);
  t.check(await call(t, "closeOtherTabs", kept) === 1 && (await state(t)).tabs === 1, "only b's tab left");
  t.check(await lineIs(t, waitFor, "0") && !(await barLine(t)).split && !(await barLine(t)).tabbed, "one tab again at its top: no line", JSON.stringify(await barLine(t)));
  t.check((await scrollPane(t, "b", 300)) > 0 && (await lineIs(t, waitFor, "1")) && (await barLine(t)).colour === quietLine.light && (await barLine(t)).shape === scrolledShape,
    "one pane again scrolled down: the line in --borSec as before", JSON.stringify({ line: await barLine(t), quiet: quietLine.light }));
}

export async function splitWarmBudget(t, helpers) {
  const { waitFor } = helpers;
  const site = http.createServer((request, response) => response.end(`<!doctype html><title>站点</title><p>网页 ${request.url}</p>`));
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  try {
    const folder = path.join(t.places.extensions, "splitsite");
    await fs.mkdir(folder, { recursive: true });
    const base = `http://127.0.0.1:${site.address().port}`;
    await fs.writeFile(path.join(folder, "sidebar.json"), JSON.stringify({ title: "分屏站点", entries: [{ id: "one", title: "一", url: `${base}/one` }, { id: "two", title: "二", url: `${base}/two` }] }));
    const { made, ids, entries } = await twoPanes(t, helpers, "warm", { "长文.md": "# 长文\n\n长文的一段。\n", "短文.md": "# 短文\n\n短文的一段。\n", "第三篇.md": "# 第三篇\n\n第三篇的一段。\n" });
    const entry = (name) => entries[name];
    // 长文, then 短文 in a new tab: 长文's page kept behind (a warm page).
    await made.click("长文.md");
    if (!(await paneFrame(t, waitFor, "a", ids["长文.md"]))) return void t.check(false, "长文 shown");
    await t.sleep(1500);
    if (!(await paneFrame(t, waitFor, "a", ids["长文.md"]))) return void t.check(false, "长文 still shown");
    t.check(await call(t, "openReport", entry("短文.md"), { intent: "new" }), "短文 in a new tab");
    if (!(await paneFrame(t, waitFor, "a", ids["短文.md"]))) return void t.check(false, "短文 shown");
    const warm = () => t.page.evaluate(() => document.querySelectorAll("iframe.report-frame[data-warm]").length);
    t.check(await waitFor(t, () => t.page.evaluate((id) => Boolean(document.querySelector(`iframe.report-frame[data-warm][src*="${id}"]`)), ids["长文.md"]), 6000), "长文's page kept behind its tab");

    // 第三篇 to the side: the kept page dropped (no warm page while split).
    t.check(await openToSide(t, entries["第三篇.md"]), "第三篇 opened to the side");
    t.check(Boolean(await paneFrame(t, waitFor, "b", ids["第三篇.md"])), "第三篇 in pane b");
    t.check(await waitFor(t, async () => (await warm()) === 0, 3000), "every kept page dropped as the window split", String(await warm()));
    t.check((await t.page.$$("iframe.report-frame:not([data-warm])")).length === 2, "two frames in all: one a pane", String((await t.page.$$("iframe.report-frame:not([data-warm])")).length));

    // Web pages in the focus pane (b): the one shown kept, none behind it; none in a.
    t.check(await call(t, "openExtensionEntry", "~splitsite/one"), "web page 一 in b");
    t.check(await waitFor(t, async () => (await t.page.$$('.report-pane[data-pane="b"] .link-pane')).length === 1, 8000), "一 in b");
    t.check(await call(t, "openExtensionEntry", "~splitsite/two"), "web page 二 in b");
    t.check(await waitFor(t, async () => {
      const kept = await t.page.evaluate(() => [...document.querySelectorAll('.report-pane[data-pane="b"] .link-pane')].map((node) => node.dataset.link));
      return kept.length === 1 && kept[0] === "~splitsite/two";
    }, 8000), "only 二 kept in b", JSON.stringify(await t.page.evaluate(() => [...document.querySelectorAll(".link-pane")].map((node) => `${node.closest(".report-pane")?.dataset.pane}:${node.dataset.link}`))));
    t.check((await t.page.$$('.report-pane[data-pane="a"] .link-pane')).length === 0, "no web page in a");
    t.check((await state(t)).other?.slug === entry("短文.md"), "a still the other pane, showing 短文", JSON.stringify(await state(t)));
  } finally {
    site.close();
  }
}

// Each pane's top bar as drawn (the user's 2026-12-18 item 88): its pane, place, shown or not, where it is, its marks, its line (::after),
// its tabs (name, active, aside), the current crumb, its ··· pressed or not, its own overflow, its folded tools and the tools on it.
const bars = (t) => t.page.evaluate(() => [...document.querySelectorAll(".report-panes > .report-pane > header.topbar")].map((bar) => {
  const box = bar.getBoundingClientRect();
  const shown = (node) => Boolean(node?.getClientRects().length) && getComputedStyle(node).visibility !== "hidden";
  const right = bar.querySelector(".tb-right");
  const buttons = [...(right?.querySelectorAll(".icon-btn") ?? [])].filter(shown);
  return {
    pane: bar.closest(".report-pane").dataset.pane, shown: getComputedStyle(bar).display !== "none" && box.width > 0,
    left: Math.round(box.left), right: Math.round(box.right), top: Math.round(box.top), bottom: Math.round(box.bottom * 100) / 100, width: Math.round(box.width),
    start: bar.classList.contains("tb-start"), end: bar.classList.contains("tb-end"), tabbed: bar.classList.contains("tb-tabbed"), split: bar.classList.contains("tb-split"),
    line: getComputedStyle(bar, "::after").opacity,
    tabs: [...bar.querySelectorAll(".doc-tab")].map((tab) => ({ name: tab.textContent.trim(), active: tab.classList.contains("active"), aside: tab.classList.contains("aside") })),
    crumb: bar.querySelector(".crumb[data-current]")?.textContent.trim() ?? null,
    more: Boolean(buttons.at(-1)?.classList.contains("menu-open")), toolsEnd: right ? Math.round(right.getBoundingClientRect().right) : null,
    overflow: bar.scrollWidth > bar.clientWidth + 1, fold: bar.hasAttribute("data-fold"), tools: [...bar.querySelectorAll(".tb-data-tool")].filter(shown).length,
  };
}));
const barOf = (all, pane) => all.find((bar) => bar.pane === pane);
const names = (bar) => bar.tabs.map((tab) => tab.name.replace(/\.md$|\.csv$/, "").replace(/×$/, "").trim()).join(",");
// The focus moved to pane `pane` the workbench's own way (state/splitNav.ts focusPane).
const focusOn = (t, pane) => t.page.evaluate(async (module, pane) => (await import(module)).focusPane(pane), SPLIT, pane);
const tabIdOf = (t, slug) => t.page.evaluate(async (slug) => (await import("/src/workbench/app/state/tabs.ts")).tabsStore.get().tabs.find((tab) => tab.target.slug === slug)?.id ?? null, slug);

// splitBars (the user's 2026-12-18 item 88: 左右分屏的时候就是把顶栏也左右分屏了，也就是两个独立的顶栏……每一个屏都没有多标签页的时候，
// 就是正常的那种显示状态; docs/workbench.md "Split view, the top bars"): two tabs in one pane, a third opened to the side: two bars, the
// left one with the strip of its own two tabs (the sidebar side, tb-start), the right one a strip of its one tab (tb-end, clear of the window's
// buttons; plain, with its crumb, until 0.5.2), the same height and bottom, each with its line; each ··· its own; a tab opened in the right pane joins its strip alone;
// Ctrl+Tab goes round the focus pane's; a tab closed there leaves the split and the right bar a strip of its one tab again; the focus moved by a press
// keeps each pane's tabs; the divider dragged to the left pane's least: its bar does not overflow; a table in the right pane at its least:
// its tools go into ··· (data-fold, the first rows of the menu), back on the bar once wide; folded at 700 one bar with every tab (the
// hidden pane's .aside), the hidden pane's bar not drawn; wide again, two bars as before.
export async function splitBars(t, helpers) {
  const { waitFor } = helpers;
  const filler = (who) => Array.from({ length: 6 }, (_, i) => `${who}的第 ${i + 1} 段。`).join("\n\n");
  const files = { "甲.md": `# 甲\n\n${filler("甲")}\n`, "乙.md": `# 乙\n\n${filler("乙")}\n`, "丙.md": `# 丙\n\n${filler("丙")}\n`, "丁.md": `# 丁\n\n${filler("丁")}\n`, "表.csv": "门店,城市,一月\n东门店,杭州,120\n西湖店,杭州,98\n" };
  const { made, ids, entries } = await twoPanes(t, helpers, "bars", files);
  const open = (slug, intent) => t.page.evaluate(async (slug, intent) => (await import("/src/workbench/app/state/navigation.ts")).openReport(slug, { intent }), slug, intent);
  await made.click("甲.md");
  if (!(await paneFrame(t, waitFor, "a", ids["甲.md"]))) return void t.check(false, "甲 shown");
  t.check(await open(entries["乙.md"], "new") && Boolean(await paneFrame(t, waitFor, "a", ids["乙.md"])), "乙 in a second tab");
  let now = await bars(t);
  t.check(now.length === 1 && now[0].tabbed && names(now[0]) === "甲,乙" && !now[0].split, "one pane, two tabs: one bar with the strip", JSON.stringify(now));

  // 丙 to the side: two bars, each its pane's.
  t.check(await openToSide(t, entries["丙.md"]), "丙 opened to the side");
  if (!(await paneFrame(t, waitFor, "b", ids["丙.md"]))) return void t.check(false, "丙 shown in b");
  t.check(await waitFor(t, async () => (await bars(t)).filter((bar) => bar.shown).length === 2, 3000), "two bars", JSON.stringify(await bars(t)));
  now = await bars(t);
  let left = barOf(now, "a");
  let right = barOf(now, "b");
  t.check(left.start && !left.end && left.tabbed && names(left) === "甲,乙" && left.tabs.find((tab) => tab.name.includes("乙"))?.active && !left.tabs.some((tab) => tab.aside),
    "the left bar: the strip of its own two tabs, 乙 shown, nothing marked aside", JSON.stringify(left));
  t.check(right.end && !right.start && right.tabbed && names(right) === "丙" && right.tabs[0].active && right.crumb === null, "the right bar: a strip of its one tab (0.5.2), not the crumb", JSON.stringify(right));
  t.check(left.split && right.split && left.line === "1" && right.line === "1", "each bar side by side with its own line", JSON.stringify(now));
  t.check(left.top === right.top && left.bottom === right.bottom && Math.abs(left.right - right.left) <= 2 && right.right === (await t.page.evaluate(() => innerWidth)),
    "the same height and bottom; the left bar ends where the right one starts, the right one at the window's edge", JSON.stringify(now));
  t.check(right.toolsEnd <= right.right - WINDOWS_BUTTONS + 1, "the right bar's buttons clear of the window's", JSON.stringify(right));
  await shots(t, "split-bars");

  // Keep each bottom edge on whole device pixels as zoom changes.
  const viewport = t.page.viewport();
  for (const scale of [1.25, 1.5, 2]) {
    await t.page.setViewport({ ...viewport, deviceScaleFactor: scale });
    t.check(await waitFor(t, async () => {
      const pair = await bars(t);
      const bottom = pair[0]?.bottom * scale;
      return pair.length === 2 && pair.every(bar => bar.shown && !bar.overflow && bar.bottom === pair[0].bottom && bar.line === "1")
        && Math.abs(bottom - Math.round(bottom)) < 0.025;
    }, 2000), "the two bars at " + scale + ": both lines on the same device pixel", JSON.stringify(await bars(t)));
  }
  await t.page.setViewport(viewport);

  // Enter on the inactive pane's ··· must act on that pane. Restoring focus after a
  // menu closes must not steal a new pane's focus (splitSameFileGate).
  const moreOf = pane => '.report-pane[data-pane="' + pane + '"] > header.topbar [aria-label="操作"]';
  await t.page.focus(moreOf("a"));
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await state(t)).focus === "a" && (await state(t)).current?.endsWith(ids["乙.md"]), 2000),
    "the left ··· takes the focus for 乙 when activated by keyboard", JSON.stringify(await state(t)));
  t.check(await waitFor(t, async () => barOf(await bars(t), "a").more, 2000) && !barOf(await bars(t), "b").more, "the left ··· open, the right one not", JSON.stringify(await bars(t)));
  await t.page.keyboard.press("Escape");
  await t.sleep(300);
  await t.page.click(moreOf("b"));
  t.check(await waitFor(t, async () => (await state(t)).focus === "b" && barOf(await bars(t), "b").more && !barOf(await bars(t), "a").more, 2000),
    "a mouse press on the other ··· opens that menu and focuses its pane", JSON.stringify(await bars(t)));
  await t.page.keyboard.press("Escape");

  // 丁 opened in the right pane (the focus there): its strip, the left one untouched.
  t.check(await waitFor(t, async () => (await state(t)).focus === "b", 2000), "the focus on b");
  t.check(await open(entries["丁.md"], "new") && Boolean(await paneFrame(t, waitFor, "b", ids["丁.md"])), "丁 in a new tab in b");
  t.check(await waitFor(t, async () => barOf(await bars(t), "b").tabbed, 3000), "the right bar becomes a strip");
  now = await bars(t);
  t.check(names(barOf(now, "b")) === "丙,丁" && names(barOf(now, "a")) === "甲,乙", "the right strip 丙, 丁; the left one 甲, 乙", JSON.stringify(now));

  // Ctrl+Tab round the focus pane's own (navigation.ts cycleTab): 丙, then 丁 again; the left pane still shows 乙.
  await call(t, "cycleTab", 1);
  t.check(await waitFor(t, async () => (await state(t)).current?.endsWith(ids["丙.md"]), 3000) && (await state(t)).other?.slug.endsWith(ids["乙.md"]), "the next tab of b's: 丙, a still 乙", JSON.stringify(await state(t)));
  await call(t, "cycleTab", 1);
  t.check(await waitFor(t, async () => (await state(t)).current?.endsWith(ids["丁.md"]), 3000), "and round to 丁, not to a's tabs", JSON.stringify(await state(t)));

  // 丁 closed: the split stays, 丙 shown in b, its bar a strip of its one tab again.
  const fourth = await tabIdOf(t, (await state(t)).current);
  await call(t, "closeTab", fourth);
  t.check(await waitFor(t, async () => { const s = await state(t); return s.current?.endsWith(ids["丙.md"]) && s.other?.pane === "a"; }, 5000), "丁 closed: 丙 shown in b, still split", JSON.stringify(await state(t)));
  t.check(await waitFor(t, async () => { const b = barOf(await bars(t), "b"); return b.tabbed && names(b) === "丙" && b.crumb === null; }, 3000), "the right bar a strip of 丙 alone again", JSON.stringify(await bars(t)));

  // A press in the left page: the focus there, each pane's tabs as they were.
  t.check(await pressAtEnd(t, "a", "乙的第 1 段"), "a press in a");
  t.check(await waitFor(t, async () => (await state(t)).focus === "a", 3000), "the focus on a");
  now = await bars(t);
  t.check(names(barOf(now, "a")) === "甲,乙" && names(barOf(now, "b")) === "丙" && barOf(now, "a").start && barOf(now, "b").end, "each pane's tabs and place kept as the focus moves", JSON.stringify(now));

  // The divider at the left pane's least: its bar does not overflow.
  await t.page.evaluate(async (module) => (await import(module)).setRatio(0.05), SPLIT);
  await t.sleep(400);
  now = await bars(t);
  t.check(Math.abs(barOf(now, "a").width - 360) <= 2 && !barOf(now, "a").overflow && !barOf(now, "b").overflow, "the left pane at 360: neither bar overflows", JSON.stringify(now));
  await t.page.evaluate(async (module) => (await import(module)).setRatio(0.5), SPLIT);

  // A table in the right pane beside 丙: two tabs and its tools, at the right pane's least its tools go into ···.
  await focusOn(t, "b");
  t.check(await waitFor(t, async () => (await state(t)).focus === "b", 2000), "the focus on b again");
  t.check(await open(entries["表.csv"], "new") && await waitFor(t, () => t.page.evaluate(id => {
    const page = document.querySelector('.report-view[data-pane="b"] > iframe.report-frame:not([data-pending])');
    return page?.src.includes("/generated/" + id + ".html") && page.contentDocument?.querySelector(".dv-row[data-place='0']")?.textContent.includes("东门店");
  }, ids["表.csv"]), 15000), "表 in a new tab in b");
  t.check(await waitFor(t, async () => barOf(await bars(t), "b").tools >= 3, 8000), "the table's tools on the right bar", JSON.stringify(await bars(t)));
  await t.page.evaluate(async (module) => (await import(module)).setRatio(0.95), SPLIT);
  t.check(await waitFor(t, async () => { const b = barOf(await bars(t), "b"); return b.fold && b.tools === 0 && !b.overflow; }, 3000), "the right pane at its least: the tools folded into ···, nothing overflowing", JSON.stringify(await bars(t)));
  await focusOn(t, "a");
  await t.page.click(moreOf("b"));
  t.check((await state(t)).focus === "b", "the table's folded tools take focus in b");
  const rows = await waitFor(t, async () => (await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item, .menu [role=menuitem]")].map((row) => row.textContent.trim()))).length > 0, 2000)
    ? await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item, .menu [role=menuitem]")].map((row) => row.textContent.trim())) : [];
  // (pathEntries.ts moreEntries: the copy rows first, the folded tools after the file's own actions; the check said "starts with" and failed on main before 0.5.2)
  const toolAt = rows.findIndex((row) => row.startsWith("搜索"));
  t.check(toolAt > rows.findIndex((row) => row.startsWith("历史版本")) && rows.slice(toolAt).some((row) => row.startsWith("筛选")) && rows.some((row) => row.startsWith("历史版本")), "··· has the table's tools after the file's own rows", JSON.stringify(rows));
  await shots(t, "split-bars-folded-tools");
  await t.page.keyboard.press("Escape");
  await t.sleep(300);
  await t.page.evaluate(async (module) => (await import(module)).setRatio(0.5), SPLIT);
  t.check(await waitFor(t, async () => { const b = barOf(await bars(t), "b"); return !b.fold && b.tools >= 3; }, 3000), "wide again: the tools back on the bar", JSON.stringify(await bars(t)));

  // Folded at 700: one bar with every tab, the hidden pane's tab aside, its bar not drawn.
  await t.page.setViewport({ width: 700, height: 820 });
  t.check(await waitFor(t, async () => (await state(t)).folded, 3000), "folded");
  now = await bars(t);
  const shown = now.filter((bar) => bar.shown);
  t.check(shown.length === 1 && shown[0].pane === "b" && shown[0].start && shown[0].end && !shown[0].split && names(shown[0]) === "甲,乙,丙,表" && shown[0].tabs.find((tab) => tab.name.includes("乙"))?.aside,
    "folded: one bar, every tab in its strip, 乙 (the hidden pane's) aside", JSON.stringify(now));
  await t.page.setViewport({ width: 1400, height: 820 });
  t.check(await waitFor(t, async () => !(await state(t)).folded && (await bars(t)).filter((bar) => bar.shown).length === 2, 3000), "wide again: two bars");
  now = await bars(t);
  t.check(names(barOf(now, "a")) === "甲,乙" && names(barOf(now, "b")) === "丙,表", "each pane's own strip again", JSON.stringify(now));
}
