// A browser scenario of what a menu, a bar or a card does as the pointer leaves one of its options: the gray under
// it goes at once, no fade, so that options the pointer sweeps across leave no trail (spread into scenarios.mjs).
import { TASKS } from "./database.mjs";

// The report's page written anew: its icon, its title and `body`, no script of its own.
const pageOf = (title, body) => (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><div class="doc-icon">🎯</div><h1 class="doc-title">${title}</h1></header>
    ${body}
  </main>`);

export const hoverOutScenarios = {
  // In every menu and card the gray under an option goes at once as the pointer leaves it for the next (the user's
  // 2026-11-30: the sidebar's rows lost it at once, a menu's faded, 延迟消失感觉有点乱): a database's menu, the page
  // icon's picker (its tabs and its cells), the format bar's tools, an exported page's 显示 menu, the workbench's menus
  // (a page row's menu); a lone button of the top bar still fades as it goes. Each read the moment the
  // pointer has left it: no transition of its fill running, its fill back to none.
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

    // The workbench: a page row's menu (its right click); the top bar's lone button fades still.
    await page.goto(t.home(), { waitUntil: "load" });
    await page.waitForSelector('.row[data-scope="tree"]', { timeout: 20000 });
    await t.sleep(500);
    const row = await middle(page, '.row[data-scope="tree"]', 0);
    await page.mouse.click(row.x, row.y, { button: "right" });
    await page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    await t.sleep(250);
    await sweep(page, ".menu .menu-item:not(.off)", "the workbench's menu of a page row");
    await t.press("Escape");
    await t.sleep(300);
    const lone = await page.evaluate(() => {
      const button = [...document.querySelectorAll(".topbar .icon-btn")].find((node) => node.getClientRects().length > 0 && !node.closest(".menu"));
      return button ? getComputedStyle(button).transitionDuration : null;
    });
    t.check(lone !== null && /0\.1s/.test(lone), "a lone button of the top bar: its gray still fades over 100ms as it goes", String(lone));
    t.check(t.takeErrors().length === 0, "no errors on the page");
  },
};
