// Navigation should survive changing input device, viewport and sidebar width.
export async function workbenchNavigation(t, { openHome }) {
  const { page } = t;
  await openHome(t);
  const initial = page.viewport();
  const visible = async selector => {
    await page.waitForFunction(s => document.activeElement?.matches(s) && getComputedStyle(document.activeElement).visibility === "visible", {}, selector);
    t.check(true, "keyboard focus visible on " + selector);
  };
  t.check(!await page.$('.sb-resizer[tabindex="0"]'), "the original drag handle doesn't add a keyboard stop");
  await page.focus(".sb-toggle");
  await page.keyboard.press("Enter");
  await visible(".tb-menu");
  await page.keyboard.press("Enter");
  await visible(".sb-toggle");
  const scroll = await page.evaluate(() => {
    const list = document.querySelector(".sb-scroll");
    return [document.getElementById("sidebar").getBoundingClientRect().right - list.getBoundingClientRect().right, list.scrollWidth - list.clientWidth];
  });
  t.check(scroll.every(n => n === 0), "the scroll area ends at the sidebar edge without horizontal scrolling", JSON.stringify(scroll));
  await page.setViewport({ ...initial, width: 375, height: 740 });
  await page.waitForSelector(".sidebar.mobile");
  await page.focus(".tb-menu");
  await page.keyboard.press("Enter");
  await visible(".sb-toggle");
  await page.keyboard.press("Escape");
  await visible(".tb-menu");
  await page.setViewport(initial);
}

// Both endpoints are local. Refuse each one in turn in this tab and check what a retry actually asks for.
export async function workbenchSearchRecovery(t) {
  const { page } = t;
  t.newReport("reading", "阅读清单");
  await page.goto(t.home(), { waitUntil: "load" });
  await page.waitForSelector(".doc-start-folder", { timeout: 12000 });
  t.check(await page.$eval(".doc-start", node => node.innerText.includes("reading") && !node.innerText.includes("还没有文档")), "a workspace with documents under collapsed folders is not empty");
  await page.evaluate(() => [...document.querySelectorAll(".doc-start-folder")].find(node => node.innerText.includes("reading")).click());
  await page.waitForSelector(".doc-start-file:not(.doc-start-folder)");
  t.check(await page.$eval(".doc-start", node => node.innerText.includes("reading")), "choosing a folder reveals its documents on demand");
  await page.evaluate(() => {
    const original = window.fetch;
    const state = window.searchTest = { fail: ["search", "names"], calls: { search: 0, names: 0 }, original };
    window.fetch = (request, ...args) => {
      const url = new URL(request.url ?? request, location.href);
      const path = url.pathname.split("/").at(-1);
      if (Object.hasOwn(state.calls, path) && url.searchParams.get("q")) {
        state.calls[path]++;
        if (state.fail.includes(path)) return Promise.resolve(Response.json({ ok: false, reason: "offline" }));
      }
      return original.call(window, request, ...args);
    };
  });
  const initial = page.viewport();
  try {
    await page.click(".doc-start-search");
    await page.waitForSelector(".search-bar input:focus");
    t.check(await page.$eval(".search-list", list => !list.textContent.includes("没有找到")), "search before typing is not a failed search");
    t.check(!await page.$(".search-panel kbd, .search-keys"), "search needs no shortcut hints");
    await page.keyboard.type("reading");
    await page.waitForSelector(".search-error button");
    t.check(await page.$eval(".search-panel", n => n.innerText.includes("搜索暂时不可用") && !n.innerText.includes("没有找到")), "unavailable is different from no results");
    await page.evaluate(() => { window.searchTest.fail = ["search"]; });
    await page.click(".search-error button");
    await page.waitForSelector(".search-item.file");
    await page.waitForSelector(".search-error button");
    t.check(await page.$eval(".search-error", n => n.innerText.includes("文档内容")), "file matches stay when only text search fails");
    await page.evaluate(() => { window.searchTest.fail = []; });
    await page.click(".search-error button");
    await page.waitForSelector('.search-list[aria-busy="false"]');
    const retry = await page.evaluate(() => ({
      ...window.searchTest.calls, value: document.activeElement?.value, failed: !!document.querySelector(".search-error"),
    }));
    t.check(retry.names === 2 && retry.search === 3 && retry.value === "reading" && !retry.failed,
      "only the failed request is retried, with the query intact and focused", JSON.stringify(retry));
    await page.keyboard.type("zzz");
    await page.keyboard.press("Enter");
    t.check(!!await page.$(".search-bar input"), "Enter during the debounce does not open a result of the previous query");
    await page.click(".search-clear");
    t.check(await page.$eval(".search-bar input", input => !input.value && input === document.activeElement), "clear keeps focus in search");
    await page.setViewport({ ...initial, width: 380, height: 740 });
    const cross = () => page.$eval(".search-bar .icon-btn", button => {
      const rect = button.querySelector("svg").getBoundingClientRect();
      return [rect.x, rect.y, rect.width, rect.height, button.offsetWidth, button.offsetHeight];
    });
    const before = await cross();
    await page.keyboard.type("a");
    const typed = await cross();
    await page.click(".search-clear");
    t.check(before.join() === typed.join() && before.join() === (await cross()).join() && before[4] >= 44 && before[5] >= 44,
      "compact search: close and clear have one size and position", JSON.stringify({ before, typed }));
    await page.setViewport(initial);
    await page.keyboard.press("Escape");
    await page.waitForSelector(".doc-start-search:focus");
    await page.click(".doc-start-file");
    await page.waitForSelector(".row.folder-doc.selected");
    t.check(!await page.$(".doc-start"), "a file chosen on the start page opens in the workspace");
  } finally {
    if (page.viewport().width !== initial.width) await page.setViewport(initial);
    await page.evaluate(() => { window.fetch = window.searchTest.original; delete window.searchTest; });
  }
}

export async function workbenchTransient(t, { openHome, blankMenuPick }) {
  await openHome(t);
  const { page } = t;
  const initial = page.viewport();
  await page.click('.tb-right [aria-label="操作"]');
  await page.waitForSelector(".menu");
  const pairs = () => page.$$eval(".mi-pair .mi-label", rows => rows.map(row => row.textContent));
  const defaults = await pairs();
  t.check(defaults.join() === "复制页面内容,复制底稿路径,切换为源码视图", "three paired commands", JSON.stringify(defaults));
  t.check(await page.$$eval(".mi-swap", buttons => buttons.length === 3 && buttons.every(button => {
    // Measure the layout independently of the menu's opening scale animation.
    const icon = getComputedStyle(button.querySelector("svg"));
    return icon.width === "16px" && icon.height === "16px" && button.offsetWidth >= 24 && button.offsetHeight >= 24;
  })), "smaller alternate icons keep their full click targets");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  t.check((await pairs())[0] === "复制为富文本", "right arrow changes the command without running it");
  await page.keyboard.press("ArrowLeft");
  for (const button of await page.$$(".mi-swap")) await button.click();
  const alternates = await pairs();
  t.check(alternates.join() === "复制为富文本,复制相对路径,在右侧打开源码", "independent switches keep the menu open", JSON.stringify(alternates));
  for (const key of ["End", "Home"]) {
    await page.keyboard.press(key);
    const reached = await page.$eval(".menu", (menu, key) => {
      const rows = [...menu.querySelectorAll(".menu-item:not(.off)")];
      const active = document.getElementById(menu.getAttribute("aria-activedescendant"));
      return active?.matches(".active") && active === rows.at(key === "End" ? -1 : 0);
    }, key);
    t.check(reached, key + " selects and announces the matching row");
  }
  await page.keyboard.press("Escape");
  t.check(await blankMenuPick(t, "导入为 Gallery 文档…"), "import from the blank area of the sidebar");
  await page.waitForSelector(".xf-import");
  await page.setViewport({ ...initial, width: 360, height: 280 });
  const fits = selector => page.$eval(selector, node => {
    const r = node.getBoundingClientRect();
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && node.clientWidth === node.scrollWidth;
  });
  t.check(await fits(".xf-import"), "a short window keeps the whole import dialog in reach");
  t.check(!await page.$(".xf-header, .xf-import-title"), "the dialog starts with the import destination");
  await page.keyboard.press("Escape");
  await page.waitForSelector(".xf-import", { hidden: true });
  await page.setViewport({ ...initial, width: 320, height: 340 });
  await page.evaluate(async () => {
    const { choose } = await import("/src/workbench/app/components/Dialog.tsx");
    void choose({
      title: "转换为纯文本？", message: "部分格式将丢失。选择要继续的操作。", items: Array(12).fill("图片和图注"),
      cancelId: "no", focus: "no",
      actions: [{ id: "no", label: "取消" }, { id: "copy", label: "保留原件并新建副本" }, { id: "yes", label: "继续转换", primary: true }],
    });
  });
  await page.waitForSelector('.dialog [data-choice="no"]:focus');
  t.check(await fits(".dialog") && await fits(".dialog-actions"), "a long confirmation list does not push any of the three buttons off-screen");
  await page.keyboard.press("Escape");
  await page.setViewport(initial);
  await page.evaluate(async () => {
    const { toast } = await import("/src/workbench/app/components/Toast.tsx");
    toast("已移动一项", { action: "撤销", duration: 600 });
  });
  await page.waitForSelector(".toast.show button");
  await page.focus(".toast.show button");
  await t.sleep(720);
  t.check(!!await page.$(".toast.show button:focus"), "the focused undo button stays available past the timeout");
  await page.keyboard.press("Enter");
  t.check(!await page.$(".toast.show"), "the action still dismisses the toast");
}
