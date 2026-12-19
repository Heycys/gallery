import fs from "node:fs/promises";
import path from "node:path";
import { openSettingsSection } from "../settings-window.mjs";

// welcomeTour: the welcome tour of 0.5.0 (docs/workbench.md "The welcome tour"; src/shared/welcome.mjs, features/welcome/). The
// harness starts every server with GALLERY_NO_WELCOME, so no other scenario meets the card; this one starts the studio's server
// again without it (GALLERY_NO_WELCOME: "") and, at its end, as the harness has it. On a machine that has not seen it (no welcomeTour
// in the data folder's hints.json): the card in the middle of the workbench, over all of it, its four slides turned with → and ←,
// the arrow buttons and the dots, the first ‹ not pressable, the last slide's 开始使用 in place of › (its right edge where ›'s was,
// its label centred), ‹ in the same place on every slide, a double click on › at the third slide leaving the fourth open; every
// sentence on a line of its own; flat (no borders, no rings); no words in the pictures. Esc closes it and the data folder keeps { version: 1, at }; the workbench opened again shows none, and
// GET welcome says so. Settings › 关于 Gallery's 再看一遍入门引导 closes Settings and shows it from the first slide; × closes it.
// In English (the UI's language: gallery:language), the words are English and Get started closes it. Never in a single-file
// viewer window (#~pv-…), nor with GALLERY_NO_WELCOME set, the mark taken away.

const CARD = ".wt-overlay .wt-card";

async function hints(t) {
  try { return JSON.parse(await t.file("data/hints.json")); } catch { return {}; }
}
async function forgetSeen(t) {
  const file = path.join(t.root, "data", "hints.json");
  const value = await hints(t);
  delete value.welcomeTour;
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
}
// A new load of the workbench (about:blank first: an address that differs by its hash alone would not load it again).
async function openWorkbench(t, hash = "") {
  await t.page.goto("about:blank").catch(() => {});
  await t.page.goto(`${t.home()}${hash}`, { waitUntil: "load" });
  await t.page.waitForSelector(".section, .sb-no-folders", { timeout: 20000 });
}
const slideOf = (t) => t.page.$eval(CARD, (card) => Number(card.dataset.slide)).catch(() => 0);
/** Where a control of the card is (its box, rounded), null when it is not there */
const boxOf = (t, selector) => t.page.$eval(`${CARD} ${selector}`, (el) => { const box = el.getBoundingClientRect(); return { left: Math.round(box.left), right: Math.round(box.right), top: Math.round(box.top) }; }).catch(() => null);
/** The current slide's sentences, each on its own line: every .wt-line one line high, starting at the paragraph's left */
const linesOf = (t) => t.page.$eval(`${CARD} .wt-text.on .wt-body`, (body) => {
  const left = body.getBoundingClientRect().left;
  const height = parseFloat(getComputedStyle(body).lineHeight);
  return [...body.querySelectorAll(".wt-line")].map((line) => { const box = line.getBoundingClientRect(); return { lines: Math.round(box.height / height), left: Math.round(box.left - left) }; });
});
const shown = (t) => t.page.$(CARD).then(Boolean);
/** The card did not come: the workbench drawn, the time the tour waits and some more gone by. */
async function staysAway(t) {
  await t.sleep(2000);
  return !(await shown(t));
}
const welcomeFacts = (t) => t.page.evaluate(async () => (await fetch("/__gallery/workspace/welcome")).json());

export async function welcomeTour(t, { waitFor }) {
  const { page } = t;
  await page.goto("about:blank").catch(() => {});
  await forgetSeen(t);
  await t.restart({ env: { GALLERY_NO_WELCOME: "" } });
  try {
    // ---------- a machine that has not seen it ----------
    await openWorkbench(t);
    t.check((await welcomeFacts(t)).show === true, "GET welcome: show, on a machine that has not seen the tour");
    t.check(await waitFor(t, () => shown(t), 8000), "the welcome tour shows on the workbench's first opening");
    const look = await page.evaluate((selector) => {
      const overlay = document.querySelector(".wt-overlay").getBoundingClientRect();
      const card = document.querySelector(selector);
      const box = card.getBoundingClientRect();
      const flat = [...card.querySelectorAll("button")].map((button) => {
        const style = getComputedStyle(button);
        return { name: button.className, border: style.borderTopWidth, shadow: style.boxShadow };
      });
      return {
        covers: overlay.left <= 0 && overlay.top <= 0 && overlay.right >= innerWidth && overlay.bottom >= innerHeight,
        centred: Math.abs(box.left + box.width / 2 - innerWidth / 2) <= 2 && Math.abs(box.top + box.height / 2 - innerHeight / 2) <= 2,
        modal: card.getAttribute("role") === "dialog" && card.getAttribute("aria-modal") === "true",
        label: card.getAttribute("aria-label"),
        title: card.querySelector(".wt-text.on .wt-title")?.textContent,
        dots: card.querySelectorAll(".wt-dot").length,
        current: [...card.querySelectorAll(".wt-dot")].findIndex((dot) => dot.getAttribute("aria-current") === "step"),
        prevOff: card.querySelector(".wt-prev").disabled,
        wordless: card.querySelector(".wt-stage").textContent.trim() === "",
        flat,
      };
    }, CARD);
    t.check(look.covers && look.centred, "the card is in the middle of the window, its dim over all of it", JSON.stringify(look));
    t.check(look.modal && look.label === "欢迎使用 Gallery", "a modal dialog named 欢迎使用 Gallery", look.label);
    t.check(look.title === "添加本地文件夹" && look.dots === 4 && look.current === 0 && look.prevOff, "the first of four slides, its ‹ not pressable", JSON.stringify(look));
    t.check(look.wordless, "no words in the pictures");
    t.check(look.flat.every((button) => (button.border === "0px" || button.border === "") && button.shadow === "none"), "flat: no button with a border or a ring", JSON.stringify(look.flat));

    const lines = await linesOf(t);
    t.check(lines.length === 2 && lines.every((line) => line.lines === 1 && line.left === 0), "two sentences, each on a line of its own (no break inside a word)", JSON.stringify(lines));
    const prevAtFirst = await boxOf(t, ".wt-prev");
    const nextAtFirst = await boxOf(t, ".wt-next");

    // ---------- turning the slides ----------
    await page.keyboard.press("ArrowRight");
    t.check(await waitFor(t, async () => (await slideOf(t)) === 2, 3000), "→ turns to the second slide");
    t.check(await page.$eval(`${CARD} .wt-text.on .wt-title`, (el) => el.textContent) === "查看各种文件", "the second slide: 查看各种文件");
    await page.click(`${CARD} .wt-next`);
    t.check(await waitFor(t, async () => (await slideOf(t)) === 3, 3000), "› turns to the third");
    await page.keyboard.press("ArrowLeft");
    t.check(await waitFor(t, async () => (await slideOf(t)) === 2, 3000), "← turns back");
    await page.click(`${CARD} .wt-prev`);
    t.check(await waitFor(t, async () => (await slideOf(t)) === 1, 3000), "‹ turns back to the first");
    await page.keyboard.press("ArrowLeft");
    await t.sleep(200);
    t.check((await slideOf(t)) === 1, "← on the first slide stays there");
    await page.click(`${CARD} .wt-dot:nth-child(4)`);
    t.check(await waitFor(t, async () => (await slideOf(t)) === 4, 3000), "the fourth dot turns to the last slide");
    const last = await page.$eval(CARD, (card) => ({
      title: card.querySelector(".wt-text.on .wt-title")?.textContent,
      start: card.querySelector(".wt-start")?.textContent ?? null,
      primary: card.querySelector(".wt-start")?.matches(".dialog-btn.primary") ?? false,
      next: Boolean(card.querySelector(".wt-next")),
      current: [...card.querySelectorAll(".wt-dot")].findIndex((dot) => dot.getAttribute("aria-current") === "step"),
    }));
    t.check(last.title === "让 Agent 来写" && last.start === "开始使用" && last.primary && !last.next && last.current === 3, "the last slide: 开始使用, the light-blue primary, in place of ›", JSON.stringify(last));
    const prevAtLast = await boxOf(t, ".wt-prev");
    const startBox = await boxOf(t, ".wt-start");
    t.check(prevAtFirst && prevAtLast && prevAtFirst.left === prevAtLast.left && prevAtFirst.top === prevAtLast.top, "‹ stays in the same place on the first and the last slide", JSON.stringify({ prevAtFirst, prevAtLast }));
    t.check(nextAtFirst && startBox && nextAtFirst.right === startBox.right && nextAtFirst.top <= startBox.top + 2, "开始使用 ends where › did", JSON.stringify({ nextAtFirst, startBox }));
    const label = await page.$eval(`${CARD} .wt-start`, (button) => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const text = range.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return { left: text.left - box.left, right: box.right - text.right };
    });
    t.check(Math.abs(label.left - label.right) <= 1.5, "开始使用's label is centred in its button", JSON.stringify(label));
    await page.keyboard.press("ArrowRight");
    await t.sleep(200);
    t.check((await slideOf(t)) === 4 && (await shown(t)), "→ on the last slide neither turns nor closes");
    // a double click on › at the third slide: its second click lands on 开始使用, which does not take it so soon
    await page.keyboard.press("ArrowLeft");
    t.check(await waitFor(t, async () => (await slideOf(t)) === 3, 3000), "← back to the third slide");
    const next = await boxOf(t, ".wt-next");
    const at = { x: next.right - 16, y: next.top + 16 };
    await page.mouse.click(at.x, at.y);
    await page.mouse.click(at.x, at.y);
    await t.sleep(300);
    t.check((await shown(t)) && (await slideOf(t)) === 4, "a double click on › at the third slide turns to the fourth and leaves the tour open");
    await t.sleep(300);

    // ---------- Esc: seen ----------
    await page.keyboard.press("Escape");
    t.check(await waitFor(t, async () => !(await shown(t)), 3000), "Esc closes the tour");
    t.check(await waitFor(t, async () => (await hints(t)).welcomeTour?.version === 1, 5000), "closing it marks it seen in the data folder (hints.json welcomeTour, version 1)", JSON.stringify((await hints(t)).welcomeTour));
    t.check(typeof (await hints(t)).welcomeTour?.at === "string", "the mark says when");
    t.check((await welcomeFacts(t)).show === false, "GET welcome: not again");
    await openWorkbench(t);
    t.check(await staysAway(t), "the workbench opened again shows no tour");

    // ---------- again, from Settings › 关于 Gallery ----------
    const firstMark = (await hints(t)).welcomeTour?.at;
    await openSettingsSection(t, "about");
    const entry = await page.waitForSelector(".settings-about .settings-welcome", { visible: true, timeout: 5000 }).catch(() => null);
    t.check(Boolean(entry) && (await entry.evaluate((el) => el.textContent.trim())) === "再看一遍入门引导", "关于 Gallery has 再看一遍入门引导");
    const quiet = entry && await entry.evaluate((el) => { const style = getComputedStyle(el); return { border: style.borderTopWidth, background: style.backgroundColor, shadow: style.boxShadow }; });
    t.check(quiet && quiet.border === "0px" && quiet.shadow === "none" && /rgba\(0, 0, 0, 0\)|transparent/.test(quiet.background), "the entry is quiet: no border, no fill at rest", JSON.stringify(quiet));
    await entry?.click();
    t.check(await waitFor(t, () => shown(t), 3000), "it shows the tour again");
    t.check(!(await page.$(".settings-shell")) && (await slideOf(t)) === 1, "Settings closed, the tour from its first slide");
    await page.click(`${CARD} .wt-close`);
    t.check(await waitFor(t, async () => !(await shown(t)), 3000), "× closes it");
    t.check(await waitFor(t, async () => { const mark = (await hints(t)).welcomeTour; return mark?.version === 1 && mark.at !== firstMark; }, 5000), "closed again, marked again");

    // ---------- English ----------
    await forgetSeen(t);
    await page.evaluate(() => localStorage.setItem("gallery:language", "en"));
    await openWorkbench(t);
    t.check(await waitFor(t, () => shown(t), 8000), "the mark taken away, the tour shows again");
    const english = await page.$eval(CARD, (card) => ({ label: card.getAttribute("aria-label"), title: card.querySelector(".wt-text.on .wt-title")?.textContent, body: card.querySelector(".wt-text.on .wt-body")?.textContent }));
    t.check(english.label === "Welcome to Gallery" && english.title === "Add a local folder" && /^Choose “Add folder…”/.test(english.body ?? ""), "in English when the UI is", JSON.stringify(english));
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
    t.check(await waitFor(t, async () => (await slideOf(t)) === 4, 3000), "→ three times reaches the last slide");
    t.check(await page.$eval(`${CARD} .wt-start`, (el) => el.textContent) === "Get started", "its button: Get started");
    await page.click(`${CARD} .wt-start`);
    t.check(await waitFor(t, async () => !(await shown(t)), 3000), "Get started closes it");
    t.check(await waitFor(t, async () => (await hints(t)).welcomeTour?.version === 1, 5000), "and marks it seen");
    await page.evaluate(() => localStorage.removeItem("gallery:language"));

    // ---------- never in a single-file viewer window ----------
    await forgetSeen(t);
    await page.goto("about:blank").catch(() => {});
    await page.goto(`${t.home()}#~pv-welcome-test`, { waitUntil: "load" });
    t.check(await staysAway(t), "a single-file viewer window (#~pv-…) shows no tour");
  } finally {
    await page.evaluate(() => localStorage.removeItem("gallery:language")).catch(() => {});
    await page.goto("about:blank").catch(() => {});
    await forgetSeen(t).catch(() => {});
    // The studio's server as the harness starts it: GALLERY_NO_WELCOME set again
    await t.restart();
  }
  // ---------- GALLERY_NO_WELCOME: never, the mark taken away ----------
  await openWorkbench(t);
  t.check((await welcomeFacts(t)).show === false, "GET welcome with GALLERY_NO_WELCOME: never");
  t.check(await staysAway(t), "no tour with GALLERY_NO_WELCOME set");
}
