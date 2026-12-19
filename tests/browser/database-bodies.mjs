// Browser scenarios of a database's records' bodies (src/shared/database.mjs: a slot of div.doc-database-pages a
// record, data-doc-slot="record:<id>", its row data-record="<id>"), spread into scenarios.mjs: a body made by the
// first word typed in a record's details (one undo step), "/" making a heading and a list there, a picture pasted,
// no database offered or taken there, another record's details showing its own body, old notes turned into the
// body on the first edit, an export showing a body read only, gallery read and Markdown saying bodies under their
// records' titles, and the details at the side: one scrollbar, at the window's right, theirs, sliding in and out.
import fs from "node:fs/promises";
import path from "node:path";
import { TASKS } from "./database.mjs";
import { docArg } from "./scenarios/sidebar-places.mjs";
import { addBlockIds } from "../../src/editor/source.mjs";

// GALLERY_TEST_SHOTS=<folder> keeps the pictures the scenarios take (none taken without it).
const SHOTS = process.env.GALLERY_TEST_SHOTS || null;

// The report's page written anew: its title and `body`, no script of its own.
const pageOf = (title, body) => (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
    ${body}
  </main>`);

// A database with bodies as an Agent writes one: the first record's body a heading and a paragraph, the third's a list.
export const WITH_BODIES = TASKS
  .replace("<tr><td>登录页改版</td>", '<tr data-record="login"><td>登录页改版</td>')
  .replace("<tr><td>日历视图</td>", '<tr data-record="calendar"><td>日历视图</td>')
  .replace(/(<\/table>)/, `$1
      <div class="doc-database-pages">
        <div data-doc-slot="record:login">
          <h2>改版要点</h2>
          <p>登录页的正文：先做手机号登录。</p>
        </div>
        <div data-doc-slot="record:calendar">
          <ul>
            <li>月视图</li>
            <li>拖动改日期</li>
          </ul>
        </div>
      </div>`);

// WITH_BODIES with a record template as an Agent writes one: first in its pages, a heading and a paragraph.
export const WITH_TEMPLATE = WITH_BODIES.replace('<div class="doc-database-pages">', `<div class="doc-database-pages">
        <div data-doc-slot="template">
          <h2 data-block-id="tplgoal1">目标</h2>
          <p data-block-id="tplgoal2">写下要做到什么。</p>
        </div>`);

// WITH_TEMPLATE whose template holds cards and lists too (a divider, a callout, a nested list, a table: blocks no text block
// of, which an undo once left in the file in a slot of no row), and whose first record's body a callout.
const RICH_TEMPLATE = WITH_TEMPLATE.replace('<p data-block-id="tplgoal2">写下要做到什么。</p>', `<p data-block-id="tplgoal2">写下要做到什么。</p>
          <hr>
          <div class="doc-callout"><p>提示的话</p></div>
          <ul><li>外层<ul><li>内层</li></ul></li></ul>
          <table><thead><tr><th>甲</th><th>乙</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>`)
  .replace("<p>登录页的正文：先做手机号登录。</p>", '<p>登录页的正文：先做手机号登录。</p>\n          <div class="doc-callout"><p>登录的提示</p></div>');

// What a slot of the file holds (its name `name`), its blanks folded; null for none.
const slotIn = (text, name) => {
  const found = new RegExp(`<div data-doc-slot="${name}">([\\s\\S]*?)\\n\\s*</div>`).exec(text);
  return found ? found[1].replace(/\s+/g, " ").trim() : null;
};
// The ids of the blocks a slot of the file holds.
const idsIn = (text, name) => [...(slotIn(text, name) ?? "").matchAll(/data-block-id="([^"]+)"/g)].map((found) => found[1]);
// The ids of the file's records, as its rows say them.
const recordsIn = (text) => [...text.matchAll(/<tr data-record="([^"]+)"/g)].map((found) => found[1]);
// A slot of the file whole (to its own end tag, which stands at its indent: a callout in it ends a line with </div> too), its
// blanks folded; null for none.
const wholeSlot = (text, name) => {
  const found = new RegExp(`\\n( *)<div data-doc-slot="${name}">([\\s\\S]*?)\\n\\1</div>`).exec(text);
  return found ? found[2].replace(/\s+/g, " ").trim() : null;
};
// The block ids of the file's body (main), each as often as it is there.
const blockIds = (text) => [...(/<main[\s\S]*<\/main>/.exec(text)?.[0] ?? "").matchAll(/data-block-id="([^"]+)"/g)].map((found) => found[1]);

// A row of the open menu card of the drawing's by its words, pressed; or what it says (its words at the right, its chevron).
const menuRow = (t, label, press = false) => t.page.evaluate((label, press) => {
  const row = [...document.querySelectorAll(".doc-database-app .popover .menu-item")].find((node) => node.querySelector(".menu-label")?.textContent === label);
  if (!row) return null;
  if (press) row.click();
  return { right: row.querySelector(".menu-right")?.textContent ?? null, chevron: Boolean(row.querySelector(".menu-chev")), danger: row.classList.contains("danger") };
}, label, press);

// The page's theme as the workbench sets it.
const themed = async (t, theme) => {
  await t.page.evaluate((theme) => { document.documentElement.setAttribute("data-doc-theme", theme); dispatchEvent(new Event("doc-theme-change")); }, theme);
  await t.sleep(250);
};

async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

// The database drawn and ready to take edits.
async function drawn(t) {
  await t.page.waitForFunction(() => document.querySelector(".doc-database-app .db-head") && document.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 15000 });
  await t.sleep(200);
}

// The details of the record of row `at` (0: the first) opened by its open button, done sliding in.
async function openRecord(t, at) {
  await t.page.evaluate((at) => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[at].click(), at);
  await t.page.waitForFunction(() => document.querySelector(".doc-database-app .peek, .doc-database-pages[data-doc-peek]"), { polling: 50, timeout: 5000 });
  await t.sleep(450);
}

// What the details show: where they are drawn, the title, the body's blocks or the field where it would be.
const detailsNow = (t) => t.page.evaluate(() => {
  const pages = document.querySelector(".doc-database-pages[data-doc-peek]");
  const panel = pages ?? document.querySelector(".doc-database-app .peek");
  if (!panel) return null;
  const slot = pages?.querySelector(":scope > [data-doc-slot][data-doc-shown]");
  return {
    where: pages ? "pages" : "layer",
    open: panel.matches(":popover-open"),
    surface: Boolean(pages?.hasAttribute("data-doc-surface")),
    title: panel.querySelector(".peek-title")?.value ?? null,
    slot: slot?.getAttribute("data-doc-slot") ?? null,
    provisional: Boolean(slot?.hasAttribute("data-ge-provisional")),
    editable: Boolean(slot?.querySelector(":scope > [contenteditable=true]")),
    body: slot ? [...slot.children].filter((child) => !child.hasAttribute("data-doc-dev")).map((child) => `${child.localName}:${child.textContent.replace(/\s+/g, " ").trim()}`) : null,
    hidden: pages ? [...pages.querySelectorAll(":scope > [data-doc-slot]:not([data-doc-shown])")].map((node) => getComputedStyle(node).display) : [],
    field: panel.querySelector(".peek-body-new") ? { text: panel.querySelector(".peek-body-new").textContent, editable: panel.querySelector(".peek-body-new").isContentEditable } : null,
  };
});

// A small PNG made in the page, pasted at the focus as a file.
async function pastePicture(t) {
  await t.page.evaluate(async () => {
    const canvas = new OffscreenCanvas(48, 24);
    const draw = canvas.getContext("2d");
    draw.fillStyle = "#4a8";
    draw.fillRect(0, 0, 48, 24);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "body.png", { type: "image/png" }));
    document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
  });
}

// Where two texts first differ, for a check's detail.
const differ = (a, b) => { let at = 0; while (at < a.length && a[at] === b[at]) at++; return at >= a.length && a.length === b.length ? "" : JSON.stringify({ at, was: a.slice(Math.max(0, at - 80), at + 120), now: b.slice(Math.max(0, at - 80), at + 120) }); };

// The file's body, its blocks' ids left out (with the first save of a document with a database its head gains the
// kit's files and its blocks their ids).
const mainOf = (text) => (/<main[\s\S]*<\/main>/.exec(text)?.[0] ?? text).replace(/ data-block-id="[^"]*"/g, "");

// The file's database part: its pages, its blanks folded.
const pagesIn = (text) => (/<div class="doc-database-pages">[\s\S]*?\n {6}<\/div>/.exec(text)?.[0] ?? (/<div class="doc-database-pages">[\s\S]*$/.exec(text)?.[0] ?? "")).replace(/\s+/g, " ");
const rowOf = (text, title) => new RegExp(`<tr[^>]*><td>${title}</td>`).exec(text)?.[0] ?? "";

export const databaseBodyScenarios = {
  // A board's card shows its record's body's words in gray under its title, and as they are typed in its details:
  // the card drawn again in place, nothing else of the board; a record of old notes keeps them on its card as its
  // first word makes them its body's, the words typed after them too, and an undo gives them back (the user's
  // 2026-11-30: typed in the details, the card did not show it; the notes' gray words went as they were edited).
  async databaseCardBodyWords(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}`));
    await t.open();
    await drawn(t);
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .tab")][1].click());
    await page.waitForSelector(".doc-database-app .card[data-card]", { timeout: 5000 });
    await t.sleep(250);
    // A card's gray words: what stands under its title, and its words' tips.
    const words = (title) => page.evaluate((title) => {
      const card = [...document.querySelectorAll(".doc-database-app .card[data-card]")].find((node) => node.querySelector(".card-title")?.textContent === title);
      const desc = card?.querySelector(":scope > .card-desc");
      return { card: Boolean(card), words: desc ? desc.textContent : null, tips: desc ? [...desc.querySelectorAll("[data-doc-tip]")].map((node) => node.getAttribute("data-doc-tip")) : [], kept: Boolean(card?.marked), cards: document.querySelectorAll(".doc-database-app .card[data-card]").length };
    }, title);
    const mark = () => page.evaluate(() => { for (const card of document.querySelectorAll(".doc-database-app .card[data-card]")) card.marked = true; });
    let login = await words("登录页改版");
    let formula = await words("公式引擎");
    const calendar = await words("日历视图");
    t.check(login.words === "改版要点\n登录页的正文：先做手机号登录。" && login.tips.join() === "正文", "a body's words under its card's title, a block a line", JSON.stringify(login));
    t.check(formula.words === "只做四则运算" && formula.tips.join() === "备注" && calendar.words === "月视图\n拖动改日期", "a record's notes there where it has no body; a list's items a line each", JSON.stringify({ formula, calendar }));
    // Its details opened by a press on its card; a word typed in its body shows on its card at once, before any save.
    const press = async (title) => {
      const at = await page.evaluate((title) => {
        const card = [...document.querySelectorAll(".doc-database-app .card[data-card]")].find((node) => node.querySelector(".card-title")?.textContent === title);
        card.scrollIntoView({ block: "center" });
        const box = card.querySelector(".card-title").getBoundingClientRect();
        return { x: box.left + 10, y: box.top + box.height / 2 };
      }, title);
      await page.mouse.click(at.x, at.y);
      await page.waitForFunction(() => document.querySelector(".doc-database-pages[data-doc-peek] > [data-doc-slot][data-doc-shown]"), { polling: 50, timeout: 5000 });
      await t.sleep(450);
    };
    const close = async () => {
      await page.evaluate(() => document.activeElement?.blur());
      await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .peek-nav button, .doc-database-pages[data-doc-peek] .peek-nav button")].find((node) => /关闭|收起/.test(node.getAttribute("aria-label") ?? ""))?.click());
      await t.sleep(500);
    };
    await press("登录页改版");
    await mark();
    await t.caret("先做手机号登录", { after: "先做" });
    await t.type("和邮箱");
    await t.sleep(150);
    login = await words("登录页改版");
    t.check(login.words === "改版要点\n登录页的正文：先做和邮箱手机号登录。" && login.kept && login.cards === 3, "typed in its body: its card's words follow at once, the card the same element (the board not drawn anew)", JSON.stringify(login));
    // A block made in its body: its own line on the card.
    await t.press("End");
    await t.press("Enter");
    await t.type("再接第三方");
    await t.sleep(150);
    login = await words("登录页改版");
    t.check(login.words === "改版要点\n登录页的正文：先做和邮箱手机号登录。\n再接第三方", "a paragraph made there: a line of its own on its card", JSON.stringify(login));
    await t.settle();
    t.check((await t.read()).includes("再接第三方"), "the body's words saved as any block's");
    await close();
    // Old notes: the first word typed after them makes them the body's, the card keeping them and the word.
    await press("公式引擎");
    await mark();
    await t.caret("只做四则运算", { where: "end" });
    await t.type("和括号");
    await t.sleep(300);
    formula = await words("公式引擎");
    t.check(formula.words === "只做四则运算和括号" && formula.tips.join() === "正文", "old notes edited: the card's gray words stay, now its body's, with what was typed", JSON.stringify(formula));
    await t.settle();
    const text = await t.read();
    t.check(/<tr data-record="[^"]+"><td>公式引擎<\/td>[\s\S]*?<td><\/td><\/tr>/.test(text) && pagesIn(text).includes("只做四则运算和括号"), "in the file: the notes' cell empty, the words in the body", rowOf(text, "公式引擎"));
    await t.combo("Control", "z");
    await t.sleep(400);
    formula = await words("公式引擎");
    t.check(formula.words === "只做四则运算" && formula.tips.join() === "备注", "undone: its notes back on its card", JSON.stringify(formula));
    await t.settle();
    await close();
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A box selection in a record's details at the side takes blocks of the body they show alone, none of the page
  // under them; one drawn on the page while they stand there stops at their edge, taking none of the body (the
  // user's 2026-11-24: drawn in the details it took the page's blocks behind them).
  async databaseRecordMarquee(t) {
    const { page } = t;
    const before = Array.from({ length: 8 }, (_, at) => `<p>前文第 ${at + 1} 段，一段足够长的正文，让它在页面上一直排到右边详情盖住的地方为止，好看出框选有没有碰到它。</p>`).join("\n    ");
    await t.agentEdit(pageOf("任务", `${before}
    ${WITH_BODIES}
    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await page.evaluate(() => document.querySelector(".doc-database").scrollIntoView({ block: "start" }));
    await t.sleep(200);
    await openRecord(t, 0);
    const spots = await page.evaluate(() => {
      const pages = document.querySelector(".doc-database-pages[data-doc-peek]");
      const panel = pages.getBoundingClientRect();
      const slot = pages.querySelector(":scope > [data-doc-slot][data-doc-shown]");
      const blocks = [...slot.children].filter((child) => !child.hasAttribute("data-doc-dev"));
      const first = blocks[0].getBoundingClientRect();
      const last = blocks.at(-1).getBoundingClientRect();
      const main = document.querySelector("main").getBoundingClientRect();
      return { from: { x: panel.right - 40, y: Math.min(panel.bottom - 20, last.bottom + 40) }, to: { x: panel.left + 40, y: panel.top + 60 }, panel: { left: panel.left }, page: { x: Math.max(4, main.left - 24), y: 60 }, into: { x: panel.left + 200, y: Math.min(panel.bottom - 20, last.bottom + 40) } };
    });
    const picked = () => page.evaluate(() => window.__gallerySelected().map((node) => ({ inBody: Boolean(node.closest(".doc-database-pages")), words: node.textContent.trim().slice(0, 6) })));
    const box = async (from, to) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 12 });
      const seen = await picked();
      await page.mouse.up();
      await t.sleep(150);
      await page.keyboard.press("Escape");
      await t.sleep(150);
      return seen;
    };
    const inside = await box(spots.from, spots.to);
    t.check(inside.length > 0 && inside.every((node) => node.inBody), "drawn in the details: blocks of the body alone, none of the page behind", JSON.stringify(inside));
    const fromPage = await box(spots.page, spots.into);
    t.check(fromPage.length > 0 && fromPage.every((node) => !node.inBody), "drawn on the page into the details: the page's blocks alone, none of the body", JSON.stringify(fromPage));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A record with no body: its details drawn around the body it would have, the page's own (an empty paragraph the
  // file has not got), the editor's there before anything is written: nothing written by opening them or clicking
  // in it, the handle beside it, "/" opening the editor's menu at once. The first word typed makes it the file's (its
  // row data-record, a slot in the pages after the table, made by the commit) with nothing on the screen moving (the
  // same slot and paragraph, the caret in it, the details not drawn again), one undo step taking it all away and
  // leaving an empty paragraph to type in again, redo bringing it back; so for what an input method composes and for
  // a paste. "/" there makes a heading and a list, a picture pasted is an image in it.
  async databaseRecordBody(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${TASKS}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    const original = mainOf(await t.read());
    await openRecord(t, 0);
    let now = await detailsNow(t);
    t.check(now?.where === "pages" && now.open && now.surface && now.provisional && now.editable && now.body?.join("|") === "p:" && !now.field, "a record with no body: its details drawn around an empty paragraph of the editor's, the body it would have", JSON.stringify(now));
    const paragraph = '.doc-database-pages[data-doc-peek] > [data-doc-shown] > p';
    await page.click(paragraph);
    await t.sleep(300);
    const clicked = await page.evaluate((at) => {
      const node = document.querySelector(at);
      return { focused: document.activeElement === node, says: node?.getAttribute("data-ge-placeholder") ?? null };
    }, paragraph);
    t.check(clicked.focused && Boolean(clicked.says), "a click puts the caret in it, the editor's placeholder there", JSON.stringify(clicked));
    await shoot(t, "empty-body");
    // The handle beside it, as beside any block.
    const spot = await page.evaluate((at) => { const box = document.querySelector(at).getBoundingClientRect(); return { x: box.left + 20, y: box.top + box.height / 2 }; }, paragraph);
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.move(spot.x + 4, spot.y, { steps: 3 });
    await t.sleep(300);
    const handle = await page.evaluate(() => { const grip = document.querySelector(".ge-handle .ge-grip"); const box = grip?.getBoundingClientRect(); return Boolean(box && box.width > 0 && getComputedStyle(document.querySelector(".ge-handle")).visibility !== "hidden"); });
    t.check(handle, "the handle beside it on hover");
    await page.click(paragraph);
    await t.sleep(1500);
    t.check(mainOf(await t.read()) === original && (await t.state()) === "saved", "opening the details and clicking in the body write nothing", await t.state());
    // The first word: nothing on the screen moves as the body becomes the file's.
    await page.evaluate((at) => {
      const node = document.querySelector(at);
      const panel = node.closest(".doc-database-pages");
      window.__bodyWatch = { node, slot: node.parentElement, pin: panel.querySelector(".db-peek-pin"), top: node.getBoundingClientRect().top, frames: [] };
      const watch = window.__bodyWatch;
      const frame = () => {
        const now = document.querySelector(at);
        watch.frames.push({ same: now === watch.node, open: panel.matches(":popover-open"), top: Math.round((now?.getBoundingClientRect().top ?? -1) * 10) / 10 });
        if (watch.frames.length < 60) requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }, paragraph);
    await t.type("hello");
    await t.sleep(1100);
    const steady = await page.evaluate((at) => {
      const watch = window.__bodyWatch;
      const node = document.querySelector(at);
      return {
        same: node === watch.node && node.parentElement === watch.slot && watch.slot.isConnected,
        pin: watch.pin.isConnected && watch.pin === node.closest(".doc-database-pages").querySelector(".db-peek-pin"),
        focused: document.activeElement === node,
        provisional: watch.slot.hasAttribute("data-ge-provisional"),
        tops: [...new Set(watch.frames.map((each) => each.top))],
        flicker: watch.frames.filter((each) => !each.same || !each.open).length,
        text: node.textContent,
      };
    }, paragraph);
    await shoot(t, "first-word");
    t.check(steady.same && steady.pin && steady.focused && !steady.provisional && steady.tops.length === 1 && steady.flicker === 0 && steady.text === "hello", "typing: the same slot and paragraph, the caret in it, the details not drawn again, nothing moved, no frame without them", JSON.stringify(steady));
    now = await detailsNow(t);
    await t.settle();
    let text = await t.read();
    const id = /^record:(.+)$/.exec(now?.slot ?? "")?.[1] ?? "?";
    t.check(rowOf(text, "登录页改版").includes(`data-record="${id}"`) && pagesIn(text).includes(`data-doc-slot="record:${id}"`) && /<p data-block-id="[^"]+">hello<\/p>/.test(pagesIn(text)), "in the file: the row's id, its slot after the table, the paragraph in it", `${rowOf(text, "登录页改版")} ${pagesIn(text)}`);
    // One undo: the body, the row's id and all; an empty paragraph to type in again, the caret in it.
    await t.combo("Control", "z");
    await t.sleep(400);
    now = await detailsNow(t);
    const caret = await page.evaluate((at) => document.activeElement === document.querySelector(at), paragraph);
    t.check(now?.where === "pages" && now.provisional && now.body?.join("|") === "p:" && caret, "undo: no body, an empty paragraph again, the caret in it", JSON.stringify({ now, caret }));
    await t.settle();
    text = await t.read();
    t.check(mainOf(text) === original, "undo: the file as it was (no slot, no pages, no id)", differ(original, mainOf(text)));
    await t.combo("Control", "y");
    await t.sleep(400);
    await t.settle();
    now = await detailsNow(t);
    text = await t.read();
    t.check(!now?.provisional && now?.body?.join("|") === "p:hello" && /<p data-block-id="[^"]+">hello<\/p>/.test(pagesIn(text)) && rowOf(text, "登录页改版").includes("data-record="), "redo: the body back, in the file too", JSON.stringify(now));
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    t.check(mainOf(await t.read()) === original, "undone again: the file as it was");
    // What an input method composes: nothing written while it composes, the body the file's once it is chosen, one undo.
    await page.click(paragraph);
    await t.sleep(200);
    const client = await page.createCDPSession();
    await client.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    await t.sleep(300);
    const composing = await page.evaluate((at) => ({ provisional: document.querySelector(at).parentElement.hasAttribute("data-ge-provisional"), text: document.querySelector(at).textContent }), paragraph);
    await client.send("Input.insertText", { text: "你" });
    await client.detach();
    await t.sleep(300);
    const composed = await page.evaluate((at) => ({ provisional: document.querySelector(at).parentElement.hasAttribute("data-ge-provisional"), text: document.querySelector(at).textContent, focused: document.activeElement === document.querySelector(at) }), paragraph);
    await t.settle();
    t.check(composing.provisional && composing.text === "ni" && !composed.provisional && composed.text === "你" && composed.focused && pagesIn(await t.read()).includes(">你</p>"), "an input method: nothing made while it composes, the body the file's with what it put in", JSON.stringify({ composing, composed }));
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    t.check(mainOf(await t.read()) === original && (await detailsNow(t))?.provisional, "its undo: one step, the file as it was");
    // A paste: the body the file's with what was pasted, one undo.
    await page.click(paragraph);
    await t.sleep(200);
    await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.setData("text/plain", "粘贴的正文");
      document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    });
    await t.sleep(300);
    await t.settle();
    now = await detailsNow(t);
    t.check(!now?.provisional && now?.body?.join("|") === "p:粘贴的正文" && pagesIn(await t.read()).includes("粘贴的正文"), "a paste: the body the file's, the words in it", JSON.stringify(now));
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    t.check(mainOf(await t.read()) === original && (await detailsNow(t))?.provisional, "its undo: one step, the file as it was", `${rowOf(await t.read(), "登录页改版")} ${pagesIn(await t.read())}`);
    // "/" there: the editor's menu at once; a heading, then a list, then a picture pasted.
    await page.click(paragraph);
    await t.sleep(100);
    await t.type("/");
    const menu = await page.evaluate(() => {
      const card = document.querySelector(".ge-pop");
      const pages = document.querySelector(".doc-database-pages[data-doc-peek]");
      if (!card) return null;
      const box = card.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + Math.min(20, box.height / 2));
      return { inSurface: Boolean(pages?.contains(card)), onTop: card.contains(hit) };
    });
    t.check(menu?.inSurface && menu.onTop, "\"/\" there: the editor's menu at once, in the details, over them", JSON.stringify(menu));
    await shoot(t, "slash-menu");
    await t.type("多维");
    await t.sleep(250);
    const offered = await page.evaluate(() => [...(document.querySelector(".ge-pop")?.querySelectorAll("*") ?? [])].some((node) => node.childElementCount === 0 && node.textContent.trim() === "多维表格"));
    t.check(!offered, "no 多维表格 offered in a body");
    for (let index = 0; index < 2; index++) await t.press("Backspace");
    await t.type("h2");
    await t.sleep(250);
    await t.press("Enter");
    await t.type("要点");
    await t.press("Enter");
    await t.type("/ul");
    await t.sleep(250);
    await t.press("Enter");
    await t.type("第一项");
    await t.sleep(200);
    await t.press("Enter");
    await t.press("Enter");
    await pastePicture(t);
    await page.waitForFunction(() => document.querySelector(".doc-database-pages [data-doc-shown] figure.doc-image img"), { polling: 50, timeout: 10000 }).catch(() => {});
    await t.settle();
    await shoot(t, "body-made");
    text = await t.read();
    const pages = pagesIn(text);
    t.check(/<h2[^>]*>要点<\/h2>/.test(pages) && /<ul[^>]*>\s*<li[^>]*>第一项<\/li>\s*<\/ul>/.test(pages) && /class="doc-image/.test(pages), "in the file: the heading, the list and the picture in the body", pages.slice(0, 600));
    // Closed: nothing of the body before its first word stays on the page; another record opened and closed writes nothing.
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .peek-nav button")].find((node) => /关闭|收起/.test(node.getAttribute("aria-label") ?? "")).click());
    await t.sleep(500);
    const written = await t.read();
    await openRecord(t, 1);
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .peek-nav button")].find((node) => /下一条/.test(node.getAttribute("aria-label") ?? "")).click());
    await t.sleep(400);
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .peek-nav button")].find((node) => /关闭|收起/.test(node.getAttribute("aria-label") ?? "")).click());
    await t.sleep(600);
    await t.settle();
    const left = await page.evaluate(() => document.querySelectorAll("[data-ge-provisional]").length);
    t.check(left === 0 && (await t.read()) === written, "closed: no body before its first word left on the page, nothing written by opening others", String(left));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // The body before a record's first word, at its edges: Backspace in it and a click below it write nothing (the
  // caret goes into its paragraph); Enter there is the editor's (two paragraphs, the file's, one undo); records with
  // none gone through one after another write nothing and leave nothing; an undo with the details closed takes the
  // body away all the same; an Agent's write while the details stand leaves them a body to type in.
  async databaseRecordBodyEdges(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${TASKS}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    const original = mainOf(await t.read());
    const paragraph = ".doc-database-pages[data-doc-peek] > [data-doc-shown] > p";
    const nav = (label) => page.evaluate((label) => [...document.querySelectorAll(".doc-database-app .peek-nav button")].find((node) => new RegExp(label).test(node.getAttribute("aria-label") ?? "")).click(), label);
    await openRecord(t, 0);
    // Backspace in the empty paragraph, a click on the details' blank under it.
    await page.click(paragraph);
    await t.press("Backspace");
    await t.sleep(200);
    const below = await page.evaluate(() => {
      const panel = document.querySelector(".doc-database-pages[data-doc-peek]");
      const box = panel.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.bottom - 40 };
    });
    await page.evaluate(() => document.activeElement?.blur());
    await page.mouse.click(below.x, below.y);
    await t.sleep(300);
    const after = await page.evaluate((at) => ({ focused: document.activeElement === document.querySelector(at), body: [...document.querySelector(at).parentElement.children].map((node) => node.localName), mainEnd: document.querySelector("main").lastElementChild.textContent.trim() }), paragraph);
    await t.sleep(1200);
    t.check(after.focused && after.body.join() === "p" && after.mainEnd === "后文" && mainOf(await t.read()) === original && (await t.state()) === "saved", "Backspace there and a click under it: the caret in its paragraph, nothing made, nothing written", JSON.stringify(after));
    // The pointer in the details' blank beside the body: the handle of the body's block, none of the page's behind them.
    const handleBeside = async () => {
      const gutter = await page.evaluate((at) => {
        const box = document.querySelector(at).getBoundingClientRect();
        return { x: box.left - 20, y: box.top + box.height / 2, top: box.top, bottom: box.bottom };
      }, paragraph);
      await page.mouse.move(gutter.x, gutter.y + 30);
      await page.mouse.move(gutter.x, gutter.y, { steps: 4 });
      await t.sleep(300);
      const shown = await page.evaluate(() => {
        const handle = document.querySelector(".ge-handle");
        const box = handle?.getBoundingClientRect();
        return box && getComputedStyle(handle).visibility !== "hidden" && box.width > 0 ? { middle: box.top + box.height / 2 } : null;
      });
      return { ok: Boolean(shown && shown.middle >= gutter.top - 2 && shown.middle <= gutter.bottom + 2), shown, gutter };
    };
    const spareHandle = await handleBeside();
    t.check(spareHandle.ok, "the pointer in the blank beside the body: the handle of its paragraph", JSON.stringify(spareHandle));
    // Enter: an empty line more, nothing written; a word in it then makes the body the file's with both lines, one
    // undo taking the word and the body away, the next the line; nothing written by any of it once undone.
    await page.click(paragraph);
    await t.press("Enter");
    await t.sleep(300);
    let now = await detailsNow(t);
    await t.sleep(1200);
    t.check(now?.provisional && now.body?.join("|") === "p:|p:" && mainOf(await t.read()) === original && (await t.state()) === "saved", "Enter there: two empty lines, still nothing written", JSON.stringify(now));
    await t.type("第二行");
    await t.settle();
    now = await detailsNow(t);
    let text = await t.read();
    t.check(!now?.provisional && now?.body?.join("|") === "p:|p:第二行" && (pagesIn(text).match(/<p /g) ?? []).length === 2 && pagesIn(text).includes("第二行") && rowOf(text, "登录页改版").includes("data-record="), "a word in the second: the body the file's, both lines", JSON.stringify(now));
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    t.check(mainOf(await t.read()) === original && (await detailsNow(t))?.provisional, "its undo: the file as it was", differ(original, mainOf(await t.read())));
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    now = await detailsNow(t);
    t.check(mainOf(await t.read()) === original && now?.provisional && now.body?.join("|") === "p:", "the next undo: one empty line, nothing written", JSON.stringify(now));
    await page.click(paragraph);
    await t.type("又一句");
    await t.settle();
    text = await t.read();
    const realHandle = await handleBeside();
    t.check(realHandle.ok, "beside a body the file has: the same handle", JSON.stringify(realHandle));
    t.check(/<p data-block-id="[^"]+">又一句<\/p>/.test(pagesIn(text)) && (pagesIn(text).match(/<p /g) ?? []).length === 1 && (await t.state()) === "saved", "a word typed then: the body the file's, that line alone", pagesIn(text));
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    t.check(mainOf(await t.read()) === original, "undone: the file as it was");
    // Through the records one after another, each with none: nothing written, nothing left.
    for (let at = 0; at < 3; at++) {
      await nav("下一条");
      await t.sleep(350);
      now = await detailsNow(t);
      if (!now?.provisional || now.body?.join("|") !== "p:" ) break;
    }
    t.check(now?.provisional, "the next records: each its body to type in", JSON.stringify(now));
    await nav("上一条");
    await t.sleep(350);
    const spares = await page.evaluate(() => document.querySelectorAll("[data-ge-provisional][data-doc-slot]").length);
    await t.sleep(1200);
    t.check(spares === 1 && mainOf(await t.read()) === original && (await t.state()) === "saved", "one body before its first word on the page at a time, nothing written", String(spares));
    // A word, the details closed, then undo on the page: the body taken away all the same.
    await page.click(paragraph);
    await t.type("关了再撤销");
    await t.settle();
    await nav("关闭|收起");
    await t.sleep(500);
    await t.caret("前文");
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    t.check(mainOf(await t.read()) === original, "undo with the details closed: the file as it was", differ(original, mainOf(await t.read())));
    await t.combo("Control", "y");
    await t.sleep(400);
    await t.settle();
    t.check(pagesIn(await t.read()).includes("关了再撤销"), "and redo: the body back");
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    // An Agent's write while the details of a record with none stand: a body to type in still, and the word goes in.
    await openRecord(t, 1);
    const reloaded = t.reloaded().catch(() => null);
    await t.agentEdit((file) => file.replace("<p>后文</p>", "<p>后文，Agent 又写了一句</p>"));
    await Promise.race([reloaded, t.sleep(4000)]);
    await t.sleep(800);
    now = await detailsNow(t);
    if (!now) {
      await openRecord(t, 1);
      now = await detailsNow(t);
    }
    t.check(now?.provisional && now.body?.join("|") === "p:只做四则运算", "after an Agent's write: its details stand around a body to type in (its notes in it)", JSON.stringify(now));
    await page.click(paragraph);
    await t.type("写入之后");
    await t.settle();
    text = await t.read();
    t.check(pagesIn(text).includes("写入之后") && text.includes("Agent 又写了一句"), "the word typed then is written, with the Agent's", pagesIn(text).slice(0, 300));
    // An Agent's write of the database itself (a cell of another record) while the details of one with none stand: so too.
    await nav("下一条");
    await t.sleep(400);
    const before = await detailsNow(t);
    await t.agentEdit((file) => file.replace("<td>待开始</td><td>林夏</td><td>前端, 后端</td>", "<td>进行中</td><td>林夏</td><td>前端, 后端</td>"));
    await t.sleep(2500);
    now = await detailsNow(t);
    if (!now) {
      await openRecord(t, 2);
      now = await detailsNow(t);
    }
    t.check(before?.provisional && now?.provisional && now.title === "日历视图" && now.body?.join("|") === "p:", "after an Agent's write of the database: its details around a body to type in still", JSON.stringify({ before, now }));
    await page.click(paragraph);
    await t.type("日历的正文");
    await t.settle();
    text = await t.read();
    t.check(pagesIn(text).includes("日历的正文") && /<tr data-record="[^"]+"><td>日历视图<\/td><td>进行中<\/td>/.test(text), "the word typed then is written, the Agent's cell kept", rowOf(text, "日历视图"));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // An Agent's bodies: each record's details show its own (the others hidden), another record of none the body it
  // would have; old notes are the words of its first paragraph, the file's once a word is typed there (one step: the
  // notes gone from their cell), and the details at the side have one scrollbar, theirs, at the window's right.
  async databaseRecordBodies(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}\n    ${Array.from({ length: 40 }, (_, at) => `<p>后文 ${at + 1}</p>`).join("\n    ")}`));
    await t.open();
    await drawn(t);
    await openRecord(t, 0);
    let now = await detailsNow(t);
    t.check(now?.where === "pages" && now.slot === "record:login" && now.body?.join("|") === "h2:改版要点|p:登录页的正文：先做手机号登录。" && now.hidden.every((shown) => shown === "none"), "its own body shown in its details, the others hidden", JSON.stringify(now));
    // The editor's own: a block there takes the caret and words.
    await t.caret("先做手机号登录", { after: "先做" });
    await t.type("和邮箱");
    await t.settle();
    t.check((await t.read()).includes("先做和邮箱手机号登录"), "a body's words typed are written as any block's");
    await t.press("Escape");
    await t.sleep(150);
    // ↓ to the next record (notes, no body): the paragraph of the body it would have holds its notes.
    await page.evaluate(() => document.activeElement?.blur());
    await t.sleep(100);
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .peek-nav button")].find((node) => /下一条/.test(node.getAttribute("aria-label") ?? "")).click());
    await t.sleep(400);
    now = await detailsNow(t);
    const props = () => page.evaluate(() => [...document.querySelectorAll(".doc-database-pages[data-doc-peek] .peek-prop .peek-name")].map((node) => node.textContent));
    const notesShown = (await props()).includes("备注");
    t.check(now?.where === "pages" && now.provisional && now.body?.join("|") === "p:只做四则运算" && !notesShown, "the next record: no body, its notes the words of the body it would have (not among its values)", JSON.stringify({ now, notesShown }));
    // A word typed at its end: the body the file's, its notes its first paragraph, the notes gone, one step.
    await t.caret("只做四则运算", { where: "end" });
    await t.type("和括号");
    await t.sleep(300);
    now = await detailsNow(t);
    t.check(now?.where === "pages" && !now.provisional && now.body?.join("|") === "p:只做四则运算和括号", "the notes the body's first paragraph, the word typed after them", JSON.stringify(now));
    await t.settle();
    let text = await t.read();
    t.check(/<tr data-record="[^"]+"><td>公式引擎<\/td>[\s\S]*?<td><\/td><\/tr>/.test(text) && pagesIn(text).includes("只做四则运算和括号"), "in the file: the notes' cell empty, the words in the body", rowOf(text, "公式引擎"));
    await t.combo("Control", "z");
    await t.sleep(400);
    now = await detailsNow(t);
    t.check(now?.where === "pages" && now.provisional && now.body?.join("|") === "p:只做四则运算", "undo: the notes back, no body", JSON.stringify(now));
    await t.settle();
    text = await t.read();
    t.check(text.includes("<td>只做四则运算</td>") && !text.includes("和括号"), "undo: the file's notes as they were");
    // A key typed in the middle of the notes: it lands where the caret was.
    await t.caret("只做四则运算", { after: "只做" });
    await t.type("x");
    await t.sleep(300);
    now = await detailsNow(t);
    t.check(now?.body?.join("|").replace(/ /g, "") === "p:只做x四则运算", "a key typed amid the notes lands where the caret was (the editor's spaces beside a Latin letter aside)", JSON.stringify(now));
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .peek-nav button")].find((node) => /关闭|收起/.test(node.getAttribute("aria-label") ?? "")).click());
    await t.sleep(500);

    // The details at the side: one scrollbar at the window's right, theirs (the page's out of sight), light and dark,
    // at 1280 and in a narrower window; the wheel over the page still scrolls it. A body long enough to scroll.
    await t.agentEdit((text) => text.replace(/(<p[^>]*>登录页的正文：[^<]*<\/p>)/, `$1${Array.from({ length: 30 }, (_, at) => `
          <p>正文第 ${at + 1} 段</p>`).join("")}`));
    for (const [width, scheme] of [[1280, "light"], [900, "dark"]]) {
      await t.withScrollbars(async (shown) => {
        await shown.setViewport({ width, height: 800 });
        await shown.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
        await shown.goto(t.url(), { waitUntil: "load" });
        await shown.waitForFunction(() => document.querySelector(".doc-database-app .db-head"), { polling: 50, timeout: 15000 });
        await new Promise((done) => setTimeout(done, 400));
        const before = await shown.evaluate(() => ({ bar: innerWidth - document.documentElement.clientWidth, left: document.querySelector("main").getBoundingClientRect().left }));
        await shown.evaluate(() => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[0].click());
        await new Promise((done) => setTimeout(done, 600));
        const open = await shown.evaluate(() => {
          const panel = document.querySelector(".doc-database-pages[data-doc-peek]");
          const box = panel.getBoundingClientRect();
          return { bar: innerWidth - document.documentElement.clientWidth, right: box.right, width: innerWidth, own: panel.offsetWidth - panel.clientWidth - parseFloat(getComputedStyle(panel).borderLeftWidth), scrolls: panel.scrollHeight > panel.clientHeight, left: document.querySelector("main").getBoundingClientRect().left };
        });
        t.check(before.bar > 0 && open.bar === 0 && Math.abs(open.right - open.width) < 1 && open.own > 0 && open.scrolls && Math.abs(open.left - before.left) < 1, `${width} ${scheme}: one scrollbar, the details', at the window's right; the page's out of sight, nothing of it moved`, JSON.stringify({ before, open }));
        // The details' own scrollbar scrolls them.
        const scrolled = await shown.evaluate(() => {
          const panel = document.querySelector(".doc-database-pages[data-doc-peek]");
          panel.scrollTop = 200;
          return panel.scrollTop;
        });
        t.check(scrolled === 200, `${width} ${scheme}: the details scroll by their own scrollbar`, String(scrolled));
        if (SHOTS) await shown.screenshot({ path: path.join(SHOTS, `side-${width}-${scheme}.png`) });
        await shown.evaluate(() => { document.querySelector(".doc-database-pages[data-doc-peek]").scrollTop = 0; });
        // The wheel over the page (left of the details) scrolls the page.
        const y0 = await shown.evaluate(() => scrollY);
        await shown.mouse.move(80, 400);
        await shown.mouse.wheel({ deltaY: 300 });
        await new Promise((done) => setTimeout(done, 300));
        t.check((await shown.evaluate(() => scrollY)) > y0, `${width} ${scheme}: the wheel over the page still scrolls it`);
        // Closed: the page's scrollbar back.
        await shown.keyboard.press("Escape");
        await new Promise((done) => setTimeout(done, 600));
        t.check((await shown.evaluate(() => innerWidth - document.documentElement.clientWidth)) === before.bar && !(await shown.$(".doc-database-pages[data-doc-peek]")), `${width} ${scheme}: closed, the page's scrollbar back`);
      });
    }
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // The details at the side slide in and out as the workbench's sidebar does: their transform and opacity change
  // over some frames as they open and as they close, and nothing of them stays.
  async databaseRecordMotion(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    const watch = () => page.evaluate(() => new Promise((done) => {
      const seen = [];
      const start = performance.now();
      const frame = () => {
        const panel = document.querySelector(".doc-database-pages[data-doc-peek], .doc-database-app .peek");
        if (panel) {
          const style = getComputedStyle(panel);
          seen.push({ transform: style.transform, opacity: Number(style.opacity) });
        } else seen.push(null);
        if (performance.now() - start < 520) requestAnimationFrame(frame);
        else done(seen);
      };
      requestAnimationFrame(frame);
    }));
    await page.evaluate(() => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[0].click());
    const opening = await watch();
    const moving = opening.filter((each) => each && (each.transform !== "none" || each.opacity < 1));
    const last = opening.at(-1);
    t.check(moving.length >= 3 && new Set(moving.map((each) => each.transform)).size >= 3 && last?.transform === "none" && last.opacity === 1, "opening: it slides in and fades in over some frames, then stands", JSON.stringify({ moving: moving.length, last }));
    await t.press("Escape");
    const closing = await watch();
    const going = closing.filter((each) => each && (each.transform !== "none" || each.opacity < 1));
    t.check(going.length >= 3 && closing.at(-1) === null, "closing: it slides out and fades out over some frames, then is gone", JSON.stringify({ going: going.length, last: closing.at(-1) }));
    t.check(await page.evaluate(() => !document.documentElement.classList.contains("doc-peek-side") && !document.querySelector("[data-doc-shown], [data-doc-surface]")), "nothing of it stays: no mark on the page, the pages hidden again");
    // Opened in the middle (the view's open "center"): its pages over a veil, as they were before (no slide), the body in them.
    await t.agentEdit((text) => text.replace('{ "id": "v1", "name": "全部任务", "layout": "table" }', '{ "id": "v1", "name": "全部任务", "layout": "table", "open": "center" }'));
    await t.open();
    await drawn(t);
    await page.evaluate(() => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[0].click());
    await t.sleep(400);
    const center = await page.evaluate(() => {
      const pages = document.querySelector('.doc-database-pages[data-doc-peek="center"]');
      const mask = document.querySelector(".doc-database-app .peek-mask");
      const box = pages?.getBoundingClientRect();
      return { open: Boolean(pages?.matches(":popover-open")), mask: Boolean(mask?.matches(":popover-open")), middle: box ? Math.abs(box.left + box.width / 2 - innerWidth / 2) < 2 : false, body: pages?.querySelector("[data-doc-shown] h2")?.textContent ?? null, side: document.documentElement.classList.contains("doc-peek-side") };
    });
    t.check(center.open && center.mask && center.middle && center.body === "改版要点" && !center.side, "in the middle: its pages over the veil, centred, the body in them, the page's scrollbar as it was", JSON.stringify(center));
    await shoot(t, "center");
    await t.press("Escape");
    await t.sleep(300);
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A database with bodies copied and pasted: the copy carries them (its markup with their slots empty, their blocks
  // apart, made anew), each body in the copy its own blocks, edited and saved as any; the clipboard's database pasted
  // in a body goes nowhere (a body holds no database).
  async databaseRecordBodyCopy(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await t.caret("前文");
    await t.press("Escape");
    await t.press("ArrowDown");
    const picked = await page.evaluate(() => [...document.querySelectorAll("[data-ge-selected]")].map((node) => node.className));
    await t.combo("Control", "c");
    await t.sleep(200);
    await t.caret("后文");
    await t.combo("Control", "v");
    await t.sleep(800);
    await t.settle();
    let text = await t.read();
    const databases = text.split('<div class="doc-database"').slice(1).map((each) => each.split("<p>后文")[0].split("</main>")[0]);
    t.check(databases.length === 2 && databases.every((each) => each.includes("改版要点") && each.includes("拖动改日期")) && /<h2 data-block-id="[^"]+">改版要点<\/h2>/.test(databases[1]) && /\n\s+<h2 /.test(databases[1]), "the copy carries the bodies: two databases, the copy's blocks with ids of their own, a line each", JSON.stringify({ picked, count: databases.length, copy: databases[1]?.slice(-700) }));
    // The copy's body edited.
    await page.evaluate(() => document.querySelectorAll(".doc-database")[1].querySelectorAll(".doc-database-app [data-rowid] .open-btn")[0].click());
    await t.sleep(500);
    const now = await detailsNow(t);
    t.check(now?.where === "pages" && now.body?.[0] === "h2:改版要点", "the copy's record shows its own body", JSON.stringify(now));
    await page.evaluate(() => {
      const heading = document.querySelectorAll(".doc-database")[1].querySelector('[data-doc-slot="record:login"] h2');
      heading.focus();
      const range = document.createRange();
      range.selectNodeContents(heading);
      range.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await t.type("（副本）");
    await t.settle();
    text = await t.read();
    t.check((text.match(/改版要点（副本）/g) ?? []).length === 1 && text.indexOf("改版要点（副本）") > text.lastIndexOf('<div class="doc-database"'), "the copy's body typed in: in its own database, the first's as it was");
    // The database pasted in a body: nothing goes in.
    await t.combo("Control", "v");
    await t.sleep(600);
    await t.settle();
    text = await t.read();
    t.check((text.match(/<div class="doc-database"/g) ?? []).length === 2, "a database pasted in a body is refused", String((text.match(/<div class="doc-database"/g) ?? []).length));
    t.takeErrors();
  },

  // Readers with no drawing: gallery read says each body under its record's title, the Markdown export writes them
  // after the table; an export shows a body in its record's details, read only.
  async databaseRecordBodyRead(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}\n    <p>后文</p>`));
    const read = t.gallery("read", docArg(t)); // (the folder studio's by its path: scenarios/sidebar-places.mjs)
    t.check(/正文「登录页改版」（record:login）/.test(read) && read.indexOf("改版要点") > read.indexOf("正文「登录页改版」") && /正文「日历视图」/.test(read), "gallery read: each body boxed under its record's title", read.slice(read.indexOf("正文"), read.indexOf("正文") + 300));
    const markdown = t.gallery("read", docArg(t), "--format", "markdown");
    t.check(/\*\*登录页改版\*\*\s+## 改版要点\s+登录页的正文/.test(markdown) && /\*\*日历视图\*\*\s+- 月视图/.test(markdown) && markdown.indexOf("**登录页改版**") > markdown.indexOf("| 登录页改版"), "Markdown: after the table, each body under its record's title in bold", markdown.slice(markdown.indexOf("| 任务"), markdown.indexOf("| 任务") + 700));
    const check = t.checkReport();
    t.check(!/the <div> inside the database is none of it/.test(check), "gallery check takes its pages", check.slice(0, 400));
    const file = t.exportReport();
    await page.goto(file, { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector(".doc-database-app .db-head"), { polling: 50, timeout: 15000 });
    await t.sleep(300);
    await page.evaluate(() => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[0]?.click() ?? [...document.querySelectorAll(".doc-database-app [data-rowid]")][0]?.click());
    await t.sleep(600);
    const shown = await page.evaluate(() => {
      const pages = document.querySelector(".doc-database-pages[data-doc-peek]");
      const slot = pages?.querySelector("[data-doc-shown]");
      const nav = pages?.querySelector(".peek-nav");
      return { body: slot?.textContent.replace(/\s+/g, " ").trim() ?? null, editable: Boolean(slot?.querySelector("[contenteditable=true]")), bar: nav ? `${Math.round(nav.getBoundingClientRect().top - pages.getBoundingClientRect().top)}:${getComputedStyle(nav).display}` : null, more: Boolean(nav?.querySelector('[data-tool="more"]:not([hidden])')) };
    });
    t.check(shown.body?.includes("改版要点") && !shown.editable, "the export: the body in the record's details, read only", JSON.stringify(shown));
    t.check(shown.bar === "0:flex" && !shown.more, "the export: the details' own bar at their top (no workbench to lend it to), no ··· (nothing written)", JSON.stringify(shown));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A record template (D7, 2026-12-12): 视图设置 › 记录模板 says 未设置, and pressed makes an empty one (one step) and
  // opens its details: the details' bar with 记录模板 where which one of how many would be, no ↑ ↓, ··· holding 删除模板
  // alone; a gray line over its blocks, no title and no values; the caret in its paragraph. Typed in, it is written first
  // in the pages; "/" there offers no 多维表格; the settings then say 已设置. 删除模板 takes it away (one undo back).
  async databaseTemplateEdit(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await themed(t, "light");
    await page.evaluate(() => document.querySelector(".doc-database-app .tool-settings").click());
    await t.sleep(300);
    const unset = await menuRow(t, "记录模板");
    t.check(unset?.right === "未设置" && unset.chevron, "the view's settings: 记录模板, 未设置 in gray, a chevron", JSON.stringify(unset));
    await shoot(t, "template-settings-light");
    await menuRow(t, "记录模板", true);
    await t.sleep(700);
    const shown = () => page.evaluate(() => {
      const pages = document.querySelector(".doc-database-pages[data-doc-peek]");
      const slot = pages?.querySelector(":scope > [data-doc-slot][data-doc-shown]");
      const nav = pages?.querySelector(".peek-nav");
      return {
        slot: slot?.getAttribute("data-doc-slot") ?? null,
        first: Boolean(slot) && pages.querySelector(":scope > [data-doc-slot]") === slot,
        count: nav?.querySelector(".peek-count")?.textContent ?? null,
        tools: [...(nav?.querySelectorAll("button") ?? [])].filter((node) => !node.hidden).map((node) => node.dataset.tool),
        note: pages?.querySelector(".peek-template-note")?.textContent ?? null,
        noteGray: pages?.querySelector(".peek-template-note") ? getComputedStyle(pages.querySelector(".peek-template-note")).color : null,
        title: Boolean(pages?.querySelector(".peek-title")),
        props: Boolean(pages?.querySelector(".peek-props")),
        body: slot ? [...slot.children].filter((child) => !child.hasAttribute("data-doc-dev")).map((child) => `${child.localName}:${child.textContent.replace(/\s+/g, " ").trim()}`) : null,
        caret: Boolean(slot) && document.activeElement === slot.querySelector(":scope > p"),
        editable: Boolean(slot?.querySelector(":scope > [contenteditable=true]")),
      };
    });
    let now = await shown();
    t.check(now.slot === "template" && now.first && now.count === "记录模板" && !now.tools.includes("prev") && !now.tools.includes("next") && ["close", "switch", "more"].every((tool) => now.tools.includes(tool)), "its details: the template's slot, first in the pages; 记录模板 on the bar, no ↑ ↓, 收起, 居中打开 and ···", JSON.stringify(now));
    t.check(now.note === "新建的记录会带上这里的正文。" && !now.title && !now.props && now.body?.join("|") === "p:" && now.caret && now.editable, "a gray line over an empty paragraph of the editor's, the caret in it; no title, no values", JSON.stringify(now));
    await t.type("写下这条任务的目标");
    await t.press("Enter");
    await t.type("验收标准");
    await t.settle();
    let file = await t.read();
    const pages = pagesIn(file);
    t.check(/^<div class="doc-database-pages"> <div data-doc-slot="template"> <p data-block-id="[^"]+">写下这条任务的目标<\/p> <p data-block-id="[^"]+">验收标准<\/p> <\/div> <div data-doc-slot="record:login">/.test(pages), "in the file: the template first in the pages, its two paragraphs, the bodies after it", pages.slice(0, 400));
    await themed(t, "light");
    await shoot(t, "template-edit-light");
    await themed(t, "dark");
    await shoot(t, "template-edit-dark");
    await themed(t, "light");
    // "/" there: no 多维表格.
    await t.press("Enter");
    await t.type("/多维");
    await t.sleep(300);
    const offered = await page.evaluate(() => [...(document.querySelector(".ge-pop")?.querySelectorAll("*") ?? [])].some((node) => node.childElementCount === 0 && node.textContent.trim() === "多维表格"));
    t.check(!offered, "no 多维表格 offered in the template");
    for (let index = 0; index < 4; index++) await t.press("Backspace");
    await t.settle();
    // The settings say 已设置 now; ··· holds 删除模板 alone, in red.
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .peek-nav button")].find((node) => node.dataset.tool === "close").click());
    await t.sleep(500);
    await page.evaluate(() => document.querySelector(".doc-database-app .tool-settings").click());
    await t.sleep(300);
    const set = await menuRow(t, "记录模板");
    t.check(set?.right === "已设置", "the settings then: 已设置", JSON.stringify(set));
    await menuRow(t, "记录模板", true);
    await t.sleep(700);
    now = await shown();
    t.check(now.slot === "template" && now.body?.join("|") === "p:写下这条任务的目标|p:验收标准", "pressed again: the template it has, opened", JSON.stringify(now));
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .peek-nav button")].find((node) => node.dataset.tool === "more").click());
    await t.sleep(300);
    const items = await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .popover .menu-item")].map((node) => `${node.querySelector(".menu-label")?.textContent}:${node.classList.contains("danger")}`));
    t.check(items.join("|") === "删除模板:true", "···: 删除模板 alone, red", JSON.stringify(items));
    await menuRow(t, "删除模板", true);
    await t.sleep(600);
    await t.settle();
    file = await t.read();
    now = await shown();
    t.check(slotIn(file, "template") === null && slotIn(file, "record:login") !== null && now.slot === null, "删除模板: the template gone from the file with its blocks, the bodies left; its details gone", JSON.stringify({ now, pages: pagesIn(file).slice(0, 500) }));
    await page.evaluate(() => document.querySelector(".doc-database-app .tbl-wrap").focus());
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    file = await t.read();
    t.check(/写下这条任务的目标/.test(slotIn(file, "template") ?? ""), "one undo: the template back", JSON.stringify({ state: await t.state(), pages: pagesIn(file).slice(0, 300) }));
    // Taken away again, then made again from the settings: 未设置, an empty one, written as it is typed in.
    await t.combo("Control", "y");
    await t.sleep(400);
    await t.settle();
    await page.evaluate(() => document.querySelector(".doc-database-app .tool-settings").click());
    await t.sleep(300);
    const again = await menuRow(t, "记录模板", true);
    await t.sleep(700);
    now = await shown();
    t.check(again?.right === "未设置" && now.slot === "template" && now.first && now.body?.join("|") === "p:" && now.caret, "taken away and made again: 未设置, an empty template opened, the caret in it", JSON.stringify({ again, now }));
    await t.type("新的模板");
    await t.settle();
    file = await t.read();
    t.check(/^<p data-block-id="[^"]+">新的模板<\/p>$/.test(slotIn(file, "template") ?? "") && pagesIn(file).indexOf('data-doc-slot="template"') < pagesIn(file).indexOf('data-doc-slot="record:login"') && (pagesIn(file).match(/data-doc-slot="template"/g) ?? []).length === 1, "in the file: one template, first, what was typed", pagesIn(file).slice(0, 300));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // Records made by 新建 with a template (D7): the table's + between rows and a board's column foot each make a record
  // whose body is a copy of the template (its blocks with ids of their own, none the template's; the row's data-record),
  // the row and the body one step: one undo takes both away, the file byte for byte as it was (ids and all), redo brings
  // both back. Its template holds a divider, a callout, a nested list and a table besides a heading and a paragraph: an
  // undo once took the row away and left those in the file, in a slot of no row (and a nested list or a table, a
  // conflict card). A record deleted from its ··· goes with its body whole, a callout in it too (one was left in the
  // file, emptied, in its slot, on main before 2026-12-12), one undo for both.
  async databaseTemplateNew(t) {
    const { page } = t;
    await t.agentEdit((text) => addBlockIds(pageOf("任务", `<p>前文</p>\n    ${RICH_TEMPLATE}\n    <p>后文</p>`)(text)).text);
    await t.open();
    await drawn(t);
    // The first save gives the document the kit's files: the file after it is the one to compare with.
    await t.caret("前文");
    await t.type("1");
    await t.settle();
    const original = await t.read();
    const kept = recordsIn(original);
    const template = [...(wholeSlot(original, "template") ?? "").matchAll(/data-block-id="([^"]+)"/g)].map((found) => found[1]);
    const KINDS = /^<h2 data-block-id="[^"]+">目标<\/h2> <p data-block-id="[^"]+">写下要做到什么。<\/p> <hr data-block-id="[^"]+"> <div class="doc-callout" data-block-id="[^"]+"> <p data-block-id="[^"]+">提示的话<\/p> <\/div> <ul data-block-id="[^"]+"> <li data-block-id="[^"]+">外层 <ul data-block-id="[^"]+"> <li data-block-id="[^"]+">内层<\/li> <\/ul> <\/li> <\/ul> <div class="doc-table-wrap" data-block-id="[^"]+">/;
    // The table's + after the first row.
    const edge = await page.evaluate(() => {
      const row = document.querySelector('.doc-database-app [data-cell="0-0"]').getBoundingClientRect();
      return { x: row.left - 16, y: row.bottom - 3, bottom: row.bottom };
    });
    await page.mouse.move(edge.x, edge.y);
    await t.sleep(200);
    const plus = await page.evaluate((bottom) => {
      const nodes = [...document.querySelectorAll(".doc-database-app .edge-plus")].map((node) => node.getBoundingClientRect());
      const after = nodes.find((rect) => Math.abs(rect.top + rect.height / 2 - bottom) < 3);
      return after ? { x: after.left + after.width / 2, y: after.top + after.height / 2 } : null;
    }, edge.bottom);
    t.check(Boolean(plus), "the table's + after the first row", JSON.stringify(plus));
    if (!plus) return;
    await page.mouse.move(plus.x, plus.y);
    await t.sleep(150);
    await page.mouse.down();
    await page.mouse.up();
    await t.sleep(400);
    await t.press("Escape");
    await t.settle();
    let file = await t.read();
    const made = recordsIn(file).filter((id) => !kept.includes(id));
    const body = made.length === 1 ? wholeSlot(file, `record:${made[0]}`) : null;
    const ids = [...(body ?? "").matchAll(/data-block-id="([^"]+)"/g)].map((found) => found[1]);
    t.check(made.length === 1 && KINDS.test(body ?? "") && recordsIn(file).indexOf(made[0]) === 1, "the table's 新建: a record after the first, its row's data-record, its body a copy of the template, cards and lists too", JSON.stringify({ made, body }));
    t.check(ids.length >= 10 && ids.every((id) => !template.includes(id)) && new Set(blockIds(file)).size === blockIds(file).length, "its blocks new, none of the template's ids, no id twice in the file", JSON.stringify({ template, ids }));
    await page.evaluate(() => document.querySelector(".doc-database-app .tbl-wrap").focus());
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    file = await t.read();
    t.check(file === original && await t.state() === "saved", "one undo: the row and its body gone, the file byte for byte as it was", differ(original, file));
    await t.combo("Control", "y");
    await t.sleep(400);
    await t.settle();
    file = await t.read();
    t.check(made.length === 1 && recordsIn(file).includes(made[0]) && KINDS.test(wholeSlot(file, `record:${made[0]}`) ?? ""), "redo: both back", recordsIn(file).join(","));
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    t.check(await t.read() === original, "undone again: the file as it was", differ(original, await t.read()));
    // A board's column foot: a record of that column, opened, its details around the copy.
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .tab")][1].click());
    await t.sleep(300);
    await page.evaluate(() => document.querySelector('.doc-database-app .board-col .board-add').click());
    await t.sleep(700);
    const now = await detailsNow(t);
    t.check(now?.where === "pages" && !now.provisional && now.body?.slice(0, 2).join("|") === "h2:目标|p:写下要做到什么。" && now.body.map((each) => each.split(":")[0]).join(",") === "h2,p,hr,div,ul,div" && /^record:/.test(now.slot ?? ""), "the board's 新建: the record opened, its body the template's copy", JSON.stringify(now));
    await t.settle();
    file = await t.read();
    const id = /^record:(.+)$/.exec(now?.slot ?? "")?.[1];
    const boardBody = wholeSlot(file, `record:${id}`) ?? "";
    t.check(Boolean(id) && recordsIn(file).includes(id) && KINDS.test(boardBody) && [...boardBody.matchAll(/data-block-id="([^"]+)"/g)].every((found) => !template.includes(found[1])), "in the file: its row and body", JSON.stringify({ id, body: boardBody }));
    await themed(t, "light");
    await shoot(t, "template-new-light");
    await themed(t, "dark");
    await shoot(t, "template-new-dark");
    await themed(t, "light");
    // Deleted from its ···: the row and the body it was made with go from the file, one undo gives both back.
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .peek-nav button")].find((node) => node.dataset.tool === "more").click());
    await t.sleep(300);
    await menuRow(t, "删除", true);
    await t.sleep(500);
    await t.settle();
    file = await t.read();
    t.check(!recordsIn(file).includes(id) && !file.includes(`data-doc-slot="record:${id}"`), "deleted: its row and its body gone from the file", JSON.stringify({ records: recordsIn(file), pages: pagesIn(file).slice(0, 300) }));
    await t.caret("前文");
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    file = await t.read();
    t.check(recordsIn(file).includes(id) && KINDS.test(wholeSlot(file, `record:${id}`) ?? ""), "its undo: both back", JSON.stringify({ records: recordsIn(file) }));
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    t.check(await t.read() === original, "and the 新建's undo: one step, the file byte for byte as it was", differ(original, await t.read()));
    // The Agent's record whose body holds a callout, deleted from its ···: no slot of it left, nothing of its body.
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .tab")][0].click());
    await t.sleep(300);
    await openRecord(t, 0);
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .peek-nav button")].find((node) => node.dataset.tool === "more").click());
    await t.sleep(300);
    await menuRow(t, "删除", true);
    await t.sleep(500);
    await t.settle();
    file = await t.read();
    t.check(!recordsIn(file).includes("login") && !file.includes('data-doc-slot="record:login"') && !file.includes("登录的提示") && !file.includes("先做手机号登录"), "a record whose body holds a callout deleted: its row and its whole body gone, no slot left", pagesIn(file).slice(0, 400));
    await t.caret("前文");
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    // Its undo: the row and the body back whole (the body's slot then last in the pages, as one made again is: main does so too).
    file = await t.read();
    t.check(recordsIn(file).join(",") === recordsIn(original).join(",") && wholeSlot(file, "record:login") === wholeSlot(original, "record:login") && (file.match(/data-doc-slot="record:login"/g) ?? []).length === 1 && await t.state() === "saved",
      "its undo: the row and the body back, as they were", JSON.stringify({ records: recordsIn(file), body: wholeSlot(file, "record:login") }));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // 使用记录模板 (D7): over a blank body (a record with none, no notes) where there is a template, gray words and no fill
  // at rest, gray under the pointer; pressed, the body a copy of the template, the record's data-record, one undo; none
  // over a body with words, and it goes as a word is typed in a blank one.
  async databaseTemplateApply(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_TEMPLATE.replace("<td>只做四则运算</td>", "<td></td>")}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    const original = mainOf(await t.read());
    const button = () => page.evaluate(() => {
      const node = document.querySelector(".doc-database-pages[data-doc-peek] .peek-use-template");
      if (!node) return null;
      const style = getComputedStyle(node);
      return { shown: !node.hidden && node.getClientRects().length > 0, words: node.textContent, fill: style.backgroundColor, color: style.color, border: style.borderStyle, hovered: node.matches(":hover") };
    });
    await openRecord(t, 0);
    t.check(!(await button())?.shown, "none over a body with words", JSON.stringify(await button()));
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-app .peek-nav button")].find((node) => node.dataset.tool === "next").click());
    await t.sleep(500);
    let now = await detailsNow(t);
    const resting = await button();
    t.check(now?.provisional && now.body?.join("|") === "p:" && resting?.shown && resting.words === "使用记录模板" && /rgba\(0, 0, 0, 0\)|transparent/.test(resting.fill) && resting.border === "none", "a record with no body: 使用记录模板 over its empty paragraph, no fill at rest, no line", JSON.stringify({ now, resting }));
    const spot = await page.evaluate(() => { const box = document.querySelector(".doc-database-pages[data-doc-peek] .peek-use-template").getBoundingClientRect(); return { x: box.left + 30, y: box.top + box.height / 2 }; });
    await page.mouse.move(spot.x, spot.y);
    await t.sleep(250);
    const hovered = await button();
    t.check(hovered?.hovered && !/rgba\(0, 0, 0, 0\)|transparent/.test(hovered.fill), "gray under the pointer", JSON.stringify(hovered));
    await shoot(t, "template-apply-button");
    await page.mouse.click(spot.x, spot.y);
    await t.sleep(400);
    await t.settle();
    now = await detailsNow(t);
    let file = await t.read();
    const id = /^record:(.+)$/.exec(now?.slot ?? "")?.[1];
    t.check(!now?.provisional && now?.body?.join("|") === "h2:目标|p:写下要做到什么。" && !(await button())?.shown, "pressed: the body a copy of the template, the button gone", JSON.stringify(now));
    t.check(Boolean(id) && rowOf(file, "公式引擎").includes(`data-record="${id}"`) && /目标/.test(slotIn(file, `record:${id}`) ?? ""), "in the file: the row's id and the body", rowOf(file, "公式引擎"));
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    now = await detailsNow(t);
    t.check(mainOf(await t.read()) === original && now?.provisional && now.body?.join("|") === "p:" && (await button())?.shown, "one undo: the file as it was, the empty paragraph and the button back", JSON.stringify(now));
    // A word typed in the blank body: the button goes.
    await page.click(".doc-database-pages[data-doc-peek] > [data-doc-shown] > p");
    await t.sleep(150);
    await t.type("x");
    await t.sleep(300);
    t.check(!(await button())?.shown, "a word typed: the button gone", JSON.stringify(await button()));
    await t.combo("Control", "z");
    await t.sleep(400);
    await t.settle();
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A template holding a to-do list as the skill tells an Agent to write one (<ul><li><input type="checkbox"> …), in a
  // database with a checkbox column (its JSON says "checkbox"): the list is the kit's to-do list on the page and 新建
  // copies it (its JSON was read as a script of the document's reading checkboxes, the list kept as written, read-only,
  // and every 新建 said the template was not saved yet, on the code before 2026-12-12). In a document whose own style
  // styles GFM's classes the list is kept as written: 新建 adds the row alone and says which block the page cannot copy
  // and why (not that it is unsaved), and gallery check says it of the template.
  async databaseTemplateUncopied(t) {
    const TODO = '<ul><li><input type="checkbox"> 问过项目经历</li><li><input type="checkbox" checked> 问过期望薪资</li></ul>';
    const doc = WITH_TEMPLATE.replace('<p data-block-id="tplgoal2">写下要做到什么。</p>', `<p data-block-id="tplgoal2">写下要做到什么。</p>\n          ${TODO}`);
    const snack = () => t.page.evaluate(() => document.querySelector(".doc-database-app .snack, .snack[role=status]")?.textContent ?? "");
    const boardNew = async () => {
      await t.page.evaluate(() => [...document.querySelectorAll(".doc-database-app .tab")][1].click());
      await t.sleep(300);
      await t.page.evaluate(() => document.querySelector(".doc-database-app .board-col .board-add").click());
      await t.sleep(700);
    };
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${doc}\n    <p>后文</p>`));
    t.check(!/its record template holds/.test(t.checkReport()), "gallery check: nothing to say of the template", "");
    await t.open();
    await drawn(t);
    await boardNew();
    let now = await detailsNow(t);
    t.check(now?.body?.map((each) => each.split(":")[0]).join(",") === "h2,p,ul" && /问过项目经历/.test(now.body[2]) && !(await snack()), "the Agent's checkbox list: copied into the new record", JSON.stringify({ now, said: await snack() }));
    await t.settle();
    const file = await t.read();
    const id = /^record:(.+)$/.exec(now?.slot ?? "")?.[1];
    t.check(/<ul class="doc-todo"[^>]*> <li[^>]*>问过项目经历<\/li> <li data-checked[^>]*>问过期望薪资<\/li> <\/ul>/.test(wholeSlot(file, `record:${id}`) ?? ""), "in the file: a to-do list, its second item checked", wholeSlot(file, `record:${id}`));
    // Kept as written by the document's own style: refused, said as the document's own block.
    await t.agentEdit((text) => pageOf("任务", `<p>前文</p>\n    ${doc}\n    <p>后文</p>`)(text).replace("</head>", "<style>.task-list-item { list-style: none }</style>\n</head>"));
    const check = t.checkReport();
    t.check(/its record template holds checkboxes \(<input type="checkbox">\)[^\n]*ul\.doc-todo/.test(check), "gallery check: the template's checkboxes, and how to write a to-do list", check.split("\n").filter((line) => /template/.test(line)).join("\n"));
    await t.open();
    await drawn(t);
    const rows = (text) => (text.match(/<tr[ >]/g) ?? []).length;
    const before = rows(await t.read());
    await boardNew();
    const said = await snack();
    now = await detailsNow(t);
    t.check(said === "模板里有列表项：文档自己的块不能在页面上复制，这条新记录没有带上模板。" && now?.body?.join("|") === "p:", "kept as written: the row alone, and why said", JSON.stringify({ said, now }));
    await t.press("Escape");
    await t.settle();
    t.check(rows(await t.read()) === before + 1 && !/问过项目经历[\s\S]*问过项目经历/.test(await t.read()), "the row made, nothing of the template copied", "");
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // Readers with no editor (D7): gallery read says the template after the bodies, Markdown leaves it out, gallery check
  // says it among the database's line and no problem of it; an export shows it nowhere and offers no 记录模板.
  async databaseTemplateExport(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_TEMPLATE}\n    <p>后文</p>`));
    const read = t.gallery("read", docArg(t));
    t.check(/记录模板（template/.test(read) && read.indexOf("记录模板（template") > read.indexOf("正文「日历视图」") && read.indexOf("写下要做到什么") > read.indexOf("记录模板（template"), "gallery read: the template after the bodies", read.slice(read.indexOf("正文"), read.indexOf("正文") + 500));
    const markdown = t.gallery("read", docArg(t), "--format", "markdown");
    t.check(!markdown.includes("写下要做到什么") && /\*\*登录页改版\*\*/.test(markdown), "Markdown: the bodies, not the template", markdown.slice(markdown.indexOf("| 任务"), markdown.indexOf("| 任务") + 600));
    const check = t.checkReport();
    t.check(/a record template \(2 blocks\)/.test(check) && !/template.*(no record's|is not read|not shown)/.test(check), "gallery check: the template on its line, no problem of it", check.slice(0, 600));
    const file = t.exportReport();
    await page.goto(file, { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector(".doc-database-app .db-head"), { polling: 50, timeout: 15000 });
    await t.sleep(300);
    const page0 = await page.evaluate(() => ({ text: document.body.innerText.includes("写下要做到什么") }));
    await page.evaluate(() => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[0]?.click());
    await t.sleep(600);
    const opened = await page.evaluate(() => ({ text: document.body.innerText.includes("写下要做到什么"), body: document.querySelector(".doc-database-pages [data-doc-shown]")?.getAttribute("data-doc-slot") ?? null }));
    await page.keyboard.press("Escape");
    await t.sleep(500);
    await page.evaluate(() => document.querySelector(".doc-database-app .tool-settings")?.click());
    await t.sleep(300);
    const offered = await menuRow(t, "记录模板");
    t.check(!page0.text && !opened.text && opened.body === "record:login" && offered === null, "the export: the template shown nowhere (on the page, in a record's details), no 记录模板 in the settings", JSON.stringify({ page0, opened, offered }));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // A record's details as the user chose them (2026-11-29: 方案 A at the side, 方案 C in the middle), on a page alone:
  // at the side the first six columns, the others under 另外 N 个属性, which opens and folds them again and is kept
  // for the next reading; nothing of the page moves as they open; 居中打开 on their bar makes the view open them in the
  // middle (its 打开记录, in the file), a card 780px wide whose columns stand two to a row, its own bar's 在侧边打开
  // back to the side; ↓ and the bar's close as before.
  // The options to pick from are as wide wherever a value is edited (240px: a table's cell, a record's details), and
  // no card of a database is wider than every menu's 250px but those that say so (a formula's editor, a date's filter):
  // the user's 2026-11-30, a record's details had the list as wide as its row.
  async databasePickerWidth(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}`));
    await t.open();
    await drawn(t);
    const cards = () => page.evaluate(() => [...document.querySelectorAll(".popover")].filter((node) => node.isConnected && node.getBoundingClientRect().width > 0).map((node) => ({ picker: node.classList.contains("picker"), wide: node.classList.contains("wide"), width: Math.round(node.getBoundingClientRect().width * 100) / 100 })));
    await openRecord(t, 0);
    await page.evaluate(() => [...document.querySelectorAll(".doc-database-pages[data-doc-peek] .peek-prop")].find((row) => row.querySelector(".peek-name")?.textContent === "状态").querySelector(".peek-value").click());
    await page.waitForSelector(".popover.picker", { timeout: 5000 });
    await t.sleep(200);
    const side = await cards();
    t.check(side.some((card) => card.picker && card.width === 240), "the record's details: its options 240px wide, not as wide as its row", JSON.stringify(side));
    t.check(side.every((card) => card.wide || card.width <= 250), "and no card wider than 250px", JSON.stringify(side));
    await page.keyboard.press("Escape");
    await t.sleep(150);
    await page.keyboard.press("Escape");
    await t.sleep(450);
    // A table's cell: its options 240px all the same.
    const cell = await page.evaluate(() => {
      const td = document.querySelector('.doc-database-app [data-cell="0-1"]'); // the first row's 状态
      const rect = td?.getBoundingClientRect();
      return rect ? { x: rect.left + rect.width - 12, y: rect.top + rect.height / 2, width: rect.width } : null;
    });
    t.check(Boolean(cell), "the table's 状态 cell found", JSON.stringify(cell));
    if (!cell) return;
    await page.mouse.click(cell.x, cell.y);
    await t.sleep(150);
    await page.keyboard.press("Enter");
    await page.waitForSelector(".popover.picker", { timeout: 5000 });
    await t.sleep(200);
    const table = await cards();
    t.check(table.some((card) => card.picker && card.width === 240) && table.every((card) => card.wide || card.width <= 250), "a table's cell: its options 240px wide too", JSON.stringify({ table, cell: cell.width }));
  },

  async databaseRecordLook(t) {
    const { page } = t;
    // A 1180px window: the details at the side by default half of it, 590px, under TWO (620), one column and folded.
    await page.setViewport({ width: 1180, height: 900 });
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}\n    ${Array.from({ length: 30 }, (_, at) => `<p>后文 ${at + 1}</p>`).join("\n    ")}`));
    await t.open();
    await drawn(t);
    const where = () => page.evaluate(() => {
      const box = (node) => { const rect = node.getBoundingClientRect(); return [rect.left, rect.top, rect.width].map((each) => Math.round(each * 100) / 100).join(","); };
      return { head: box(document.querySelector(".doc-database-app .db-head")), first: box(document.querySelector("main p")), scroll: scrollY };
    });
    const before = await where();
    await openRecord(t, 0);
    t.check(JSON.stringify(await where()) === JSON.stringify(before), "opened at the side: nothing of the page moves", JSON.stringify({ before, after: await where() }));
    const shown = () => page.evaluate(() => {
      const panel = document.querySelector(".doc-database-pages[data-doc-peek]");
      const props = [...panel.querySelectorAll(".peek-props > .peek-prop")];
      const fold = panel.querySelector(".peek-more");
      return { mode: panel.getAttribute("data-doc-peek"), names: props.map((node) => node.querySelector(".peek-name").textContent), fold: fold?.textContent ?? null, add: Boolean(panel.querySelector(".peek-add:not([hidden])")), columns: new Set(props.map((node) => Math.round(node.getBoundingClientRect().left))).size, width: panel.getBoundingClientRect().width, middle: Math.abs(panel.getBoundingClientRect().left + panel.getBoundingClientRect().width / 2 - innerWidth / 2) };
    });
    let now = await shown();
    t.check(now.mode === "side" && now.names.join(" ") === "状态 负责人 标签 截止日期 估时 进度" && now.fold === "另外 2 个属性" && !now.add && now.columns === 1, "at the side: the first six columns, 另外 2 个属性, no 添加属性 while folded", JSON.stringify(now));
    await page.evaluate(() => document.querySelector(".doc-database-pages[data-doc-peek] .peek-more").click());
    await t.sleep(250);
    now = await shown();
    t.check(now.names.join(" ") === "状态 负责人 标签 截止日期 估时 进度 已验收 剩余工时" && now.fold === "收起 2 个属性" && now.add, "pressed: every column, 收起 2 个属性, 添加属性 after them", JSON.stringify(now));
    // Kept for the next reading of the page (the reader's own, nothing in the file).
    await page.reload({ waitUntil: "load" });
    await t.ready();
    await drawn(t);
    await openRecord(t, 0);
    now = await shown();
    t.check(now.fold === "收起 2 个属性" && now.names.length === 8, "kept: opened again after a reload, they still show", JSON.stringify(now));
    t.check(!(await t.read()).includes("peekMore"), "nothing of it in the file");
    await page.evaluate(() => document.querySelector(".doc-database-pages[data-doc-peek] .peek-more").click());
    await t.sleep(250);
    now = await shown();
    t.check(now.fold === "另外 2 个属性" && now.names.length === 6, "pressed again: folded", JSON.stringify(now));
    // ↓ and back with the bar's buttons, as before.
    const bar = (name) => page.evaluate((name) => document.querySelector(`.doc-database-pages[data-doc-peek] .peek-nav [data-tool="${name}"]`).click(), name);
    await bar("next");
    await t.sleep(300);
    const count = () => page.evaluate(() => `${document.querySelector(".doc-database-pages[data-doc-peek] .peek-count, .doc-database-app .peek .peek-count")?.textContent} ${document.querySelector(".peek-title")?.value}`);
    t.check((await count()) === "2 / 3 公式引擎", "the bar's ↓: the record after", await count());
    await bar("prev");
    await t.sleep(300);
    // 居中打开: the view opens records in the middle (written into the file, one step), a card 780px wide, two columns of values.
    await bar("switch");
    await t.sleep(500);
    now = await shown();
    const text = await t.read();
    t.check(now.mode === "center" && Math.abs(now.width - 780) < 1 && now.middle < 1 && now.columns === 2 && now.names.length === 8 && !now.fold && now.add, "居中打开: in the middle, 780px wide, the values two to a row, every one shown", JSON.stringify(now));
    await t.settle();
    t.check(/"id": "v1", "name": "全部任务", "layout": "table", "open": "center"/.test(await t.read()) || /"open":\s*"center"/.test(await t.read()), "the view's 打开记录 written: center", text.slice(text.indexOf('"views"'), text.indexOf('"views"') + 200));
    const centerBar = await page.evaluate(() => {
      const panel = document.querySelector('.doc-database-pages[data-doc-peek="center"]');
      const nav = panel.querySelector(".peek-nav");
      return { tools: [...nav.children].filter((node) => !node.hidden).map((node) => node.matches("button") ? node.getAttribute("aria-label") : node.classList.contains("peek-split") ? "|" : node.classList.contains("peek-gap") ? "_" : node.textContent.trim()).join(" "), height: nav.getBoundingClientRect().height, veil: Boolean(document.querySelector(".doc-database-app .peek-mask")?.matches(":popover-open")) };
    });
    t.check(centerBar.tools === "在侧边打开 | 上一条（↑） 下一条（↓） 1 / 3 _ 更多 关闭（Esc）" && Math.abs(centerBar.height - 50) < 1 && centerBar.veil, "in the middle: its bar 50px high, 在侧边打开 … ··· and 关闭 at its right, over the veil", JSON.stringify(centerBar));
    // Narrow: one column of values.
    await page.setViewport({ width: 700, height: 900 });
    await t.sleep(300);
    now = await shown();
    t.check(now.columns === 1, "a narrow window: one column of values", JSON.stringify(now));
    await page.setViewport({ width: 1180, height: 900 });
    await t.sleep(300);
    // 在侧边打开: back at the side, the view's own default again (nothing written for it).
    await bar("switch");
    await t.sleep(500);
    now = await shown();
    await t.settle();
    t.check(now.mode === "side" && !/"open":\s*"center"/.test(await t.read()), "在侧边打开: at the side again, the view's open its default", JSON.stringify(now));
    await bar("close");
    await t.sleep(500);
    t.check(!(await page.$(".doc-database-pages[data-doc-peek]")), "收起: put away");
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // The details at the side in the workbench (the user's 2026-11-29: their bar exactly over the top bar, as high): the
  // page lends their bar to the workbench, which draws it in its top bar at their width over its right end, the same
  // band to the pixel, the details from the frame's top under it (their own bar left out); nothing of the page moves
  // as they open; the band's tools are the bar's (↓, ···, 居中打开 and back, 收起), the keys after a press on them the
  // details'; the band slides in and out with them, and goes with them in the middle; the body edited and saved there.
  async databaseRecordBand(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}\n    ${Array.from({ length: 30 }, (_, at) => `<p>后文 ${at + 1}</p>`).join("\n    ")}`));
    // the folder studio's sample opened by its link (nothing opens by itself there).
    await page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    await page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
    // A workspace that opens its home page first: the document by its row.
    if (await page.waitForFunction(() => location.hash.length > 1, { timeout: 5000 }).then(() => page.evaluate(() => location.hash.startsWith("#@")), () => false)) {
      await page.evaluate(() => document.querySelector('.row[data-scope="tree"]').click());
    }
    await page.waitForFunction(() => document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.querySelector(".doc-database-app .db-head") && document.querySelector("iframe.report-frame:not([data-pending])").contentDocument.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 20000 });
    await t.sleep(600);
    const frame = () => page.frames().find((one) => one !== page.mainFrame() && !one.isDetached() && one.url().includes(new URL(t.url("sample")).pathname));
    const where = () => page.evaluate(() => {
      const doc = document.querySelector("iframe.report-frame:not([data-pending])").contentDocument;
      const box = (node) => { const rect = node.getBoundingClientRect(); return [rect.left, rect.top, rect.width].map((each) => Math.round(each * 100) / 100).join(","); };
      return { head: box(doc.querySelector(".doc-database-app .db-head")), first: box(doc.querySelector("main p")), scroll: doc.defaultView.scrollY };
    });
    const before = await where();
    await frame().evaluate(() => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[0].click());
    await t.sleep(600);
    const band = () => page.evaluate(() => {
      const node = document.querySelector(".record-band");
      const view = document.querySelector("iframe.report-frame:not([data-pending])");
      const doc = view.contentDocument;
      const panel = doc.querySelector(".doc-database-pages[data-doc-peek]");
      if (!node || !panel) return { band: Boolean(node), panel: Boolean(panel) };
      const b = node.getBoundingClientRect();
      const bar = document.querySelector(".topbar").getBoundingClientRect();
      const f = view.getBoundingClientRect();
      const p = panel.getBoundingClientRect();
      const nav = panel.querySelector(".peek-nav");
      return {
        top: b.top - bar.top, height: b.height - bar.height, meets: b.bottom - f.top, left: b.left - (p.left + f.left), width: b.width - p.width, panelTop: p.top,
        fill: getComputedStyle(node).backgroundColor === getComputedStyle(panel).backgroundColor,
        own: getComputedStyle(nav).display,
        tools: [...node.children].filter((each) => !each.matches(".record-band-edge")).map((each) => each.matches("button") ? each.getAttribute("aria-label") : each.className === "record-band-split" ? "|" : each.className === "record-band-gap" ? "_" : each.textContent).join(" "),
        title: panel.querySelector(".peek-title").value,
      };
    });
    let now = await band();
    t.check(Math.abs(now.top) < 1 && Math.abs(now.height) < 1 && Math.abs(now.meets) < 1, "the band: on the top bar, as high, meeting the frame's top", JSON.stringify(now));
    t.check(Math.abs(now.left) < 1 && Math.abs(now.width) < 1 && Math.abs(now.panelTop) < 1 && now.fill && now.own === "none", "the band: the details' width over the window's right end, their fill; the details from the frame's top, their own bar left out", JSON.stringify(now));
    t.check(now.tools === "收起（Esc） 居中打开 | 上一条（↑） 下一条（↓） 1 / 3 _ 更多", "the band's tools: the bar's", now.tools);
    t.check(JSON.stringify(await where()) === JSON.stringify(before), "opened: nothing of the page moves", JSON.stringify({ before, after: await where() }));
    // The band's ↓, then the key: the record after each time (the press took no focus).
    await page.evaluate(() => document.querySelector('.record-band [data-tool="next"]').click());
    await t.sleep(400);
    now = await band();
    t.check(now.title === "公式引擎" && now.tools.includes("2 / 3"), "the band's ↓: the record after, the band says 2 / 3", JSON.stringify(now));
    await page.keyboard.press("ArrowDown");
    await t.sleep(400);
    now = await band();
    t.check(now.title === "日历视图" && now.tools.includes("3 / 3"), "↓ after it: the record after again", JSON.stringify(now));
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await t.sleep(400);
    // ···: the record's menu in the page, under the band's button; pressed again, closed.
    await page.evaluate(() => document.querySelector('.record-band [data-tool="more"]').click());
    await t.sleep(300);
    const menu = await page.evaluate(() => {
      const view = document.querySelector("iframe.report-frame:not([data-pending])");
      const card = view.contentDocument.querySelector(".doc-database-app .popover");
      const button = document.querySelector('.record-band [data-tool="more"]').getBoundingClientRect();
      const f = view.getBoundingClientRect();
      return card ? { words: card.textContent, right: Math.round(card.getBoundingClientRect().right + f.left - button.right) } : null;
    });
    await page.evaluate(() => document.querySelector('.record-band [data-tool="more"]').click());
    await t.sleep(300);
    t.check(menu?.words === "复制链接创建副本删除" && Math.abs(menu.right) < 40 && !(await frame().$(".doc-database-app .popover")), "the band's ···: the record's menu under it, closed by a second press", JSON.stringify(menu));
    // The body edited in the details and saved, as any block's.
    await frame().evaluate(() => {
      const host = [...document.querySelectorAll(".doc-database-pages[data-doc-peek] [data-doc-shown] [data-ge-block], .doc-database-pages[data-doc-peek] [data-doc-shown] [data-ge-new]")].find((node) => node.textContent.includes("先做手机号登录"));
      host.focus();
      const range = document.createRange();
      const text = [...host.childNodes].find((node) => node.nodeType === 3 && node.data.includes("先做"));
      range.setStart(text, text.data.indexOf("先做") + 2);
      range.collapse(true);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await page.keyboard.type("和邮箱");
    await t.sleep(1500);
    await frame().waitForFunction(() => document.documentElement.getAttribute("data-ge-save") === "saved", { timeout: 15000 }).catch(() => {});
    t.check((await t.read()).includes("先做和邮箱手机号登录"), "the body typed in and saved as any block");
    await page.keyboard.press("Escape");
    await frame().evaluate(() => document.activeElement?.blur());
    await t.sleep(200);
    // 居中打开 on the band: the band goes, the details in the middle (their own bar); 在侧边打开 there: the band back.
    await page.evaluate(() => document.querySelector('.record-band [data-tool="switch"]').click());
    await t.sleep(600);
    const center = await page.evaluate(() => ({ band: Boolean(document.querySelector(".record-band")), mode: document.querySelector("iframe.report-frame:not([data-pending])").contentDocument.querySelector(".doc-database-pages[data-doc-peek]")?.getAttribute("data-doc-peek") }));
    t.check(!center.band && center.mode === "center", "居中打开 on the band: in the middle, no band", JSON.stringify(center));
    await frame().evaluate(() => document.querySelector('.doc-database-pages[data-doc-peek] [data-tool="switch"]').click());
    await t.sleep(600);
    now = await band();
    t.check(Math.abs(now.left) < 1 && now.own === "none", "在侧边打开: at the side, the band back", JSON.stringify(now));
    // 收起 on the band: the band and the details slide away together, frame by frame.
    const watched = page.evaluate(() => new Promise((done) => {
      const seen = [];
      const start = performance.now();
      const tick = () => {
        const view = document.querySelector("iframe.report-frame:not([data-pending])");
        const panel = view.contentDocument.querySelector(".doc-database-pages[data-doc-peek]");
        const node = document.querySelector(".record-band");
        seen.push(panel && node ? Math.abs(panel.getBoundingClientRect().left + view.getBoundingClientRect().left - node.getBoundingClientRect().left) : panel || node ? -1 : null);
        if (performance.now() - start < 520) requestAnimationFrame(tick);
        else done(seen);
      };
      requestAnimationFrame(tick);
    }));
    await page.evaluate(() => document.querySelector('.record-band [data-tool="close"]').click());
    const seen = await watched;
    const moving = seen.filter((each) => typeof each === "number" && each >= 0);
    t.check(moving.length >= 3 && Math.max(...moving) < 1.5 && !seen.includes(-1) && seen.at(-1) === null, "收起: the band and the details slide away together (within a pixel each frame), then both gone", JSON.stringify(seen));
    // Esc in the page puts them away too, the band with them.
    await frame().evaluate(() => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[1].click());
    await t.sleep(600);
    t.check(await page.evaluate(() => Boolean(document.querySelector(".record-band"))), "opened again: the band");
    await page.keyboard.press("Escape");
    await t.sleep(600);
    t.check(await page.evaluate(() => !document.querySelector(".record-band")), "Esc: the band gone with the details");
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
  // The edge of the details at the side, which drags their width (the user's 2026-11-29: blue, and none over the top bar;
  // it is to be the sidebar's gray line, the same, and reach the window's top): 4px across their left edge from the
  // window's top to its bottom, a 2px line inside them shown as the pointer comes onto it, the sidebar's line's gray,
  // width, timing and cursor. In the workbench its part over the top bar is the workbench's, meeting the page's part:
  // the pointer on either lights both, either dragged changes the width, and pressed alone it puts the details away.
  async databaseRecordEdge(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}\n    ${Array.from({ length: 30 }, (_, at) => `<p>后文 ${at + 1}</p>`).join("\n    ")}`));
    // The page alone: from the window's top (over the details' own bar) to its bottom.
    await t.open();
    await drawn(t);
    await openRecord(t, 0);
    const alone = await page.evaluate(() => {
      const panel = document.querySelector(".doc-database-pages[data-doc-peek]").getBoundingClientRect();
      const edge = document.querySelector(".peek-edge");
      const box = edge.getBoundingClientRect();
      return { left: box.left - panel.left, width: box.width, top: box.top, bottom: box.bottom - innerHeight, line: getComputedStyle(edge, "::after").width, shown: getComputedStyle(edge, "::after").opacity };
    });
    t.check(Math.abs(alone.left + 2) < 0.5 && Math.abs(alone.width - 4) < 0.5 && Math.abs(alone.top) < 0.5 && Math.abs(alone.bottom) < 0.5 && alone.line === "2px" && alone.shown === "0", "the page alone: the edge 4px across the details' left edge, the window's height, its 2px line out of sight at rest", JSON.stringify(alone));
    // The workbench.
    // the folder studio's sample opened by its link (nothing opens by itself there).
    await page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    await page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
    if (await page.waitForFunction(() => location.hash.length > 1, { timeout: 5000 }).then(() => page.evaluate(() => location.hash.startsWith("#@")), () => false)) {
      await page.evaluate(() => document.querySelector('.row[data-scope="tree"]').click());
    }
    await page.waitForFunction(() => document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.querySelector(".doc-database-app .db-head") && document.querySelector("iframe.report-frame:not([data-pending])").contentDocument.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 20000 });
    await t.sleep(600);
    const frame = () => page.frames().find((one) => one !== page.mainFrame() && !one.isDetached() && one.url().includes(new URL(t.url("sample")).pathname));
    await frame().evaluate(() => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[0].click());
    await t.sleep(700);
    // Where the two parts stand (window coordinates), whether each is lit, the details' width.
    const now = () => page.evaluate(() => {
      const view = document.querySelector("iframe.report-frame:not([data-pending])");
      const f = view.getBoundingClientRect();
      const doc = view.contentDocument;
      const panel = doc.querySelector(".doc-database-pages[data-doc-peek]");
      const mine = doc.querySelector(".peek-edge");
      const theirs = document.querySelector(".record-band-edge");
      if (!panel || !mine || !theirs) return { panel: Boolean(panel), mine: Boolean(mine), theirs: Boolean(theirs) };
      const a = mine.getBoundingClientRect();
      const b = theirs.getBoundingClientRect();
      const bar = document.querySelector(".topbar").getBoundingClientRect();
      const lit = (node, win) => win.getComputedStyle(node, "::after").opacity;
      return {
        edge: f.left + panel.getBoundingClientRect().left,
        width: panel.getBoundingClientRect().width,
        mine: { left: a.left + f.left, right: a.right + f.left, top: a.top + f.top, bottom: a.bottom + f.top, lit: lit(mine, doc.defaultView) },
        theirs: { left: b.left, right: b.right, top: b.top, bottom: b.bottom, lit: lit(theirs, window) },
        bar: { top: bar.top, bottom: bar.bottom }, frame: { top: f.top, bottom: f.bottom },
      };
    });
    let seen = await now();
    t.check(seen.mine && Math.abs(seen.mine.left - (seen.edge - 2)) < 0.5 && Math.abs(seen.theirs.left - (seen.edge - 2)) < 0.5 && Math.abs(seen.theirs.right - seen.theirs.left - 4) < 0.5, "in the workbench: the edge over the top bar the workbench's, 4px across the details' edge, as the page's part", JSON.stringify(seen));
    t.check(seen.mine && Math.abs(seen.theirs.top - seen.bar.top) < 0.5 && Math.abs(seen.theirs.bottom - seen.frame.top) < 0.5 && Math.abs(seen.mine.top - seen.frame.top) < 0.5 && Math.abs(seen.mine.bottom - seen.frame.bottom) < 0.5, "the two parts one line: the workbench's from the window's top to the frame's, the page's from there to the bottom", JSON.stringify(seen));
    // The lines as the sidebar's: its gray, as wide, as quick to show, its cursor.
    const look = await page.evaluate(() => {
      const view = document.querySelector("iframe.report-frame:not([data-pending])");
      const pick = (node, win) => {
        const line = win.getComputedStyle(node, "::after");
        return { width: line.width, ink: /rgba?\([^)]*\)/.exec(line.backgroundImage)?.[0] ?? line.backgroundColor, under: line.backgroundColor, transition: line.transitionDuration, cursor: win.getComputedStyle(node).cursor };
      };
      const sidebar = document.querySelector(".sb-resizer");
      const own = pick(sidebar, window);
      own.ink = getComputedStyle(document.documentElement).getPropertyValue("--borStrTra").trim();
      own.under = getComputedStyle(document.querySelector(".sb-container")).backgroundColor;
      return { sidebar: own, page: pick(view.contentDocument.querySelector(".peek-edge"), view.contentWindow), band: pick(document.querySelector(".record-band-edge"), window) };
    });
    const norm = (color) => (color.match(/[\d.]+/g) ?? []).map((each) => Math.round(Number(each) * 1000) / 1000).join(",");
    const same = (one) => one.width === look.sidebar.width && norm(one.ink) === norm(look.sidebar.ink) && one.under === look.sidebar.under && one.transition === look.sidebar.transition && one.cursor === look.sidebar.cursor;
    t.check(same(look.page) && same(look.band), "both parts' lines the sidebar's: 2px, its gray over its warm gray, shown in .15s, the cursor col-resize", JSON.stringify(look));
    // The pointer on the workbench's part: both lit; away, neither; on the page's part: both.
    const midBand = () => ({ x: (seen.theirs.left + seen.theirs.right) / 2, y: (seen.theirs.top + seen.theirs.bottom) / 2 });
    await page.mouse.move(midBand().x - 60, midBand().y);
    await page.mouse.move(midBand().x, midBand().y, { steps: 3 });
    await t.sleep(400);
    let lit = await now();
    t.check(lit.mine.lit === "1" && lit.theirs.lit === "1", "the pointer on the workbench's part: both parts lit", JSON.stringify(lit));
    await page.mouse.move(midBand().x - 120, 400, { steps: 3 });
    await t.sleep(400);
    lit = await now();
    t.check(lit.mine.lit === "0" && lit.theirs.lit === "0", "the pointer away: neither", JSON.stringify(lit));
    await page.mouse.move(midBand().x, 400, { steps: 3 });
    await t.sleep(400);
    lit = await now();
    t.check(lit.mine.lit === "1" && lit.theirs.lit === "1", "the pointer on the page's part: both parts lit", JSON.stringify(lit));
    // Dragged by the workbench's part, 100px left: the details 100px wider, both parts with their edge.
    const was = seen.width;
    await page.mouse.move(midBand().x, midBand().y, { steps: 3 });
    await page.mouse.down();
    await page.mouse.move(midBand().x - 50, midBand().y, { steps: 4 });
    await page.mouse.move(midBand().x - 100, 300, { steps: 4 });
    await t.sleep(300);
    const dragged = await now();
    t.check(Math.abs(dragged.width - (was + 100)) <= 1 && dragged.mine.lit === "1" && dragged.theirs.lit === "1" && Math.abs(dragged.theirs.left - (dragged.edge - 2)) < 0.5 && Math.abs(dragged.mine.left - (dragged.edge - 2)) < 0.5, "the workbench's part dragged 100px: the details 100px wider, both parts at their edge, lit", JSON.stringify({ was, dragged }));
    await page.mouse.up();
    await t.sleep(400);
    seen = await now();
    t.check(Math.abs(seen.width - (was + 100)) <= 1, "let go: the details keep the width", JSON.stringify(seen));
    // Dragged by the page's part, back.
    await page.mouse.move((seen.mine.left + seen.mine.right) / 2, 500, { steps: 3 });
    await page.mouse.down();
    await page.mouse.move((seen.mine.left + seen.mine.right) / 2 + 100, 500, { steps: 5 });
    await t.sleep(200);
    const back = await now();
    await page.mouse.up();
    await t.sleep(400);
    t.check(Math.abs(back.width - was) <= 1 && Math.abs(back.theirs.left - (back.edge - 2)) < 0.5, "the page's part dragged back: as wide as before, the workbench's part with it", JSON.stringify(back));
    // The workbench's part pressed alone: the details put away, its part with them.
    seen = await now();
    await page.mouse.move(midBand().x, midBand().y, { steps: 3 });
    await page.mouse.down();
    await page.mouse.up();
    await t.sleep(700);
    const gone = await page.evaluate(() => ({ band: Boolean(document.querySelector(".record-band")), panel: Boolean(document.querySelector("iframe.report-frame:not([data-pending])").contentDocument.querySelector(".doc-database-pages[data-doc-peek]")) }));
    t.check(!gone.band && !gone.panel, "the workbench's part pressed alone: the details put away", JSON.stringify(gone));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
  // The details at the side wide enough (the user's 2026-11-29: then as the middle's card, two columns of values): from
  // 620px every value shows, two to a row, nothing folded (750 until the user's 2026-12-04, each column then as wide as
  // one of the middle's card; about 245px at 620); under it one column, the first six and 另外 N 个属性. A drag of the edge past it switches in the same step, the details
  // not drawn anew; the width kept, they open so again.
  async databaseRecordTwoColumns(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await openRecord(t, 0);
    const shown = () => page.evaluate(() => {
      const panel = document.querySelector(".doc-database-pages[data-doc-peek]");
      const props = [...panel.querySelectorAll(".peek-props > .peek-prop")];
      return {
        mode: panel.getAttribute("data-doc-peek"), width: Math.round(panel.getBoundingClientRect().width), count: props.length,
        columns: new Set(props.map((node) => Math.round(node.getBoundingClientRect().left))).size,
        column: Math.min(...props.map((node) => node.getBoundingClientRect().width)),
        fold: panel.querySelector(".peek-more")?.textContent ?? null, same: panel.querySelector(".peek-title").dataset.seen === "1",
      };
    });
    await page.evaluate(() => { document.querySelector(".doc-database-pages[data-doc-peek] .peek-title").dataset.seen = "1"; });
    let now = await shown();
    // (By default half the 1280px window: databaseRecordSideWidth.) 640 is past TWO's 620: two to a row.
    t.check(now.width === 640 && now.columns === 2 && now.count === 8 && !now.fold, "640px wide: every value, two to a row, nothing folded", JSON.stringify(now));
    const edge = await page.evaluate(() => { const rect = document.querySelector(".peek-edge").getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: 400 }; });
    await page.mouse.move(edge.x, edge.y);
    await page.mouse.down();
    await page.mouse.move(edge.x + 10, edge.y, { steps: 3 });
    await page.mouse.move(edge.x + 21, edge.y);
    const under = await shown();
    await page.mouse.move(edge.x + 20, edge.y);
    const wide = await shown();
    await page.mouse.move(edge.x + 10, edge.y);
    const past = await shown();
    await page.mouse.up();
    await t.sleep(300);
    t.check(under.width === 619 && under.columns === 1 && under.count === 6 && under.fold === "另外 2 个属性" && under.same, "dragged to 619px: one column, the first six, 另外 2 个属性, in the same step, not drawn anew", JSON.stringify(under));
    t.check(wide.width === 620 && wide.columns === 2 && wide.count === 8 && !wide.fold && wide.same, "620px: every value, two to a row, nothing folded", JSON.stringify(wide));
    t.check(past.width === 630 && past.columns === 2 && past.count === 8, "630px: two", JSON.stringify(past));
    // Kept: opened again after a reload, at 630px, two to a row.
    await page.reload({ waitUntil: "load" });
    await t.ready();
    await drawn(t);
    await openRecord(t, 0);
    now = await shown();
    t.check(now.width === 630 && now.columns === 2 && now.count === 8 && !now.fold, "the width kept: opened again, two to a row", JSON.stringify(now));
    // Each column then about 250px (48px padding a side, the 1px line, 32px between): narrower than the middle's 310,
    // as the user chose (2026-12-04: two to a row from 620 rather than 750, for a 1536px window with the sidebar open).
    t.check(now.column >= 245, "each column at 630px at least 245px", JSON.stringify(now));
    await page.evaluate(() => document.querySelector('.doc-database-pages[data-doc-peek] [data-tool="switch"]').click());
    await t.sleep(500);
    now = await shown();
    t.check(now.mode === "center" && now.columns === 2, "in the middle: two to a row as before", JSON.stringify(now));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
  // The details at the side as wide as Notion's side peek by default (the user's 2026-12-04: on a wide window they
  // never stood two to a row, being 560px whatever the window, under TWO's 750): half the page's window, no narrower
  // than 560px and no wider than 980px, in the workbench its frame's. Measured in the workbench at 1280, 1440, 1600 and
  // 1920px windows, its sidebar open (270px) and closed: 560/640, 585/720, 665/800, 825/960, and 1536 open (a 1920 screen
  // at 125%) 633, two to a row from 620 (750 until the user's 2026-12-04);
  // opened at 1920 and the window made 1280 they follow it (560, one column), the sidebar closed at 1600 too (800, two).
  async databaseRecordSideWidth(t) {
    const { page } = t;
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}\n    <p>后文</p>`));
    const view = () => page.frames().find((one) => one !== page.mainFrame() && !one.isDetached() && one.url().includes(new URL(t.url("sample")).pathname));
    // the folder studio's sample opened by its link (nothing opens by itself there), a blank page between the two so
    // that the second is a load and not a move to the same fragment.
    const home = `${t.home()}#${t.link()}`;
    const opened = async (width, expanded) => {
      await page.setViewport({ width, height: 900 });
      await page.goto(home, { waitUntil: "load" });
      await page.evaluate((expanded) => localStorage.setItem("gallery/workbench:sidebar", JSON.stringify({ expanded, width: 270 })), expanded);
      await page.goto("about:blank");
      await page.goto(home, { waitUntil: "load" });
      await page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
      if (await page.waitForFunction(() => location.hash.length > 1, { timeout: 5000 }).then(() => page.evaluate(() => location.hash.startsWith("#@")), () => false)) {
        await page.evaluate(() => document.querySelector('.row[data-scope="tree"]').click());
      }
      await page.waitForFunction(() => document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.querySelector(".doc-database-app .db-head") && document.querySelector("iframe.report-frame:not([data-pending])").contentDocument.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 20000 });
      await t.sleep(500);
      await view().evaluate(() => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[0].click());
      await t.sleep(600);
    };
    const shown = () => view().evaluate(() => {
      const panel = document.querySelector(".doc-database-pages[data-doc-peek]");
      const props = [...panel.querySelectorAll(".peek-props > .peek-prop")];
      return {
        frame: innerWidth, width: Math.round(panel.getBoundingClientRect().width), count: props.length,
        columns: new Set(props.map((node) => Math.round(node.getBoundingClientRect().left))).size,
        fold: panel.querySelector(".peek-more")?.textContent ?? null,
      };
    });
    const seen = [];
    for (const [width, expanded, frame, side, columns] of [
      [1280, true, 1010, 560, 1], [1280, false, 1280, 640, 2], [1440, true, 1170, 585, 1], [1440, false, 1440, 720, 2],
      [1536, true, 1266, 633, 2], [1600, true, 1330, 665, 2], [1600, false, 1600, 800, 2], [1920, true, 1650, 825, 2], [1920, false, 1920, 960, 2],
    ]) {
      await opened(width, expanded);
      const now = await shown();
      seen.push(`${width}${expanded ? "+" : "-"}:${now.frame}/${now.width}/${now.columns}`);
      if (process.env.GALLERY_SHOTS && width === 1536) await page.screenshot({ path: `${process.env.GALLERY_SHOTS}/side-1536-open.png` });
      t.check(now.frame === frame && Math.abs(now.width - side) <= 1 && now.columns === columns && now.count === (columns === 2 ? 8 : 6), `a ${width}px window, the sidebar ${expanded ? "open" : "closed"}: the details ${side}px, ${columns === 2 ? "two to a row, every value" : "one column, the first six"}`, JSON.stringify(now));
    }
    console.log(`  widths (window±sidebar: frame/details/columns): ${seen.join(" ")}`);
    // Opened at 1920 (the sidebar open: 825px, two), the window made 1280: 560px, one column; 1600: 665px, two.
    await opened(1920, true);
    await page.setViewport({ width: 1280, height: 900 });
    await t.sleep(400);
    let now = await shown();
    t.check(Math.abs(now.width - 560) <= 1 && now.columns === 1 && now.fold === "另外 2 个属性", "the window made 1280px while they show: 560px, one column", JSON.stringify(now));
    await page.setViewport({ width: 1600, height: 900 });
    await t.sleep(400);
    now = await shown();
    t.check(Math.abs(now.width - 665) <= 1 && now.columns === 2, "1600px: 665px, two to a row", JSON.stringify(now));
    // The sidebar closed (Ctrl+\): the frame the window's width, the details 800px, two to a row.
    await page.evaluate(() => document.querySelector("iframe.report-frame:not([data-pending])").blur());
    await page.keyboard.down("Control");
    await page.keyboard.press("Backslash");
    await page.keyboard.up("Control");
    await t.sleep(800);
    now = await shown();
    t.check(now.frame === 1600 && Math.abs(now.width - 800) <= 1 && now.columns === 2 && now.count === 8, "the sidebar closed: the frame 1600px, the details 800px, two to a row", JSON.stringify(now));
    // The band in the top bar as wide as the details.
    const band = await page.evaluate(() => {
      const node = document.querySelector(".record-band");
      const panel = document.querySelector("iframe.report-frame:not([data-pending])").contentDocument.querySelector(".doc-database-pages[data-doc-peek]");
      return node && panel ? Math.round(node.getBoundingClientRect().width - panel.getBoundingClientRect().width) : null;
    });
    t.check(band !== null && Math.abs(band) <= 1, "the band in the top bar as wide as them", String(band));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
  // A record's body is a page of its own: a section of the page holding the database is none of its blocks' (2026-11-29:
  // a paragraph of the body offered 解散所在分区 for the page's section, and the page's section's bar was found at its
  // edge, which runs through the details). With the details at the side: the body's paragraph's 分区与分栏 › has no
  // 解散所在分区, nor has a paragraph of a section of the body (none of the body's is dissolved: as ever); the pointer at
  // the page's section's edge in the details finds no bar, at the body's section's edge its bar, in the details; the
  // 批注 button beside the body's paragraph 10px right of the body's column. The details put away, the page's
  // section's bar is the page's as before.
  async databaseRecordSections(t) {
    const { page } = t;
    const body = `<p>正文里的一段，写得长一些，好让它排满一整行，看看右边。</p>
          <section class="doc-section"><p>正文分区里的一段</p><p>正文分区里的又一段</p></section>`;
    const fixture = WITH_BODIES.replace("<h2>改版要点</h2>\n          <p>登录页的正文：先做手机号登录。</p>", body);
    const rest = Array.from({ length: 16 }, (_, at) => `<p>页面分区的后文 ${at + 1}</p>`).join("\n    ");
    await t.agentEdit(pageOf("任务", `<section class="doc-section"><h2>页面的分区</h2><p>页面分区里的一段</p>\n    ${fixture}\n    ${rest}\n    </section>\n    ${Array.from({ length: 30 }, (_, at) => `<p>后文 ${at + 1}</p>`).join("\n    ")}`));
    await t.open();
    await drawn(t);
    const pageSection = () => page.evaluate(() => { const rect = document.querySelector("main > section.doc-section, main section.doc-section").getBoundingClientRect(); return { right: rect.right, top: rect.top, bottom: rect.bottom }; });
    await openRecord(t, 0);
    const panel = () => page.evaluate(() => { const node = document.querySelector(".doc-database-pages[data-doc-peek]"); const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right, mode: node.getAttribute("data-doc-peek") }; });
    const blockIn = (words) => page.evaluate((words) => {
      const node = [...document.querySelectorAll(".doc-database-pages[data-doc-peek] [data-doc-shown] p")].find((each) => each.textContent.includes(words));
      const rect = node.getBoundingClientRect();
      const section = node.closest("section.doc-section")?.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, section: section && { right: section.right, top: section.top, bottom: section.bottom } };
    }, words);
    const sectionBar = () => page.evaluate(() => {
      const node = document.querySelector(".ge-section-bar");
      if (!node?.isConnected) return null;
      const rect = node.getBoundingClientRect();
      return { left: rect.left, top: rect.top, bottom: rect.bottom, inDetails: Boolean(document.querySelector(".doc-database-pages[data-doc-peek]")?.contains(node)) };
    });
    // A block's 分区与分栏 ›, by its handle: its rows, or null where the menu has none.
    const sectionRows = async (words) => {
      const at = await blockIn(words);
      await page.mouse.move(at.left + 20, at.top + 8, { steps: 4 });
      await t.sleep(400);
      const handle = await page.evaluate(() => { const node = document.querySelector(".ge-handle"); if (!node?.isConnected) return null; const rect = node.getBoundingClientRect(); return { x: rect.right - 8, y: rect.top + rect.height / 2 }; });
      if (!handle) return "no handle";
      await page.mouse.move(handle.x, handle.y, { steps: 3 });
      await page.mouse.click(handle.x, handle.y);
      await t.sleep(400);
      const row = await page.evaluate(() => { const node = [...document.querySelectorAll(".ge-pop-row")].find((each) => each.textContent.includes("分区与分栏")); if (!node) return null; const rect = node.getBoundingClientRect(); return { x: rect.left + 30, y: rect.top + rect.height / 2 }; });
      let rows = null;
      if (row) {
        await page.mouse.move(row.x, row.y, { steps: 3 });
        await t.sleep(500);
        rows = await page.evaluate(() => [...[...document.querySelectorAll(".ge-pop")].at(-1).querySelectorAll(".ge-pop-row .ge-pop-label")].map((node) => node.textContent));
      }
      for (let tries = 0; tries < 4 && (await page.evaluate(() => document.querySelector(".ge-pop") !== null)); tries++) {
        await page.keyboard.press("Escape");
        await t.sleep(150);
      }
      return rows;
    };
    let rows = await sectionRows("正文里的一段");
    t.check(Array.isArray(rows) ? !rows.includes("解散所在分区") : rows === null, "the body's paragraph: no 解散所在分区 (the page's section is none of the body's)", JSON.stringify(rows));
    rows = await sectionRows("正文分区里的一段");
    t.check(Array.isArray(rows) ? !rows.includes("解散所在分区") : rows === null, "a paragraph of the body's section: no 解散所在分区 either", JSON.stringify(rows));
    // The pointer at the page's section's right edge, in the details (over their title, and over the body): no bar.
    const edge = await pageSection();
    const details = await panel();
    const title = await page.evaluate(() => { const rect = document.querySelector(".doc-database-pages[data-doc-peek] .peek-title").getBoundingClientRect(); return rect.top + rect.height / 2; });
    const para = await blockIn("正文里的一段");
    let found = [];
    const heights = [title, 250, 400, para.bottom + 4].filter((y) => y > edge.top + 4 && y < edge.bottom - 4);
    t.check(heights.length >= 2, "the page's section runs down past the details' title (the fixture)", JSON.stringify({ edge, heights }));
    for (const y of heights) {
      for (const dx of [2, 6, 10]) {
        await page.mouse.move(edge.right + dx, y, { steps: 2 });
        await t.sleep(250);
        found.push(await sectionBar());
      }
    }
    t.check(edge.right > details.left && found.every((each) => each === null), "the page's section's edge in the details: no bar", JSON.stringify({ edge, details, found }));
    // At the body's section's right edge: its bar, in the details.
    const inner = (await blockIn("正文分区里的一段")).section;
    await page.mouse.move(inner.right + 6, (inner.top + inner.bottom) / 2, { steps: 3 });
    await t.sleep(300);
    const own = await sectionBar();
    t.check(own?.inDetails && Math.abs(own.top - inner.top) <= 2, "the body's section's edge: its bar, in the details", JSON.stringify({ inner, own }));
    // The 批注 button beside the body's paragraph: 10px right of the body's column.
    await page.mouse.move(para.right - 30, para.top + 8, { steps: 4 });
    const note = await page.waitForFunction(() => document.querySelector(".ge-note-add")?.isConnected && document.querySelector(".ge-note-add").getBoundingClientRect().toJSON(), { timeout: 3000 }).then((answer) => answer.jsonValue(), () => null);
    t.check(note && Math.abs(note.left - (para.right + 10)) <= 1, "the 批注 button beside the body's paragraph 10px right of its column", JSON.stringify({ note, para }));
    // Put away: the page's section's bar the page's again.
    await page.evaluate(() => document.querySelector('.doc-database-pages[data-doc-peek] [data-tool="close"]').click());
    await t.sleep(600);
    await page.mouse.move(edge.right + 6, edge.top + 20, { steps: 3 });
    await t.sleep(300);
    const back = await sectionBar();
    t.check(back && !back.inDetails && Math.abs(back.top - edge.top) <= 2, "the details put away: the page's section's bar at its edge", JSON.stringify({ edge, back }));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
  // 批注 in a record's body (2026-11-29: its card was drawn under the details, unseen, and the page moved left for it):
  // the button beside its paragraph starts one, saved on that block (in the record's slot of the file); its card stands
  // in the details right of the body, over them, and the page does not move; closed, its marker stands in the details'
  // right gutter, scrolls with them and shows the card again on a rest; words annotated there the same; the details
  // put away, nothing of them stands on the page; in the middle the same in the card.
  async databaseRecordNotes(t) {
    const { page } = t;
    const long = "登录页的正文：先做手机号登录，再做邮箱登录，最后把第三方登录接上，每一步都要先在灰度里跑一周再放开，这一段写长一些。";
    const filler = Array.from({ length: 30 }, (_, at) => `<p>后文 ${at + 1}</p>`).join("\n    ");
    const after = Array.from({ length: 16 }, (_, at) => `<p>正文后面的一段 ${at + 1}</p>`).join("\n          ");
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES.replace("<p>登录页的正文：先做手机号登录。</p>", `<p>${long}</p>\n          ${after}`)}\n    ${filler}`));
    await t.open();
    await drawn(t);
    const column = () => page.evaluate(() => Math.round((document.querySelector("main.doc-page") ?? document.querySelector("main")).getBoundingClientRect().left * 100) / 100);
    const before = await column();
    await openRecord(t, 0);
    const noteFile = async () => { const text = await fs.readFile(t.statePath("annotations"), "utf8").catch(() => null); return text === null ? null : JSON.parse(text); };
    const until = async (test, timeout = 5000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await test()) return true; await t.sleep(100); } return false; };
    // Where things stand: the paragraph, the body's column, the details' inner box, the card and the markers.
    const seen = () => page.evaluate(() => {
      const panel = document.querySelector(".doc-database-pages[data-doc-peek]");
      const body = panel?.querySelector(":scope > [data-doc-shown]");
      const para = body && [...body.querySelectorAll("p")].find((node) => node.textContent.includes("第三方登录"));
      const box = (node) => { const rect = node.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; };
      const onTop = (node) => { const rect = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)); };
      const card = document.querySelector(".ge-note-card:not([hidden])");
      const markers = [...document.querySelectorAll(".ge-note-marker")].filter((node) => node.isConnected && node.getClientRects().length);
      const style = body && getComputedStyle(body);
      const inner = panel && { left: panel.getBoundingClientRect().left + panel.clientLeft, right: panel.getBoundingClientRect().left + panel.clientLeft + panel.clientWidth, top: panel.getBoundingClientRect().top, bottom: panel.getBoundingClientRect().bottom };
      return {
        open: Boolean(panel), mode: panel?.getAttribute("data-doc-peek") ?? null,
        para: para && { ...box(para), id: para.closest("[data-block-id]")?.getAttribute("data-block-id") ?? null },
        column: body && { left: body.getBoundingClientRect().left + parseFloat(style.paddingLeft), right: body.getBoundingClientRect().right - parseFloat(style.paddingRight) },
        inner,
        card: card && { ...box(card), inPanel: Boolean(panel?.contains(card)), onTop: onTop(card), value: card.querySelector("textarea").value, focus: card.contains(document.activeElement) },
        markers: markers.map((node) => ({ ...box(node), inPanel: Boolean(panel?.contains(node)), onTop: onTop(node) })),
      };
    });
    // The button beside the paragraph, pressed: a card to write in, over the details, right of the body; the page still.
    let now = await seen();
    await page.mouse.move(now.para.right - 30, now.para.top + 10, { steps: 4 });
    const button = await page.waitForFunction(() => document.querySelector(".ge-note-add")?.isConnected && document.querySelector(".ge-note-add").getBoundingClientRect().toJSON(), { timeout: 3000 }).then((found) => found.jsonValue(), () => null);
    t.check(Boolean(button), "the 批注 button beside the body's paragraph", JSON.stringify(now.para));
    await page.mouse.move(button.left + 12, button.top + 12, { steps: 3 });
    await page.mouse.click(button.left + 12, button.top + 12);
    await t.sleep(300);
    await page.keyboard.type("正文这段要补上灰度的数字");
    await t.sleep(400);
    now = await seen();
    const inside = (box) => box && box.left >= now.column.left - 1 && box.right <= now.inner.right + 0.5 && box.top >= now.inner.top - 0.5 && box.bottom <= now.inner.bottom + 0.5;
    t.check(now.card?.inPanel && now.card.onTop && now.card.focus && now.card.value === "正文这段要补上灰度的数字" && inside(now.card), "its card in the details, over them, right of the body's column, inside them, being written", JSON.stringify(now));
    t.check(Math.abs((await column()) - before) < 0.5, "the page did not move for it", JSON.stringify({ before, after: await column() }));
    t.check(await until(async () => (await noteFile())?.items?.[0]?.text === "正文这段要补上灰度的数字"), "saved (annotations.json)", JSON.stringify(await noteFile()));
    let saved = (await noteFile()).items[0];
    // Enter: closed into its marker, in the details' right gutter, over them.
    await page.keyboard.press("Enter");
    await t.sleep(400);
    // The body edited (a word added to its heading) and saved: the file names the paragraph's block as the annotation
    // does, in the record's slot.
    const edited = await page.evaluate(() => {
      const heading = document.querySelector(".doc-database-pages[data-doc-peek] [data-doc-shown] h2");
      const host = heading.matches("[data-ge-block]") ? heading : heading.querySelector("[data-ge-block]") ?? heading;
      host.focus();
      const range = document.createRange();
      range.selectNodeContents(host);
      range.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      return document.activeElement === host;
    });
    await page.keyboard.type("一");
    await t.settle();
    const slot = /<div data-doc-slot="record:login">[\s\S]*?<\/div>/.exec(await t.read())?.[0] ?? "";
    const held = /<p data-block-id="([^"]+)">登录页的正文/.exec(slot)?.[1] ?? null;
    t.check(edited && saved.anchor.kind === "blocks" && saved.anchor.blocks.length === 1 && held && saved.anchor.blocks[0] === held && slot.includes("改版要点一"), "on the paragraph's block: the file holds that block, named so, in the record's slot", JSON.stringify({ anchor: saved.anchor, held, slot: slot.slice(0, 400) }));
    await page.evaluate(() => document.activeElement?.blur());
    await t.sleep(300);
    now = await seen();
    now = await seen();
    const marker = now.markers[0];
    t.check(!now.card && now.markers.length === 1 && marker.inPanel && marker.onTop && Math.abs(marker.left - (now.column.right + 10)) <= 1 && Math.abs((marker.top + marker.bottom) / 2 - (now.para.top + 13)) < 14, "Enter: its marker in the details' right gutter by the paragraph, over them", JSON.stringify(now));
    // The details scrolled: the marker with the paragraph.
    await page.evaluate(() => document.querySelector(".doc-database-pages[data-doc-peek]").scrollBy(0, 40));
    await t.sleep(300);
    const scrolled = await seen();
    t.check(Math.abs((scrolled.markers[0]?.top - scrolled.para.top) - (marker.top - now.para.top)) <= 1 && Math.abs(scrolled.para.top - (now.para.top - 40)) <= 1, "the details scrolled: the marker moves with the paragraph", JSON.stringify({ before: [marker.top, now.para.top], after: [scrolled.markers[0]?.top, scrolled.para.top] }));
    // Resting on the marker: its card again, in the details.
    await page.mouse.move(scrolled.markers[0].left + 12, scrolled.markers[0].top + 12, { steps: 4 });
    t.check(await until(() => page.evaluate(() => document.querySelector(".ge-note-card:not([hidden]) textarea")?.value === "正文这段要补上灰度的数字"), 3000), "resting on the marker shows its card");
    now = await seen();
    t.check(now.card?.inPanel && now.card.onTop && inside(now.card), "that card in the details, over them", JSON.stringify(now));
    await page.mouse.move(5, 5, { steps: 3 });
    await t.sleep(600);
    // Words of the body annotated by the keys: saved on them, its card by them in the details.
    await page.evaluate(() => {
      const para = [...document.querySelectorAll(".doc-database-pages[data-doc-peek] [data-doc-shown] p")].find((node) => node.textContent.includes("第三方登录"));
      const text = [...para.childNodes].find((node) => node.nodeType === 3 && node.data.includes("第三方登录"));
      para.focus();
      const range = document.createRange();
      range.setStart(text, text.data.indexOf("第三方登录"));
      range.setEnd(text, text.data.indexOf("第三方登录") + 5);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    });
    await page.keyboard.down("Control");
    await page.keyboard.down("Alt");
    await page.keyboard.press("KeyM");
    await page.keyboard.up("Alt");
    await page.keyboard.up("Control");
    await t.sleep(300);
    await page.keyboard.type("第三方先放下一期");
    await t.sleep(400);
    now = await seen();
    t.check(now.card?.inPanel && now.card.onTop && now.card.focus && inside(now.card), "words of the body annotated: their card in the details, over them", JSON.stringify(now));
    t.check(await until(async () => (await noteFile())?.items?.length === 2), "saved too", JSON.stringify(await noteFile()));
    saved = (await noteFile()).items.find((item) => item.text === "第三方先放下一期");
    t.check(saved?.anchor.kind === "text" && saved.anchor.quote === "第三方登录" && saved.anchor.blocks[0] === now.para.id, "on those words of the paragraph's block", JSON.stringify(saved));
    await page.keyboard.press("Enter");
    await t.sleep(400);
    now = await seen();
    t.check(now.markers.length === 2 && now.markers.every((each) => each.inPanel && each.onTop), "two markers in the details", JSON.stringify(now.markers));
    t.check(Math.abs((await column()) - before) < 0.5, "the page still where it was", JSON.stringify({ before, after: await column() }));
    // Put away: nothing of them on the page.
    await page.evaluate(() => document.querySelector('.doc-database-pages[data-doc-peek] [data-tool="close"]').click());
    await t.sleep(600);
    now = await seen();
    t.check(!now.open && now.markers.length === 0 && !now.card && Math.abs((await column()) - before) < 0.5, "the details put away: no marker nor card on the page, the page where it was", JSON.stringify(now));
    // In the middle: the same in the card.
    await openRecord(t, 0);
    await page.evaluate(() => document.querySelector('.doc-database-pages[data-doc-peek] [data-tool="switch"]').click());
    await t.sleep(600);
    now = await seen();
    t.check(now.mode === "center" && now.markers.length === 2 && now.markers.every((each) => each.inPanel && each.onTop && Math.abs(each.left - (now.column.right + 10)) <= 1), "in the middle: the markers in the card's right gutter, over it", JSON.stringify(now));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
  // The 批注 button beside a block of a record's body (the user's 2026-11-29: it stood by the caret at a line's end, over
  // the words): in the details' right gutter, 10px right of the body's column, as the page's stands right of the page's,
  // over none of the words, at the side and in the middle.
  async databaseRecordNoteButton(t) {
    const { page } = t;
    const long = "登录页的正文：先做手机号登录，再做邮箱登录，最后把第三方登录接上，每一步都要先在灰度里跑一周再放开，这一段写得长一些好排满一行。";
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES.replace("登录页的正文：先做手机号登录。", long)}\n    <p>后文</p>`));
    await t.open();
    await drawn(t);
    await openRecord(t, 0);
    const measure = () => page.evaluate(() => {
      const panel = document.querySelector(".doc-database-pages[data-doc-peek]");
      const para = [...panel.querySelectorAll("[data-doc-shown] p")].find((node) => node.textContent.includes("第三方登录"));
      const range = document.createRange();
      range.selectNodeContents(para);
      const words = [...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => rect.toJSON());
      const box = para.getBoundingClientRect().toJSON();
      const inner = panel.getBoundingClientRect().left + panel.clientLeft + panel.clientWidth;
      return { words, box, inner, mode: panel.getAttribute("data-doc-peek") };
    });
    const pointAt = async () => {
      const { box } = await measure();
      await page.mouse.move(box.right - 30, box.top + 10, { steps: 4 });
      return page.waitForFunction(() => document.querySelector(".ge-note-add")?.isConnected && document.querySelector(".ge-note-add").getBoundingClientRect().toJSON(), { timeout: 3000 }).then((found) => found.jsonValue(), () => null);
    };
    for (const mode of ["side", "center"]) {
      if (mode === "center") {
        await page.mouse.move(5, 5);
        await page.evaluate(() => document.querySelector('.doc-database-pages[data-doc-peek] [data-tool="switch"]').click());
        await t.sleep(600);
      }
      const note = await pointAt();
      const { words, box, inner, mode: shown } = await measure();
      const over = note ? words.filter((rect) => rect.left < note.right && rect.right > note.left && rect.top < note.bottom && rect.bottom > note.top) : [];
      t.check(shown === mode && note && over.length === 0 && Math.abs(note.left - (box.right + 10)) <= 1 && note.right <= inner, `${mode}: the 批注 button 10px right of the body's column, inside the details, over none of the words`, JSON.stringify({ shown, note, box: { right: box.right, top: box.top }, inner, over }));
    }
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
  // The details at the side in the workbench with an Agent's changes marked (2026-11-29): what the editor draws over
  // the body in them (its fills and bars) stands on the body's blocks, in the details, none of it reaching over their
  // left edge onto the page (it stood off by their distance from the frame's left once they had slid in, until
  // something moved); the bar of the Agent's changes stands whole left of them, in the middle of what is left of the
  // page (--doc-side-room), not under them; the details put away, it is back in the middle of the page.
  async databaseRecordSideRoom(t) {
    const { page } = t;
    const filler = Array.from({ length: 30 }, (_, at) => `<p>后文 ${at + 1}</p>`).join("\n    ");
    await t.agentEdit(pageOf("任务", `<p>前文</p>\n    ${WITH_BODIES}\n    ${filler}`));
    // the folder studio's sample opened by its link (nothing opens by itself there).
    await page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    await page.evaluate(() => localStorage.setItem("gallery:preferences", JSON.stringify({ editFrame: true, showChanges: true })));
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector(".section[data-folder] .row", { timeout: 20000 });
    if (await page.waitForFunction(() => location.hash.length > 1, { timeout: 5000 }).then(() => page.evaluate(() => location.hash.startsWith("#@")), () => false)) {
      await page.evaluate(() => document.querySelector('.row[data-scope="tree"]').click());
    }
    const ready = () => page.waitForFunction(() => document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.querySelector(".doc-database-app .db-head") && document.querySelector("iframe.report-frame:not([data-pending])").contentDocument.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 20000 });
    await ready();
    await t.sleep(600);
    // The Agent adds a paragraph to the first record's body and changes the page's first paragraph.
    await t.agentEdit((text) => text.replace(/(<p[^>]*>登录页的正文：[^<]*<\/p>)/, "$1\n          <p>Agent 加在正文里的一段。</p>").replace("<p>前文</p>", "<p>前文，Agent 改过。</p>"));
    await page.waitForFunction(() => {
      const doc = document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument;
      return doc?.querySelector(".ge-changes:not([hidden])") && doc.querySelector(".doc-database-app .db-head") && doc.documentElement.hasAttribute("data-ge-editing");
    }, { polling: 100, timeout: 20000 });
    // The workbench loaded again: the page draws the changes under review as it starts (nothing arriving, nothing lit).
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => {
      const doc = document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument;
      return doc?.querySelector(".ge-changes:not([hidden])") && doc.querySelector(".doc-database-app .db-head") && doc.documentElement.hasAttribute("data-ge-editing");
    }, { polling: 100, timeout: 20000 });
    await t.sleep(800);
    const frame = () => page.frames().find((one) => one !== page.mainFrame() && !one.isDetached() && one.url().includes(new URL(t.url("sample")).pathname));
    // Opened by its button (no pointer moving after it, nothing else on the page changing).
    await frame().evaluate(() => document.querySelectorAll(".doc-database-app [data-rowid] .open-btn")[0].click());
    await t.sleep(900);
    const seen = () => frame().evaluate(() => {
      const panel = document.querySelector(".doc-database-pages[data-doc-peek]");
      const edge = panel ? panel.getBoundingClientRect().left : innerWidth;
      // What is drawn in the details stands over them (the top layer); the page's own marks stand under them, hidden there.
      const marks = [...document.querySelectorAll('[data-ge-overlay="changes"]')].filter((node) => panel?.contains(node)).map((node) => node.getBoundingClientRect()).filter((rect) => rect.width > 0 && rect.height > 0);
      const across = marks.filter((rect) => rect.left < edge - 0.5).map((rect) => `${Math.round(rect.left)}-${Math.round(rect.right)}`);
      const para = [...document.querySelectorAll(".doc-database-pages [data-doc-shown] p")].find((node) => node.textContent.includes("Agent 加在正文里"));
      const own = para?.getBoundingClientRect();
      const on = own ? marks.some((rect) => Math.abs(rect.top - own.top) < 8 && rect.left <= own.left + 1 && rect.right >= own.right - 1) : false;
      const bar = document.querySelector(".ge-changes:not([hidden])")?.getBoundingClientRect();
      const room = getComputedStyle(document.documentElement).getPropertyValue("--doc-side-room").trim();
      return { open: Boolean(panel), edge: Math.round(edge), marks: marks.length, across, on, bar: bar ? { left: Math.round(bar.left), right: Math.round(bar.right), middle: Math.round((bar.left + bar.right) / 2) } : null, width: document.documentElement.clientWidth, room };
    });
    let now = await seen();
    t.check(now.open && now.marks > 0 && now.across.length === 0, "the side details open: no mark of the Agent's changes reaches over their left edge", JSON.stringify(now));
    t.check(now.on, "the paragraph the Agent added to the body: its fill on it, in the details", JSON.stringify(now));
    t.check(now.bar && now.bar.right <= now.edge && now.bar.left >= 0 && Math.abs(now.bar.middle - now.edge / 2) <= 2, "the bar of the Agent's changes: whole, left of the details, in the middle of what is left of the page", JSON.stringify(now));
    await page.keyboard.press("Escape");
    await t.sleep(900);
    now = await seen();
    t.check(!now.open && now.bar && Math.abs(now.bar.middle - now.width / 2) <= 2 && !now.room, "put away: the bar back in the middle of the page, no room taken", JSON.stringify(now));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
};
