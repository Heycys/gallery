import fs from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import { bundleOf, sha256, startMockHost } from "../../fixtures/embed-host/host.mjs";
import { createMemoryHost } from "../../fixtures/embed-host/memory-host.mjs";

// A large text and many panels in a browser (docs/folders.md "A large text in the embed", "The SDK"): the mock host of the second
// protocol.
//   embedLargeText  a text of 20 MB (340,000 lines) handed in as a snapshot, its panel's page sent small (its first lines, none of
//                   the rest), ready read only in its source with every line counted, no text surface loaded (no CodeMirror), its
//                   rows a window of them; scrolled to its end, the last line drawn; a reveal of an offset: its line put near the
//                   top, marked; line 300,000 selected and quoted: its words, its line, its offset in the whole text, of this version;
//                   the window's numbers held to the text (a line past the last, a count past 400, an offset past the end, a version
//                   not this one refused); hidden and shown again, its rows there; the light and the dark (GALLERY_TEST_SHOTS).
//   embedLargeBack  a host's buffer of a large Markdown (2.7 MB, its source a window of lines), written another version and said
//                   changed: its lines shown; its first version's words written back (an undo, another version of the host's) and
//                   said changed: those shown again, not the version before; scrolled to lines never read: drawn, of those words;
//                   a line there selected and quoted: the words on the screen, of the version shown.
//   embedLargeFile  a local text file of about 3.5 MB (70,000 lines, written in the test's root, removed after) the host grants by its
//                   path (docs/folders.md "A file in the embed"), opened to edit: its page sent small, ready read only (editing
//                   refused as too large, as a file past 2 MB is), its rows a window of its lines, no text surface, its stream of the
//                   file's versions open; scrolled to its end, its last line drawn; that line selected and quoted: its words, its
//                   line, of this version; an edit asked of its page's own route refused, the file as it was; an Agent's write of its
//                   last line on the disk: the panel follows, its last line the Agent's words, quoted of the new version.
//   embedPanelPool  twelve panels in one host page through the SDK (src/embed/client.ts connectPanel, createPanelPool: eight live at
//                   most), the first one a host's buffer edited and not saved (dirty), then eleven read-only ones, each shown, put at
//                   a line, hidden: the oldest read-only ones taken away (their frames gone, their places kept), the dirty one never,
//                   though it is the oldest (its page live, the reader's words in it); one taken away made again where it was (its
//                   line at the top), one more read-only one taken away for it.

const FEATURES = ["quote", "actions", "links"];
const HELLO = { versions: [2], features: FEATURES, container: { transport: "frame", storage: "session", keys: [], clipboard: true } };
// (A host that agrees saves: a file's panel, as tests/browser/scenarios/embed-file.mjs opens one.)
const SAVING = { ...HELLO, features: ["quote", "save", "actions", "links"] };
const SHOTS = process.env.GALLERY_TEST_SHOTS ?? "";
const DOC = "logs/server.log";

// A text of about 19.4 MB in UTF-8 (each line its number, a few of them long), what it is, and where each line starts.
function largeText() {
  const lines = [];
  let size = 0;
  for (let n = 1; size < 19_400_000; n++) {
    const line = n % 997 === 0 ? `第 ${n} 行：长一些的一行，${"数据".repeat(60)}` : `第 ${n} 行：日志 ${n % 13} 条，状态 ok，耗时 ${n % 211} ms`;
    lines.push(line);
    size += Buffer.byteLength(line, "utf8") + 1;
  }
  const text = lines.join("\n");
  const starts = new Array(lines.length);
  let at = 0;
  lines.forEach((line, index) => {
    starts[index] = at;
    at += line.length + 1;
  });
  return { text, lines, starts };
}

// A mock host beside the studio's server, registered for the second protocol, its page opened: `use(host, v2)`, then closed.
async function withHost(t, name, use) {
  const host = await startMockHost({ gallery: { port: t.port, data: path.join(t.root, "data") } });
  try {
    const v2 = await host.v2(`宿主 ${name}`);
    await t.page.goto(`${host.origin}/`, { waitUntil: "load" });
    await use(host, v2);
  } finally {
    await host.close();
  }
}
// Bundle `bundle` handed in, a grant of it for the host's page, a panel of it: its answer.
async function panelOf(host, v2, bundle, { actions = ["view", "quote"] } = {}) {
  const put = await v2.push(bundle);
  if (put.status !== 201 && put.status !== 200) throw new Error(`a bundle: ${put.status} ${JSON.stringify(put.json)}`);
  const asked = await v2.grant({ workspace: "w", doc: { provider: "snapshot", id: put.json.snapshot }, actions, origin: host.origin });
  if (asked.status !== 201) throw new Error(`a grant: ${asked.status} ${JSON.stringify(asked.json)}`);
  const made = await v2.panel({ grant: asked.json.grant.id });
  if (made.status !== 201) throw new Error(`a panel: ${made.status} ${JSON.stringify(made.json)}`);
  return { ...made.json, grant: asked.json.grant.id, snapshot: put.json.snapshot };
}
const logLength = (t) => t.page.evaluate(() => window.mockHost.log.length);
const frameOf = async (t, slot) => (await t.page.$(`iframe[title="${slot}"]`))?.contentFrame() ?? null;
const waitRaw = (t, slot, types, since, { re = null, timeout = 5000 } = {}) => t.page.evaluate((slot, types, since, re, timeout) => window.mockHost.waitFor((message) => message.slot === slot && message.raw && types.includes(message.type) && (re === null || message.data?.re === re), { since, timeout }), slot, [types].flat(), since, re, timeout).then((found) => found?.data ?? null);
const say = (t, slot, type, fields = {}, options = {}) => t.page.evaluate((slot, type, fields, options) => window.mockHost.v2(slot, type, fields, options), slot, type, fields, options);
async function ask(t, slot, type, fields, answers, { id, timeout = 5000 }) {
  const since = await logLength(t);
  await say(t, slot, type, fields, { id });
  return waitRaw(t, slot, answers, since, { re: id, timeout });
}
async function openRaw(t, slot, made, { hello = HELLO, mode = "read" } = {}) {
  const since = await logLength(t);
  const started = Date.now();
  await t.page.evaluate((slot, made, raw) => window.mockHost.open(slot, made, { raw }), slot, made, { hello, port: false, open: { mode } });
  const said = await waitRaw(t, slot, ["ready", "problem"], since, { timeout: 30_000 });
  return { said, frame: await frameOf(t, slot), ms: Date.now() - started };
}
async function until(t, ready, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await t.sleep(50)) if (await ready()) return true;
  return Boolean(await ready());
}
// The rows drawn (run in the frame): their lines, the first and the last, and what the last says.
const rowsNow = () => {
  const rows = [...document.querySelectorAll(".tvs-row[data-line]")].filter((row) => row.dataset.state === "line").sort((a, b) => Number(a.dataset.line) - Number(b.dataset.line));
  return { count: rows.length, first: Number(rows[0]?.dataset.line ?? 0), last: Number(rows.at(-1)?.dataset.line ?? 0), lastWords: rows.at(-1)?.querySelector(".tvs-text")?.textContent ?? "" };
};
// The slot's picture in the light and the dark, as `name` (GALLERY_TEST_SHOTS).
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

// ---------- embedLargeText ----------

export async function embedLargeText(t) {
  const { text, lines, starts } = largeText();
  const bytes = Buffer.from(text, "utf8");
  const total = lines.length;
  await withHost(t, "embedLargeText", async (host, v2) => {
    const asked = [];
    const onRequest = (request) => asked.push(request.url());
    t.page.on("request", onRequest);
    try {
      const made = await panelOf(host, v2, bundleOf({ id: "large-1", path: DOC, source: bytes, format: "text" }));
      const page = await fetch(made.address);
      const sent = Buffer.byteLength(await page.text());
      const policy = page.headers.get("content-security-policy") ?? "";
      t.check(page.status === 200 && sent < 200_000 && /connect-src 'self'/.test(policy) && /script-src 'self'(;|$)/.test(policy) && page.headers.get("x-content-type-options") === "nosniff", "its page sent small (its first lines alone), fetching of its own origin alone, its scripts its own", JSON.stringify({ sent, policy }));
      const { said, frame, ms } = await openRaw(t, "big", made);
      t.check(said?.type === "ready" && said.view === "source" && said.mode === "read" && said.lines === total && said.actions?.quote === true && said.actions?.edit?.no === "too-large" && !(said.by?.locate ?? []).includes("heading"), "ready read only in its source, every line counted, editing refused as too large", JSON.stringify({ ms, view: said?.view, lines: said?.lines, total, edit: said?.actions?.edit, by: said?.by }));
      const first = await frame.evaluate(rowsNow);
      const surface = await frame.evaluate(() => ({ editor: Boolean(document.querySelector(".cm-editor")), rows: document.querySelectorAll("main.web-source > .ln").length, heap: performance.memory?.usedJSHeapSize ?? null }));
      t.check(first.first === 1 && first.count > 10 && !surface.editor && surface.rows === 0 && !asked.some((url) => url.includes("/kit/surface/")), "its rows a window of its lines from line 1, no text surface loaded", JSON.stringify({ first, surface }));
      t.check(surface.heap === null || surface.heap < 150_000_000, "the page's memory a window's, not the text's", JSON.stringify({ heap: surface.heap, ms }));

      // Scrolled to its end: the last line drawn.
      await frame.evaluate(() => { document.querySelector(".tvs-scroll").scrollTop = 1e9; });
      const ended = await until(t, async () => (await frame.evaluate(rowsNow)).last === total, 15_000);
      const end = await frame.evaluate(rowsNow);
      t.check(ended && end.lastWords === lines.at(-1), "scrolled to its end: its last line drawn", JSON.stringify({ end, total, words: lines.at(-1) }));
      await shots(t, "big", "embed-large-end");

      // A reveal of an offset in line 250,000: that line near the top, marked.
      const placed = await ask(t, "big", "reveal", { offset: starts[249_999] + 3 }, ["place", "problem"], { id: "r1", timeout: 15_000 });
      const marked = await until(t, () => frame.evaluate(() => Boolean(document.querySelector('.tvs-row[data-line="250000"][data-embed-reveal]'))), 5000);
      t.check(placed?.type === "place" && placed.place?.line >= 249_990 && placed.place.line <= 250_000 && marked, "a reveal of an offset: its line near the top, marked", JSON.stringify(placed));
      await shots(t, "big", "embed-large-middle");

      // Line 300,000 selected and quoted.
      await ask(t, "big", "reveal", { line: 300_000 }, ["place"], { id: "r2", timeout: 15_000 });
      await until(t, () => frame.evaluate(() => Boolean(document.querySelector('.tvs-row[data-line="300000"][data-state="line"]'))), 5000);
      await frame.evaluate(() => {
        const words = document.querySelector('.tvs-row[data-line="300000"] .tvs-text');
        const range = document.createRange();
        range.selectNodeContents(words);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
      await t.sleep(350);
      const quote = (await ask(t, "big", "quoteRequest", { context: "lines" }, "quote", { id: "q1", timeout: 15_000 }))?.quote ?? null;
      const line = lines[299_999];
      t.check(quote?.text === line && quote.lines?.start === 300_000 && quote.lines.end === 300_000 && quote.view === "source" && quote.locate?.start === starts[299_999] && quote.locate.end === starts[299_999] + line.length && quote.doc?.sha256 === sha256(bytes) && quote.locate.prefix?.length > 0 && quote.locate.suffix?.length > 0, "line 300,000 quoted: its words, its line, its offsets in the whole text, of this version", JSON.stringify({ quote, line }));

      // The window's numbers held to the text.
      const status = async (query) => (await fetch(new URL(`window?${query}`, made.address))).status;
      const sha = sha256(bytes);
      const statuses = {
        ok: await status(`from=${total - 1}&count=5&v=${sha}`),
        pastLast: await status(`from=${total}&v=${sha}`),
        tooMany: await status(`from=0&count=401&v=${sha}`),
        negative: await status(`from=-1&v=${sha}`),
        twice: await status(`from=0&from=1&v=${sha}`),
        pastEnd: await status(`offset=${text.length + 1}&v=${sha}`),
        other: await status(`from=0&v=${"0".repeat(64)}`),
        framed: (await fetch(new URL(`window?from=0&v=${sha}`, made.address), { headers: { "sec-fetch-dest": "iframe", "sec-fetch-site": "same-origin" } })).status,
      };
      t.check(statuses.ok === 200 && statuses.pastLast === 400 && statuses.tooMany === 400 && statuses.negative === 400 && statuses.twice === 400 && statuses.pastEnd === 400 && statuses.other === 409 && statuses.framed === 403, "the window's numbers held to the text: past the last line, past 400 lines, a key twice, past the end refused, another version refused, a frame's load refused", JSON.stringify(statuses));

      // Hidden and shown again: its rows there, where they were.
      const before = await frame.evaluate(rowsNow);
      await say(t, "big", "visibility", { hidden: true });
      await t.sleep(200);
      await say(t, "big", "visibility", { hidden: false });
      const back = await until(t, async () => (await frame.evaluate(rowsNow)).first === before.first, 5000);
      t.check(back, "hidden and shown again: its rows where they were", JSON.stringify({ before, after: await frame.evaluate(rowsNow) }));
    } finally {
      t.page.off("request", onRequest);
    }
  });
}

// ---------- embedLargeBack ----------

export async function embedLargeBack(t) {
  const BIG = "docs/big.md";
  // (About 2.7 MB: line n "<tag> line n" and the same filler.)
  const wordsOf = (tag) => Array.from({ length: 60_000 }, (_, at) => `${tag} line ${at + 1} ${"x".repeat(30)}`).join("\n");
  const one = wordsOf("one");
  const two = wordsOf("two");
  await withHost(t, "embedLargeBack", async (host, v2) => {
    const memory = createMemoryHost(v2, { files: { [BIG]: one }, origin: host.origin });
    const put = await memory.put(BIG);
    const made = await memory.panel(BIG, { view: "source" });
    t.check((put.status === 200 || put.status === 201) && made.status === 201, "a large buffer handed in, a panel of it", JSON.stringify({ put: put.status, panel: made.status }));
    const { said, frame } = await openRaw(t, "back", made.json);
    t.check(said?.type === "ready" && said.mode === "read" && said.lines === 60_000, "ready read only, a window of its lines", JSON.stringify(said));
    // The rows drawn (in the frame): each line's number and its words.
    const drawn = () => frame.evaluate(() => [...document.querySelectorAll(".tvs-row[data-line]")].filter((row) => row.dataset.state === "line").sort((a, b) => Number(a.dataset.line) - Number(b.dataset.line)).map((row) => ({ line: Number(row.dataset.line), words: row.querySelector(".tvs-text")?.textContent ?? "" })));
    const allOf = async (tag) => {
      const rows = await drawn();
      return rows.length > 0 && rows.every((row) => row.words.startsWith(`${tag} line ${row.line} `));
    };
    t.check(await allOf("one"), "its first version's lines", JSON.stringify((await drawn()).slice(0, 2)));

    // Another version written and said: its lines.
    const second = await memory.write(BIG, two);
    await say(t, "back", "changed", { version: second.version, sha256: sha256(Buffer.from(two, "utf8")) });
    t.check(await until(t, () => allOf("two"), 15_000), "another version said changed: its lines", JSON.stringify((await drawn()).slice(0, 2)));

    // The first version's words written back (an undo) and said: those again.
    const third = await memory.write(BIG, one);
    await say(t, "back", "changed", { version: third.version, sha256: sha256(Buffer.from(one, "utf8")) });
    t.check(await until(t, () => allOf("one"), 15_000), "the first version's words written back and said changed: those shown again, not the version before", JSON.stringify((await drawn()).slice(0, 2)));

    // Scrolled to lines never read: drawn, of those words.
    await frame.evaluate(() => { const box = document.querySelector(".tvs-scroll"); box.scrollTop = box.scrollHeight * 0.6; });
    const middle = await until(t, async () => {
      const rows = await drawn();
      return rows.length > 5 && rows[0].line > 30_000 && rows.every((row) => row.words.startsWith(`one line ${row.line} `));
    }, 15_000);
    const rows = await drawn();
    t.check(middle, "scrolled to lines never read: drawn, of the version shown", JSON.stringify({ count: rows.length, first: rows[0] ?? null }));

    // A line there selected and quoted: the words on the screen, of the version shown.
    const chosen = rows[Math.min(2, rows.length - 1)] ?? null;
    if (!chosen) return;
    await frame.evaluate((line) => {
      const words = document.querySelector(`.tvs-row[data-line="${line}"] .tvs-text`);
      const range = document.createRange();
      range.selectNodeContents(words);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }, chosen.line);
    await t.sleep(350);
    const quote = (await ask(t, "back", "quoteRequest", { context: "lines" }, "quote", { id: "qb", timeout: 15_000 }))?.quote ?? null;
    t.check(quote?.text === chosen.words && quote.lines?.start === chosen.line && quote.doc?.version === third.version && quote.doc?.sha256 === sha256(Buffer.from(one, "utf8")), "a line there quoted: the words on the screen, its line, of the version shown", JSON.stringify({ quote: quote && { text: quote.text, lines: quote.lines, doc: quote.doc }, chosen }));
  });
}

// ---------- embedLargeFile ----------

export async function embedLargeFile(t) {
  const folder = path.join(t.root, "host-files");
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, "embedLargeFile.log");
  const lineOf = (n, tag = "") => `第 ${n} 行${tag}：日志，状态 ok，耗时 ${n % 211} ms`;
  const lines = Array.from({ length: 70_000 }, (_, at) => lineOf(at + 1));
  const words = `${lines.join("\n")}\n`;
  const total = lines.length;
  await fs.writeFile(file, words);
  // A line selected (run in the frame): its words, all of them.
  const select = (line) => {
    const words = document.querySelector(`.tvs-row[data-line="${line}"] .tvs-text`);
    const range = document.createRange();
    range.selectNodeContents(words);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  };
  try {
    await withHost(t, "embedLargeFile", async (host, v2) => {
      const asked = [];
      const onRequest = (request) => asked.push(request.url());
      t.page.on("request", onRequest);
      // (Its stream a WebSocket: no request puppeteer tells of, CDP's Network does.)
      const cdp = await t.page.createCDPSession();
      await cdp.send("Network.enable");
      cdp.on("Network.webSocketCreated", ({ url }) => asked.push(url));
      try {
        const granted = await v2.grant({ workspace: "w", doc: { provider: "file", path: file }, actions: ["view", "quote", "edit"], origin: host.origin });
        t.check(granted.status === 201, "a local text file of 3.5 MB granted by its path", JSON.stringify(granted.json));
        const made = await v2.panel({ grant: granted.json.grant.id, view: "source" });
        t.check(made.status === 201, "a panel of it", JSON.stringify(made.json));
        const page = await fetch(made.json.address);
        const sent = Buffer.byteLength(await page.text());
        t.check(page.status === 200 && sent < 200_000 && /connect-src 'self'/.test(page.headers.get("content-security-policy") ?? ""), "its page sent small (its first lines alone), fetching of its own origin", JSON.stringify({ status: page.status, sent }));
        const { said, frame } = await openRaw(t, "file", made.json, { hello: SAVING, mode: "edit" });
        t.check(said?.type === "ready" && said.mode === "read" && said.view === "source" && said.lines === total && said.doc?.provider === "file" && said.actions?.quote === true && said.actions?.edit?.no === "too-large", "opened to edit: ready read only, every line counted, editing refused as too large", JSON.stringify({ type: said?.type, mode: said?.mode, view: said?.view, lines: said?.lines, doc: said?.doc, edit: said?.actions?.edit }));
        const first = await frame.evaluate(rowsNow);
        const editor = await frame.evaluate(() => Boolean(document.querySelector(".cm-editor")));
        t.check(first.first === 1 && first.count > 10 && !editor && !asked.some((url) => url.includes("/kit/surface/")), "its rows a window of its lines from line 1, no text surface", JSON.stringify({ first, editor }));
        t.check(await until(t, () => asked.some((url) => /\/e\/[^/]+\/events$/.test(url)), 5000), "its stream of the file's versions open");

        // Scrolled to its end: its last line drawn, selected and quoted.
        await frame.evaluate(() => { document.querySelector(".tvs-scroll").scrollTop = 1e9; });
        const ended = await until(t, async () => (await frame.evaluate(rowsNow)).last === total, 15_000);
        t.check(ended && (await frame.evaluate(rowsNow)).lastWords === lines.at(-1), "scrolled to its end: its last line drawn", JSON.stringify(await frame.evaluate(rowsNow)));
        await frame.evaluate(select, total);
        await t.sleep(350);
        const quote = (await ask(t, "file", "quoteRequest", { context: "lines" }, "quote", { id: "qf1", timeout: 15_000 }))?.quote ?? null;
        t.check(quote?.text === lines.at(-1) && quote.lines?.start === total && quote.lines.end === total && quote.doc?.sha256 === sha256(Buffer.from(words, "utf8")), "its last line quoted: its words, its line, of this version", JSON.stringify({ quote: quote && { text: quote.text, lines: quote.lines, doc: quote.doc } }));

        // Read only: an edit asked of its page's own route refused, the file as it was.
        const refused = await frame.evaluate(async () => {
          const config = JSON.parse(document.getElementById("gallery-embed").textContent);
          const answer = await fetch(`${config.base}edit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: config.doc.version, request: "large-file-1", base: "0".repeat(16), units: [{ start: 0, end: 0, text: "x" }] }) });
          return { status: answer.status, json: await answer.json().catch(() => null) };
        });
        t.check(refused.status === 409 && refused.json?.reason === "too-large" && (await fs.readFile(file, "utf8")) === words, "an edit of its page's refused: too large, the file as it was", JSON.stringify(refused));

        // An Agent's write of its last line on the disk: the panel follows.
        const agent = words.replace(`${lines.at(-1)}\n`, `${lineOf(total, "（Agent 改的）")}\n`);
        await fs.writeFile(file, agent);
        const followed = await until(t, async () => (await frame.evaluate(rowsNow)).lastWords === lineOf(total, "（Agent 改的）"), 20_000);
        t.check(followed, "an Agent's write on the disk: the panel follows, its last line the Agent's words", JSON.stringify(await frame.evaluate(rowsNow)));
        await frame.evaluate(select, total);
        await t.sleep(350);
        const after = (await ask(t, "file", "quoteRequest", { context: "lines" }, "quote", { id: "qf2", timeout: 15_000 }))?.quote ?? null;
        t.check(after?.text === lineOf(total, "（Agent 改的）") && after.lines?.start === total && after.doc?.sha256 === sha256(Buffer.from(agent, "utf8")), "quoted again: the Agent's words, of the new version", JSON.stringify({ quote: after && { text: after.text, lines: after.lines, doc: after.doc } }));
        await shots(t, "file", "embed-large-file");
      } finally {
        t.page.off("request", onRequest);
        await cdp.detach().catch(() => {});
      }
    });
  } finally {
    await fs.rm(file, { force: true });
  }
}

// ---------- embedPanelPool ----------

// The SDK bundled for a page (src/embed/client.ts: window.GallerySdk).
async function sdkScript() {
  const made = await build({ entryPoints: [path.resolve("src/embed/client.ts")], bundle: true, write: false, platform: "browser", target: "es2022", format: "iife", globalName: "GallerySdk", logLevel: "error" });
  return made.outputFiles[0].text;
}
// The host's side, in its page: panels framed in a box of their own through the SDK, in a pool of eight live at most.
function poolPage() {
  const { connectPanel, createPanelPool } = window.GallerySdk;
  const box = document.createElement("div");
  box.id = "pool";
  box.style.cssText = "position: fixed; inset: 0 auto auto 0; width: 420px; height: 320px; z-index: 5; background: #fff";
  document.body.append(box);
  const live = new Map(); // id -> { panel, frame }
  const evicted = [];
  const pool = createPanelPool({
    most: 8,
    evict(id, kept) {
      const shown = live.get(id);
      shown?.panel.dispose();
      shown?.frame.remove();
      live.delete(id);
      evicted.push({ id, kept });
    },
  });
  const frameFor = (id) => {
    const frame = document.createElement("iframe");
    frame.title = `pool-${id}`;
    frame.style.cssText = "position: absolute; inset: 0; width: 420px; height: 320px; border: 0";
    box.append(frame);
    return frame;
  };
  window.__pool = {
    evicted,
    live: () => pool.live(),
    frames: () => [...box.querySelectorAll("iframe")].map((frame) => frame.title),
    // Panel `made` shown as `id` (its frame, the SDK's panel, opened in `mode` at `place`): the ready's lines.
    async show(id, made, { mode = "read", place = null } = {}) {
      const frame = frameFor(id);
      const panel = connectPanel({ panel: made.panel, origin: made.origin, frame, address: made.address, container: { storage: "session", keys: [], clipboard: false }, ...(mode === "edit" ? { onSave: () => new Promise(() => {}), onRead: () => new Promise(() => {}) } : {}) });
      live.set(id, { panel, frame });
      const opened = await panel.open({ mode, ...(place ? { place } : {}) });
      await pool.add(id, panel, { visible: true });
      for (const [other, shown] of live) if (other !== id) shown.frame.style.visibility = "hidden";
      return opened.state === "ready" ? { state: "ready", lines: opened.ready.lines, mode: opened.ready.mode } : { state: opened.state };
    },
    async reveal(id, line) {
      const answer = await live.get(id).panel.reveal({ line });
      return answer.state === "place" ? answer.place : null;
    },
    state: (id) => {
      const shown = live.get(id);
      return shown ? { phase: shown.panel.state.phase, dirty: shown.panel.state.dirty, mode: shown.panel.state.mode, place: shown.panel.state.place } : null;
    },
    async hide(id) {
      const shown = live.get(id);
      if (shown) shown.frame.style.visibility = "hidden";
      shown?.panel.visibility(true);
      return pool.hide(id);
    },
    revive: (id) => pool.revive(id),
  };
}

export async function embedPanelPool(t) {
  await withHost(t, "embedPanelPool", async (host, v2) => {
    await t.page.addScriptTag({ content: await sdkScript() });
    await t.page.evaluate(poolPage);
    // The first: a host's buffer, edited in its panel, its save never answered (dirty).
    const memory = createMemoryHost(v2, { files: { "drafts/draft.md": `# 草稿\n\n${Array.from({ length: 60 }, (_, at) => `第 ${at + 1} 段。`).join("\n\n")}\n` }, origin: host.origin });
    await memory.put("drafts/draft.md");
    const draft = await memory.panel("drafts/draft.md", { actions: ["view", "quote", "edit"], view: "source" });
    t.check(draft.status === 201, "a panel of the buffer that edits", JSON.stringify(draft.json));
    const opened = await t.page.evaluate((made) => window.__pool.show("dirty", made, { mode: "edit" }), draft.json);
    t.check(opened.state === "ready" && opened.mode === "edit", "the buffer's panel ready to edit", JSON.stringify(opened));
    const frame = await frameOf(t, "pool-dirty");
    await until(t, () => frame.evaluate(() => Boolean(document.querySelector(".cm-content"))), 10_000);
    const line = await frame.evaluateHandle(() => [...document.querySelectorAll(".cm-content > .cm-line")].find((each) => each.textContent.startsWith("第 3 段")) ?? null);
    await line.asElement().click();
    await t.page.keyboard.press("End");
    await t.page.keyboard.type("读者加的字。");
    const dirty = await until(t, async () => (await t.page.evaluate(() => window.__pool.state("dirty")))?.dirty === true, 10_000);
    t.check(dirty, "typed, its save not answered: dirty", JSON.stringify(await t.page.evaluate(() => window.__pool.state("dirty"))));
    await t.page.evaluate(() => window.__pool.hide("dirty"));

    // Eleven read-only ones after it, each put at its own line and hidden.
    const made = [];
    for (let n = 1; n <= 11; n++) {
      const words = Array.from({ length: 300 }, (_, at) => `文档 ${n} 的第 ${at + 1} 行`).join("\n");
      const panel = await panelOf(host, v2, bundleOf({ id: `pool-${n}`, path: `docs/n${n}.txt`, source: words, format: "text" }));
      made.push(panel);
      const shown = await t.page.evaluate((id, made) => window.__pool.show(id, made), `r${n}`, panel);
      const place = await t.page.evaluate((id, line) => window.__pool.reveal(id, line), `r${n}`, 100 + n * 10);
      t.check(shown.state === "ready" && shown.lines === 300 && place?.line > 1, `read-only panel ${n} ready, put at a line`, JSON.stringify({ shown, place }));
      await t.sleep(250); // (its place said to the host)
      await t.page.evaluate((id) => window.__pool.hide(id), `r${n}`);
    }
    const after = await t.page.evaluate(() => ({ live: window.__pool.live(), evicted: window.__pool.evicted.map((each) => ({ id: each.id, place: each.kept.place, mode: each.kept.mode })), frames: window.__pool.frames() }));
    const gone = after.evicted.map((each) => each.id);
    t.check(after.live.length === 8 && gone.join(",") === "r1,r2,r3,r4" && after.live.includes("dirty") && !after.frames.includes("pool-r1") && after.frames.includes("pool-dirty"), "eight live: the oldest read-only ones taken away, their frames gone; the dirty one kept, though the oldest", JSON.stringify(after));
    t.check(after.evicted.every((each) => each.mode === "read" && each.place?.line > 1), "each one taken away: its place kept", JSON.stringify(after.evicted));

    // The first one taken away made again where it was.
    const kept = await t.page.evaluate(() => window.__pool.revive("r1"));
    const again = await v2.panel({ grant: made[0].grant });
    t.check(again.status === 201 && kept?.place?.line > 1, "the one taken away asked for again: its place", JSON.stringify({ kept, status: again.status }));
    const shown = await t.page.evaluate((made, place) => window.__pool.show("r1", made, { place }), again.json, kept.place);
    const top = await until(t, async () => (await t.page.evaluate(() => window.__pool.state("r1")))?.place?.line === kept.place.line, 5000);
    t.check(shown.state === "ready" && top, "made again: its line at the top where it was", JSON.stringify({ shown, state: await t.page.evaluate(() => window.__pool.state("r1")), kept }));
    const last = await t.page.evaluate(() => ({ live: window.__pool.live(), evicted: window.__pool.evicted.map((each) => each.id) }));
    t.check(last.live.length === 8 && last.live.includes("dirty") && last.live.includes("r1") && last.evicted.at(-1) === "r5", "shown again: one more read-only one taken away, the dirty one still kept", JSON.stringify(last));
    const words = await (await frameOf(t, "pool-dirty")).evaluate(() => document.querySelector(".cm-content")?.textContent ?? "");
    const still = await t.page.evaluate(() => window.__pool.state("dirty"));
    t.check(words.includes("第 3 段。读者加的字。") && still?.dirty === true && still.phase === "ready", "the dirty one: its page live, the reader's words in it, dirty still", JSON.stringify({ still, words: words.slice(0, 80) }));
  });
}
