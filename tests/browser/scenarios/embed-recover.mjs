import fs from "node:fs/promises";
import path from "node:path";
import { reportBundle, sha256, startMockHost } from "../../fixtures/embed-host/host.mjs";
import { createMemoryHost } from "../../fixtures/embed-host/memory-host.mjs";

// What becomes of the reader's words in a host's panel when something goes wrong (docs/folders.md "Editing in the embed", "A file
// in the embed"; the multi-host plan's 3.7 and H16, its B2, B5, C5, C6, C7): the mock host (tests/fixtures/embed-host/) and its raw
// slots, a file granted by its absolute path or a buffer of its memory, the panel's source view opened in mode edit; the page's
// fetches of its own routes watched (and held, or their answers lost, as a test asks) by a wrapper put in the frame:
//   embedLateReceipt   a file: the edit's answer held (the server wrote it): unconfirmed said with the batch's request id, the host's
//                      POST v2/receipt by it written (its version), the page never said saved meanwhile; the answer lost on the way:
//                      sent again with the same id, written once (the passage once in the file), saved said. A buffer: the host
//                      keeps the save past its time (SAVE_TIMEOUT): unconfirmed with its id, sent again with the same id, applied
//                      once.
//   embedRevokeDirty   words typed with a batch out (its answer held) and more after it, the grant withdrawn: the card of the
//                      withdrawal (复制我的, 另存为文件; the batch out said maybe saved), the editor read only, the problem with its
//                      ways, dirty unconfirmed with the batch's id; the page asks nothing of Gallery any more, says nothing saved;
//                      the host's v2/receipt of that id written still; 另存为文件 a file of every word; 复制我的 said copied
//                      (pictures of the card). A buffer's withdrawn as its save is out: no save sent after it.
//   embedHostCrash     words stuck (a file's edit never reaching Gallery; a buffer's save refused) kept as the panel's draft, the
//                      host's page gone without prepareClose, the words changed since (an Agent's line; the host's write); a new
//                      panel of the same grant (a file) or the same buffer: the words now in the editor, the draft shown beside them
//                      (你上次的草稿, 现在的版本), nothing written over by itself (pictures of the card); 用我的草稿: the reader's words
//                      in, saved once, the draft taken away; 保留现在的: the words now kept, the draft taken away.
//   embedRestartQuote  a quote of the first version (its line 120); Gallery's server stopped and started again on the same data
//                      folder; the host hands in its snapshots again and makes the panel again in the same slot: a reveal of the
//                      old quote's line lands on its words, line 120 of the first version.
//   embedDisconnect    a file's panel, the reader at line 120; the server stopped: the page says disconnected (重新连接 among its
//                      ways), its note on the page; 重新连接 said to the host as an action; the server back, the host grants again
//                      and opens a new panel where the reader was: ready, at line 120.
//   embedManyFilePanels eight file panels in one host's page (a browser keeps six connections to one origin: each panel's stream
//                      is a WebSocket, none of them): each ready to edit, each reader's words written once to its file, an Agent's
//                      write to the eighth file followed by its panel.
//   embedDraftPlaces   a draft found after an Agent changed ten other lines: of the shape before (no basis) its card counts ten
//                      places, shows six, says four more and that the whole draft goes in; with its basis the reader's one line
//                      alone, 用我的草稿 keeping every one of the Agent's lines.

const HELLO = { versions: [2], features: ["quote", "save", "actions", "links"], container: { transport: "frame", storage: "session", keys: [], clipboard: true } };
const WORDS = "# 周报\n\n第一段：本周上线了导出。\n\n第二段：下周修冲突卡片。\n\n```js\nconst answer = 42;\n```\n";
const DOC = "docs/notes.md";
const SHOTS = process.env.GALLERY_TEST_SHOTS ?? "";
const TARGET = "收入比上季度增长 18%，主要来自新签的三家客户。";

// ---------- the mock host ----------

async function withHost(t, name, use) {
  const host = await startMockHost({ gallery: { port: t.port, data: path.join(t.root, "data") } });
  try {
    const v2 = await host.v2(`宿主 ${name}`);
    await t.page.goto(`${host.origin}/`, { waitUntil: "load" });
    await use({ host, v2 });
  } finally {
    await host.close();
  }
}
// A file of `words` granted by its path (view, quote, edit): { file, grant, panel(view, place), read() }.
async function fileOf(t, v2, origin, name, words) {
  const folder = path.join(t.root, "host-files");
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, `${name}.md`);
  await fs.writeFile(file, words);
  const granted = await v2.grant({ workspace: "w", doc: { provider: "file", path: file }, actions: ["view", "quote", "edit"], origin });
  if (granted.status !== 201) throw new Error(`a grant: ${granted.status} ${JSON.stringify(granted.json)}`);
  const panel = async ({ view = "source", place = null, grant = granted.json.grant.id } = {}) => {
    const made = await v2.panel({ grant, view, ...(place ? { place } : {}) });
    if (made.status !== 201) throw new Error(`a panel: ${made.status} ${JSON.stringify(made.json)}`);
    return made.json;
  };
  return { file, grant: granted.json.grant, panel, read: () => fs.readFile(file, "utf8") };
}
const logLength = (t) => t.page.evaluate(() => window.mockHost.log.length);
const frameOf = async (t, slot) => (await t.page.$(`iframe[title="${slot}"]`))?.contentFrame() ?? null;
const waitRaw = (t, slot, types, since, { re = null, timeout = 5000 } = {}) => t.page.evaluate((slot, types, since, re, timeout) => window.mockHost.waitFor((message) => message.slot === slot && message.raw && types.includes(message.type) && (re === null || message.data?.re === re), { since, timeout }), slot, [types].flat(), since, re, timeout).then((found) => found?.data ?? null);
const rawSince = (t, slot, since) => t.page.evaluate((slot, since) => window.mockHost.log.slice(since).filter((message) => message.slot === slot && message.raw).map((message) => message.data), slot, since);
const say = (t, slot, type, fields = {}, options = {}) => t.page.evaluate((slot, type, fields, options) => window.mockHost.v2(slot, type, fields, options), slot, type, fields, options);
async function until(t, ready, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await t.sleep(40)) if (await ready()) return true;
  return Boolean(await ready());
}
// Panel `made` in raw slot `slot`, opened in `mode` (at `place`): { said (ready or problem), frame, since }.
async function openRaw(t, slot, made, { mode = "edit", place = null } = {}) {
  const since = await logLength(t);
  await t.page.evaluate((slot, made, raw) => window.mockHost.open(slot, made, { raw }), slot, made, { hello: HELLO, port: false, open: { mode, ...(place ? { place } : {}) } });
  const said = await waitRaw(t, slot, ["ready", "problem"], since, { timeout: 20_000 });
  return { said, frame: await frameOf(t, slot), since };
}
const lastOf = async (t, slot, since, type) => (await rawSince(t, slot, since)).filter((message) => message.type === type).at(-1) ?? null;
const docOf = (frame) => frame.evaluate(() => [...document.querySelectorAll(".cm-content > .cm-line")].map((line) => line.textContent).join("\n"));
const editable = (frame) => frame.evaluate(() => document.querySelector(".cm-content")?.getAttribute("aria-readonly") === "false");
const cardOf = (frame) => frame.evaluate(() => {
  const card = document.querySelector("[data-et-card]");
  return card ? { kind: card.getAttribute("data-et-card"), words: card.innerText, acts: [...card.querySelectorAll("[data-et-act]")].map((each) => each.getAttribute("data-et-act")) } : null;
});
const once = (text, words) => text.split(words).length - 1;
async function caretAfter(t, frame, words) {
  const line = await frame.evaluateHandle((words) => [...document.querySelectorAll(".cm-content > .cm-line")].find((each) => each.textContent.startsWith(words)) ?? null, words);
  const element = line.asElement();
  if (!element) throw new Error(`no line ${words}`);
  await element.click();
  await t.page.keyboard.press("End");
}
// The slot's picture in the light and the dark (GALLERY_TEST_SHOTS).
async function shots(t, slot, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  const box = await (await t.page.$(`iframe[title="${slot}"]`)).boundingBox();
  for (const theme of ["light", "dark"]) {
    await say(t, slot, "look", { theme });
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${theme}.png`), clip: { x: box.x, y: box.y, width: box.width, height: box.height } });
  }
  await say(t, slot, "look", { theme: "light" });
}

/**
 * The frame's fetches watched (window.__net: { calls: [{ route, method, body }], mode }): an edit's in mode "hold" kept until
 * releaseEdits() (its answer the server's: it was written), "lose" its answer lost on the way after the server took it (once,
 * then "pass"), "fail" never sent (the network down).
 */
const watchFetch = (frame) => frame.evaluate(() => {
  const real = window.fetch.bind(window);
  const net = { calls: [], mode: "pass", held: [], downloads: [] };
  window.__net = net;
  // (Each download asked, by its name: what 另存为文件 asked the browser for.)
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) net.downloads.push(this.download);
    return click.call(this);
  };
  window.fetch = async (url, init = {}) => {
    const route = String(url).split("?")[0].split("/").at(-1);
    let body = null;
    try {
      body = init.body ? JSON.parse(init.body) : null;
    } catch {}
    net.calls.push({ route, method: init.method ?? "GET", request: body?.request ?? null });
    if (route === "edit" && net.mode === "fail") throw new TypeError("Failed to fetch");
    if (route === "edit" && net.mode === "lose") {
      await real(url, init);
      net.mode = "pass";
      throw new TypeError("Failed to fetch");
    }
    if (route === "edit" && net.mode === "hold") {
      const answer = await real(url, init);
      return new Promise((resolve, reject) => net.held.push({ resolve: () => resolve(answer), reject: () => reject(new TypeError("Failed to fetch")) }));
    }
    return real(url, init);
  };
});
// The page's WebSockets watched (its file's stream: no request puppeteer tells of): those made, those closed, by CDP's Network.
async function watchSockets(t) {
  const client = await t.page.createCDPSession();
  await client.send("Network.enable");
  const made = [];
  const closed = new Set();
  client.on("Network.webSocketCreated", ({ requestId, url }) => made.push({ requestId, url, at: Date.now() }));
  client.on("Network.webSocketClosed", ({ requestId }) => closed.add(requestId));
  return { made, open: () => made.filter((each) => !closed.has(each.requestId)), stop: () => client.detach().catch(() => {}) };
}
const netOf = (frame) => frame.evaluate(() => ({ calls: window.__net.calls.slice(), held: window.__net.held.length, mode: window.__net.mode, downloads: window.__net.downloads.slice() }));
const setMode = (frame, mode) => frame.evaluate((mode) => { window.__net.mode = mode; }, mode);
const releaseEdits = (frame, how = "resolve") => frame.evaluate((how) => { for (const each of window.__net.held.splice(0)) each[how](); }, how);

// A buffer's saves served (the host's side, as tests/browser/scenarios/embed-edit.mjs serves them): each applied once by its id
// (a save of an id answered before: the same receipt), `hold` kept until release(), `refuse` refused.
const applied = (text, edits) => [...edits].sort((a, b) => b.start - a.start).reduce((out, { start, end, text: put }) => out.slice(0, start) + put + out.slice(end), text);
function serve(t, slot, memory, doc, options = {}) {
  const state = { saves: [], receipts: new Map(), held: [], hold: false, refuse: null, stopped: false, ...options };
  let since = 0;
  const answer = async (message) => {
    if (state.receipts.has(message.id)) return say(t, slot, "receipt", { re: message.id, ...state.receipts.get(message.id) }, { gen: message.gen });
    const words = memory.files.get(doc);
    let receipt;
    if (state.refuse) receipt = { state: "refused", reason: state.refuse };
    else if (message.plan?.base !== sha256(Buffer.from(words, "utf8"))) receipt = { state: "conflict", version: memory.version(doc), sha256: sha256(Buffer.from(words, "utf8")) };
    else {
      const next = applied(words, message.plan.edits);
      const wrote = await memory.write(doc, next);
      receipt = { state: "applied", version: wrote.version, sha256: sha256(Buffer.from(next, "utf8")) };
    }
    if (!state.refuse) state.receipts.set(message.id, receipt);
    await say(t, slot, "receipt", { re: message.id, ...receipt }, { gen: message.gen }).catch(() => {});
    if (receipt.state === "applied") await say(t, slot, "changed", { version: receipt.version, sha256: receipt.sha256 }, { gen: message.gen }).catch(() => {});
  };
  const loop = (async () => {
    while (!state.stopped) {
      const taken = await t.page.evaluate((slot, since) => {
        const log = window.mockHost.log;
        return { length: log.length, items: log.slice(since).filter((message) => message.slot === slot && message.raw && (message.type === "save" || message.type === "read")).map((message) => message.data) };
      }, slot, since).catch(() => ({ length: since, items: [] }));
      since = taken.length;
      for (const message of taken.items) {
        if (message.type === "read") {
          const words = memory.files.get(doc);
          await say(t, slot, "content", { re: message.id, text: words, version: memory.version(doc), sha256: sha256(Buffer.from(words, "utf8")) }, { gen: message.gen }).catch(() => {});
          continue;
        }
        state.saves.push(message);
        if (state.hold) state.held.push(message);
        else await answer(message);
      }
      await t.sleep(20);
    }
  })();
  return Object.assign(state, {
    async release() {
      state.hold = false;
      for (const message of state.held.splice(0)) await answer(message);
    },
    async stop() {
      state.stopped = true;
      await loop;
    },
  });
}
async function bufferPanel(memory, { doc = DOC } = {}) {
  const made = await memory.panel(doc, { actions: ["view", "quote", "edit"], view: "source" });
  if (made.status !== 201) throw new Error(`a panel: ${made.status} ${JSON.stringify(made.json)}`);
  return made.json;
}
const draftOf = async (made) => {
  const answer = await fetch(`${made.address}draft`);
  return answer.status === 200 ? (await answer.json()).draft : null;
};

// ---------- embedLateReceipt ----------

export async function embedLateReceipt(t) {
  await withHost(t, "embedLateReceipt", async ({ host, v2 }) => {
    // A file: the edit's answer held, then lost.
    const doc = await fileOf(t, v2, host.origin, "embedLateReceipt", WORDS);
    const { said, frame } = await openRaw(t, "l", await doc.panel());
    t.check(said?.type === "ready" && said.mode === "edit", "ready in mode edit", JSON.stringify(said));
    await watchFetch(frame);
    await setMode(frame, "hold");
    const since = await logLength(t);
    await caretAfter(t, frame, "第一段");
    await t.page.keyboard.type("迟到的回执。");
    const out = await until(t, async () => (await netOf(frame)).held === 1, 8000);
    const id = (await netOf(frame)).calls.find((call) => call.route === "edit")?.request ?? null;
    const written = await until(t, async () => (await doc.read()).includes("迟到的回执。"), 8000);
    t.check(out && typeof id === "string" && written, "the batch out, its answer held: the server wrote it", JSON.stringify({ out, id, written }));
    const told = await until(t, async () => (await lastOf(t, "l", since, "dirty"))?.request?.id === id);
    const dirty = await lastOf(t, "l", since, "dirty");
    t.check(told && dirty.state === "unconfirmed" && dirty.dirty === true && dirty.request.editGen >= 1, "dirty: unconfirmed, the batch's request id said", JSON.stringify(dirty));
    const receipt = await v2.ask("receipt", { grant: doc.grant.id, requestId: id });
    t.check(receipt.status === 200 && receipt.json?.state === "written" && /^h:[0-9a-f]{16}$/.test(receipt.json.version ?? "") && receipt.json.from === "book", "the host's v2/receipt by that id: written, its version", JSON.stringify(receipt.json));
    t.check(!(await rawSince(t, "l", since)).some((message) => message.type === "saved"), "never said saved while its answer is out");
    // Lost on the way: sent again with the same id (its fetch let through now), written once.
    await setMode(frame, "pass");
    await releaseEdits(frame, "reject");
    const saved = await waitRaw(t, "l", "saved", since, { timeout: 15_000 });
    const calls = (await netOf(frame)).calls.filter((call) => call.route === "edit");
    const text = await doc.read();
    t.check(saved?.state === "written" && calls.length >= 2 && calls.every((call) => call.request === id) && once(text, "迟到的回执。") === 1, "its answer lost: sent again with the same id, saved, the passage once in the file", JSON.stringify({ saved, calls: calls.length, ids: [...new Set(calls.map((call) => call.request))], times: once(text, "迟到的回执。") }));
    const clean = await until(t, async () => (await lastOf(t, "l", since, "dirty"))?.dirty === false, 6000);
    t.check(clean && once(await docOf(frame), "迟到的回执。") === 1, "dirty no more, the words once on the surface");

    // A buffer: the host keeps the save past its time.
    const memory = createMemoryHost(v2, { files: { [DOC]: WORDS }, origin: host.origin });
    await memory.put(DOC);
    const buffered = await openRaw(t, "b", await bufferPanel(memory));
    const serving = serve(t, "b", memory, DOC, { hold: true });
    try {
      const sinceB = await logLength(t);
      await caretAfter(t, buffered.frame, "第二段");
      await t.page.keyboard.type("宿主扣住的。");
      t.check(await until(t, () => serving.held.length === 1, 8000), "the save out, the host keeping it");
      const first = serving.held[0];
      const again = await until(t, () => serving.held.length >= 2, 45_000);
      const sent = serving.held.map((message) => message.id);
      const unconfirmed = (await rawSince(t, "b", sinceB)).filter((message) => message.type === "dirty").find((message) => message.state === "unconfirmed" && message.request?.id === first.id);
      t.check(again && sent.every((each) => each === first.id) && Boolean(unconfirmed), "past its time: unconfirmed with its id, sent again with the same id", JSON.stringify({ sent, unconfirmed }));
      await serving.release();
      const appliedSaid = await waitRaw(t, "b", "saved", sinceB, { timeout: 10_000 });
      t.check(appliedSaid?.state === "applied" && once(memory.files.get(DOC), "宿主扣住的。") === 1, "answered: applied once, the words once in the buffer", JSON.stringify({ appliedSaid, times: once(memory.files.get(DOC), "宿主扣住的。") }));
    } finally {
      await serving.stop();
    }
  });
}

// ---------- embedRevokeDirty ----------

export async function embedRevokeDirty(t) {
  await withHost(t, "embedRevokeDirty", async ({ host, v2 }) => {
    const doc = await fileOf(t, v2, host.origin, "embedRevokeDirty", WORDS);
    const sockets = await watchSockets(t);
    const { frame } = await openRaw(t, "r", await doc.panel());
    await watchFetch(frame);
    await setMode(frame, "hold");
    const since = await logLength(t);
    await caretAfter(t, frame, "第一段");
    await t.page.keyboard.type("撤回前发出的。");
    await until(t, async () => (await netOf(frame)).held === 1, 8000);
    const id = (await netOf(frame)).calls.find((call) => call.route === "edit")?.request ?? null;
    await until(t, async () => (await doc.read()).includes("撤回前发出的。"), 8000);
    await caretAfter(t, frame, "第二段");
    await t.page.keyboard.type("还没发出的。");
    await t.sleep(600);
    // Withdrawn: the host tells its page, and Gallery.
    const requests = [];
    const onRequest = (request) => requests.push(request.url());
    t.page.on("request", onRequest);
    const callsBefore = (await netOf(frame)).calls.length;
    const streamed = await until(t, async () => sockets.open().some((each) => /\/e\/[^/]+\/events$/.test(each.url)), 5000);
    t.check(streamed, "its stream of the file a WebSocket, open", JSON.stringify(sockets.made));
    const revokedAt = Date.now();
    const sinceRevoke = await logLength(t);
    await say(t, "r", "revoke");
    const withdrawn = await v2.revoke({ grant: doc.grant.id });
    const problem = await waitRaw(t, "r", "problem", sinceRevoke, { timeout: 5000 });
    t.check(withdrawn.status === 200 && problem?.code === "revoked" && ["copy-mine", "save-as"].every((way) => problem.actions.includes(way)), "the page says revoked, its ways copy-mine and save-as", JSON.stringify({ problem, status: withdrawn.status }));
    const card = await cardOf(frame);
    t.check(card?.kind === "revoked" && /授权已收回/.test(card.words) && /可能已经存进去了/.test(card.words) && card.acts.join() === "copy-mine,save-as", "the card of the withdrawal: 复制我的, 另存为文件, the batch out said maybe saved", JSON.stringify(card));
    const shown = await docOf(frame);
    t.check(!(await editable(frame)) && shown.includes("撤回前发出的。") && shown.includes("还没发出的。"), "the editor read only, every word of the reader's on it", shown.slice(0, 80));
    const top = await frame.evaluate(() => document.querySelector(".embed-note")?.innerText ?? "");
    t.check(top === "", "no note over it: the card says it", top);
    const dirty = await lastOf(t, "r", sinceRevoke, "dirty");
    t.check(dirty?.dirty === true && dirty.state === "unconfirmed" && dirty.request?.id === id, "dirty: unconfirmed, the batch out's id", JSON.stringify(dirty));
    // Its held answer comes: nothing said saved; nothing more asked of Gallery.
    await releaseEdits(frame, "resolve");
    await t.sleep(4500);
    const after = (await netOf(frame)).calls.slice(callsBefore);
    t.page.off("request", onRequest);
    const ofGallery = requests.filter((url) => url.includes("/e/"));
    const streams = { open: sockets.open().length, since: sockets.made.filter((each) => each.at >= revokedAt).length };
    await sockets.stop();
    t.check(after.length === 0 && ofGallery.length === 0 && streams.open === 0 && streams.since === 0, "nothing read or written after the withdrawal (no edit, no draft, no read; its stream closed, none opened again)", JSON.stringify({ after, ofGallery, streams }));
    t.check(!(await rawSince(t, "r", sinceRevoke)).some((message) => message.type === "saved"), "nothing said saved after it");
    const receipt = await v2.ask("receipt", { grant: doc.grant.id, requestId: id });
    const text = await doc.read();
    t.check(receipt.status === 200 && receipt.json?.state === "written" && once(text, "撤回前发出的。") === 1 && !text.includes("还没发出的。"), "the host's v2/receipt of the batch out: written still; the rest never written", JSON.stringify({ receipt: receipt.json, text: text.slice(0, 80) }));
    await shots(t, "r", "embed-recover-revoked");
    // 另存为文件: every word of the reader's; 复制我的: said copied.
    await frame.click('[data-et-act="save-as"]');
    const folder = path.join(t.root, "downloads");
    let name = null;
    await until(t, async () => {
      name = (await fs.readdir(folder).catch(() => [])).find((each) => each.includes("没写进文件的改动") && !each.endsWith(".crdownload")) ?? null;
      return Boolean(name);
    }, 8000);
    const saved = name ? await fs.readFile(path.join(folder, name), "utf8") : "";
    t.check(Boolean(name) && name.endsWith(".md") && saved.includes("撤回前发出的。") && saved.includes("还没发出的。") && saved.includes("# 周报"), "另存为文件: a file of the reader's whole text", JSON.stringify({ name, saved: saved.slice(0, 80), asked: (await netOf(frame)).downloads }));
    await frame.click('[data-et-act="copy-mine"]');
    const copied = await until(t, () => frame.evaluate(() => document.querySelector('[data-et-act="copy-mine"]')?.textContent === "已复制"), 3000);
    t.check(copied, "复制我的: said copied");

    // A buffer's withdrawn as its save is out: no save sent after it.
    const memory = createMemoryHost(v2, { files: { [DOC]: WORDS }, origin: host.origin });
    await memory.put(DOC);
    const made = await bufferPanel(memory);
    const buffered = await openRaw(t, "s", made);
    const serving = serve(t, "s", memory, DOC, { hold: true });
    try {
      await caretAfter(t, buffered.frame, "第二段");
      await t.page.keyboard.type("缓冲区撤回前的。");
      await until(t, () => serving.held.length === 1, 8000);
      const sinceB = await logLength(t);
      await say(t, "s", "revoke");
      const problemB = await waitRaw(t, "s", "problem", sinceB, { timeout: 5000 });
      await serving.release();
      await t.sleep(2500);
      const saves = (await rawSince(t, "s", sinceB)).filter((message) => message.type === "save" || message.type === "saved");
      const cardB = await cardOf(buffered.frame);
      t.check(problemB?.code === "revoked" && cardB?.kind === "revoked" && saves.length === 0 && !(await editable(buffered.frame)), "a buffer's withdrawn: its card, nothing sent or said saved after it", JSON.stringify({ problem: problemB?.code, card: cardB?.kind, saves }));
      const draftAsked = await draftOf(made);
      t.check(draftAsked === null, "no draft written after the withdrawal", JSON.stringify(draftAsked));
    } finally {
      await serving.stop();
    }
  });
}

// ---------- embedHostCrash ----------

export async function embedHostCrash(t) {
  await withHost(t, "embedHostCrash", async ({ host, v2 }) => {
    // A file: its edit never reaching Gallery; the host's page gone; an Agent's line since.
    const doc = await fileOf(t, v2, host.origin, "embedHostCrash", WORDS);
    const first = await doc.panel();
    const { frame } = await openRaw(t, "c", first);
    await watchFetch(frame);
    await setMode(frame, "fail");
    await caretAfter(t, frame, "第二段");
    await t.page.keyboard.type("崩溃前打的字。");
    const drafted = await until(t, async () => Boolean((await draftOf(first))?.text?.includes("崩溃前打的字。")), 10_000);
    t.check(drafted && !(await doc.read()).includes("崩溃前打的字。"), "stuck: the reader's words in the panel's draft, none in the file");
    await t.page.evaluate(() => window.mockHost.close("c"));
    await fs.writeFile(doc.file, WORDS.replace("第一段：本周上线了导出。", "第一段：Agent 改过的。"));
    await t.sleep(400);
    // (The first panel's page gone and none disposed it: it writes no more once WRITER_GRACE passed, the new one's page then writes.)
    const second = await doc.panel();
    const opened = await openRaw(t, "c2", second);
    const shown = await until(t, async () => (await cardOf(opened.frame))?.kind === "draft", 15_000);
    const card = await cardOf(opened.frame);
    const places = await opened.frame.evaluate(() => document.querySelector("[data-et-card]")?.getAttribute("data-et-places") ?? null);
    const words = await docOf(opened.frame);
    const file = await doc.read();
    t.check(opened.said?.type === "ready" && shown && !(await editable(opened.frame)) && /你上次的草稿/.test(card.words) && /现在的版本/.test(card.words) && card.words.includes("崩溃前打的字。") && card.acts.join() === "use-draft,keep-now,copy-draft,save-as", "the same grant again: writing (use-draft offered), the draft shown beside the words now, its ways, the editor read only till chosen", JSON.stringify({ mode: opened.said?.mode, card }));
    t.check(words.includes("Agent 改过的。") && !words.includes("崩溃前打的字。") && !file.includes("崩溃前打的字。") && file.includes("Agent 改过的。"), "nothing written over by itself: the words now in the editor and the file", JSON.stringify({ words: words.slice(0, 80) }));
    t.check(Boolean((await draftOf(second))?.text?.includes("崩溃前打的字。")), "the draft kept meanwhile");
    await shots(t, "c2", "embed-recover-draft");
    // 另存为文件 on it: the draft's words (not the words now) as a file.
    await opened.frame.click('[data-et-act="save-as"]');
    const downloads = path.join(t.root, "downloads");
    let draftFile = null;
    await until(t, async () => {
      draftFile = (await fs.readdir(downloads).catch(() => [])).find((each) => each.includes("没写进文件的改动") && !each.endsWith(".crdownload")) ?? null;
      return Boolean(draftFile);
    }, 8000);
    const draftSaved = draftFile ? await fs.readFile(path.join(downloads, draftFile), "utf8") : "";
    t.check(draftSaved.includes("崩溃前打的字。") && !draftSaved.includes("Agent 改过的。"), "另存为文件 on the draft's card: the draft's words as a file", JSON.stringify({ draftFile, draftSaved: draftSaved.slice(0, 80) }));
    const since = await logLength(t);
    await opened.frame.click('[data-et-act="use-draft"]');
    const saved = await waitRaw(t, "c2", "saved", since, { timeout: 10_000 });
    const after = await doc.read();
    const gone = await until(t, async () => (await draftOf(second)) === null, 8000);
    t.check(saved?.state === "written" && once(after, "崩溃前打的字。") === 1 && once(await docOf(opened.frame), "崩溃前打的字。") === 1 && (await cardOf(opened.frame)) === null && gone && (await editable(opened.frame)), "用我的草稿: the reader's words in once, written, the draft taken away, the editor editable", JSON.stringify({ saved, times: once(after, "崩溃前打的字。"), gone }));
    // (The review of H16: the draft's whole text put in took back every change made since. The Agent's line, changed since on a
    // line the reader did not touch, stays; the card counted the reader's one place alone.)
    t.check(after.includes("第一段：Agent 改过的。") && !after.includes("第一段：本周上线了导出。") && places === "1", "用我的草稿: the Agent's line changed since kept, the reader's place alone put in (the card's one place)", JSON.stringify({ after: after.slice(0, 120), places }));

    // A buffer: its save refused; the host's page gone; the host's write since; 保留现在的.
    const memory = createMemoryHost(v2, { files: { [DOC]: WORDS }, origin: host.origin });
    await memory.put(DOC);
    const made = await bufferPanel(memory);
    const buffered = await openRaw(t, "m", made);
    const refusing = serve(t, "m", memory, DOC, { refuse: "busy-host" });
    try {
      await caretAfter(t, buffered.frame, "第二段");
      await t.page.keyboard.type("宿主崩溃前的。");
      t.check(await until(t, async () => Boolean((await draftOf(made))?.text?.includes("宿主崩溃前的。")), 10_000), "a buffer's words stuck: in the panel's draft");
    } finally {
      await refusing.stop();
    }
    await t.page.evaluate(() => window.mockHost.close("m"));
    await memory.write(DOC, WORDS.replace("第一段：本周上线了导出。", "第一段：宿主改过的。"));
    const again = await bufferPanel(memory);
    const reopened = await openRaw(t, "m2", again);
    const serving = serve(t, "m2", memory, DOC);
    try {
      const drawn = await until(t, async () => (await cardOf(reopened.frame))?.kind === "draft", 8000);
      t.check(drawn && !memory.files.get(DOC).includes("宿主崩溃前的。") && (await docOf(reopened.frame)).includes("宿主改过的。"), "the buffer opened again: the draft beside the host's words now, nothing written over");
      await reopened.frame.click('[data-et-act="keep-now"]');
      const dropped = await until(t, async () => (await draftOf(again)) === null, 6000);
      await t.sleep(600);
      t.check(dropped && (await cardOf(reopened.frame)) === null && (await editable(reopened.frame)) && !memory.files.get(DOC).includes("宿主崩溃前的。") && !(await docOf(reopened.frame)).includes("宿主崩溃前的。"), "保留现在的: the host's words kept, the draft taken away, the editor editable", JSON.stringify({ dropped }));
    } finally {
      await serving.stop();
    }
  });
}

// ---------- embedRestartQuote ----------

export async function embedRestartQuote(t) {
  await withHost(t, "embedRestartQuote", async ({ host }) => {
    const one = await reportBundle("v1");
    const two = await reportBundle("v2");
    const kept = [];
    for (const each of [one, two]) kept.push((await host.push(each.bundle)).json?.snapshot);
    const version = one.bundle.artifact;
    const show = async (snapshot) => {
      const made = await host.panel({ snapshot });
      if (made.status !== 201) throw new Error(`a panel: ${made.status} ${JSON.stringify(made.json)}`);
      const since = await logLength(t);
      await t.page.evaluate((made, init, version) => window.mockHost.open("q", made, { init, version, label: version.id }), made.json, { snapshot, sha256: version.sha256 }, version);
      const said = await t.page.evaluate((since) => window.mockHost.waitFor((message) => message.slot === "q" && (message.type === "ready" || message.type === "problem"), { since, timeout: 20_000 }), since);
      return { made: made.json, said: said?.data ?? null, frame: await frameOf(t, "q") };
    };
    const before = await show(kept[0]);
    // A quote of line 120 of the first version (the words selected).
    await before.frame.evaluate(() => getSelection().removeAllRanges());
    await t.sleep(350);
    const sinceQuote = await logLength(t);
    await before.frame.evaluate((words) => {
      const bare = (value) => value.replace(/\s+/g, "");
      const block = [...document.querySelectorAll("[data-block-id]")].filter((each) => bare(each.textContent) === bare(words)).at(-1);
      const range = document.createRange();
      range.selectNodeContents(block);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }, TARGET);
    const quoted = (await t.page.evaluate((since) => window.mockHost.waitFor((message) => message.slot === "q" && message.type === "quote" && message.data.quote !== null, { since, timeout: 5000 }), sinceQuote))?.data.quote ?? null;
    t.check(before.said?.type === "ready" && quoted?.anchor?.startLine === 120 && quoted.artifact?.id === version.id, "a quote of the first version: line 120", JSON.stringify(quoted?.anchor));
    // Gallery's server stopped and started again on the same data folder.
    await t.restart({});
    const gone = await fetch(`${before.made.address}`).then((answer) => answer.status, () => 0);
    // The host hands in its snapshots again (the same ones) and makes the panel again where it was.
    const again = [];
    for (const each of [one, two]) again.push(await host.push(each.bundle));
    t.check(again.every((each) => each.status === 200 || each.status === 201) && again[0].json?.snapshot === kept[0], "its snapshots handed in again: the same ones", JSON.stringify(again.map((each) => [each.status, each.json?.snapshot === kept[again.indexOf(each)]])));
    const after = await show(kept[0]);
    const sinceReveal = await logLength(t);
    await t.page.evaluate((line) => window.mockHost.send("q", "reveal", { line }), quoted?.anchor?.startLine ?? 120);
    const place = (await t.page.evaluate((since) => window.mockHost.waitFor((message) => message.slot === "q" && message.type === "place", { since, timeout: 5000 }), sinceReveal))?.data ?? null;
    const marked = await after.frame.evaluate(() => document.querySelector("[data-embed-reveal]")?.textContent.trim() ?? null);
    t.check(gone !== 200 && after.said?.type === "ready" && after.said.version?.id === version.id && marked === TARGET && place?.place?.view === "rendered", "after the restart: the panel made again, the old quote's line 120 revealed on its words", JSON.stringify({ gone, ready: after.said?.type, marked, place }));
  });
}

// ---------- embedDisconnect ----------

export async function embedDisconnect(t) {
  await withHost(t, "embedDisconnect", async ({ host, v2 }) => {
    const lines = Array.from({ length: 200 }, (_, at) => `第 ${at + 1} 行。`);
    const doc = await fileOf(t, v2, host.origin, "embedDisconnect", `${lines.join("\n")}\n`);
    const { said, frame } = await openRaw(t, "n", await doc.panel(), { mode: "read" });
    t.check(said?.type === "ready", "ready", JSON.stringify(said));
    // The reader at line 120.
    let since = await logLength(t);
    await say(t, "n", "reveal", { line: 120 }, { id: "r1" });
    const placed = await waitRaw(t, "n", "place", since, { re: "r1", timeout: 5000 });
    t.check(placed?.place?.line > 60 && placed.place.line <= 120, "the reader at line 120", JSON.stringify(placed));
    const place = placed?.place ?? { view: "source", line: 120, top: 0 };
    since = await logLength(t);
    let problem = null;
    let note = "";
    let reconnect = null;
    await t.restart({
      between: async () => {
        problem = await waitRaw(t, "n", "problem", since, { timeout: 15_000 });
        note = await frame.evaluate(() => document.querySelector(".embed-note")?.innerText ?? "").catch(() => "");
        const sinceAction = await logLength(t);
        await frame.click('.embed-note [data-way="reconnect"]').catch(() => {});
        reconnect = await waitRaw(t, "n", "action", sinceAction, { timeout: 3000 });
      },
    });
    t.check(problem?.code === "disconnected" && problem.actions.includes("reconnect") && /连接断了/.test(note) && /重新连接/.test(note), "the server stopped: disconnected said, its note with 重新连接", JSON.stringify({ problem, note }));
    t.check(reconnect?.name === "reconnect", "重新连接: said to the host as an action", JSON.stringify(reconnect));
    // The server back: the host grants again (its grants were the server's memory) and opens a new panel where the reader was.
    const regranted = await v2.grant({ workspace: "w", doc: { provider: "file", path: doc.file }, actions: ["view", "quote", "edit"], origin: host.origin });
    t.check(regranted.status === 201, "granted again", JSON.stringify(regranted.json));
    const made = await doc.panel({ grant: regranted.json.grant.id, place });
    const back = await openRaw(t, "n", made, { mode: "read", place });
    await t.sleep(700);
    const top = await back.frame.evaluate(() => {
      const line = [...document.querySelectorAll(".cm-content > .cm-line")].find((each) => each.getBoundingClientRect().bottom > 4);
      return line?.textContent ?? "";
    });
    const at = Number(/第 (\d+) 行/.exec(top)?.[1] ?? 0);
    t.check(back.said?.type === "ready" && at > 60 && at <= 120, "a new panel where the reader was: ready, at line 120", JSON.stringify({ ready: back.said?.type, top }));
  });
}

// ---------- embedManyFilePanels ----------

// The review of H16: every file panel's page held an event stream to the embed source's origin, and a browser keeps at most six
// connections to one host and port, so that from a host's sixth file panel on no page loaded and no save, read or draft of any
// panel was ever answered. The stream a WebSocket now: eight file panels in one host's page, each ready to edit, each reader's
// words written to its file once, an Agent's write to the last one's file followed by its panel (its stream heard).
export async function embedManyFilePanels(t) {
  await withHost(t, "embedManyFilePanels", async ({ host, v2 }) => {
    const COUNT = 8;
    const docs = [];
    for (let index = 0; index < COUNT; index++) docs.push(await fileOf(t, v2, host.origin, `embedManyFilePanels-${index}`, WORDS));
    const opened = [];
    for (let index = 0; index < COUNT; index++) opened.push(await openRaw(t, `m${index}`, await docs[index].panel()));
    const ready = opened.map((each) => (each.said?.type === "ready" ? each.said.mode : each.said?.type ?? null));
    t.check(ready.every((mode) => mode === "edit"), `${COUNT} file panels in one host's page: every one ready, in mode edit`, JSON.stringify(ready));
    if (!ready.every((mode) => mode === "edit")) return;
    const saved = [];
    for (let index = 0; index < COUNT; index++) {
      const since = await logLength(t);
      await caretAfter(t, opened[index].frame, "第二段");
      await t.page.keyboard.type(`第${index + 1}个面板的字。`);
      saved.push((await waitRaw(t, `m${index}`, "saved", since, { timeout: 15_000 }))?.state ?? null);
    }
    const files = await Promise.all(docs.map((doc) => doc.read()));
    const written = files.map((text, index) => once(text, `第${index + 1}个面板的字。`));
    t.check(saved.every((state) => state === "written") && written.every((times) => times === 1), "each reader's words saved, written once to its own file", JSON.stringify({ saved, written }));
    // Its stream heard past six: an Agent's write to the last one's file, its panel follows.
    const last = docs.at(-1);
    await fs.writeFile(last.file, files.at(-1).replace("第一段：本周上线了导出。", "第一段：Agent 在第八个文件里改的。"));
    const followed = await until(t, async () => (await docOf(opened.at(-1).frame)).includes("Agent 在第八个文件里改的。"), 15_000);
    t.check(followed, "an Agent's write to the eighth file: its panel follows (its stream heard)");
  });
}

// ---------- embedDraftPlaces ----------

// The review of H16's case: a 30-line file, the reader's draft changed line 15, an Agent changed 10 other lines since. A draft of
// the shape before (no basis: the words it was typed over not kept): its card counts every place 用我的草稿 changes (ten), shows
// six and says four more, and says the whole draft goes in. A draft with its basis: its card shows the reader's one line alone, and
// 用我的草稿 puts it in, every one of the Agent's ten lines kept in the file.
export async function embedDraftPlaces(t) {
  await withHost(t, "embedDraftPlaces", async ({ host, v2 }) => {
    const base = Array.from({ length: 30 }, (_, index) => `第 ${index + 1} 行：原来的字`).join("\n") + "\n";
    const reader = base.replace("第 15 行：原来的字", "第 15 行：原来的字，读者加的一句");
    const now = base.split("\n").map((line, index) => ((index + 1) % 3 === 2 ? `${line}（Agent 改的）` : line)).join("\n");
    const doc = await fileOf(t, v2, host.origin, "embedDraftPlaces", now);
    const made = await doc.panel();
    const put = async (fields) => {
      const answer = await fetch(`${made.address}draft`, { method: "PUT", headers: { "Content-Type": "application/json", Origin: made.origin }, body: JSON.stringify({ base: sha256(Buffer.from(base, "utf8")), version: "v-before", text: reader, editGen: 3, ...fields }) });
      return answer.status;
    };
    const placesOf = (frame) => frame.evaluate(() => document.querySelector("[data-et-card]")?.getAttribute("data-et-places") ?? null);
    t.check((await put({})) === 200, "a draft of the shape before (no basis) kept for the panel");
    let opened = await openRaw(t, "d", made);
    const drawn = await until(t, async () => (await cardOf(opened.frame))?.kind === "draft", 15_000);
    let card = await cardOf(opened.frame);
    const pairs = await opened.frame.evaluate(() => document.querySelectorAll("[data-et-card] .et-words").length / 2);
    t.check(drawn && (await placesOf(opened.frame)) === "10" && pairs === 6 && /还有 4 处不同没有列出/.test(card.words) && /草稿的全文/.test(card.words) && /包括没有列出的/.test(card.words) && card.acts.includes("use-draft"), "no basis: the card counts ten places, shows six, says four more and that the whole draft goes in", JSON.stringify({ places: await placesOf(opened.frame), pairs, card }));
    await opened.frame.click('[data-et-act="keep-now"]');
    t.check(await until(t, async () => (await draftOf(made)) === null, 6000), "保留现在的: the draft taken away");
    // The same, its basis kept: the page opened again (its put-back once a page).
    t.check((await put({ basis: base })) === 200, "a draft with its basis kept for the panel");
    opened = await openRaw(t, "d", made);
    await until(t, async () => (await cardOf(opened.frame))?.kind === "draft", 15_000);
    card = await cardOf(opened.frame);
    t.check((await placesOf(opened.frame)) === "1" && card.words.includes("读者加的一句") && !/还有 \d+ 处/.test(card.words) && /别人之后在别处改的留着/.test(card.words), "with its basis: the card shows the reader's one line alone", JSON.stringify({ places: await placesOf(opened.frame), card }));
    const since = await logLength(t);
    await opened.frame.click('[data-et-act="use-draft"]');
    const saved = await waitRaw(t, "d", "saved", since, { timeout: 10_000 });
    const after = await doc.read();
    t.check(saved?.state === "written" && once(after, "（Agent 改的）") === 10 && once(after, "读者加的一句") === 1 && after === now.replace("第 15 行：原来的字", "第 15 行：原来的字，读者加的一句"), "用我的草稿: the reader's line in once, every one of the Agent's ten lines kept", JSON.stringify({ saved, agent: once(after, "（Agent 改的）") }));
  });
}
