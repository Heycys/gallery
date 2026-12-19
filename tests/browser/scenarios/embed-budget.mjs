import path from "node:path";
import { startSdkHost } from "../../fixtures/embed-host/host-v2.mjs";
import { bundleOf } from "../../fixtures/embed-host/host.mjs";
import { markdownOfSize } from "../../fixtures/formats/generate.mjs";

// The embed's budgets, held loosely (H20 `host-measure` of the multi-host plan; the probe that measures them is
// tests/probes/embed-measure.mjs, docs/testing.md): what a host's panel costs the reader in time and memory, with bounds a busy machine
// still keeps. Each bound here is a multiple of what a run read on such a machine (LOADED and TIMES below say which), set wide because
// this scenario runs beside other scenarios, and the studio's server is Vite's (its first page of a kind is made of modules it
// transforms: the numbers of a release, which the probe reads with --release, are lower). A bound that fails says what was read, and
// the scenario says what it read in a line at its end.
//   embedBudget  a host of the SDK (tests/fixtures/embed-host/host-v2.mjs) beside the studio's server, its page the scenario's page:
//                a snapshot of a Markdown of 1 MB shown (ready, its first content drawn), its page's JS heap (after a collection) a
//                share of what the megabytes of the text would be; a snapshot of a text of 19.4 MB (a window of its lines: ready, the
//                heap a window's), hidden and shown again and put at a line, left (prepareClose); a buffer of the host's memory (a
//                Markdown of 1 MB, its source) opened to edit and typed in (each key's time to the frame after it, and the words in the
//                host's memory in the end); then panels opened and let go again, three at once, a dozen times: the page's frames,
//                documents and nodes back to where they were after the third cycle, its JS heap no more than a share above, no frame
//                of the host's page left in it, every disposed panel's address answering nothing.

// Each bound on a time is what a run read on a busy machine (the studio's server is Vite's, the machine ran other work: the CPU 60 to
// 90% busy, 4 to 7 GB of memory free) times TIMES, and no less than a floor (a reading of a few hundred ms moves by seconds when
// the machine stalls). A bound on a size is a share of what the megabytes of the text would be (the page's JS heap with the
// Markdown of 1 MB shown read 28.8 MB; with the text of 19.4 MB, a window of its lines, 3.1 MB: its whole would be tens of megabytes
// of UTF-16 and a node for each line shown); a bound on a count (frames, documents) is exact: a panel let go is gone.
// (The worst of the four runs that said what they read; the keys' p95 read 13.5, 32, 199 and 756 ms in them: a machine that is busy moves it by fifty times.)
const LOADED = { mdReadyMs: 25_100, textReadyMs: 540, leaveMs: 165, hiddenShownMs: 165, keyToFrameP95Ms: 756, savedMs: 450 };
const TIMES = 4;
const slack = (ms, floor = 5_000) => Math.max(floor, ms * TIMES);
const BUDGET = {
  mdReadyMs: slack(LOADED.mdReadyMs), // a Markdown of 1 MB, rendered, ready
  textReadyMs: slack(LOADED.textReadyMs), // a text of 19.4 MB, a window of its lines, ready
  leaveMs: slack(LOADED.leaveMs), // prepareClose of a panel that is read only
  hiddenShownMs: slack(LOADED.hiddenShownMs), // hidden, shown, put at a line (reveal answered)
  keyToFrameP95Ms: slack(LOADED.keyToFrameP95Ms, 500), // a key in the buffer's text surface to the frame after it (p95)
  savedMs: slack(LOADED.savedMs), // the last key to its words in the host's memory
  mdHeapMB: 100, // the page's JS heap with the Markdown shown, megabytes (the page's own, host page and frame together)
  textHeapMB: 40, // the same with the text of 19.4 MB shown (a window's, not the text's)
  cycleHeapGrowthMB: 10, // the page's JS heap after the last cycle over the third's (it read 0.2 MB in fifty cycles of the probe)
  cycleNodesGrowth: 100, // the page's DOM nodes (a few hundred at rest; a taken-away slot kept would be nine a panel)
};
const CYCLES = 12;
const WARM = 3;
const MB = 1024 * 1024;

const heapOf = async (cdp) => {
  await cdp.send("HeapProfiler.collectGarbage").catch(() => {});
  const { metrics } = await cdp.send("Performance.getMetrics");
  const at = (name) => metrics.find((each) => each.name === name)?.value ?? null;
  return { heapMB: Math.round((at("JSHeapUsedSize") / MB) * 10) / 10, nodes: at("Nodes"), documents: at("Documents"), frames: at("Frames"), listeners: at("JSEventListeners") };
};

// Panel `of` (a bundle) shown in slot `slot` of the host's page: { ms (the host's call to the SDK's open answered), summary }.
async function show(t, host, slot, made, options) {
  const began = Date.now();
  const summary = await t.page.evaluate((slot, made, options) => window.sdkHost.show(slot, made, options), slot, made, options);
  return { ms: Date.now() - began, summary };
}
async function snapshotPanel(host, bundle) {
  const made = await host.panel(bundle, { actions: ["view", "quote"] });
  if (made.status !== 201) throw new Error(`a panel: ${made.status} ${JSON.stringify(made.json)}`);
  return made.json;
}
// A panel let go as a host lets it go: its leaving asked, the frame taken away, the panel disposed, its grant revoked.
async function leave(t, host, slot, made, { prepare = true } = {}) {
  let ms = null;
  if (prepare) {
    const began = Date.now();
    await t.page.evaluate((slot) => window.sdkHost.prepareClose(slot, "close"), slot);
    ms = Date.now() - began;
  }
  await t.page.evaluate((slot) => window.sdkHost.close(slot), slot);
  await host.dispose(made.panel);
  if (made.grant?.id) await host.revoke({ grant: made.grant.id });
  return ms;
}
// The surface of a panel's frame typed in at its end (run in the page): the keys' time to the frame after each.
const WATCH_KEYS = () => {
  window.__beat = { afterKey: [] };
  addEventListener("keydown", (event) => {
    const began = event.timeStamp;
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => window.__beat.afterKey.push(performance.now() - began);
      channel.port2.postMessage(0);
    });
  }, true);
};
const percentile95 = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : null;
};

export async function embedBudget(t) {
  const reads = {}; // what each bound was checked against, said in one line at the end (a check says its reading only when it fails)
  const host = await startSdkHost({ gallery: { port: t.port, data: path.join(t.root, "data") }, name: "embedBudget" });
  const cdp = await t.page.createCDPSession();
  try {
    await cdp.send("Performance.enable");
    await t.page.goto(host.page, { waitUntil: "load" });
    await t.page.waitForFunction(() => window.sdkHost?.ready === true, { timeout: 30_000 });
    // (The element's handle is let go at once: a handle of an iframe that is taken away keeps the slot's detached nodes alive, which the cycles below would count as the page's growth.)
    const frameOf = async (slot) => {
      const handle = await t.page.$(`iframe[title="${slot}"]`);
      if (!handle) return null;
      try {
        return (await handle.contentFrame()) ?? null;
      } finally {
        await handle.dispose().catch(() => {});
      }
    };
    const base = await heapOf(cdp);
    reads.base = base;

    // A Markdown of 1 MB, a snapshot, rendered.
    const mdBytes = Buffer.from(markdownOfSize(1 * MB), "utf8");
    const md = bundleOf({ id: "budget-md", path: "docs/budget.md", source: mdBytes, format: "markdown" });
    const mdPanel = await snapshotPanel(host, md);
    const shownMd = await show(t, host, "md", mdPanel, { mode: "read" });
    const mdFrame = await frameOf("md");
    const mdText = await mdFrame?.evaluate(() => document.querySelectorAll("main h1, main h2, main p").length).catch(() => 0);
    t.check(shownMd.summary?.state === "ready" && mdText > 10 && shownMd.ms <= BUDGET.mdReadyMs, "a Markdown of 1 MB shown read only: ready, its first blocks drawn, within the budget", JSON.stringify({ ms: shownMd.ms, budget: BUDGET.mdReadyMs, blocks: mdText, state: shownMd.summary?.state }));
    reads.md = { readyMs: shownMd.ms, blocks: mdText };
    await t.sleep(500);
    const withMd = await heapOf(cdp);
    reads.md.heapMB = withMd.heapMB;
    t.check(withMd.heapMB <= BUDGET.mdHeapMB, "the page's JS heap with it open within the budget", JSON.stringify({ base: base.heapMB, withMd: withMd.heapMB, budget: BUDGET.mdHeapMB }));
    const leftMd = await leave(t, host, "md", mdPanel);
    reads.md.leaveMs = leftMd;
    t.check(leftMd <= BUDGET.leaveMs, "its leaving (prepareClose) of a panel read only within the budget", JSON.stringify({ ms: leftMd, budget: BUDGET.leaveMs }));

    // A text of 19.4 MB, a snapshot: a window of its lines.
    const lines = [];
    let size = 0;
    for (let n = 1; size < 19_400_000; n++) {
      const line = n % 997 === 0 ? `第 ${n} 行：长一些的一行，${"数据".repeat(60)}` : `第 ${n} 行：日志 ${n % 13} 条，状态 ok，耗时 ${n % 211} ms`;
      lines.push(line);
      size += Buffer.byteLength(line, "utf8") + 1;
    }
    const text = bundleOf({ id: "budget-text", path: "logs/budget.log", source: Buffer.from(lines.join("\n"), "utf8"), format: "text" });
    lines.length = 0;
    const textPanel = await snapshotPanel(host, text);
    const shownText = await show(t, host, "text", textPanel, { mode: "read" });
    t.check(shownText.summary?.state === "ready" && shownText.ms <= BUDGET.textReadyMs, "a text of 19.4 MB shown read only: ready within the budget", JSON.stringify({ ms: shownText.ms, budget: BUDGET.textReadyMs, state: shownText.summary?.state, lines: shownText.summary?.ready?.lines }));
    reads.text = { readyMs: shownText.ms, lines: shownText.summary?.ready?.lines };
    await t.sleep(500);
    const withText = await heapOf(cdp);
    reads.text.heapMB = withText.heapMB;
    t.check(withText.heapMB <= BUDGET.textHeapMB, "the page's JS heap with it open a window's, within the budget", JSON.stringify({ base: base.heapMB, withText: withText.heapMB, budget: BUDGET.textHeapMB }));
    // Hidden and shown again, put at a line.
    await t.page.evaluate(() => window.sdkHost.visibility("text", true));
    await t.sleep(200);
    const began = Date.now();
    await t.page.evaluate(() => window.sdkHost.visibility("text", false));
    const placed = await t.page.evaluate(() => window.sdkHost.reveal("text", { line: 250_000 }));
    const swapMs = Date.now() - began;
    reads.text.hiddenShownMs = swapMs;
    t.check(placed?.state === "place" && swapMs <= BUDGET.hiddenShownMs, "hidden, shown again and put at a line within the budget", JSON.stringify({ ms: swapMs, budget: BUDGET.hiddenShownMs, state: placed?.state, line: placed?.place?.line }));
    const leftText = await leave(t, host, "text", textPanel);
    reads.text.leaveMs = leftText;
    t.check(leftText <= BUDGET.leaveMs, "its leaving within the budget", JSON.stringify({ ms: leftText, budget: BUDGET.leaveMs }));

    // A buffer of the host's memory (a Markdown), its source opened to edit and typed in.
    const doc = "docs/budget-buffer.md";
    host.memory.files.set(doc, mdBytes.toString("utf8"));
    const put = await host.memory.put(doc);
    t.check(put.status === 201 || put.status === 200, "a buffer of 1 MB put", JSON.stringify({ status: put.status, json: put.json }));
    const buffer = await host.memory.panel(doc, { actions: ["view", "quote", "edit"], view: "source" });
    const bufferPanel = { ...buffer.json, grant: buffer.grant };
    const shownBuffer = await show(t, host, "buffer", bufferPanel, { mode: "edit", doc });
    t.check(shownBuffer.summary?.state === "ready" && shownBuffer.summary.ready?.mode === "edit", "the buffer opened to edit", JSON.stringify({ ms: shownBuffer.ms, state: shownBuffer.summary?.state, mode: shownBuffer.summary?.ready?.mode, edit: shownBuffer.summary?.ready?.actions?.edit }));
    if (shownBuffer.summary?.ready?.mode === "edit") {
      const frame = await frameOf("buffer");
      await frame.waitForSelector(".cm-content", { timeout: 20_000 });
      await frame.focus(".cm-content");
      await t.page.keyboard.down("Control");
      await t.page.keyboard.press("End");
      await t.page.keyboard.up("Control");
      await t.sleep(300);
      await frame.evaluate(WATCH_KEYS);
      const typed = "abcdefghij".repeat(3);
      await t.page.keyboard.type(typed, { delay: 40 });
      const last = Date.now();
      let saved = null;
      while (Date.now() - last < BUDGET.savedMs) {
        if ((host.memory.files.get(doc) ?? "").includes(typed)) {
          saved = Date.now() - last;
          break;
        }
        await t.sleep(100);
      }
      const keys = await frame.evaluate(() => window.__beat.afterKey);
      const p95 = percentile95(keys);
      reads.buffer = { readyMs: shownBuffer.ms, keys: keys.length, keyToFrameP95Ms: p95 === null ? null : Math.round(p95 * 10) / 10, keyToFrameMaxMs: keys.length ? Math.round(Math.max(...keys) * 10) / 10 : null, savedMs: saved };
      t.check(keys.length === typed.length && p95 !== null && p95 <= BUDGET.keyToFrameP95Ms, "its keys' time to the frame after them (p95) within the budget", JSON.stringify({ keys: keys.length, p95, budget: BUDGET.keyToFrameP95Ms }));
      t.check(saved !== null, "what was typed in the host's memory within the budget", JSON.stringify({ savedMs: saved, budget: BUDGET.savedMs }));
    }
    await leave(t, host, "buffer", bufferPanel, { prepare: false });
    await host.memory.drop(doc);

    // Panels opened and let go again: three at once (the Markdown, a text of 3 MB, a buffer), a dozen times.
    const small = bundleOf({ id: "budget-md-small", path: "docs/small.md", source: markdownOfSize(300 * 1024), format: "markdown" });
    const mid = bundleOf({ id: "budget-text-mid", path: "logs/mid.log", source: Buffer.from(Array.from({ length: 50_000 }, (_, at) => `第 ${at + 1} 行：日志，状态 ok，耗时 ${at % 211} ms`).join("\n"), "utf8"), format: "text" });
    const smallSnapshot = (await host.push(small)).json.snapshot;
    const midSnapshot = (await host.push(mid)).json.snapshot;
    const gone = [];
    let after = null;
    let reference = null;
    for (let cycle = 1; cycle <= CYCLES; cycle++) {
      const shown = [];
      for (const [slot, snapshot] of [["small", smallSnapshot], ["mid", midSnapshot]]) {
        const made = await snapshotPanel(host, snapshot);
        shown.push({ slot, made, summary: (await show(t, host, slot, made, { mode: "read" })).summary });
      }
      host.memory.files.set(doc, mdBytes.toString("utf8").slice(0, 300 * 1024));
      await host.memory.put(doc);
      const buf = await host.memory.panel(doc, { actions: ["view", "quote", "edit"], view: "source" });
      const made = { ...buf.json, grant: buf.grant };
      shown.push({ slot: "buf", made, summary: (await show(t, host, "buf", made, { mode: "edit", doc })).summary });
      for (const each of shown) {
        await leave(t, host, each.slot, each.made);
        gone.push(each.made.address);
      }
      await host.memory.drop(doc);
      if (cycle === WARM) reference = await heapOf(cdp);
    }
    await t.sleep(500);
    after = await heapOf(cdp);
    reads.cycles = { cycles: CYCLES, reference, after };
    t.check(reference && after.frames <= reference.frames && after.documents <= reference.documents + 1, "panels opened and let go a dozen times: the page's frames and documents back to where they were", JSON.stringify({ reference, after }));
    t.check(reference && after.heapMB - reference.heapMB <= BUDGET.cycleHeapGrowthMB && after.nodes - reference.nodes <= BUDGET.cycleNodesGrowth, "…its JS heap and DOM nodes not grown past the budget", JSON.stringify({ reference, after, budget: { heapMB: BUDGET.cycleHeapGrowthMB, nodes: BUDGET.cycleNodesGrowth } }));
    t.check((await t.page.evaluate(() => window.sdkHost.slots().length)) === 0 && (await t.page.$$("iframe")).length === 0, "…no slot and no frame of the host's page left", JSON.stringify({ slots: await t.page.evaluate(() => window.sdkHost.slots()) }));
    const answers = await Promise.all(gone.slice(-9).map((address) => fetch(address).then((response) => response.status, () => 0)));
    t.check(answers.every((status) => status === 404 || status === 403 || status === 410 || status === 0), "…the last cycle's panels' addresses answer nothing", JSON.stringify({ statuses: answers }));
  } finally {
    console.log(`  read ${JSON.stringify(reads)}`);
    await cdp.detach().catch(() => {});
    await host.close();
  }
}
