// A browser scenario of what a menu, a bar or a card does as the pointer leaves one of its options: the gray under
// it goes at once, no fade, so that options the pointer sweeps across leave no trail (spread into scenarios.mjs).
import { TASKS } from "./database.mjs";
import { folderDocRow } from "./scenarios/studio-places.mjs";

// The report's page written anew: its icon, its title and `body`, no script of its own.
const pageOf = (title, body) => (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><div class="doc-icon">🎯</div><h1 class="doc-title">${title}</h1></header>
    ${body}
  </main>`);

export const hoverOutScenarios = {
  // In every menu and card the gray under an option goes at once as the pointer leaves it for the next (the user's
  // 2026-11-30: the sidebar's rows lost it at once, a menu's faded, 延迟消失感觉有点乱): a database's menu, the page
  // icon's picker (its tabs and its cells), the format bar's tools, an exported page's 显示 menu, the workbench's menus
  // (a page row's menu); a lone button of the top bar goes at once too (2026-12-12: loneButtonsAtOnce reads the lone
  // ones). Each read the moment the pointer has left it: no transition of its fill running, its fill back to none.
  async menuHoverAtOnce(t) {
    const { page } = t;
    const state = (target, selector, index) => target.evaluate((selector, index) => {
      const node = [...document.querySelectorAll(selector)].filter((each) => each.getClientRects().length > 0)[index];
      return node ? { fading: node.getAnimations().filter((one) => one.transitionProperty === "background-color" && one.playState === "running").length, fill: getComputedStyle(node).backgroundColor, words: node.textContent.trim().slice(0, 12) } : null;
    }, selector, index);
    const middle = (target, selector, index) => target.evaluate((selector, index) => {
      const node = [...document.querySelectorAll(selector)].filter((each) => each.getClientRects().length > 0)[index];
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }, selector, index);
    const clear = (fill) => /rgba\(\d+, \d+, \d+, 0\)|transparent/.test(fill ?? "");
    // The pointer resting on option `from`, then on option `to`: `from` lit, then at once none.
    const sweep = async (target, selector, label, from = 0, to = 1) => {
      const a = await middle(target, selector, from);
      const b = await middle(target, selector, to);
      t.check(Boolean(a && b), `${label}: two options found`, selector);
      if (!a || !b) return;
      await page.mouse.move(a.x, a.y);
      await t.sleep(250);
      const lit = await state(target, selector, from);
      await page.mouse.move(b.x, b.y);
      const after = await state(target, selector, from);
      t.check(!clear(lit?.fill) && after?.fading === 0 && clear(after?.fill), `${label}: the option the pointer leaves for the next, its gray gone at once, no fade`, JSON.stringify({ lit, after }));
    };

    await t.agentEdit(pageOf("任务", `<p>前文：一段用来选中的文字，选中以后出现格式工具条。</p>\n    ${TASKS}\n    <p>后文</p>`));
    await t.open();
    await page.waitForFunction(() => document.querySelector(".doc-database-app .db-head") && document.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 15000 });
    await t.sleep(200);

    // A database's menu: a column's, opened by a press on its head.
    const head = await middle(page, '.doc-database-app [data-head="status"]', 0);
    await page.mouse.click(head.x, head.y);
    await page.waitForSelector(".doc-database-app .popover .menu-item", { timeout: 5000 });
    await t.sleep(250);
    await sweep(page, ".doc-database-app .popover .menu-item:not(.static):not(.disabled)", "a database's column menu");
    await t.press("Escape");
    await t.sleep(300);

    // The page icon's picker: its tabs, its cells.
    const icon = await middle(page, "main .doc-header > .doc-icon", 0);
    await page.mouse.click(icon.x, icon.y);
    await page.waitForFunction(() => document.querySelector(".ge-picker .ge-picker-cell[data-emoji]")?.getBoundingClientRect().width > 0, { timeout: 10000, polling: 50 });
    await t.sleep(250);
    await sweep(page, ".ge-picker .ge-picker-tab", "the icon picker's tabs (those not chosen)", 1, 2);
    await sweep(page, ".ge-picker .ge-picker-cell[data-emoji]", "the icon picker's cells");
    await t.press("Escape");
    await t.sleep(300);

    // The format bar's tools, over words selected.
    const words = await page.evaluate(() => {
      const node = [...document.querySelectorAll("main p")].find((each) => each.textContent.startsWith("前文"));
      node.scrollIntoView({ block: "center" });
      const rect = node.getBoundingClientRect();
      return { y: rect.top + rect.height / 2, from: rect.left + 4, to: rect.left + Math.min(rect.width, 260) };
    });
    await page.mouse.move(words.from, words.y);
    await page.mouse.down();
    await page.mouse.move(words.to, words.y, { steps: 8 });
    await page.mouse.up();
    await page.waitForSelector(".ge-format .ge-tool", { visible: true, timeout: 5000 });
    await t.sleep(300);
    await sweep(page, ".ge-format .ge-tool", "the format bar's tools", 1, 2);
    await page.mouse.click(8, 8);
    await t.sleep(200);

    // An exported page's 显示 menu.
    await t.settle();
    const url = t.exportReport();
    const reader = await page.browser().newPage();
    await reader.setViewport({ width: 1280, height: 800 });
    await reader.goto(url, { waitUntil: "load" });
    await reader.waitForSelector("[data-doc-ready]", { timeout: 15000 });
    await reader.click(".doc-display-button");
    await reader.waitForSelector(".doc-display-menu:not([hidden])", { timeout: 5000 });
    await t.sleep(250);
    const readerSweep = async (selector, label) => {
      const a = await middle(reader, selector, 0);
      const b = await middle(reader, selector, 1);
      await reader.mouse.move(a.x, a.y);
      await t.sleep(250);
      const lit = await state(reader, selector, 0);
      await reader.mouse.move(b.x, b.y);
      const after = await state(reader, selector, 0);
      t.check(!clear(lit?.fill) && after?.fading === 0 && clear(after?.fill), `${label}: the option the pointer leaves for the next, its gray gone at once, no fade`, JSON.stringify({ lit, after }));
    };
    await readerSweep(".doc-display-menu .doc-display-item:not([hidden])", "an exported page's 显示 menu");
    await reader.close();

    // The workbench: a page row's menu (its right click); the top bar's lone button goes at once as well (2026-12-12).
    // the folder studio's sample by its link, its row its folder's column's (scenarios/studio-places.mjs folderDocRow).
    await page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    // (Opened by its link, the workbench unfolds its folder's row to show it: waited for first, so that folderDocRow's own unfolding,
    // which a click on the chevron does, does not fold it again as the two cross on a busy machine.)
    const shown = '.row.folder-doc[data-scope="folder"][data-path="sample/sample.html"]';
    const pageRow = await page.waitForSelector(shown, { timeout: 10000 }).then(() => shown, () => folderDocRow(t));
    await page.waitForSelector(pageRow, { timeout: 20000 });
    await t.sleep(500);
    const row = await middle(page, pageRow, 0);
    await page.mouse.click(row.x, row.y, { button: "right" });
    await page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    await t.sleep(250);
    await sweep(page, ".menu .menu-item:not(.off)", "the workbench's menu of a page row");
    await t.press("Escape");
    await t.sleep(300);
    const lone = await page.evaluate(() => {
      const button = [...document.querySelectorAll(".topbar .tb-right .icon-btn")].find((node) => node.getClientRects().length > 0 && !node.closest(".menu"));
      return button ? getComputedStyle(button).transitionDuration : null;
    });
    t.check(lone !== null && /^0s$/.test(lone), "a lone button of the top bar: its gray goes at once as well, no transition (2026-12-12)", String(lone));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },

  // The lone buttons of the top bar and of the page (the user's 2026-12-12: 顶栏和页面上单独的按钮按照推荐的去掉; the menus' and cards'
  // rows went at once in 2026-11-29 and 11-30): the pointer on one lights its gray at once and off it the gray goes at once, no
  // transition of a background or a color declared or running the moment it has left, its fill back to what it was. Read for the
  // workbench's top bar (an icon button, a crumb, the sidebar's toggle), the editing page (a code block's language and copy, a Tabs
  // block's ＋, the page's icon), the kit's two buttons of a document (the plain one back to its quiet gray, not to none; both with no
  // line, 36 high both as before, the chosen filter on gray, not blue), an exported page's 显示 button and a custom page's 添加自定义块.
  async loneButtonsAtOnce(t) {
    const { page } = t;
    const probe = (target, selector, index) => target.evaluate((selector, index) => {
      const node = [...document.querySelectorAll(selector)].filter((each) => each.getClientRects().length > 0)[index];
      if (!node) return null;
      const style = getComputedStyle(node);
      const properties = style.transitionProperty.split(",").map((one) => one.trim());
      const durations = style.transitionDuration.split(",").map((one) => parseFloat(one));
      const rect = node.getBoundingClientRect();
      return {
        fill: style.backgroundColor,
        declared: properties.filter((property, at) => /^(?:all|background|background-color|color)$/.test(property) && durations[at % durations.length] > 0),
        running: node.getAnimations().filter((one) => /background|color/.test(one.transitionProperty ?? "") && one.playState === "running").length,
        line: ["Top", "Right", "Bottom", "Left"].map((side) => style["border" + side + "Width"]).join(" "),
        height: Math.round(rect.height), x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
      };
    }, selector, index);
    // The pointer off the control (on `off`: a selector, or a point) is its rest; on it, lit; then off it again, read at once.
    const lone = async (target, selector, label, { index = 0, off = { x: 700, y: 420 } } = {}) => {
      const away = async () => {
        const at = typeof off === "string" ? await probe(target, off, 0) : off;
        if (at) await target.mouse.move(at.x, at.y);
        return Boolean(at);
      };
      const placed = await away();
      await t.sleep(220);
      const rest = await probe(target, selector, index);
      t.check(placed && Boolean(rest), `${label}: found`, selector);
      if (!placed || !rest) return null;
      await target.mouse.move(rest.x, rest.y, { steps: 2 });
      await t.sleep(250);
      const lit = await probe(target, selector, index);
      await away();
      const after = await probe(target, selector, index);
      t.check(Boolean(lit && after) && lit.fill !== rest.fill && after.fill === rest.fill && after.running === 0 && after.declared.length === 0 && rest.declared.length === 0,
        `${label}: the gray comes at once and goes at once, no transition of a fill or a color`, JSON.stringify({ rest, lit, after }));
      return { rest, lit, after };
    };
    const tint = (fill) => fill.match(/[\d.]+/g).map(Number);

    const body = `<p>前文</p>
    <p><button class="doc-button" type="button">查看详情</button></p>
    <div class="doc-filter-row" role="group" aria-label="状态筛选">
      <button class="doc-filter-button" type="button" aria-pressed="true">全部</button>
      <button class="doc-filter-button" type="button" aria-pressed="false">待复核</button>
      <button class="doc-filter-button" type="button" aria-pressed="false">已完成</button>
    </div>
    <div class="doc-code" data-language="ts"><div class="doc-code-title">a.ts</div><pre><code>const a = 1;
const b = 2;
export { a, b };</code></pre></div>
    <section class="doc-sheet-shell" data-doc-sheets="lone" aria-label="示例">
      <div class="doc-sheet-tabs" role="tablist" aria-label="示例">
        <button class="doc-sheet-tab" type="button" id="lone-a-tab" data-sheet-tab="a" aria-controls="lone-a">甲</button>
        <button class="doc-sheet-tab" type="button" id="lone-b-tab" data-sheet-tab="b" aria-controls="lone-b">乙</button>
      </div>
      <div id="lone-a" data-doc-sheet="a" role="tabpanel" aria-labelledby="lone-a-tab"><p>甲的内容</p></div>
      <div id="lone-b" data-doc-sheet="b" role="tabpanel" aria-labelledby="lone-b-tab"><p>乙的内容</p></div>
    </section>
    <p>后文</p>`;
    await t.agentEdit(pageOf("单独的按钮", body));
    await t.open();
    await page.waitForFunction(() => document.querySelector(".doc-button") && document.querySelector(".doc-code-language") && document.documentElement.hasAttribute("data-ge-editing"), { polling: 50, timeout: 15000 });
    await t.sleep(300);

    // The kit's plain button: back to its quiet gray (not to none) with no line, 36 high; the filter's: no line, 30 high,
    // the chosen one on gray, not the accent's blue.
    const plain = await lone(page, ".doc-button", "a document's plain button");
    t.check(plain?.rest.line === "0px 0px 0px 0px" && plain.rest.height === 36 && !/rgba\(\d+, \d+, \d+, 0\)/.test(plain.rest.fill), "the plain button: no line, 36 high, resting on its gray fill", JSON.stringify(plain?.rest));
    const filter = await lone(page, ".doc-filter-button", "a filter's button (not chosen)", { index: 1, off: ".doc-filter-button" });
    t.check(filter?.rest.line === "0px 0px 0px 0px" && filter.rest.height === 36, "the filter's button: no line, 36 high as before (the page's 26px line and 5px padding each side; the line it had was in 4px and 1px)", JSON.stringify(filter?.rest));
    const chosen = await probe(page, ".doc-filter-button", 0);
    const [red, , blue] = tint(chosen.fill);
    t.check(!/rgba\(\d+, \d+, \d+, 0\)/.test(chosen.fill) && blue - red < 12 && chosen.line === "0px 0px 0px 0px", "the chosen filter's button: on a gray fill, not blue, no line", JSON.stringify(chosen));

    // The editing page's own: a code block's language and copy, a Tabs block's ＋, the page's icon.
    await lone(page, "main .doc-code .doc-code-language", "a code block's language button", { off: "main .doc-code pre" });
    await lone(page, "main .doc-code .doc-code-copy", "a code block's copy button", { off: "main .doc-code pre" });
    const tab = await probe(page, "main .doc-sheet-tab", 0);
    await page.mouse.move(tab.x, tab.y);
    await t.sleep(300);
    await lone(page, ".ge-tab-add:not([data-ge-going])", "a Tabs block's ＋", { off: "main .doc-sheet-tab" });
    await lone(page, "main .doc-header > .doc-icon", "the page's icon", { off: "main .doc-title" });

    // An exported page's 显示 button, and its plain button the same.
    await t.settle();
    const url = t.exportReport();
    const reader = await page.browser().newPage();
    await reader.setViewport({ width: 1280, height: 800 });
    await reader.goto(url, { waitUntil: "load" });
    await reader.waitForSelector("[data-doc-ready]", { timeout: 15000 });
    await lone(reader, ".doc-display-button", "an exported page's 显示 button");
    const exportedPlain = await lone(reader, ".doc-button", "an exported page's plain button");
    t.check(exportedPlain?.rest.line === "0px 0px 0px 0px" && exportedPlain.rest.height === 36, "the exported plain button: no line, 36 high", JSON.stringify(exportedPlain?.rest));
    await reader.close();

    // The workbench's top bar: an icon button, a crumb, the sidebar's toggle.
    await page.goto(`${t.home()}#${t.link()}`, { waitUntil: "load" });
    await page.waitForSelector(".topbar .tb-right .icon-btn", { visible: true, timeout: 20000 });
    await t.sleep(600);
    await lone(page, ".topbar .tb-right .icon-btn", "a lone button of the top bar", { off: { x: 700, y: 420 } });
    await lone(page, ".topbar .crumb", "a crumb of the top bar", { off: { x: 700, y: 420 } });
    await lone(page, ".sb-toggle", "the sidebar's toggle", { off: { x: 700, y: 420 } });

    // A custom page alone: its 添加自定义块.
    t.gallery("page", "new", "home", "首页");
    await page.goto(`${t.home()}pages/home`, { waitUntil: "load" });
    await page.waitForSelector("html[data-doc-drawn]", { timeout: 15000 });
    await page.waitForSelector(".ge-board-add", { timeout: 5000 });
    await t.sleep(400);
    await lone(page, ".ge-board-add", "a custom page's 添加自定义块", { off: { x: 700, y: 600 } });
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
};
