import fs from "node:fs/promises";
import path from "node:path";
import { reportBundle, sample, sha256 } from "../../fixtures/embed-host/host.mjs";
import { sdkClient, sdkHostInputs, startSdkHost } from "../../fixtures/embed-host/host-v2.mjs";

// The multi-host acceptance a host of the SDK holds to (docs/folders.md "The mock host", "The SDK"; the multi-host plan's 1.3: A1,
// A2, B1, B4, B6, B7, D1), under the hosts of tests/fixtures/embed-host/host-v2.mjs: each an origin of its own with a key of its own,
// its process speaking to Gallery through the SDK's Node side, its page (index-v2.html) through the built client, writing no word of
// the protocol itself; the reader's quote draft on its page. The browser opens a host's page alone (a second host's in a tab of its
// own).
//   embedSdkHost       a host that does content (a bundle handed in), messages (the SDK), permissions (a grant) and quotes (the SDK's
//                      quoteAsText) and nothing else: ready read only, its document; a reveal of line 120; two characters quoted, their
//                      line, the version shown, as text with its path, its version, its line, its words; the SDK as built of no format
//                      kernel (nothing of src/formats/, src/core/, src/editor/, src/render/, src/server/, no package); the host asked
//                      Gallery for /__gallery/host/v2/* alone, the browser nothing of Gallery's main server; nothing dropped.
//   embedSdkMemory     a host's files in its memory alone (the studio's folder holding other words and another picture under the same
//                      paths): a buffer's panel through the SDK, its words and picture the memory's; opened to edit, typed: the save the
//                      host's process applied to its memory (another version), saved said, clean; the disk's file as it was; a quote of
//                      the new version; a second panel of the buffer (read only) told changed by the host's page, the reader's words
//                      there; the host's own write of another line said changed: the editor shows it, the reader's words kept; nothing
//                      asked of Gallery's main server or of a disk.
//   embedV2Versions    two versions of one path (docs/report.md, its picture of the same name) side by side through the SDK: each its
//                      own words (line 120, line 140) and picture (the bytes the browser got hashed); each switched to its source and
//                      back (open with another view: the page loaded again, one generation on), quoted in each view at its own line, of
//                      its own version, its picture its own still.
//   embedQuoteDraft    three passages added to the draft from the panel's selection (加入草稿), the middle one taken away (移除), a note
//                      written (意见), 发送: what was sent the first and the last passage as quoteAsText wrote them and the note, in that
//                      order, nothing of the middle one; the draft empty after.
//   embedQuotePreview  the preview (预览) the very words sent, character for character (each quote its path, version, lines and
//                      excerpt); the reader's own words written in the preview: those sent, a quote added after them not put in over
//                      them; 重新生成: the draft's again.
//   embedTwoHosts      two hosts (two origins, two keys) hand in the same bytes and show them: each ready, each picture loaded; one's key
//                      revokes and disposes nothing of the other's (the other's panel answers still); one withdraws its snapshot: its
//                      panel the page of a problem (revoked), the other's panel ready again when loaded, its picture and its quote, a new
//                      panel of its own snapshot made; the first can no longer grant the other's snapshot.

const TARGET = "收入比上季度增长 18%，主要来自新签的三家客户。";
const DOC = "docs/report.md";
const countOf = (text) => text.replace(/^﻿/, "").split(/\r\n|\n|\r/).length - (/[\r\n]$/.test(text) ? 1 : 0);

// The browser's requests of a page and its frames, each with what answered it (a picture's bytes hashed as they come).
function watchNetwork(page) {
  const entries = [];
  const of = new Map();
  const pending = new Set();
  const onRequest = (request) => {
    const entry = { url: request.url(), type: request.resourceType(), status: null, sha: null };
    of.set(request, entry);
    entries.push(entry);
  };
  const onResponse = (response) => {
    const entry = of.get(response.request());
    if (!entry) return;
    entry.status = response.status();
    if (entry.type === "image" && entry.status === 200 && !entry.url.startsWith("data:")) {
      const reading = response.buffer().then((bytes) => { entry.sha = sha256(bytes); }, () => {}).finally(() => pending.delete(reading));
      pending.add(reading);
    }
  };
  page.on("request", onRequest);
  page.on("response", onResponse);
  return {
    entries,
    settled: () => Promise.all([...pending]),
    /** The hash of the last picture of panel `made` the browser got whole. */
    picture: (made) => entries.filter((entry) => entry.url.startsWith(`${made.address}r/`) && entry.status === 200 && entry.sha).at(-1)?.sha ?? null,
    stop() {
      page.off("request", onRequest);
      page.off("response", onResponse);
    },
  };
}

// What a scenario does with a host's page (`page`): its window.sdkHost asked, its slots' frames.
const hostPage = (page) => ({
  page,
  show: (slot, made, options = {}) => page.evaluate((slot, made, options) => window.sdkHost.show(slot, made, options), slot, made, options),
  call: (name, ...args) => page.evaluate((name, args) => window.sdkHost[name](...args), name, args),
  frame: async (slot) => (await page.$(`iframe[title="${slot}"]`))?.contentFrame() ?? null,
  events: (slot, type) => page.evaluate((slot, type) => window.sdkHost.events.filter((each) => each.slot === slot && (!type || each.type === type)).map((each) => each.event), slot, type),
});

// Hosts of the SDK named `names` beside the studio's server (each its origin, its key), the first one's page opened in the scenario's
// page and its requests watched from before: `use(hosts, { net, first })`, then closed. `files`: the first host's memory.
async function withHosts(t, scenario, names, use, { files = {} } = {}) {
  const gallery = { port: t.port, data: path.join(t.root, "data") };
  const hosts = [];
  const net = watchNetwork(t.page);
  try {
    for (const [at, name] of names.entries()) hosts.push(await startSdkHost({ gallery, name: `${name} ${scenario}`, files: at === 0 ? files : {} }));
    const first = await openHostPage(t.page, hosts[0]);
    await use(hosts, { net, first });
  } finally {
    net.stop();
    for (const host of hosts) await host.close();
  }
}
async function openHostPage(page, host) {
  await page.goto(host.page, { waitUntil: "load" });
  await page.waitForFunction(() => window.sdkHost?.ready === true, { timeout: 20_000 });
  return hostPage(page);
}
async function until(t, ready, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await t.sleep(50)) if (await ready()) return true;
  return Boolean(await ready());
}
// A panel's answer, or a throw of what refused it.
async function panelOf(host, of, options = {}) {
  const made = await host.panel(of, options);
  if (made.status !== 201) throw new Error(`a panel of ${host.name}: ${made.status} ${JSON.stringify(made.json)}`);
  return made.json;
}

// In a rendered page (run in the frame): characters `from` to `to` of the last block whose words start with `words`.
const selectIn = ({ words, from, to }) => {
  const block = [...document.querySelectorAll("[data-block-id]")].filter((each) => each.textContent.trim().startsWith(words)).at(-1);
  if (!block) throw new Error(`no block ${words}`);
  const node = document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode();
  const range = document.createRange();
  range.setStart(node, from);
  range.setEnd(node, to);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
};
// In a page of a text surface (run in the frame): characters `from` to `to` of line `line` (a line drawn, found by its number).
const selectLine = ({ line, from, to }) => {
  const number = [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].find((each) => each.textContent === String(line) && getComputedStyle(each).visibility !== "hidden");
  if (!number) throw new Error(`line ${line} is not drawn`);
  const top = number.getBoundingClientRect().top;
  const element = [...document.querySelectorAll(".cm-content > .cm-line")].find((each) => Math.abs(each.getBoundingClientRect().top - top) < 2);
  const at = (offset) => {
    let left = offset;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (left <= node.length) return [node, left];
      left -= node.length;
    }
    return [element, element.childNodes.length];
  };
  const range = document.createRange();
  range.setStart(...at(from));
  range.setEnd(...at(to));
  getSelection().removeAllRanges();
  getSelection().addRange(range);
};
const shownOf = (frame) => frame.evaluate(() => document.querySelector("main")?.innerText ?? document.body.innerText);
const surfaceOf = (frame) => frame.evaluate(() => [...document.querySelectorAll(".cm-content > .cm-line")].map((line) => line.textContent).join("\n"));
// The browser asked for the host's pages and the panels' alone: nothing of Gallery's main server (its port), nothing of a disk.
function strays(t, net, allowed) {
  const main = new RegExp(`^https?://(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):${t.port}(?:/|$)`);
  return net.entries.filter((entry) => !entry.url.startsWith("data:") && !entry.url.startsWith("blob:")).filter((entry) => main.test(entry.url) || /^file:/i.test(entry.url) || !allowed.some((origin) => entry.url.startsWith(`${origin}/`))).map((entry) => entry.url);
}

// ---------- embedSdkHost ----------

export async function embedSdkHost(t) {
  await withHosts(t, "embedSdkHost", ["网页宿主"], async ([host], { net, first }) => {
    const one = await reportBundle("v1");
    const source = one.source.toString("utf8");
    const made = await panelOf(host, one.bundle);
    const opened = await first.show("a", made, { label: one.bundle.artifact.id });
    t.check(opened.state === "ready" && opened.ready.view === "rendered" && opened.ready.mode === "read" && opened.ready.doc?.provider === "snapshot" && opened.ready.doc.path === DOC && opened.ready.doc.version === one.bundle.artifact.id && opened.ready.doc.sha256 === one.bundle.artifact.sha256 && opened.ready.lines === countOf(source), "a host of the SDK alone: ready read only, its document, its lines", JSON.stringify(opened));
    const state = await first.call("state", "a");
    t.check(state.phase === "ready" && JSON.stringify(state.features) === JSON.stringify(["quote", "actions", "links"]), "the features the host's handlers give: quote, actions, links", JSON.stringify(state));
    const placed = await first.call("reveal", "a", { line: 120 });
    const frame = await first.frame("a");
    const inView = await frame.evaluate((words) => {
      const block = [...document.querySelectorAll("[data-block-id]")].filter((each) => each.textContent.trim().startsWith(words)).at(-1);
      const box = block?.getBoundingClientRect();
      return Boolean(box) && box.top >= 0 && box.bottom <= innerHeight;
    }, TARGET);
    // (The document ends a few lines below 120: the top line is as far down as the window goes.)
    t.check(placed.state === "place" && placed.place?.view === "rendered" && placed.place.line <= 120 && placed.place.line > 80 && inView, "a reveal of line 120: its words in view, the place said", JSON.stringify({ placed, inView }));
    const at = TARGET.indexOf("18");
    await frame.evaluate(selectIn, { words: TARGET, from: at, to: at + 2 });
    const selected = await until(t, async () => (await first.events("a", "selection")).at(-1)?.lines?.start === 120, 5000);
    t.check(selected, "the selection said by its lines alone", JSON.stringify((await first.events("a", "selection")).at(-1)));
    const quoted = await first.call("quote", "a");
    t.check(quoted.state === "quote" && quoted.quote?.text === "18" && quoted.quote.lines?.start === 120 && quoted.quote.lines.end === 120 && quoted.quote.doc?.version === one.bundle.artifact.id && quoted.quote.doc.path === DOC, "two characters quoted: those two, their line, the version shown", JSON.stringify(quoted));
    const text = await first.call("quoteAsText", quoted.quote);
    t.check(text.includes(DOC) && text.includes("120") && text.includes("18") && text.includes(one.bundle.artifact.sha256.slice(0, 8)) && !text.includes(TARGET), "the quote as text (a host that takes text alone): its path, version, line and words, nothing around them", text);

    // The SDK as built: of no format kernel, no page of Gallery's, no package.
    const { inputs } = await sdkClient();
    const nodeInputs = await sdkHostInputs();
    const kernels = [...inputs, ...nodeInputs].filter((input) => /^src\/(formats|core|editor|render|server|workbench)\//.test(input) || input.includes("node_modules/"));
    t.check(kernels.length === 0 && (inputs.length === 0 || inputs.includes("src/embed/client.ts")), "the SDK (its client and its Node side) of no format kernel, no page of Gallery's, no package", JSON.stringify(kernels.slice(0, 8)));
    t.check(host.asks.length > 3 && host.asks.every((each) => each.route.startsWith("/__gallery/host/v2/")), "the host asked Gallery for /__gallery/host/v2/* alone", JSON.stringify(host.asks));
    const dropped = await first.events("a", "dropped");
    t.check(dropped.length === 0, "nothing of the page dropped by the SDK", JSON.stringify(dropped));
    t.check(strays(t, net, [host.origin, made.origin]).length === 0, "the browser asked for the host's page and the panel's alone", JSON.stringify(strays(t, net, [host.origin, made.origin])));
  });
}

// ---------- embedSdkMemory ----------

export async function embedSdkMemory(t) {
  const words = (await sample("v1/report.md")).toString("utf8");
  const chart = await sample("v1/chart.png");
  const disk = path.join(t.studio, "docs");
  await fs.mkdir(disk, { recursive: true });
  const diskWords = await sample("disk/report.md");
  await fs.writeFile(path.join(disk, "report.md"), diskWords);
  await fs.writeFile(path.join(disk, "chart.png"), await sample("disk/chart.png"));
  try {
    await withHosts(t, "embedSdkMemory", ["内存宿主"], async ([host], { net, first }) => {
      const { memory } = host;
      const put = await memory.put(DOC);
      t.check(put.status === 201 && put.json?.buffer === DOC && put.json.version === "m-1", "the memory's file handed in as a buffer", JSON.stringify(put.json));
      // A panel that shows it (rendered), one that edits it (its source).
      const viewer = await memory.panel(DOC);
      const shown = await first.show("r", viewer.json, { doc: DOC, label: "只读" });
      const rFrame = await first.frame("r");
      await net.settled();
      t.check(shown.state === "ready" && shown.ready.doc?.provider === "buffer" && shown.ready.doc.version === "m-1" && (await shownOf(rFrame)).includes(TARGET) && net.picture(viewer.json) === sha256(chart), "the buffer's panel: the memory's words and picture, not the disk's of the same paths", JSON.stringify({ shown, picture: net.picture(viewer.json) }));
      const editor = await memory.panel(DOC, { actions: ["view", "quote", "edit"], view: "source" });
      const opened = await first.show("e", editor.json, { mode: "edit", doc: DOC, label: "编辑" });
      t.check(opened.state === "ready" && opened.ready.mode === "edit" && opened.ready.view === "source" && opened.ready.actions?.edit === true && (await first.call("state", "e")).features.includes("save"), "the panel that edits: ready in mode edit, the feature save agreed (the host's onSave and onRead)", JSON.stringify(opened));

      // Typed: the host's process applies the save to its memory.
      await first.call("reveal", "e", { line: 120 });
      const eFrame = await first.frame("e");
      await until(t, () => eFrame.evaluate((words) => [...document.querySelectorAll(".cm-content > .cm-line")].some((line) => line.textContent === words), TARGET), 5000);
      const line = await eFrame.evaluateHandle((words) => [...document.querySelectorAll(".cm-content > .cm-line")].find((each) => each.textContent === words) ?? null, TARGET);
      await line.asElement().click();
      await t.page.keyboard.press("End");
      await t.page.keyboard.type("宿主内存里改的。");
      const typed = TARGET + "宿主内存里改的。";
      const applied = await until(t, () => memory.files.get(DOC).includes(typed), 10_000);
      const saved = await until(t, async () => (await first.events("e", "saved")).some((event) => event.state === "applied" && event.where === "buffer"), 5000);
      const clean = await until(t, async () => (await first.call("state", "e")).dirty === false, 5000);
      t.check(applied && saved && clean && memory.saves.length >= 1 && memory.saves.every((each) => each.answer.state === "applied"), "typed: the save applied to the memory by the host's process, saved said, clean", JSON.stringify({ saves: memory.saves, state: await first.call("state", "e") }));
      t.check(Buffer.compare(await fs.readFile(path.join(disk, "report.md")), diskWords) === 0, "the disk's file of the same path as it was");
      const version = memory.version(DOC);
      await eFrame.evaluate(selectLine, { line: 120, from: TARGET.length, to: typed.length });
      const quoted = await first.call("quote", "e");
      t.check(quoted.quote?.text === "宿主内存里改的。" && quoted.quote.lines?.start === 120 && quoted.quote.doc?.provider === "buffer" && quoted.quote.doc.version === version, "a quote of the reader's words: of the new version", JSON.stringify({ quoted, version }));
      const followed = await until(t, async () => (await shownOf(rFrame)).includes(typed), 8000);
      t.check(followed, "the read-only panel told changed by the host's page: the reader's words there", (await shownOf(rFrame)).slice(0, 80));

      // The host's own write of another line, said changed: the editor shows it, the reader's words kept.
      const theirs = memory.files.get(DOC).replace("下一季先把三家客户的上线做完，再看第二个市场。", "下一季先把三家客户的上线做完（宿主写的）。");
      const wrote = await memory.write(DOC, theirs);
      await first.call("changed", "e", { version: wrote.version, sha256: sha256(Buffer.from(theirs, "utf8")) });
      await first.call("changed", "r", { version: wrote.version, sha256: sha256(Buffer.from(theirs, "utf8")) });
      const both = await until(t, async () => {
        const now = await surfaceOf(eFrame);
        return now.includes("（宿主写的）") && now.includes(typed);
      }, 8000);
      t.check(both && !(await surfaceOf(eFrame)).includes("再看第二个市场"), "the host's write followed in the editor, the reader's words kept", (await surfaceOf(eFrame)).slice(-160));
      t.check(strays(t, net, [host.origin, viewer.json.origin]).length === 0, "the browser asked for the host's page and the panels' alone: nothing of Gallery's main server, nothing of a disk", JSON.stringify(strays(t, net, [host.origin, viewer.json.origin])));
      t.check(host.asks.every((each) => each.route.startsWith("/__gallery/host/v2/")), "the host asked Gallery for /__gallery/host/v2/* alone", JSON.stringify(host.asks));
    }, { files: { [DOC]: words, "docs/chart.png": chart } });
  } finally {
    await fs.rm(path.join(disk, "report.md"), { force: true });
    await fs.rm(path.join(disk, "chart.png"), { force: true });
  }
}

// ---------- embedV2Versions ----------

export async function embedV2Versions(t) {
  await withHosts(t, "embedV2Versions", ["版本宿主"], async ([host], { net, first }) => {
    const versions = { v1: { line: 120, ...(await reportBundle("v1")) }, v2: { line: 140, ...(await reportBundle("v2")) } };
    for (const [name, one] of Object.entries(versions)) {
      one.made = await panelOf(host, one.bundle);
      const opened = await first.show(name, one.made, { label: one.bundle.artifact.id });
      t.check(opened.state === "ready" && opened.ready.view === "rendered" && opened.ready.doc?.path === DOC && opened.ready.doc.version === one.bundle.artifact.id, `${name}: ready, its own version of ${DOC}`, JSON.stringify(opened));
    }
    await net.settled();
    t.check(net.picture(versions.v1.made) === sha256(versions.v1.chart) && net.picture(versions.v2.made) === sha256(versions.v2.chart), "each its own picture of the same name", JSON.stringify({ v1: net.picture(versions.v1.made), v2: net.picture(versions.v2.made) }));
    // Each quoted in its rendered view, at its own line.
    const quoteRendered = async (name) => {
      const one = versions[name];
      await first.call("reveal", name, { line: one.line });
      const frame = await first.frame(name);
      const at = TARGET.indexOf("18");
      await frame.evaluate(selectIn, { words: TARGET, from: at, to: at + 2 });
      return (await first.call("quote", name)).quote;
    };
    for (const name of ["v1", "v2"]) {
      const quoted = await quoteRendered(name);
      t.check(quoted?.text === "18" && quoted.lines?.start === versions[name].line && quoted.doc?.version === versions[name].bundle.artifact.id && quoted.view === "rendered", `${name} rendered: quoted at line ${versions[name].line}, of its own version`, JSON.stringify(quoted));
    }

    // Each switched to its source: the page loaded again, one generation on; quoted at its own line there.
    for (const name of ["v1", "v2"]) {
      const one = versions[name];
      const before = (await first.call("state", name)).gen;
      const opened = await first.call("open", name, { want: { view: "source" } });
      const gen = (await first.call("state", name)).gen;
      t.check(opened.state === "ready" && opened.ready.view === "source" && opened.ready.doc?.version === one.bundle.artifact.id && gen > before, `${name}: its source, the page one generation on`, JSON.stringify({ opened, before, gen }));
      await first.call("reveal", name, { line: one.line });
      const frame = await first.frame(name);
      await until(t, () => frame.evaluate((line) => [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].some((each) => each.textContent === String(line)), one.line), 5000);
      await frame.evaluate(selectLine, { line: one.line, from: 0, to: 2 });
      const quoted = (await first.call("quote", name)).quote;
      t.check(quoted?.view === "source" && quoted.text === "收入" && quoted.lines?.start === one.line && quoted.doc?.version === one.bundle.artifact.id, `${name} source: quoted at line ${one.line}, of its own version`, JSON.stringify(quoted));
    }
    // And back: rendered, its own words and picture.
    for (const name of ["v1", "v2"]) {
      const one = versions[name];
      const opened = await first.call("open", name, { want: { view: "rendered" } });
      t.check(opened.state === "ready" && opened.ready.view === "rendered" && opened.ready.doc?.version === one.bundle.artifact.id, `${name}: back to its rendered words`, JSON.stringify(opened));
    }
    await t.sleep(300);
    await net.settled();
    t.check(net.picture(versions.v1.made) === sha256(versions.v1.chart) && net.picture(versions.v2.made) === sha256(versions.v2.chart), "back: each its own picture still", JSON.stringify({ v1: net.picture(versions.v1.made), v2: net.picture(versions.v2.made) }));
    for (const name of ["v1", "v2"]) {
      const quoted = await quoteRendered(name);
      t.check(quoted?.lines?.start === versions[name].line && quoted.doc?.version === versions[name].bundle.artifact.id, `${name} rendered again: its own line and version`, JSON.stringify(quoted));
    }
  });
}

// ---------- the quote draft ----------

// The three passages of the sample (docs/report.md, its first version): the words selected, the block they are in, its line.
const PASSAGES = [
  { block: "这份报告是模拟宿主的样本", words: "模拟宿主的样本", line: 3 },
  { block: TARGET, words: "新签的三家客户", line: 120 },
  { block: "下一季先把三家客户的上线做完", words: "第二个市场", line: 124 },
];
// Passage `passage` selected in slot `slot`'s frame and added by the slot's 加入草稿: the draft's item.
async function addPassage(t, host, slot, passage) {
  await host.call("reveal", slot, { line: passage.line });
  const frame = await host.frame(slot);
  const block = await frame.evaluate((words) => [...document.querySelectorAll("[data-block-id]")].filter((each) => each.textContent.trim().startsWith(words)).at(-1)?.textContent.trim() ?? "", passage.block);
  const from = block.indexOf(passage.words);
  await frame.evaluate(selectIn, { words: passage.block, from, to: from + passage.words.length });
  const before = (await host.call("draft")).items.length;
  await host.page.click(`button[data-add="${slot}"]`);
  await until(t, async () => (await host.call("draft")).items.length > before, 5000);
  return (await host.call("draft")).items.at(-1);
}

export async function embedQuoteDraft(t) {
  await withHosts(t, "embedQuoteDraft", ["草稿宿主"], async ([host], { first }) => {
    const one = await reportBundle("v1");
    const made = await panelOf(host, one.bundle);
    t.check((await first.show("a", made)).state === "ready", "ready");
    const items = [];
    for (const passage of PASSAGES) items.push(await addPassage(t, first, "a", passage));
    t.check(items.every((item, at) => item?.text.includes(PASSAGES[at].words) && item.text.includes(String(PASSAGES[at].line))) && (await first.call("draft")).items.length === 3, "three passages added to the draft, each its words and line", JSON.stringify(items));
    // The middle one taken away, a note written.
    await first.page.click(`button[data-remove="${items[1].id}"]`);
    const left = (await first.call("draft")).items;
    t.check(left.length === 2 && left[0].id === items[0].id && left[1].id === items[2].id, "the middle one taken away: the first and the last left, in order", JSON.stringify(left));
    const note = "请把这两段合成一句话。";
    await first.page.click("#note");
    await first.page.keyboard.type(note);
    await until(t, async () => (await first.call("draft")).preview.endsWith(note), 3000);
    await first.page.click("#send");
    const sent = await first.page.evaluate(() => window.sdkHost.sent.slice());
    const expected = [items[0].text, items[2].text, note].join("\n\n");
    t.check(sent.length === 1 && sent[0].text === expected, "发送: the first and the last passage and the note, in that order", JSON.stringify({ sent, expected }));
    t.check(!sent[0].text.includes(PASSAGES[1].words) && !sent[0].text.includes(`:${PASSAGES[1].line}`), "nothing of the passage taken away", sent[0]?.text);
    t.check(sent[0].quotes.join(",") === `${items[0].id},${items[2].id}`, "the quotes it was made of", JSON.stringify(sent[0]?.quotes));
    const after = await first.call("draft");
    t.check(after.items.length === 0 && after.note === "" && after.preview === "", "the draft empty after", JSON.stringify(after));
    const logged = await first.page.evaluate(() => [...document.querySelectorAll("#sent li")].map((row) => row.textContent));
    t.check(logged.length === 1 && logged[0] === expected, "the log of what was sent shows it", JSON.stringify(logged));
  });
}

export async function embedQuotePreview(t) {
  await withHosts(t, "embedQuotePreview", ["预览宿主"], async ([host], { first }) => {
    const one = await reportBundle("v1");
    const made = await panelOf(host, one.bundle);
    t.check((await first.show("a", made)).state === "ready", "ready");
    const a = await addPassage(t, first, "a", PASSAGES[0]);
    const b = await addPassage(t, first, "a", PASSAGES[1]);
    await first.page.click("#note");
    await first.page.keyboard.type("看一下这两处。");
    await until(t, async () => (await first.call("draft")).preview.endsWith("看一下这两处。"), 3000);
    const shown = await first.page.$eval("#preview", (box) => box.value);
    const short = one.bundle.artifact.sha256.slice(0, 8);
    t.check([a, b].every((item, at) => shown.includes(item.text) && item.text.includes(DOC) && item.text.includes(short) && item.text.includes(String(PASSAGES[at].line)) && item.text.includes(PASSAGES[at].words)), "the preview: each quote its path, version, lines and excerpt, as plain text", shown);
    await first.page.click("#send");
    const sent = await first.page.evaluate(() => window.sdkHost.sent.at(-1)?.text ?? null);
    t.check(sent === shown, "sent: the preview's words, character for character", JSON.stringify({ sent, shown }));

    // The reader's own words in the preview: those sent; a quote added after them not put in over them.
    const c = await addPassage(t, first, "a", PASSAGES[2]);
    await first.page.click("#preview");
    await first.page.keyboard.down("Control");
    await first.page.keyboard.press("End");
    await first.page.keyboard.up("Control");
    await first.page.keyboard.type("\n（这一句是我在预览里加的）");
    const edited = await first.call("draft");
    t.check(edited.edited && edited.preview === `${c.text}\n（这一句是我在预览里加的）`, "written in the preview: the reader's own words", JSON.stringify(edited));
    const d = await addPassage(t, first, "a", PASSAGES[1]);
    const kept = await first.call("draft");
    t.check(kept.items.length === 2 && kept.preview === edited.preview && !kept.preview.includes(d.text), "a quote added after: the reader's words kept, not made again over them", JSON.stringify(kept));
    await first.page.click("#send");
    const second = await first.page.evaluate(() => window.sdkHost.sent.at(-1)?.text ?? null);
    t.check(second === edited.preview, "sent: the words the reader wrote", JSON.stringify({ second }));
    // 重新生成: the draft's again.
    await addPassage(t, first, "a", PASSAGES[0]);
    await first.page.click("#preview");
    await first.page.keyboard.type("x");
    await first.page.click("#regen");
    const again = await first.call("draft");
    t.check(!again.edited && again.preview === again.items.map((item) => item.text).join("\n\n"), "重新生成: the draft's words again", JSON.stringify(again));
  });
}

// ---------- embedTwoHosts ----------

export async function embedTwoHosts(t) {
  await withHosts(t, "embedTwoHosts", ["宿主甲", "宿主乙"], async ([a, b], { net, first }) => {
    t.check(a.origin !== b.origin && a.key !== b.key && a.id !== b.id, "two hosts: two origins, two keys", JSON.stringify({ a: a.origin, b: b.origin }));
    const pageB = await t.page.browserContext().newPage();
    const netB = watchNetwork(pageB);
    try {
      const second = await openHostPage(pageB, b);
      // The same bytes handed in by both.
      const one = await reportBundle("v1");
      const madeA = await panelOf(a, one.bundle);
      const madeB = await panelOf(b, one.bundle);
      const openedA = await first.show("a", madeA);
      const openedB = await second.show("b", madeB);
      await net.settled();
      await netB.settled();
      t.check(openedA.state === "ready" && openedB.state === "ready" && openedA.ready.doc.sha256 === openedB.ready.doc.sha256 && net.picture(madeA) === sha256(one.chart) && netB.picture(madeB) === sha256(one.chart), "the same bytes from both: each panel ready, each picture loaded", JSON.stringify({ openedA, openedB }));

      // One's key manages nothing of the other's.
      const revokeOther = await a.revoke({ grant: madeB.grant.id });
      const disposeOther = await a.dispose(madeB.panel);
      const stillB = await second.call("reveal", "b", { line: 120 });
      t.check(revokeOther.status === 404 && disposeOther.status === 404 && stillB.state === "place", "the first's key revokes and disposes nothing of the second's: its panel answers", JSON.stringify({ revokeOther, disposeOther, stillB }));

      // The first withdraws its snapshot: its own panel alone.
      const withdrawn = await a.revoke({ snapshot: madeA.snapshot });
      t.check(withdrawn.status === 200 && (withdrawn.json.panels ?? []).includes(madeA.panel) && !(withdrawn.json.panels ?? []).includes(madeB.panel), "the first's snapshot withdrawn: its panel named, never the second's", JSON.stringify(withdrawn.json));
      await first.call("reload", "a");
      const problem = await until(t, async () => (await first.events("a", "problem")).some((event) => event.code === "revoked"), 15_000);
      t.check(problem, "the first's panel loaded again: the page of a problem (revoked)", JSON.stringify(await first.events("a", "problem")));
      const sinceB = netB.entries.length;
      await second.call("reload", "b");
      const readyAgain = await until(t, async () => (await second.events("b", "ready")).length >= 2, 15_000);
      await t.sleep(300);
      await netB.settled();
      const picture = netB.entries.slice(sinceB).filter((entry) => entry.url.startsWith(`${madeB.address}r/`) && entry.status === 200 && entry.sha).at(-1)?.sha ?? null;
      t.check(readyAgain && picture === sha256(one.chart), "the second's panel loaded again: ready, its picture whole", JSON.stringify({ readyAgain, picture }));
      const frame = await second.frame("b");
      const at = TARGET.indexOf("18");
      await second.call("reveal", "b", { line: 120 });
      await frame.evaluate(selectIn, { words: TARGET, from: at, to: at + 2 });
      const quoted = await second.call("quote", "b");
      t.check(quoted.quote?.text === "18" && quoted.quote.lines?.start === 120, "the second's quote as before", JSON.stringify(quoted));
      const anotherB = await b.panel(madeB.snapshot);
      t.check(anotherB.status === 201, "the second makes another panel of its snapshot", JSON.stringify(anotherB.json));
      const grantOther = await a.grant({ provider: "snapshot", id: madeB.snapshot });
      t.check(grantOther.status === 404, "the first cannot grant the second's snapshot", JSON.stringify(grantOther));
    } finally {
      netB.stop();
      await pageB.close();
    }
  });
}
