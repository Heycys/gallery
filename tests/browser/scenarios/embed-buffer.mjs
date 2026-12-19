import fs from "node:fs/promises";
import path from "node:path";
import { sample, sha256, startMockHost } from "../../fixtures/embed-host/host.mjs";
import { createMemoryHost } from "../../fixtures/embed-host/memory-host.mjs";

// A host's buffers in a browser (docs/folders.md "The buffers", "The mock host"): the mock host registered for the second
// protocol, its files in its memory alone (tests/fixtures/embed-host/memory-host.mjs), each handed to Gallery as a buffer and shown
// by a panel of a grant of it in a raw slot (v2 原始消息), the host saying `changed` to the page as it writes another version.
//   embedMemoryHost    the studio's folder holds docs/report.md and docs/chart.png of its own, other words and another picture:
//                      the panel shows the memory's words and its picture (the bytes the browser got hashed), ready says the
//                      buffer (its provider, id, the host's version, its hash), a quote of it is of the buffer's version; the
//                      memory written again (the disk's written again, then deleted): its new words swapped in, the disk's never;
//                      the browser asks nothing of Gallery's main server and nothing of a disk, the host nothing but
//                      /__gallery/host/*; no folder added, nothing of the buffer written in the data folder.
//   embedBufferFollow  the reader at line 120, the host's own input focused; the host writes ten versions in a row, each said
//                      `changed`: the page fetches once or twice (300 ms after the run stops), never shows half of one (each
//                      version's words at its top and at its bottom always of one version), the reader's block not moved (its
//                      top within 2 px, the window never at the top), nothing focused in the page and the host's input focused
//                      still, the page never loaded again (no hello, its generation the same); a quote then of the last version;
//                      hidden, nothing fetched until it shows; its own version said again, nothing; a version with a code block
//                      and a formula (kit files its page had not): highlighted and drawn; the buffer dropped: the page of its
//                      problem (missing), said to the host; handed in again and said: the page loaded again, its words back.

const TARGET = "收入比上季度增长 18%，主要来自新签的三家客户。";
const PROTOCOL = "gallery/embed";
const HELLO = { versions: [2], features: ["quote", "save", "actions", "links"], container: { transport: "frame", storage: "session", keys: [], clipboard: true } };
const DOC = "docs/report.md";

// The browser's requests of a page and its frames, each with what answered it (a picture's bytes hashed as they come).
function watchNetwork(page) {
  const entries = [];
  const of = new Map();
  const pending = new Set();
  const onRequest = (request) => {
    const entry = { url: request.url(), type: request.resourceType(), status: null, failed: null, sha: null };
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
  const onFailed = (request) => {
    const entry = of.get(request);
    if (entry) entry.failed = request.failure()?.errorText ?? "failed";
  };
  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("requestfailed", onFailed);
  return {
    entries,
    settled: () => Promise.all([...pending]),
    stop() {
      page.off("request", onRequest);
      page.off("response", onResponse);
      page.off("requestfailed", onFailed);
    },
  };
}

// A mock host beside the studio's server, registered for the second protocol, its files in memory (`files`), its page opened, the
// browser's requests watched from before: `use({ host, memory, net })`, then closed.
async function withMemory(t, name, files, use) {
  const host = await startMockHost({ gallery: { port: t.port, data: path.join(t.root, "data") } });
  const net = watchNetwork(t.page);
  try {
    const v2 = await host.v2(`宿主 ${name}`);
    const memory = createMemoryHost(v2, { files, origin: host.origin });
    await t.page.goto(`${host.origin}/`, { waitUntil: "load" });
    await use({ host, memory, net });
  } finally {
    net.stop();
    await host.close();
  }
}

const logLength = (t) => t.page.evaluate(() => window.mockHost.log.length);
async function frameOf(t, slot) {
  const handle = await t.page.$(`iframe[title="${slot}"]`);
  return handle ? handle.contentFrame() : null;
}
const waitRaw = (t, slot, types, since, { re = null, timeout = 5000 } = {}) => t.page.evaluate((slot, types, since, re, timeout) => window.mockHost.waitFor((message) => message.slot === slot && message.raw && types.includes(message.type) && (re === null || message.data?.re === re), { since, timeout }), slot, [types].flat(), since, re, timeout).then((found) => found?.data ?? null);
const rawSince = (t, slot, since) => t.page.evaluate((slot, since) => window.mockHost.log.slice(since).filter((message) => message.slot === slot && message.raw).map((message) => message.data), slot, since);
const say = (t, slot, type, fields = {}, options = {}) => t.page.evaluate((slot, type, fields, options) => window.mockHost.v2(slot, type, fields, options), slot, type, fields, options);
async function ask(t, slot, type, fields, answers, { id, timeout = 5000 }) {
  const since = await logLength(t);
  await say(t, slot, type, fields, { id });
  return waitRaw(t, slot, answers, since, { re: id, timeout });
}
// Panel `made` in raw slot `slot`, its hello by the frame's window, its open as the page says hello: { said (ready or problem), frame, since }.
async function openRaw(t, slot, made) {
  const since = await logLength(t);
  await t.page.evaluate((slot, made, raw) => window.mockHost.open(slot, made, { raw }), slot, made, { hello: HELLO, port: false, open: { mode: "read" } });
  const said = await waitRaw(t, slot, ["ready", "problem"], since, { timeout: 15_000 });
  return { said, frame: await frameOf(t, slot), since };
}
const slotState = (t, slot) => t.page.evaluate((slot) => window.mockHost.state(slot), slot);
// The words its page shows.
const shownOf = (frame) => frame.evaluate(() => document.querySelector("main")?.innerText ?? "");
// In a rendered page (run in the frame): characters `from` to `to` of the last block whose words start with `words`.
const selectIn = ({ words, from, to }) => {
  const block = [...document.querySelectorAll("[data-block-id]")].filter((each) => each.textContent.trim().startsWith(words)).at(-1);
  const node = document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode();
  const range = document.createRange();
  range.setStart(node, from);
  range.setEnd(node, to);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
};
// Until `ready()`, `ms` at most: whether it came.
async function until(t, ready, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await t.sleep(50)) if (await ready()) return true;
  return Boolean(await ready());
}

// ---------- embedMemoryHost ----------

export async function embedMemoryHost(t) {
  const data = path.join(t.root, "data");
  const folders = await fs.readFile(path.join(data, "folders.json"), "utf8");
  const words = (await sample("v1/report.md")).toString("utf8");
  const chart = await sample("v1/chart.png");
  const diskChart = await sample("disk/chart.png");
  await withMemory(t, "embedMemoryHost", { [DOC]: words, "docs/chart.png": chart }, async ({ host, memory, net }) => {
    // The studio's folder holds docs/report.md and docs/chart.png of its own, the same paths as the memory's.
    const disk = path.join(t.studio, "docs");
    await fs.mkdir(disk, { recursive: true });
    await fs.writeFile(path.join(disk, "report.md"), await sample("disk/report.md"));
    await fs.writeFile(path.join(disk, "chart.png"), diskChart);
    const put = await memory.put(DOC);
    t.check(put.status === 201 && put.json?.buffer === DOC && put.json.version === "m-1" && put.json.sha256 === sha256(Buffer.from(words)), "the memory's file handed in as a buffer", JSON.stringify(put.json));
    const made = await memory.panel(DOC);
    t.check(made.status === 201, "a panel of a grant of it", JSON.stringify(made.json));
    const { said, frame, since } = await openRaw(t, "m", made.json);
    const hello = (await rawSince(t, "m", since)).find((message) => message.type === "hello");
    t.check(said?.type === "ready" && said.doc?.provider === "buffer" && said.doc.id === DOC && said.doc.path === DOC && said.doc.version === "m-1" && said.doc.sha256 === sha256(Buffer.from(words)) && said.mode === "read", "ready: the buffer, its host's version, its hash, read only", JSON.stringify(said?.doc));
    t.check(JSON.stringify(hello?.features) === JSON.stringify(["quote", "actions", "links"]) && said?.actions?.quote === true && said.actions.edit?.no === "grant", "a buffer's page quotes as granted, saves nothing it was not granted", JSON.stringify({ features: hello?.features, edit: said?.actions?.edit }));
    await net.settled();
    const picture = () => net.entries.filter((entry) => entry.url.startsWith(`${made.json.address}r/`) && entry.status === 200).at(-1)?.sha ?? null;
    const first = await shownOf(frame);
    t.check(first.includes(TARGET) && !first.includes("磁盘上的另一份") && picture() === sha256(chart), "the memory's words and picture, not the disk's of the same paths", JSON.stringify({ picture: picture(), words: first.slice(0, 60) }));
    await frame.evaluate(selectIn, { words: TARGET, from: TARGET.indexOf("18"), to: TARGET.indexOf("18") + 2 });
    const quoted = (await ask(t, "m", "quoteRequest", {}, "quote", { id: "q1" }))?.quote;
    t.check(quoted?.text === "18" && quoted.lines?.start === 120 && quoted.doc?.provider === "buffer" && quoted.doc.id === DOC && quoted.doc.version === "m-1", "a quote of it: of the buffer's version", JSON.stringify(quoted));

    // The disk's written again, the memory's too: the memory's new words come in, the disk's never.
    await fs.writeFile(path.join(disk, "report.md"), "# 磁盘上改写过的一份\n\n收入下降 9%。\n");
    const next = words.replace(TARGET, "收入比上季度增长 25%，主要来自内存里的新稿。");
    const wrote = await memory.write(DOC, next);
    const loads = (await slotState(t, "m")).loads;
    await say(t, "m", "changed", { version: wrote.version, sha256: sha256(Buffer.from(next)) });
    const came = await until(t, async () => (await shownOf(frame)).includes("内存里的新稿"));
    const second = await shownOf(frame);
    t.check(came && !second.includes("收入下降 9%") && !second.includes(TARGET) && (await slotState(t, "m")).loads === loads, "the memory written again: its new words swapped in, the page not loaded again, the disk's never", JSON.stringify({ came, loads }));
    // Deleted on the disk, the page loaded again: the memory's.
    await fs.rm(path.join(disk, "report.md"));
    await fs.rm(path.join(disk, "chart.png"));
    const sinceReload = await logLength(t);
    await t.page.evaluate(() => window.mockHost.reload("m"));
    const again = await waitRaw(t, "m", ["ready", "problem"], sinceReload, { timeout: 15_000 });
    const third = await shownOf(await frameOf(t, "m"));
    await t.sleep(300);
    await net.settled();
    t.check(again?.type === "ready" && again.doc?.version === "m-2" && third.includes("内存里的新稿") && picture() === sha256(chart), "the disk's deleted: the page loaded again, the memory's words and picture", JSON.stringify({ version: again?.doc?.version, picture: picture() }));

    // What the browser asked for: the host's page and the panel's alone; nothing of Gallery's main server, nothing of a disk.
    const main = new RegExp(`^https?://(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):${t.port}(?:/|$)`);
    const asked = net.entries.filter((entry) => !entry.url.startsWith("data:"));
    const strays = asked.filter((entry) => !(entry.url.startsWith(`${host.origin}/`) || entry.url.startsWith(made.json.address)));
    t.check(asked.length > 3 && strays.length === 0 && !asked.some((entry) => main.test(entry.url) || /^file:/i.test(entry.url) || /\/__gallery\/|\/~fp-/.test(new URL(entry.url).pathname)), "the browser asked for the host's page and the panel's alone: no route of Gallery's main server, no file of a disk", JSON.stringify(strays.map((entry) => entry.url)));
    t.check(host.asks.length > 0 && host.asks.every((each) => each.route.startsWith("/__gallery/host/")), "the host asked Gallery for /__gallery/host/* alone", JSON.stringify(host.asks));
  });
  t.check(await fs.readFile(path.join(data, "folders.json"), "utf8") === folders, "no folder added: the folders' registry as it was");
  const kept = [];
  for (const entry of await fs.readdir(data, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    if ((await fs.readFile(file)).includes(Buffer.from("内存里的新稿"))) kept.push(path.relative(data, file));
  }
  t.check(kept.length === 0, "nothing of the buffer written in the data folder", JSON.stringify(kept));
}

// ---------- embedBufferFollow ----------

// Version `n` of the report: its words at its top and at its bottom say which (the same lines as the sample's), `more` after.
const versionOf = (words, n, more = "") => `${words
  .replace("这份报告是模拟宿主的样本，里面的数字和名字都是编的。", `版本 ${n} 开头：这份报告是模拟宿主的样本。`)
  .replace("下一季先把三家客户的上线做完，再看第二个市场。", `版本 ${n} 结尾：下一季先把三家客户的上线做完。`)}${more}`;
// Run in the frame: what it shows, as each change lands and each frame is drawn (the version at its top and at its bottom, where
// the reader's block is, the window's scroll, what is focused), until window.__stopSampling.
function startSampling(target) {
  const samples = (window.__samples = []);
  const take = (why) => {
    const blocks = [...document.querySelectorAll("[data-block-id]")];
    const number = (pattern) => {
      const found = blocks.find((block) => pattern.test(block.textContent.trim()));
      return found ? Number(pattern.exec(found.textContent.trim())[1]) : null;
    };
    const block = blocks.filter((each) => each.textContent.trim().startsWith(target)).at(-1);
    samples.push({ why, head: number(/^版本 (\d+) 开头/), tail: number(/^版本 (\d+) 结尾/), top: block ? Math.round(block.getBoundingClientRect().top) : null, y: Math.round(window.scrollY), focus: document.activeElement?.tagName ?? null, focused: document.hasFocus() });
  };
  new MutationObserver(() => take("mutation")).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  const frame = () => {
    if (window.__stopSampling) return;
    take("frame");
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

export async function embedBufferFollow(t) {
  const words = (await sample("v1/report.md")).toString("utf8");
  const chart = await sample("v1/chart.png");
  await withMemory(t, "embedBufferFollow", { [DOC]: versionOf(words, 1), "docs/chart.png": chart }, async ({ memory, net }) => {
    await memory.put(DOC);
    const made = await memory.panel(DOC);
    const { said, frame } = await openRaw(t, "f", made.json);
    const gen = said?.gen;
    t.check(said?.type === "ready" && said.doc?.version === "m-1", "ready, version 1", JSON.stringify(said?.doc));
    const placed = await ask(t, "f", "reveal", { line: 120 }, "place", { id: "r1" });
    t.check(placed?.place?.line > 60 && placed.place.line <= 120, "line 120 brought into view: the reader far down the page", JSON.stringify(placed));
    // The host's own input focused, as a reader typing in the host's window while it writes.
    await t.page.evaluate(() => {
      const input = document.createElement("input");
      input.id = "host-input";
      document.body.prepend(input);
      input.focus();
    });
    await t.sleep(400);
    const base = await frame.evaluate((target) => {
      const block = [...document.querySelectorAll("[data-block-id]")].filter((each) => each.textContent.trim().startsWith(target)).at(-1);
      return { top: Math.round(block.getBoundingClientRect().top), y: Math.round(window.scrollY) };
    }, TARGET);
    await frame.evaluate(startSampling, TARGET);
    const fresh = () => net.entries.filter((entry) => entry.url.startsWith(`${made.json.address}fresh/`)).length;
    const loads = (await slotState(t, "f")).loads;
    const since = await logLength(t);

    // Ten versions in a row, each said as it is put.
    for (let n = 2; n <= 11; n++) {
      const text = versionOf(words, n);
      const wrote = await memory.write(DOC, text);
      await say(t, "f", "changed", { version: wrote.version, sha256: sha256(Buffer.from(text)) });
      await t.sleep(60);
    }
    const last = await until(t, () => frame.evaluate(() => /^版本 11 开头/.test([...document.querySelectorAll("[data-block-id]")].map((each) => each.textContent.trim()).find((words) => /^版本 \d+ 开头/.test(words)) ?? "")));
    await t.sleep(700);
    const samples = await frame.evaluate(() => {
      window.__stopSampling = true;
      return window.__samples;
    });
    const heard = await rawSince(t, "f", since);
    const whole = samples.filter((each) => each.head !== null || each.tail !== null);
    const halves = whole.filter((each) => each.head !== each.tail);
    const order = whole.every((each, at) => at === 0 || each.head >= whole[at - 1].head);
    t.check(last && whole.length > 10 && halves.length === 0 && order && whole.at(-1).head === 11, "ten versions in a row: the last shown, never half of one (its top and its bottom of one version), never an older after a newer", JSON.stringify({ last, count: whole.length, halves: halves.slice(0, 3), heads: [...new Set(whole.map((each) => each.head))] }));
    const moved = samples.filter((each) => each.top === null || Math.abs(each.top - base.top) > 2 || each.y < base.y - 2);
    t.check(moved.length === 0 && base.y > 1000, "the reader's block where it was (within 2 px), the window never at the top", JSON.stringify({ base, moved: moved.slice(0, 3) }));
    const focusedIn = samples.filter((each) => each.focus !== "BODY" || each.focused);
    const hostFocus = await t.page.evaluate(() => document.activeElement?.id ?? null);
    t.check(focusedIn.length === 0 && hostFocus === "host-input", "nothing focused in the page, the host's input focused still", JSON.stringify({ hostFocus, focusedIn: focusedIn.slice(0, 3) }));
    const fetched = fresh();
    t.check(fetched >= 1 && fetched <= 3, "fetched once the run stopped (once or twice), not for each version", JSON.stringify({ fetched }));
    t.check((await slotState(t, "f")).loads === loads && !heard.some((message) => message.type === "hello" || message.type === "ready") && heard.filter((message) => message.type === "place").every((message) => message.gen === gen), "the page never loaded again: no hello, its generation the same", JSON.stringify(heard.map((message) => [message.type, message.gen])));
    t.check(!heard.some((message) => message.type === "changed"), "nothing said back of what the host put");
    await frame.evaluate(selectIn, { words: TARGET, from: TARGET.indexOf("18"), to: TARGET.indexOf("18") + 2 });
    const quoted = (await ask(t, "f", "quoteRequest", {}, "quote", { id: "q1" }))?.quote;
    t.check(quoted?.text === "18" && quoted.lines?.start === 120 && quoted.doc?.version === memory.version(DOC), "a quote then: of the last version", JSON.stringify(quoted?.doc));
    await frame.evaluate(() => getSelection().removeAllRanges());

    // Hidden: nothing fetched until it shows.
    await say(t, "f", "visibility", { hidden: true });
    const hiddenText = versionOf(words, 12);
    const hiddenWrite = await memory.write(DOC, hiddenText);
    const before = fresh();
    await say(t, "f", "changed", { version: hiddenWrite.version, sha256: sha256(Buffer.from(hiddenText)) });
    await t.sleep(900);
    const whileHidden = fresh() - before;
    await say(t, "f", "visibility", { hidden: false });
    const shown = await until(t, async () => (await shownOf(frame)).includes("版本 12 开头"));
    t.check(whileHidden === 0 && shown, "hidden: nothing fetched; shown again: its new words", JSON.stringify({ whileHidden, shown }));
    // Its own version said again: nothing.
    await t.sleep(400);
    const own = fresh();
    await say(t, "f", "changed", { version: hiddenWrite.version, sha256: sha256(Buffer.from(hiddenText)) });
    await t.sleep(700);
    t.check(fresh() === own, "its own version said again: nothing fetched", JSON.stringify({ own, now: fresh() }));

    // A version that needs kit files its page had not (a code block, a formula): highlighted and drawn as they come in.
    const kitText = versionOf(words, 13, "\n```js\nconst total = 18;\n```\n\n$$x^2 + y^2$$\n");
    const kitWrite = await memory.write(DOC, kitText);
    await say(t, "f", "changed", { version: kitWrite.version, sha256: sha256(Buffer.from(kitText)) });
    const drawn = await until(t, () => frame.evaluate(() => Boolean(document.querySelector(".doc-code .doc-code-fold") && document.querySelector(".katex"))));
    t.check(drawn && (await shownOf(frame)).includes("版本 13 开头"), "a code block decorated, a formula drawn", JSON.stringify({ drawn }));

    // Dropped: the page of its problem, said to the host.
    const dropped = await memory.drop(DOC);
    t.check(dropped.status === 200 && dropped.json?.panels?.includes(made.json.panel), "dropped: its panel named", JSON.stringify(dropped.json));
    const sinceDrop = await logLength(t);
    await say(t, "f", "changed", { version: "m-gone" });
    const problem = await waitRaw(t, "f", "problem", sinceDrop, { timeout: 8000 });
    const left = await frame.evaluate(() => document.body.innerText);
    t.check(problem?.code === "missing" && !left.includes(TARGET) && left.includes("找不到这个版本"), "the page of its problem, said as missing", JSON.stringify({ problem, left: left.slice(0, 80) }));
    // Handed in again and said: the page loaded again, its words back.
    const back = await memory.put(DOC);
    const sinceBack = await logLength(t);
    await say(t, "f", "changed", { version: back.version });
    const again = await waitRaw(t, "f", ["ready", "problem"], sinceBack, { timeout: 15_000 });
    const shownBack = await shownOf(await frameOf(t, "f"));
    t.check(back.status === 201 && again?.type === "ready" && again.doc?.version === back.version && shownBack.includes("版本 13 开头"), "handed in again and said: the page loaded again, its words back", JSON.stringify({ status: back.status, again: again?.type, version: again?.doc?.version }));
  });
}
