// What a document's notices look like since 0.5.2 (0.5.2; docs/workbench.md "A document's notices"): no line takes a
// row between the top bar and the page; the reason is said once at the bottom (the workbench's toast) and kept at the foot of the
// top bar's ··· (.tb-file-state), with 添加所在的文件夹 / 文件夹设置… beside 在文件夹中显示. Shared by looseNearbyNote,
// folderOpenPassed and sidebarAllFiles.

// Every toast the workbench shows from now on, in the order shown ({ text, action }), recorded by the page itself: a toast lasts
// 2 to 5 seconds and a page may take longer to load than that. Installed for this document and any loaded later.
export async function watchToasts(t) {
  const install = () => {
    if (window.__toastsSeen) return;
    window.__toastsSeen = [];
    let was = false;
    const note = () => {
      const node = document.querySelector(".toast.show");
      if (!node) { was = false; return; }
      const text = node.querySelector("span")?.textContent ?? "";
      const action = node.querySelector("button")?.textContent ?? null;
      const last = window.__toastsSeen.at(-1);
      if (!was || !last || last.text !== text || last.action !== action) window.__toastsSeen.push({ text, action });
      was = true;
    };
    new MutationObserver(note).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class"] });
  };
  await t.page.evaluateOnNewDocument(install);
  await t.page.evaluate(install);
}

/** The toasts recorded so far (watchToasts). */
export const toastsSeen = (t) => t.page.evaluate(() => window.__toastsSeen ?? []);

/** How many toasts said `text`. */
export const toldTimes = async (t, text) => (await toastsSeen(t)).filter((one) => one.text === text).length;

/**
 * The focused pane's top bar ···: { items: [{ label, tip }], state } (state: the words at its foot saying the document's state, or
 * null), the menu closed again. null when there is no ··· to open.
 */
export async function moreState(t) {
  const opened = await t.page.evaluate(() => {
    const pane = document.querySelector(".report-pane.focused") ?? document.querySelector(".report-pane");
    const button = pane?.querySelector('.tb-right [aria-label="操作"]');
    if (!button) return false;
    button.click();
    return true;
  });
  if (!opened) return null;
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 }).catch(() => {});
  const shown = await t.page.evaluate(() => {
    const menu = [...document.querySelectorAll(".menu")].at(-1);
    if (!menu) return null;
    return {
      items: [...menu.querySelectorAll(".menu-item")].map((item) => ({ label: item.querySelector(".mi-label")?.textContent ?? "", tip: item.getAttribute("data-tip") })),
      state: menu.querySelector(".tb-file-state")?.textContent ?? null,
    };
  });
  await t.press("Escape");
  await t.sleep(200);
  return shown;
}

/** Nothing between the focused pane's top bar and its page: the page's area starts right under the bar (no line of a note). */
export const pageUnderBar = (t) => t.page.evaluate(() => {
  const pane = document.querySelector(".report-pane.focused") ?? document.querySelector(".report-pane");
  const bar = pane?.querySelector(":scope > .topbar");
  const view = pane?.querySelector(":scope > .report-view");
  if (!bar || !view) return false;
  return bar.nextElementSibling === view && Math.abs(view.getBoundingClientRect().top - bar.getBoundingClientRect().bottom) < 1 && !document.querySelector(".unlisted-note, .loose-note");
});

/**
 * Until no toast shows (one whose words and button are the same as the next's stays in place when replaced, so the page's record
 * would not tell the two apart): before opening a document whose toast would say the same as the one still showing.
 */
export const toastGone = (t, waitFor) => waitFor(t, () => t.page.evaluate(() => !document.querySelector(".toast.show")), 8000);
