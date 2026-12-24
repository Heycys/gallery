import fs from "node:fs/promises";
import path from "node:path";
import { KEYS } from "../../../src/shared/renamed-storage.mjs";

// 目录's top and its two sides (docs/editor.md "The outline and the right side"; the user's of 2026-12-22), in the real browser.
// outlineSpacing, outlineTop, outlineTopStrip, outlineTopKeys and outlineShots: below, each before its function.

const SHOTS = process.env.GALLERY_OUTLINE_SHOTS ?? "";

const words = "先把要做的事说清楚，再说为什么这样做、做到什么程度算完成。这一段写得长一些，好看出正文的宽度，以及它离两边各有多远。";
const p = (count = 2) => `<p>${words.repeat(count)}</p>`;
/** A document of three levels: top-level headings with others under them, some with none. */
export const OUTLINE_BODY = `<h2>目标与范围</h2>${p()}<h3>背景</h3>${p(3)}<h3>要解决的问题</h3>${p()}<h4>读的人</h4>${p()}<h4>写的人</h4>${p()}
    <h2>方法</h2>${p(3)}<h3>先量再改</h3>${p(3)}<h3>一段一段地做</h3>${p(3)}
    <h2>时间安排</h2>${p(4)}
    <h2>风险与对策</h2>${p()}<h3>数据迁移</h3>${p(3)}<h3>一个很长很长的小标题，长到目录里放不下</h3>${p(3)}
    <h2>附录</h2>${p(4)}`;

// outlineShots: pictures alone (GALLERY_OUTLINE_SHOTS=<folder>), light and dark, at 125% and 225%.
export async function outlineShots(t, { openHome, waitFor, pageOf, outlineKey, outlineOnAtStart, shownFrame }) {
  if (!SHOTS) return;
  const { page } = t;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.agentEdit(pageOf("季度计划", OUTLINE_BODY));
  await outlineOnAtStart(page, outlineKey(t));
  const only = (process.env.GALLERY_OUTLINE_SHOTS_ONLY ?? "").split(",").filter(Boolean); // "2.25-light,…"; none: every one
  const more = process.env.GALLERY_OUTLINE_SHOTS_STYLE ?? ""; // rules tried over the outline's own
  for (const scale of [1.25, 2.25]) {
    for (const scheme of ["light", "dark"]) {
      if (only.length && !only.includes(`${scale}-${scheme}`)) continue;
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: scale });
      await openHome(t);
      await waitFor(t, () => shownFrame(t).evaluate(() => document.querySelectorAll(".ge-outline-row").length > 5), 8000);
      const frame = shownFrame(t);
      if (more) await frame.addStyleTag({ content: more });
      const offset = await (await frame.frameElement()).boundingBox();
      const shot = (name, clip) => page.screenshot({ path: path.join(SHOTS, `${name}-${scale}-${scheme}.png`), captureBeyondViewport: false, ...(clip ? { clip } : {}) });
      const right = { x: 1440 - 420, y: offset.y, width: 420, height: 520 };
      const at = async (text, part = "row") => {
        const spot = await frame.evaluate((text, part) => {
          const row = [...document.querySelectorAll(".ge-outline-row")].find((one) => one.textContent === text && one.getClientRects().length > 0);
          const box = (part === "row" ? row.querySelector(".ge-outline-text") : row.querySelector(".ge-outline-twist")).getBoundingClientRect();
          return { x: box.left + Math.min(box.width / 2, 30), y: box.top + box.height / 2 };
        }, text, part);
        return { x: spot.x + offset.x, y: spot.y + offset.y };
      };
      const away = async () => { await page.mouse.move(offset.x + 300, offset.y + 700, { steps: 3 }); await t.sleep(400); };
      const over = async (text, part) => { const spot = await at(text, part); await page.mouse.move(spot.x + 60, spot.y - 2); await page.mouse.move(spot.x, spot.y, { steps: 3 }); await t.sleep(300); };
      await away();
      await shot("window");
      await shot("list-idle", right);
      await over("背景");
      await shot("list-over-row", right);
      await over("方法");
      await shot("list-over-top", right);
      await over("时间安排");
      await shot("list-over-leaf", right);
      const button = await frame.evaluate(() => { const box = document.querySelector(".ge-outline-title")?.getBoundingClientRect(); return box && { x: box.left + box.width / 2, y: box.top + box.height / 2 }; });
      const press = async () => { await page.mouse.move(offset.x + button.x, offset.y + button.y, { steps: 3 }); await t.sleep(200); };
      if (button) {
        await press();
        await shot("title-over", right);
        await page.mouse.click(offset.x + button.x, offset.y + button.y);
        await t.sleep(300);
        await shot("menu", right);
        await page.mouse.click(offset.x + button.x, offset.y + button.y);
        await t.sleep(200);
      }
      // The current row a top-level parent, then a leaf.
      await frame.evaluate(() => scrollTo({ top: [...document.querySelectorAll("main h2")].find((node) => node.textContent === "方法").getBoundingClientRect().top + scrollY - 60, behavior: "instant" }));
      await away();
      await shot("list-current-top", right);
      await over("背景");
      await shot("list-current-top-over", right);
      const fold = await at("目标与范围", "twist");
      await page.mouse.move(fold.x - 10, fold.y);
      await over("目标与范围");
      await page.mouse.click(fold.x, fold.y);
      await over("方法");
      const second = await at("方法", "twist");
      await page.mouse.click(second.x, second.y);
      await away();
      await shot("list-folded", right);
      // Its folds taken back.
      for (const name of ["目标与范围", "方法"]) { await over(name); const spot = await at(name, "twist"); await page.mouse.click(spot.x, spot.y); await t.sleep(100); }
      // On the guide.
      const grip = await frame.evaluate(() => { const box = document.querySelector(".ge-outline-grip").getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + 130 }; });
      await away();
      await page.mouse.move(offset.x + grip.x - 20, offset.y + grip.y);
      await page.mouse.move(offset.x + grip.x, offset.y + grip.y, { steps: 3 });
      await t.sleep(300);
      await shot("list-over-guide", right);
      await page.mouse.click(offset.x + grip.x, offset.y + grip.y);
      await away();
      await shot("strip-window");
      const line = await frame.evaluate(() => { const box = document.querySelectorAll(".ge-outline-ticks i")[5].getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + 1 }; });
      await page.mouse.move(offset.x + line.x - 60, offset.y + line.y);
      await page.mouse.move(offset.x + line.x, offset.y + line.y, { steps: 3 });
      await t.sleep(500);
      await shot("card", right);
      await over("背景");
      await shot("card-over", right);
      const inCard = await frame.evaluate(() => { const box = document.querySelector(".ge-outline-card .ge-outline-title")?.getBoundingClientRect(); return box && { x: box.left + box.width / 2, y: box.top + box.height / 2 }; });
      if (inCard) {
        await page.mouse.move(offset.x + inCard.x, offset.y + inCard.y, { steps: 3 });
        await page.mouse.click(offset.x + inCard.x, offset.y + inCard.y);
        await t.sleep(300);
        await shot("card-menu", right);
        await page.keyboard.press("Escape");
      }
      await away();
      await t.sleep(400);
      await page.evaluate(() => { const kept = JSON.parse(localStorage.getItem("gallery:preferences") ?? "{}"); delete kept.outlineCollapsed; localStorage.setItem("gallery:preferences", JSON.stringify(kept)); });
      if (button) {
        await openHome(t);
        await waitFor(t, () => shownFrame(t).evaluate(() => document.querySelectorAll(".ge-outline-row").length > 5), 8000);
        const again = shownFrame(t);
        const all = async (label) => { await page.mouse.click(offset.x + button.x, offset.y + button.y); await t.sleep(200); await again.evaluate((label) => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.textContent === label).click(), label); };
        await all("全部折叠");
        await page.mouse.move(offset.x + 300, offset.y + 700);
        await t.sleep(500);
        await shot("all-folded", right);
        const row = await again.evaluate(() => { const box = document.querySelectorAll(".ge-outline-text")[1].getBoundingClientRect(); return { x: box.left + 12, y: box.top + box.height / 2 }; });
        await page.mouse.move(offset.x + row.x, offset.y + row.y, { steps: 3 });
        await t.sleep(300);
        await shot("all-folded-over", right);
        await all("全部展开");
      }
    }
  }
  if (await page.evaluate(() => Boolean(document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument.querySelector(".ge-outline-title")))) {
    // In English, on a page with no heading to list, both at 125% in the light: the button and its menu.
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1.25 });
    for (const [name, language, body] of [["english", "en", OUTLINE_BODY], ["empty", "zh", p()]]) {
      await page.evaluate((key, language) => localStorage.setItem(key, language), KEYS.language, language);
      if (body !== OUTLINE_BODY) await t.agentEdit(pageOf("季度计划", body));
      await openHome(t);
      await waitFor(t, () => shownFrame(t).evaluate(() => Boolean(document.querySelector(".ge-outline-title"))), 8000);
      const box = await (await shownFrame(t).frameElement()).boundingBox();
      const spot = await shownFrame(t).evaluate(() => { const at = document.querySelector(".ge-outline-title").getBoundingClientRect(); return { x: at.left + at.width / 2, y: at.top + at.height / 2 }; });
      await page.mouse.click(box.x + spot.x, box.y + spot.y);
      await t.sleep(400);
      await page.screenshot({ path: path.join(SHOTS, `${name}-1.25-light.png`), captureBeyondViewport: false, clip: { x: 1440 - 420, y: box.y, width: 420, height: 520 } });
    }
  }
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

const ROWS = ".ge-outline-row";
const titles = (page) => page.evaluate((rows) => [...document.querySelectorAll(rows)].filter((row) => row.getClientRects().length > 0).map((row) => row.textContent), ROWS);
/** The menu card open now: its rows, or null. */
const menuNow = (page) => page.evaluate(() => {
  const card = [...document.querySelectorAll('.ge-pop[role="menu"]')].find((node) => node.getClientRects().length > 0 && !node.closest("[inert]"));
  return !card ? null : {
    rows: [...card.querySelectorAll(".ge-pop-row")].map((row) => row.querySelector(".ge-pop-label").textContent), off: [...card.querySelectorAll(".ge-pop-row")].map((row) => row.disabled),
    active: card.querySelector(".ge-pop-row[data-active] .ge-pop-label")?.textContent ?? null, lines: card.querySelectorAll(".ge-pop-sep").length, note: card.querySelector(".ge-pop-note")?.textContent ?? null,
    icons: [...card.querySelectorAll(".ge-pop-row")].every((row) => row.querySelector(".ge-pop-icon svg")),
  };
});
const buttonNow = (page) => page.evaluate(() => {
  const node = document.querySelector(".ge-outline-title");
  if (!node || !node.getClientRects().length) return null;
  const box = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  const range = document.createRange();
  range.selectNodeContents(node);
  return { x: box.left + box.width / 2, y: box.top + box.height / 2, top: box.top, bottom: box.bottom, words: range.getBoundingClientRect().left, text: node.textContent, fill: style.backgroundColor, border: style.borderTopWidth, ring: style.boxShadow, open: node.getAttribute("aria-expanded"), has: node.getAttribute("aria-haspopup"), focused: document.activeElement === node };
});
const rowOf = (page, name) => page.evaluate((name) => {
  const row = [...document.querySelectorAll(".ge-outline-row")].find((one) => one.textContent === name && one.getClientRects().length > 0);
  const box = row.querySelector(".ge-outline-text").getBoundingClientRect();
  const twist = row.querySelector(".ge-outline-twist");
  return { x: box.left + 12, y: box.top + box.height / 2, words: box.left, top: row.getBoundingClientRect().top, twist: twist && { shown: getComputedStyle(twist).visibility === "visible", color: getComputedStyle(twist).color }, color: getComputedStyle(row).color, mark: getComputedStyle(row, "::after").content !== "none" && getComputedStyle(row, "::after").visibility === "visible", whole: getComputedStyle(row, "::before").backgroundColor !== "rgba(0, 0, 0, 0)" };
}, name);
const pick = (page, label) => page.evaluate((label) => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.textContent === label).click(), label);
const CLEAR = "rgba(0, 0, 0, 0)";
const TOP = ["目标与范围", "方法", "时间安排", "风险与对策", "附录"];

// outlineSpacing: the room between the text and 目录 the same as the room at its left (margin.mjs; the user's of
// 2026-12-22: the right one looked a quarter wider, counted to the list's edge and not to its guide): from the
// sidebar's right edge (the window's, the sidebar away) to the paragraphs, and from the paragraphs to the guide's
// hairline, or to the strip's longest line, within 1px: at the windows' usual widths, the sidebar there and away, at
// 125% and 225% of the screen, the guide dragged wider and narrower, collapsed to the strip, and at the pages' first frame.
export async function outlineSpacing(t, { openHome, waitFor, pageOf, outlineKey, outlineOnAtStart, shownFrame, gripPoint }) {
  const { page } = t;
  await t.agentEdit(pageOf("季度计划", OUTLINE_BODY));
  await outlineOnAtStart(page, outlineKey(t));
  const sides = () => page.evaluate(() => {
    const holder = document.querySelector("iframe.report-frame:not([data-pending])");
    const doc = holder.contentDocument;
    const from = holder.getBoundingClientRect().left;
    const sidebar = document.querySelector("#sidebar");
    const seen = sidebar && !sidebar.classList.contains("hidden") ? sidebar.getBoundingClientRect().right : 0;
    const style = (node, pseudo) => doc.defaultView.getComputedStyle(node, pseudo);
    const paragraph = doc.querySelector("main p");
    const range = doc.createRange();
    range.selectNodeContents(paragraph);
    const box = paragraph.getBoundingClientRect();
    const right = box.right - parseFloat(style(paragraph).paddingRight);
    const row = doc.querySelector(".ge-outline:not([hidden]) .ge-outline-row");
    const lines = [...doc.querySelectorAll(".ge-outline-strip:not([hidden]) .ge-outline-ticks i")].map((line) => line.getBoundingClientRect().left);
    const edge = row ? row.getBoundingClientRect().left + parseFloat(style(row, "::before").left) : lines.length ? Math.min(...lines) : null;
    return { window: innerWidth, page: doc.documentElement.clientWidth, sidebar: Math.max(0, seen), left: from + range.getBoundingClientRect().left - Math.max(0, seen), right: edge - right, form: row ? "list" : lines.length ? "strip" : null, column: right - range.getBoundingClientRect().left, dock: row ? doc.querySelector(".ge-outline").getBoundingClientRect().width : 0 };
  });
  const even = (now) => now.form !== null && Math.abs(now.left - now.right) <= 1;
  const still = async () => { let before = null; await waitFor(t, async () => { const now = JSON.stringify(await sides().catch(() => null)); const same = now === before && now !== "null"; before = now; await t.sleep(120); return same; }, 6000); return sides(); };
  const forms = new Set();
  for (const scale of [1, 1.25, 2.25]) {
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: scale });
    await openHome(t);
    await waitFor(t, () => shownFrame(t).evaluate(() => document.querySelectorAll(".ge-outline-row").length > 5), 8000);
    for (const sidebar of [true, false]) {
      if (!sidebar) await page.evaluate(() => document.querySelector(".sb-toggle").click());
      const seen = [];
      for (const width of scale === 1 ? [1100, 1280, 1440, 1600, 1920] : [1280, 1440, 1920]) {
        await page.setViewport({ width, height: 900, deviceScaleFactor: scale });
        const now = await still();
        forms.add(now.form);
        seen.push(now);
      }
      t.check(seen.every(even), `${scale * 100}%, the sidebar ${sidebar ? "there" : "away"}: as far from the text to the outline as from the text to the left`, JSON.stringify(seen.map((now) => [now.window, now.page, now.form, now.left, now.right])));
      t.check(seen.every((now) => sidebar ? now.sidebar > 200 : now.sidebar === 0), "(measured from the sidebar's edge, from the window's with it away)", JSON.stringify(seen.map((now) => now.sidebar)));
    }
    // The guide dragged: wider, narrower.
    const frame = shownFrame(t);
    const offset = await (await frame.frameElement()).boundingBox();
    for (const by of [-90, 130]) {
      const before = await still();
      const grip = await gripPoint(frame);
      await page.mouse.move(offset.x + grip.x, offset.y + grip.y);
      await page.mouse.down();
      await page.mouse.move(offset.x + grip.x + by, offset.y + grip.y, { steps: 5 });
      const during = await sides();
      await page.mouse.up();
      await page.mouse.move(offset.x + 300, offset.y + 500);
      const now = await still();
      t.check(even(during) && even(now) && now.dock !== before.dock && now.form === "list", `${scale * 100}%: the guide dragged ${by < 0 ? "wider" : "narrower"}: the two rooms the same as it goes and once let go`, JSON.stringify({ before, during, now }));
    }
    // Collapsed: to the strip's longest line.
    const grip = await gripPoint(frame);
    await page.mouse.click(offset.x + grip.x, offset.y + grip.y);
    await page.mouse.move(offset.x + 300, offset.y + 500);
    const strip = await still();
    t.check(strip.form === "strip" && even(strip), `${scale * 100}%: collapsed: as far to the strip's longest line`, JSON.stringify(strip));
    await page.evaluate(() => { const kept = JSON.parse(localStorage.getItem("gallery:preferences") ?? "{}"); delete kept.outlineCollapsed; delete kept.outlineWidth; localStorage.setItem("gallery:preferences", JSON.stringify(kept)); });
    await page.evaluate(() => document.querySelector("#tbMenu").click()); // the sidebar back
    await t.sleep(400);
  }
  t.check(forms.size === 2, "(both forms seen: the list, the strip)", [...forms].join(", "));
}

// outlineTop: 目录's button over the list (outline/top.mjs), on a page alone. Its word in line with the top level's titles,
// flat (no line, no ring, no fill until the pointer is on it), the list where it stood without it; it stays as the list
// scrolls. A click opens the menu (收起目录, 全部折叠, 全部展开, an icon each, no line between them), a second one closes
// it, so do Esc and a press elsewhere; the caret stays in the text all the while. 全部折叠 folds every row with others
// under it, the document's own headings as they were, kept over a reload; 全部展开 none. A top-level row current while its
// triangle shows has that triangle dark, not its segment. With no heading to fold the two are gray, the button there with
// no heading at all. 收起目录 is the guide's click: the strip, kept.
export async function outlineTop(t, { waitFor, pageOf, outlineKey, outlineOnAtStart }) {
  const { page } = t;
  await t.agentEdit(pageOf("季度计划", OUTLINE_BODY));
  await outlineOnAtStart(page, outlineKey(t));
  await page.setViewport({ width: 1440, height: 360 }); // the list longer than its room
  await t.open();
  await waitFor(t, async () => (await titles(page)).length === 13, 6000);
  await page.mouse.move(300, 320);
  await t.sleep(300);
  const rest = await buttonNow(page);
  const first = await rowOf(page, "目标与范围");
  t.check(rest?.text === "目录" && Math.abs(rest.words - first.words) <= 0.5, "目录 over the list, its word in line with the top level's titles", JSON.stringify({ rest, first }));
  t.check(rest.fill === CLEAR && rest.border === "0px" && rest.ring === "none" && rest.has === "menu" && rest.open === "false", "flat: no line, no ring, no fill; a menu's button", JSON.stringify(rest));
  t.check(first.top === 52 && rest.bottom <= 52 && rest.top >= 16, "in the page's top room: the list where it stood without it", JSON.stringify({ rest, first }));
  await page.mouse.move(rest.x, rest.y, { steps: 3 });
  t.check((await buttonNow(page)).fill !== CLEAR, "gray under the pointer");

  // The caret in the text, the button pressed: the menu, the caret where it was; pressed again: gone.
  await t.caret("先把要做的事", { after: "先把" });
  const caret = () => page.evaluate(() => { const at = getSelection(); return { focus: document.activeElement?.textContent?.slice(0, 6) ?? null, offset: at.rangeCount ? at.getRangeAt(0).startOffset : null }; });
  const before = await caret();
  await page.mouse.click(rest.x, rest.y);
  await t.sleep(200);
  const menu = await menuNow(page);
  t.check(JSON.stringify(menu?.rows) === JSON.stringify(["收起目录", "全部折叠", "全部展开"]) && menu.lines === 0 && menu.icons && menu.off.every((off) => !off) && menu.active === null, "a click: 收起目录, 全部折叠, 全部展开, no line between them", JSON.stringify(menu));
  t.check((await buttonNow(page)).open === "true" && JSON.stringify(await caret()) === JSON.stringify(before), "the caret still in the text", JSON.stringify({ before, after: await caret() }));
  await page.mouse.click(rest.x, rest.y);
  await t.sleep(200);
  t.check((await menuNow(page)) === null && (await buttonNow(page)).open === "false", "a second press closes it");
  await page.mouse.click(rest.x, rest.y);
  await t.press("Escape");
  t.check((await menuNow(page)) === null && JSON.stringify(await caret()) === JSON.stringify(before), "Esc closes it, the caret still there", JSON.stringify(await caret()));
  await page.mouse.click(rest.x, rest.y);
  await page.mouse.click(300, 320);
  t.check((await menuNow(page)) === null, "a press elsewhere closes it");

  // The list scrolled: the button where it was.
  await page.mouse.move(first.x, 200);
  await page.mouse.wheel({ deltaY: 60 });
  await t.sleep(300);
  const scrolled = await page.evaluate(() => document.querySelector(".ge-outline .ge-outline-scroll").scrollTop);
  t.check(scrolled >= 40 && (await buttonNow(page)).y === rest.y, "the list scrolled: the button where it was", String(scrolled));
  await page.setViewport({ width: 1440, height: 900 });
  await t.sleep(200);

  // Every row with others under it folded, the document's own headings left alone; kept over a reload.
  const paragraphs = () => page.evaluate(() => [...document.querySelectorAll("main p, main h3, main h4")].filter((node) => node.getClientRects().length > 0).length);
  const words = await paragraphs();
  await page.mouse.click(rest.x, rest.y);
  await pick(page, "全部折叠");
  t.check(await waitFor(t, async () => JSON.stringify(await titles(page)) === JSON.stringify(TOP), 2000), "全部折叠: the top level's rows alone", JSON.stringify(await titles(page)));
  t.check((await paragraphs()) === words, "the document's own headings as they were");
  await page.reload({ waitUntil: "load" });
  t.check(await waitFor(t, async () => JSON.stringify(await titles(page)) === JSON.stringify(TOP), 8000), "kept over a reload", JSON.stringify(await titles(page)));
  await page.mouse.move(300, 700);
  await t.sleep(300);
  const shut = await Promise.all(["目标与范围", "时间安排"].map((name) => rowOf(page, name)));
  t.check(shut[0].twist.shown && !shut[0].whole && shut[1].whole, "the guide open at a folded row's triangle, whole by the others", JSON.stringify(shut));
  await page.mouse.click(rest.x, rest.y);
  await pick(page, "全部展开");
  t.check(await waitFor(t, async () => (await titles(page)).length === 13, 2000), "全部展开: every row", JSON.stringify(await titles(page)));

  // A top-level row current (方法 at the window's top): its segment on the guide, and its triangle dark in its place once it shows.
  await page.evaluate(() => scrollTo({ top: [...document.querySelectorAll("main h2")].find((node) => node.textContent === "方法").getBoundingClientRect().top + scrollY - 40, behavior: "instant" }));
  await page.mouse.move(300, 700);
  await t.sleep(500);
  const current = await rowOf(page, "方法");
  await page.mouse.move((await rowOf(page, "先量再改")).x, (await rowOf(page, "先量再改")).y, { steps: 3 });
  await t.sleep(300);
  const shown = await rowOf(page, "方法");
  const other = await rowOf(page, "风险与对策");
  t.check(current.mark && current.whole && !current.twist.shown && !shown.mark && !shown.whole && shown.twist.shown && shown.twist.color === shown.color && other.twist.color !== shown.color, "a top-level row current: its segment, and its triangle dark in the segment's place while it shows", JSON.stringify({ current, shown, other }));

  // 收起目录: the strip, kept, as the guide's click.
  await page.mouse.click(rest.x, rest.y);
  await pick(page, "收起目录");
  t.check(await waitFor(t, () => page.evaluate(() => document.querySelector(".ge-outline").hidden && !document.querySelector(".ge-outline-strip").hidden && JSON.parse(localStorage.getItem("gallery:preferences")).outlineCollapsed === true), 2000), "收起目录: the strip, kept");
  await page.evaluate(() => { const kept = JSON.parse(localStorage.getItem("gallery:preferences")); delete kept.outlineCollapsed; localStorage.setItem("gallery:preferences", JSON.stringify(kept)); });

  // No heading with others under it; no heading at all.
  for (const [name, body] of [["two headings, none under the other", `<h2>一</h2>${p()}<h2>二</h2>${p()}`], ["no heading at all", p()]]) {
    await t.agentEdit(pageOf("季度计划", body));
    await t.open();
    await waitFor(t, async () => Boolean(await buttonNow(page)), 6000);
    const button = await buttonNow(page);
    await page.mouse.click(button.x, button.y);
    await t.sleep(150);
    const now = await menuNow(page);
    t.check(button.text === "目录" && JSON.stringify(now?.off) === "[false,true,true]", `${name}: the button there, 全部折叠 and 全部展开 gray`, JSON.stringify({ button, now }));
    await t.press("Escape");
  }
}

// outlineTopStrip: the same button in the strip's card: 展开目录 first in its menu; the card stays while the menu is open,
// the pointer in it or away from both, and goes a moment after it; 全部折叠 leaves the card open on what is left (the
// strip's lines too); a press elsewhere closes both; 展开目录 brings the list, as a click on the card's guide. Where the
// page has no room for the list it says why and cannot be taken; in English its words are English and fit.
export async function outlineTopStrip(t, { waitFor, pageOf, outlineKey, outlineOnAtStart }) {
  const { page } = t;
  await t.agentEdit(pageOf("季度计划", OUTLINE_BODY));
  await outlineOnAtStart(page, outlineKey(t));
  await page.setViewport({ width: 1440, height: 900 });
  await t.open();
  await page.evaluate(() => localStorage.setItem("gallery:preferences", JSON.stringify({ ...JSON.parse(localStorage.getItem("gallery:preferences") ?? "{}"), outlineCollapsed: true })));
  await page.reload({ waitUntil: "load" });
  const form = () => page.evaluate(() => ({ strip: !document.querySelector(".ge-outline-strip").hidden, list: !document.querySelector(".ge-outline").hidden, card: !document.querySelector(".ge-outline-card").hidden, lines: document.querySelectorAll(".ge-outline-ticks i").length }));
  await waitFor(t, async () => (await form().catch(() => null))?.lines === 13, 8000);
  const toCard = async () => {
    const line = await page.evaluate(() => { const box = document.querySelector(".ge-outline-ticks").getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + 12 }; });
    await page.mouse.move(line.x - 60, line.y);
    await page.mouse.move(line.x, line.y, { steps: 3 });
    await waitFor(t, async () => (await form()).card && (await page.evaluate(() => document.querySelector(".ge-outline-card").getAnimations().length === 0)), 2000);
  };
  const openMenu = async () => {
    await toCard();
    const button = await buttonNow(page);
    await page.mouse.move(button.x, button.y, { steps: 6 });
    await page.mouse.click(button.x, button.y);
    await t.sleep(150);
    return button;
  };
  const button = await openMenu();
  const first = await rowOf(page, "目标与范围");
  t.check(Math.abs(button.words - first.words) <= 0.5 && button.bottom <= first.top, "in the card over its list, its word in line with the top level's titles", JSON.stringify({ button, first }));
  const menu = await menuNow(page);
  t.check(JSON.stringify(menu?.rows) === JSON.stringify(["展开目录", "全部折叠", "全部展开"]) && menu.off.every((off) => !off) && menu.note === null, "展开目录 first", JSON.stringify(menu));
  await page.mouse.move(400, 500, { steps: 4 });
  await t.sleep(700);
  t.check((await form()).card && (await menuNow(page)) !== null, "the pointer away: the card stays with its menu open", JSON.stringify(await form()));
  await t.press("Escape");
  t.check((await menuNow(page)) === null && (await waitFor(t, async () => !(await form()).card, 1500)), "the menu closed: the card goes a moment later");
  await openMenu();
  const at = await page.evaluate(() => { const box = [...document.querySelectorAll(".ge-pop-row")].find((row) => row.textContent === "全部折叠").getBoundingClientRect(); return { x: box.left + 60, y: box.top + 14 }; });
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await page.mouse.click(at.x, at.y);
  t.check(await waitFor(t, async () => (await form()).lines === TOP.length && JSON.stringify(await titles(page)) === JSON.stringify(TOP), 1500), "全部折叠: the card's rows and the strip's lines, the top level's", JSON.stringify({ form: await form(), rows: await titles(page) }));
  await t.sleep(500);
  t.check((await form()).card, "the pointer over the card where the menu was: the card stays");
  await openMenu();
  await page.mouse.click(400, 500);
  t.check((await menuNow(page)) === null && (await waitFor(t, async () => !(await form()).card, 1500)), "a press elsewhere closes the menu and the card", JSON.stringify(await form()));
  await openMenu();
  await pick(page, "展开目录");
  t.check(await waitFor(t, async () => { const now = await form(); return now.list && !now.strip && !now.card; }, 2000) && (await buttonNow(page))?.text === "目录", "展开目录: the list in full, the button over it", JSON.stringify(await form()));
  // No room for the list: said, not taken. In English.
  await page.evaluateOnNewDocument((key) => localStorage.setItem(key, "en"), KEYS.language);
  await page.setViewport({ width: 960, height: 900 });
  await page.reload({ waitUntil: "load" });
  await waitFor(t, async () => (await form().catch(() => null))?.strip === true && (await form()).lines > 0, 8000);
  const english = await openMenu();
  const narrow = await menuNow(page);
  const cut = await page.evaluate(() => [...document.querySelectorAll(".ge-pop-label")].some((node) => node.scrollWidth > node.clientWidth));
  t.check(english.text === "Outline" && JSON.stringify(narrow?.rows) === JSON.stringify(["Expand outline", "Collapse all", "Expand all"]) && !cut, "in English: Outline, Expand outline, Collapse all, Expand all, none cut", JSON.stringify({ english, narrow }));
  t.check(JSON.stringify(narrow.off) === "[true,false,false]" && narrow.note === "Not wide enough: expands once there is room", "too narrow for the list: 展开目录 gray, the reason under it", JSON.stringify(narrow));
}

// outlineTopKeys: the button from the keys: Shift+Tab from the tree reaches it, ↓ opens the menu on its first row, ↑ on its
// last, Enter as well; the arrows go round, Enter runs a row (the focus still on the button), Esc closes the menu and stays,
// Esc on the button goes back to the text's caret. 收起目录 by the keys leaves the focus on the strip; in the card opened by
// the keys the button is reached the same way and 展开目录 leaves the focus on it over the list.
export async function outlineTopKeys(t, { waitFor, pageOf, outlineKey, outlineOnAtStart }) {
  const { page } = t;
  await t.agentEdit(pageOf("季度计划", OUTLINE_BODY));
  await outlineOnAtStart(page, outlineKey(t));
  await page.setViewport({ width: 1440, height: 900 });
  await t.open();
  await waitFor(t, async () => (await titles(page)).length === 13, 6000);
  await t.caret("先把要做的事", { after: "先把" });
  await page.evaluate(() => document.querySelector('.ge-outline-row[tabindex="0"]').focus());
  await t.combo("Shift", "Tab");
  t.check((await buttonNow(page)).focused, "Shift+Tab from the tree: the button", JSON.stringify(await page.evaluate(() => document.activeElement?.className)));
  await t.press("ArrowDown");
  const down = await menuNow(page);
  t.check(down?.active === "收起目录" && (await buttonNow(page)).focused, "↓: the menu on its first row, the focus on the button", JSON.stringify(down));
  await t.press("ArrowUp");
  t.check((await menuNow(page))?.active === "全部展开", "↑ in it: round to the last");
  await t.press("Escape");
  t.check((await menuNow(page)) === null && (await buttonNow(page)).focused, "Esc: closed, the focus on the button");
  await t.press("ArrowUp");
  t.check((await menuNow(page))?.active === "全部展开", "↑ on the button: the last row");
  await t.press("Escape");
  await t.press("Enter");
  t.check((await menuNow(page))?.active === "收起目录", "Enter: the menu on its first row", JSON.stringify(await menuNow(page)));
  await t.press("ArrowDown");
  await t.press("Enter");
  t.check((await waitFor(t, async () => JSON.stringify(await titles(page)) === JSON.stringify(TOP), 1500)) && (await buttonNow(page)).focused && (await menuNow(page)) === null, "↓ and Enter: 全部折叠, the focus still on the button", JSON.stringify(await titles(page)));
  await t.press("Space");
  t.check((await menuNow(page))?.active === "收起目录", "Space: the menu", JSON.stringify(await menuNow(page)));
  await t.press("Escape");
  await t.press("Escape");
  const back = await page.evaluate(() => ({ text: document.activeElement?.textContent?.slice(0, 5), offset: getSelection().rangeCount ? getSelection().getRangeAt(0).startOffset : null }));
  t.check(back.text === "先把要做的" && back.offset === 2, "Esc on the button: the caret back in the text", JSON.stringify(back));
  // Collapsed and expanded by the keys.
  await page.evaluate(() => document.querySelector(".ge-outline-title").focus());
  await t.press("Enter");
  await t.press("Enter");
  t.check(await waitFor(t, () => page.evaluate(() => !document.querySelector(".ge-outline-strip").hidden && document.activeElement === document.querySelector(".ge-outline-ticks")), 1500), "收起目录 by the keys: the focus on the strip", await page.evaluate(() => document.activeElement?.className));
  await t.press("Enter");
  await waitFor(t, () => page.evaluate(() => Boolean(document.activeElement?.closest(".ge-outline-card .ge-outline-row"))), 1500);
  await t.combo("Shift", "Tab");
  t.check((await buttonNow(page))?.focused, "in the card opened by the keys, Shift+Tab: the button", await page.evaluate(() => document.activeElement?.className));
  await t.press("Enter");
  t.check((await menuNow(page))?.active === "展开目录", "its menu", JSON.stringify(await menuNow(page)));
  await t.press("Enter");
  t.check(await waitFor(t, async () => (await page.evaluate(() => !document.querySelector(".ge-outline").hidden)) && (await buttonNow(page))?.focused, 1500), "展开目录: the list in full, the focus on the button over it", await page.evaluate(() => document.activeElement?.className));
}
