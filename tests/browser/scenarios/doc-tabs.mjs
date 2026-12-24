// A window's document tabs (src/workbench/app/state/tabs.ts, docs/workbench.md "Document tabs"). The kernel alone comes first,
// with no tab bar: docTabsCore drives it through the workbench's own modules as Vite serves them (one instance with the
// app's), the way its entries will. A plain click of the sidebar keeps one tab; an open in a new tab, the same file asked
// again (no second tab), a tab made active again back where the reader left it long after (the place a tab holds does not
// go stale), cycling, closing the active one (its neighbour shown, one frame left), the last one kept, and a page no tab holds
// from its top past RECALL_FOR as before.
import { clickDocRow } from "./studio-places.mjs";

export async function docTabsCore(t, { openHome, frameReady, visibleFrame }) {
  const far = Array.from({ length: 40 }, (_, index) => `  <p data-block-id="tabp${String(index).padStart(3, "0")}">远处的第 ${index} 段，读者停在这里。</p>`).join("\n");
  await t.agentEdit((text) => text.replace("</main>", `${far}\n</main>`));
  await openHome(t);
  t.newReport("another", "另一份报告");
  const key = (slug) => `~${t.project}/${t.fileId(slug)}`;
  const now = () => t.page.evaluate(async () => {
    const { tabsStore } = await import("/src/workbench/app/state/tabs.ts");
    const { navStore } = await import("/src/workbench/app/state/navigation.ts");
    const { tabs, active } = tabsStore.get();
    return {
      tabs: tabs.map((tab) => tab.target.slug), ids: tabs.map((tab) => tab.id), active: tabs.findIndex((tab) => tab.id === active),
      current: navStore.get().current?.slug ?? null, frames: document.querySelectorAll("iframe.report-frame:not([data-warm])").length,
    };
  });
  const call = (name, ...args) => t.page.evaluate(async (name, args) => (await import("/src/workbench/app/state/navigation.ts"))[name](...args), name, args);
  const derived = (state) => state.current === state.tabs[state.active];
  // The first block whose top is in the window: its id and how far down it stands.
  const place = async () => (await visibleFrame(t)).evaluate(() => {
    for (const node of document.querySelectorAll("main [data-block-id]")) {
      const box = node.getBoundingClientRect();
      if (box.height > 0 && box.top >= 0) return { id: node.getAttribute("data-block-id"), at: Math.round(box.top), y: Math.round(scrollY) };
    }
    return null;
  });
  const settled = async () => {
    for (let tries = 0; tries < 40; tries += 1) {
      if ((await now()).frames === 1) return;
      await t.sleep(150);
    }
  };

  let state = await now();
  t.check(state.tabs.length === 1 && state.tabs[0] === key("sample") && derived(state), "the workbench opened: one tab, what is open its page", JSON.stringify(state));
  await clickDocRow(t, "another");
  await frameReady(t, "another");
  await clickDocRow(t, "sample");
  await frameReady(t, "sample");
  state = await now();
  t.check(state.tabs.length === 1 && state.current === key("sample") && derived(state), "plain clicks in the sidebar: still one tab, the page changed in it", JSON.stringify(state));

  // The reader far down the sample.
  await (await visibleFrame(t)).evaluate(() => {
    const target = document.querySelector('main [data-block-id="tabp030"]');
    scrollTo(0, Math.round(target.getBoundingClientRect().top + scrollY - 41));
  });
  await t.sleep(500);
  const before = await place();
  t.check(Boolean(before) && before.y > 300, "the reader far down the document", JSON.stringify(before));

  // A new tab: the other document beside it.
  t.check(await call("openReport", key("another"), { intent: "new" }), "an open in a new tab");
  await frameReady(t, "another");
  await settled();
  state = await now();
  t.check(state.tabs.length === 2 && state.active === 1 && state.current === key("another") && derived(state) && state.frames === 1, "two tabs, the new one right of it and active, one frame", JSON.stringify(state));
  await call("openReport", key("another"), { intent: "new" });
  state = await now();
  t.check(state.tabs.length === 2 && state.active === 1, "the same file in a new tab again: no second tab", JSON.stringify(state));

  // Long after (the workbench's clock half an hour on), back to the first tab: where the reader left it.
  await t.page.evaluate(() => {
    window.__tabsRealNow = Date.now;
    const skew = { by: 30 * 60 * 1000 };
    window.__tabsSkew = skew;
    Date.now = () => window.__tabsRealNow() + skew.by;
  });
  try {
    t.check(await call("switchTab", state.ids[0]), "back to the first tab");
    await frameReady(t, "sample");
    await settled();
    await t.sleep(900);
    const back = await place();
    state = await now();
    t.check(back?.id === before.id && Math.abs(back.at - before.at) <= 3, "past RECALL_FOR, the tab's page where the reader left it: a tab's place does not go stale", JSON.stringify({ before, back }));
    t.check(state.active === 0 && state.current === key("sample") && derived(state) && state.frames === 1, "the first tab active, one frame", JSON.stringify(state));

    // Cycling by place, both ends joined.
    t.check(await call("cycleTab", 1), "on to the next tab");
    await frameReady(t, "another");
    state = await now();
    t.check(state.active === 1 && derived(state), "the second", JSON.stringify(state));
    await call("cycleTab", 1);
    await frameReady(t, "sample");
    state = await now();
    t.check(state.active === 0 && derived(state), "on from the last: the first", JSON.stringify(state));

    // Closing the active tab: the one right of it shown, the tab gone; the last one is not closed.
    t.check(await call("closeTab", state.ids[0]), "the active tab closed");
    await frameReady(t, "another");
    await settled();
    state = await now();
    t.check(state.tabs.length === 1 && state.current === key("another") && derived(state) && state.frames === 1, "its neighbour shown, one tab, one frame", JSON.stringify(state));
    t.check(!(await call("closeTab", state.ids[0])), "the only tab: not closed (a window keeps one)");
    t.check(!(await call("cycleTab", 1)), "and nothing to cycle to");

    // A page no tab holds: as before tabs, back to it from the sidebar past RECALL_FOR, from its top.
    await t.page.evaluate(() => { window.__tabsSkew.by += 60 * 60 * 1000; });
    await clickDocRow(t, "sample");
    await frameReady(t, "sample");
    await t.sleep(700);
    const top = await place();
    state = await now();
    t.check(top?.y === 0 && state.tabs.length === 1 && derived(state), "a page left in its tab, back past RECALL_FOR: from its top, still one tab", JSON.stringify({ top, state }));
  } finally {
    await t.page.evaluate(() => { if (window.__tabsRealNow) Date.now = window.__tabsRealNow; }).catch(() => {});
  }
}
