import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { bundleOf, reportBundle, sample, sha256, startMockHost } from "../../fixtures/embed-host/host.mjs";

// A snapshot's page under a mock host (docs/embed.md "Trying it: the mock hosts": tests/fixtures/embed-host/), the
// host's side of every promise "The embed" makes, read in a browser. The host is a process of its own beside the studio's server
// (its key from the studio's data folder) and a page of its own origin that frames each panel and speaks the embed's messages
// (gallery/embed v1); the browser opens the host's page alone: no page of Gallery's main server, no folder added by the host,
// nothing scanned for it. Every request the browser makes is kept (watchNetwork), and so is every request the host makes of
// Gallery (host.asks). GALLERY_TEST_EMBED_NETLOG=<file>: each scenario's requests written there too (a line each, JSON).
//   embedSnapshotVersions  two versions of docs/report.md, the words on line 120, then on 140 below 20 lines the second adds: a
//                          reveal of line 120 lands on them and a selection of them quotes lines 120 to 120 with their text, 140 in
//                          the second, 120 in the first again; each version's docs/chart.png its own, side by side (the SHA-256 of
//                          the bytes the browser got); a hash the host gave that is not the bytes' refused as the bundle comes, and
//                          a panel told to show another version than its own says problem digest and shows nothing of it.
//   embedQuote             one text with LF, CRLF, a CR alone and a byte order mark: the same lines in each, a block of two lines
//                          quoted 5 to 6 with that file's own line ending between them, a list item 9 to 9, a selection across
//                          blocks 3 to 6, in the source view the lines a selection touches, the BOM no character of line 1; every
//                          anchor the host's exact shape, every quote taken by the host's strict reading; an excerpt cut to 20,000
//                          code points, a pair never halved.
//   embedRevoke            a picture of the first version withdrawn: its panel, loaded again as the host is told to, shows the grey
//                          picture of 资源不可用 and asks for no picture at all (not the second version's, not the disk's of the same
//                          path); its address answers 404; the second version's panel shows its own still; the first version
//                          withdrawn whole: its panel says problem revoked, shows none of it, and no panel of it is made again.
//   embedPanelRestore      a panel the host disposed (its address 404 from then) made again of the same snapshot with the place the
//                          host kept: the reader back where they were; made again in the source view at that line.
//   embedStalePanel        a frame the host gave a new panel: a late place and a late quote of the old panel's dropped by the host
//                          (its place and quotes unchanged), a late reveal, init and dispose of the old panel's ignored by the page,
//                          a message of the page's side sent to the page ignored; the new panel's own reveal answered.
//   embedGuard             no capability, a made-up one, a disposed one: 404; another Host: refused; a page of another origin than
//                          the declared one (localhost at the host's port, another port) may not frame it; the page's policy
//                          (default-src 'none', script-src 'self', connect-src 'none', frame-ancestors the host's origin alone,
//                          base-uri and form-action 'none'), its fetch of Gallery's main server refused; no edit token, no host key
//                          in the page, its script or the kit's; the document's own HTML (a block, a script, a frame, an on…
//                          attribute) runs nothing; every message the page posts is for the host's origin.
//   embedDiskIndependent   the studio's folder holds docs/report.md and docs/chart.png of its own: the snapshot's page the same,
//                          byte for byte, as they are written again, renamed and deleted; the browser asks nothing of Gallery's main
//                          server and nothing of a disk, the host nothing but /__gallery/host/*, and no folder is added.

const TARGET = "收入比上季度增长 18%，主要来自新签的三家客户。";
const LINE_SAMPLES = [["lf", "\n"], ["crlf", "\r\n"], ["cr", "\r"], ["bom", "\n"]];
const linesOf = (text) => text.replace(/^﻿/, "").split(/\r\n|\n|\r/);
const countOf = (text) => linesOf(text).length - (/[\r\n]$/.test(text) ? 1 : 0);

// The browser's requests of a page and its frames, each with what answered it (a picture's bytes hashed as they come).
function watchNetwork(page) {
  const entries = [];
  const of = new Map();
  const pending = new Set();
  const onRequest = (request) => {
    const entry = { url: request.url(), method: request.method(), type: request.resourceType(), status: null, failed: null, headers: null, sha: null };
    of.set(request, entry);
    entries.push(entry);
  };
  const onResponse = (response) => {
    const entry = of.get(response.request());
    if (!entry) return;
    entry.status = response.status();
    entry.headers = response.headers();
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

// A mock host beside the studio's server, its page opened in the scenario's page (the browser's requests watched from before):
// `use(host, net)`, then the host closed, the requests written where GALLERY_TEST_EMBED_NETLOG says.
async function withHost(t, name, use) {
  const host = await startMockHost({ gallery: { port: t.port, data: path.join(t.root, "data") } });
  const net = watchNetwork(t.page);
  try {
    await t.page.goto(`${host.origin}/`, { waitUntil: "load" });
    await use(host, net);
  } finally {
    net.stop();
    await host.close();
    if (process.env.GALLERY_TEST_EMBED_NETLOG) {
      const lines = net.entries.map(({ url, method, type, status, failed, sha }) => JSON.stringify({ scenario: name, method, type, url: url.startsWith("data:") ? `${url.slice(0, 30)}…` : url, status, failed, sha }));
      const asks = host.asks.map((ask) => JSON.stringify({ scenario: name, host: ask.route, status: ask.status, reason: ask.reason }));
      await fs.appendFile(process.env.GALLERY_TEST_EMBED_NETLOG, `${[...lines, ...asks].join("\n")}\n`);
    }
  }
}

const logLength = (t) => t.page.evaluate(() => window.mockHost.log.length);
const hostState = (t, slot) => t.page.evaluate((slot) => window.mockHost.state(slot), slot);
// The first message of `type` slot `slot` takes from the `since`-th on, or null after `timeout` ms.
const waitMessage = (t, slot, type, since, timeout = 10_000) => t.page.evaluate((slot, type, since, timeout) => window.mockHost.waitFor((message) => message.slot === slot && message.type === type && (type !== "quote" || message.data.quote !== null), { since, timeout }), slot, type, since, timeout);
// Slot `slot`'s frame now.
async function frameOf(t, slot) {
  const handle = await t.page.$(`iframe[title="${slot}"]`);
  return handle ? handle.contentFrame() : null;
}

// Snapshot `snapshot` (of version `version`, { id, sha256 }) shown in slot `slot` by a new panel (POST /panel with `view`, `place`),
// `init` its fields beside the snapshot and the version's hash: { made, said (ready's or problem's message), frame }.
async function showPanel(t, host, slot, { snapshot, version, view = null, place = null, init = {}, label = "" }) {
  const made = await host.panel({ snapshot, view, place });
  if (made.status !== 201) throw new Error(`a panel of ${snapshot}: ${made.status} ${JSON.stringify(made.json)}`);
  const since = await logLength(t);
  await t.page.evaluate((slot, made, init, version, label) => window.mockHost.open(slot, made, { init, version, label }), slot, made.json, { snapshot, sha256: version.sha256, ...init }, version, label || version.id);
  const said = await t.page.evaluate((slot, since) => window.mockHost.waitFor((message) => message.slot === slot && (message.type === "ready" || message.type === "problem"), { since, timeout: 15_000 }), slot, since);
  return { made: made.json, said: said?.data ?? null, frame: await frameOf(t, slot) };
}

// A message of `type` with `fields` sent to slot `slot`'s page; what it answered of `answer` (a type), or null.
async function sendAndWait(t, slot, type, fields, answer, timeout = 5000) {
  const since = await logLength(t);
  await t.page.evaluate((slot, type, fields) => window.mockHost.send(slot, type, fields), slot, type, fields);
  return (await waitMessage(t, slot, answer, since, timeout))?.data ?? null;
}

// Frame `frame`'s selection made by `how` (a function run in the frame, with `arg`); the quote slot `slot` was told, once it settles.
async function quoteOf(t, slot, frame, how, arg) {
  await frame.evaluate(() => getSelection().removeAllRanges());
  await t.sleep(350);
  const since = await logLength(t);
  await frame.evaluate(how, arg);
  return (await waitMessage(t, slot, "quote", since, 5000))?.data.quote ?? null;
}
// In a rendered page: the innermost block whose words are `words` (white space aside; the header's title one too), all of it selected.
const selectBlock = (words) => {
  const bare = (value) => value.replace(/\s+/g, "");
  const block = [...document.querySelectorAll("[data-block-id], .doc-title")].filter((each) => bare(each.textContent) === bare(words)).at(-1);
  const range = document.createRange();
  range.selectNodeContents(block);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
};
// In a rendered page: from the `from[1]`-th character of the block of words `from[0]` to the `to[1]`-th of the block of `to[0]`.
const selectAcross = ({ from, to }) => {
  const textOf = (words) => {
    const block = [...document.querySelectorAll("[data-block-id]")].filter((each) => each.textContent.trim().startsWith(words)).at(-1);
    return document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode();
  };
  const range = document.createRange();
  range.setStart(textOf(from[0]), from[1]);
  range.setEnd(textOf(to[0]), to[1]);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
};
// In a source page: from character `from[1]` of row `from[0]` (from 1) to character `to[1]` of row `to[0]`.
const selectRows = ({ from, to }) => {
  const rows = [...document.querySelectorAll("main.web-source > .ln")];
  const words = (row) => rows[row - 1].lastElementChild.firstChild;
  const range = document.createRange();
  range.setStart(words(from[0]), from[1]);
  range.setEnd(words(to[0]), to[1]);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
};

// The SHA-256 of the picture panel `made` showed last (the browser's bytes), or null when it asked for none.
const pictureOf = async (net, made) => {
  await net.settled();
  return net.entries.filter((entry) => entry.url.startsWith(`${made.address}r/`) && entry.status === 200).at(-1)?.sha ?? null;
};
// What slot `slot`'s page shows: its <main>'s HTML and text, and the words the body shows (innerText: what is laid out, so read once
// the page is shown).
const shownOf = (frame) => frame.evaluate(() => ({ html: document.querySelector("main")?.innerHTML ?? "", text: document.querySelector("main")?.textContent ?? "", words: document.body.innerText }));

// A GET of `url` by this process (no Sec-Fetch header: what a host's process sends), `headers` added: { status, body }.
const get = (url, headers = {}) => new Promise((resolve, reject) => {
  const address = new URL(url);
  const request = http.request({ host: address.hostname, port: address.port, path: `${address.pathname}${address.search}`, method: "GET", setHost: !headers.Host, headers }, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString("utf8"), headers: response.headers }));
  });
  request.on("error", reject);
  request.end();
});

// ---------- embedSnapshotVersions ----------

export async function embedSnapshotVersions(t) {
  await withHost(t, "embedSnapshotVersions", async (host, net) => {
    const one = await reportBundle("v1");
    const two = await reportBundle("v2");
    const kept = [];
    for (const each of [one, two]) {
      const put = await host.push(each.bundle);
      t.check(put.status === 201 && /^[0-9a-f]{64}$/.test(put.json?.snapshot ?? "") && put.json.path === "docs/report.md" && put.json.resources?.join() === "docs/chart.png", `${each.bundle.artifact.id} handed in`, JSON.stringify(put));
      kept.push(put.json.snapshot);
    }
    t.check(kept[0] !== kept[1] && one.chart.toString("hex") !== two.chart.toString("hex"), "two snapshots of the same path, two pictures of the same name and other bytes");
    const versions = [one.bundle.artifact, two.bundle.artifact];
    // Each version in the same slot, in turn: 120, 140, 120 again.
    for (const [round, index, line] of [["the first version", 0, 120], ["the second version", 1, 140], ["the first version again", 0, 120]]) {
      const { made, said, frame } = await showPanel(t, host, "a", { snapshot: kept[index], version: versions[index] });
      const source = (index === 0 ? one : two).source.toString("utf8");
      t.check(said?.type === "ready" && said.view === "rendered" && said.version.id === versions[index].id && said.version.sha256 === versions[index].sha256 && said.snapshot === kept[index] && said.lines === countOf(source), `${round}: ready, its version and lines`, JSON.stringify(said));
      t.check(linesOf(source)[line - 1] === TARGET, `${round}: the words on line ${line} of its source`);
      const place = await sendAndWait(t, "a", "reveal", { line }, "place");
      const marked = await frame.evaluate(() => document.querySelector("[data-embed-reveal]")?.textContent.trim() ?? null);
      t.check(marked === TARGET && place?.place?.view === "rendered", `${round}: a reveal of line ${line} lands on the words, a place said`, JSON.stringify({ marked, place }));
      const quote = await quoteOf(t, "a", frame, selectBlock, TARGET);
      t.check(quote?.anchor?.kind === "text_range" && quote.anchor.startLine === line && quote.anchor.endLine === line && quote.excerpt === TARGET && quote.artifact?.id === versions[index].id && quote.artifact?.sha256 === versions[index].sha256, `${round}: the words selected quoted as lines ${line} to ${line}, their text, its version`, JSON.stringify(quote));
      const picture = await pictureOf(net, made);
      const drawn = await frame.evaluate(() => { const image = document.querySelector('img[src*="/r/docs/chart.png"]'); return image ? { width: image.naturalWidth, complete: image.complete } : null; });
      t.check(picture === sha256((index === 0 ? one : two).chart) && drawn?.width === 320, `${round}: its own docs/chart.png (the SHA-256 of the bytes the browser got)`, JSON.stringify({ picture, drawn }));
    }
    // Side by side: each its own picture of the same name.
    const left = await showPanel(t, host, "a", { snapshot: kept[0], version: versions[0] });
    const right = await showPanel(t, host, "b", { snapshot: kept[1], version: versions[1] });
    const pictures = [await pictureOf(net, left.made), await pictureOf(net, right.made)];
    t.check(pictures[0] === sha256(one.chart) && pictures[1] === sha256(two.chart), "side by side: each version's docs/chart.png its own", JSON.stringify(pictures));
    const quotes = await t.page.evaluate(() => window.mockHost.dropped.filter((each) => each.why === "quote"));
    t.check(quotes.length === 0, "every quote taken by the host's strict reading", JSON.stringify(quotes));

    // The version's check: a hash that is not the bytes' refused as the bundle comes (the source's, a picture's).
    const wrong = "0".repeat(64);
    const lying = await host.push(bundleOf({ id: "report-lying", path: "docs/report.md", source: one.source, digest: wrong }));
    const lyingPicture = await host.push(bundleOf({ id: "report-picture", path: "docs/report.md", source: one.source, resources: [{ path: "docs/chart.png", bytes: one.chart, digest: sha256(two.chart) }] }));
    t.check(lying.status === 422 && lying.json?.reason === "digest" && lyingPicture.status === 422 && lyingPicture.json?.reason === "digest", "a hash the host gave that is not the bytes' refused (the source's, a picture's): digest", JSON.stringify([lying, lyingPicture]));
    // A panel of the first version told to show the second's hash: problem digest, nothing of it shown, no ready.
    const since = await logLength(t);
    const told = await showPanel(t, host, "a", { snapshot: kept[0], version: versions[0], init: { sha256: versions[1].sha256 } });
    const shown = await shownOf(told.frame);
    const readies = await t.page.evaluate((since) => window.mockHost.log.slice(since).filter((message) => message.slot === "a" && message.type === "ready").length, since);
    t.check(told.said?.type === "problem" && told.said.reason === "digest" && readies === 0, "another version's hash: problem digest, no ready", JSON.stringify(told.said));
    t.check(!shown.words.includes(TARGET) && !shown.words.includes("季度报告") && /不是宿主要显示的那个版本/.test(shown.words) && !(await told.frame.evaluate(() => document.querySelector("img, [data-block-id]") !== null)), "nothing of the version shown, the problem's words alone", shown.words.slice(0, 200));
  });
}

// ---------- embedQuote ----------

export async function embedQuote(t) {
  await withHost(t, "embedQuote", async (host) => {
    for (const [name, ending] of LINE_SAMPLES) {
      const bytes = await sample(`lines/${name}.md`);
      const text = bytes.toString("utf8");
      const lines = linesOf(text);
      const bundle = bundleOf({ id: `lines-${name}`, path: `docs/lines-${name}.md`, source: bytes });
      const put = await host.push(bundle);
      const snapshot = put.json?.snapshot;
      const { said, frame } = await showPanel(t, host, "q", { snapshot, version: bundle.artifact });
      t.check(put.status === 201 && said?.type === "ready" && said.lines === 11, `${name}: handed in, ready, 11 lines`, JSON.stringify(said));
      const excerpt = (from, to) => lines.slice(from - 1, to).join(ending);
      const quoted = (quote, from, to, words = excerpt(from, to)) => quote?.anchor?.kind === "text_range" && Object.keys(quote.anchor).sort().join() === "endLine,kind,startLine" && quote.anchor.startLine === from && quote.anchor.endLine === to && quote.excerpt === words;
      // The rendered view: a block's lines whole, its own line ending between them.
      let quote = await quoteOf(t, "q", frame, selectBlock, "第二段有两行，这是第二段的第二行。");
      t.check(quoted(quote, 5, 6), `${name}: a paragraph of two lines quoted 5 to 6, the file's own ending between them`, JSON.stringify(quote));
      quote = await quoteOf(t, "q", frame, selectBlock, "列表第二项");
      t.check(quoted(quote, 9, 9), `${name}: a list's item quoted 9 to 9`, JSON.stringify(quote));
      quote = await quoteOf(t, "q", frame, selectAcross, { from: ["第一段只有一行", 2], to: ["第二段有两行", 9] });
      t.check(quoted(quote, 3, 6) && quote.locate.quote.startsWith("段只有一行"), `${name}: a selection across blocks quoted by their whole lines, 3 to 6`, JSON.stringify(quote));
      quote = await quoteOf(t, "q", frame, selectBlock, "行号样本");
      t.check(quoted(quote, 1, 1) && !quote.excerpt.includes("﻿"), `${name}: the title quoted as line 1, no byte order mark in it`, JSON.stringify(quote));
      // The source view, loaded by an init that asks for it: the lines a selection touches.
      const since = await logLength(t);
      await t.page.evaluate((snapshot, sha) => window.mockHost.send("q", "init", { snapshot, sha256: sha, view: "source" }), snapshot, bundle.artifact.sha256);
      const again = await waitMessage(t, "q", "ready", since, 15_000);
      const source = await frameOf(t, "q");
      const rows = await source.evaluate(() => [...document.querySelectorAll("main.web-source > .ln")].map((row) => row.lastElementChild.textContent));
      t.check(again?.data.view === "source" && rows.length === 11 && rows[5] === lines[5] && !rows[0].includes("﻿"), `${name}: the source view, its 11 rows its lines`, JSON.stringify({ view: again?.data.view, rows }));
      quote = await quoteOf(t, "q", source, selectRows, { from: [6, 2], to: [6, 6] });
      t.check(quoted(quote, 6, 6, lines[5].slice(2, 6)), `${name}: words of row 6 quoted as line 6, the words selected`, JSON.stringify(quote));
      quote = await quoteOf(t, "q", source, selectRows, { from: [3, 0], to: [5, lines[4].length] });
      t.check(quoted(quote, 3, 5), `${name}: rows 3 to 5 quoted 3 to 5, their own endings between them`, JSON.stringify(quote));
      quote = await quoteOf(t, "q", source, selectRows, { from: [1, 0], to: [1, 2] });
      t.check(quoted(quote, 1, 1, "# ") && quote.locate.start === 0, `${name}: the first row's words from offset 0 (the byte order mark none of them)`, JSON.stringify(quote));
      const offset = text.replace(/^﻿/, "").indexOf("- 列表第一项");
      await sendAndWait(t, "q", "reveal", { offset }, "place");
      const revealed = await source.evaluate(() => document.querySelector("[data-embed-reveal]")?.lastElementChild?.textContent ?? null);
      t.check(revealed === "- 列表第一项", `${name}: a reveal of the offset of line 8 marks row 8`, String(revealed));
    }
    // An excerpt cut to 20,000 code points, never between the halves of a pair.
    const long = `# 长段\n\n${"字".repeat(25_000)}\n\n${"😀".repeat(21_000)}\n`;
    const bundle = bundleOf({ id: "lines-long", path: "docs/long.md", source: long });
    const put = await host.push(bundle);
    const { frame } = await showPanel(t, host, "q", { snapshot: put.json.snapshot, version: bundle.artifact });
    let quote = await quoteOf(t, "q", frame, selectAcross, { from: ["字字", 0], to: ["字字", 3] });
    t.check(quote?.anchor.startLine === 3 && quote.anchor.endLine === 3 && [...quote.excerpt].length === 20_000 && "字".repeat(25_000).startsWith(quote.excerpt), "a line of 25,000 characters: its excerpt the first 20,000", JSON.stringify({ anchor: quote?.anchor, length: quote?.excerpt.length }));
    quote = await quoteOf(t, "q", frame, selectAcross, { from: ["😀", 0], to: ["😀", 4] });
    t.check(quote?.anchor.startLine === 5 && [...quote.excerpt].length === 20_000 && quote.excerpt.length === 40_000 && quote.excerpt.isWellFormed(), "a line of 21,000 emoji: 20,000 of them, no pair halved", JSON.stringify({ anchor: quote?.anchor, points: quote ? [...quote.excerpt].length : null }));
    const dropped = await t.page.evaluate(() => window.mockHost.dropped);
    t.check(dropped.length === 0, "every quote taken by the host's strict reading (its anchor's keys exactly, its excerpt's length)", JSON.stringify(dropped));
  });
}

// ---------- embedRevoke ----------

export async function embedRevoke(t) {
  await withHost(t, "embedRevoke", async (host, net) => {
    // The disk holds a file of the same path (the studio's folder: docs/report.md, docs/chart.png of its own).
    const disk = path.join(t.studio, "docs");
    await fs.mkdir(disk, { recursive: true });
    await fs.writeFile(path.join(disk, "report.md"), await sample("disk/report.md"));
    await fs.writeFile(path.join(disk, "chart.png"), await sample("disk/chart.png"));
    const diskChart = sha256(await sample("disk/chart.png"));
    const one = await reportBundle("v1");
    const two = await reportBundle("v2");
    const ids = [(await host.push(one.bundle)).json.snapshot, (await host.push(two.bundle)).json.snapshot];
    const left = await showPanel(t, host, "a", { snapshot: ids[0], version: one.bundle.artifact });
    const right = await showPanel(t, host, "b", { snapshot: ids[1], version: two.bundle.artifact });
    t.check(await pictureOf(net, left.made) === sha256(one.chart) && await pictureOf(net, right.made) === sha256(two.chart), "before: each version's picture its own");

    // The first version's picture withdrawn: the panels to load again named, the first's alone.
    const withdrawn = await host.revoke({ snapshot: ids[0], path: "docs/chart.png" });
    t.check(withdrawn.status === 200 && withdrawn.json.panels?.includes(left.made.panel) && !withdrawn.json.panels.includes(right.made.panel), "a picture withdrawn: the first version's panel named to load again, the second's not", JSON.stringify(withdrawn));
    const mark = net.entries.length;
    let since = await logLength(t);
    await t.page.evaluate(() => window.mockHost.reload("a"));
    const ready = await waitMessage(t, "a", "ready", since, 15_000);
    await net.settled();
    const frame = await frameOf(t, "a");
    const grey = await frame.evaluate(() => {
      const image = document.querySelector('img[data-ge-src="./chart.png"]');
      return image && { missing: image.dataset.snapshotMissing, title: image.title, src: image.getAttribute("src").slice(0, 26), width: image.naturalWidth };
    });
    t.check(ready && grey?.missing === "revoked" && grey.title === "资源不可用" && grey.src.startsWith("data:image/svg+xml,"), "loaded again: the grey picture of 资源不可用 in its place", JSON.stringify(grey));
    const asked = net.entries.slice(mark).filter((entry) => entry.type === "image" && !entry.url.startsWith("data:"));
    const bytes = net.entries.slice(mark).map((entry) => entry.sha).filter(Boolean);
    t.check(asked.length === 0 && !bytes.includes(sha256(two.chart)) && !bytes.includes(diskChart), "no picture asked for in its place: not the second version's, not the disk's of the same path", JSON.stringify(asked.map((entry) => entry.url)));
    const direct = await get(`${left.made.address}r/docs/chart.png`);
    t.check(direct.status === 404, "the withdrawn picture's address answers 404", String(direct.status));
    since = await logLength(t);
    await t.page.evaluate(() => window.mockHost.reload("b"));
    await waitMessage(t, "b", "ready", since, 15_000);
    t.check(await pictureOf(net, right.made) === sha256(two.chart), "the second version's panel shows its own still");
    const quote = await quoteOf(t, "a", frame, selectBlock, TARGET);
    t.check(quote?.anchor.startLine === 120 && quote.anchor.endLine === 120, "the first version's words quoted as before", JSON.stringify(quote?.anchor));

    // The first version withdrawn whole: problem revoked, nothing of it; no panel of it made again.
    const whole = await host.revoke({ snapshot: ids[0] });
    t.check(whole.status === 200 && whole.json.panels?.includes(left.made.panel), "the first version withdrawn whole, its panel named", JSON.stringify(whole));
    since = await logLength(t);
    await t.page.evaluate(() => window.mockHost.reload("a"));
    const problem = await waitMessage(t, "a", "problem", since, 15_000);
    const gone = await shownOf(await frameOf(t, "a"));
    t.check(problem?.data.reason === "revoked" && !gone.words.includes(TARGET) && /已被撤回/.test(gone.words), "loaded again: problem revoked, the problem's words alone", JSON.stringify({ problem: problem?.data, words: gone.words.slice(0, 120) }));
    const again = await host.panel({ snapshot: ids[0] });
    t.check(again.status === 404 && again.json?.reason === "missing", "no panel of it made again: missing", JSON.stringify(again));
    t.check(await pictureOf(net, right.made) === sha256(two.chart), "the second version untouched");
  });
}

// ---------- embedPanelRestore ----------

export async function embedPanelRestore(t) {
  await withHost(t, "embedPanelRestore", async (host) => {
    const one = await reportBundle("v1");
    const snapshot = (await host.push(one.bundle)).json.snapshot;
    const first = await showPanel(t, host, "a", { snapshot, version: one.bundle.artifact });
    // The reader goes to the middle (line 60, far from either end: nothing clamped) and scrolls on a little; the host keeps the
    // last place it is told.
    await sendAndWait(t, "a", "reveal", { line: 60 }, "place");
    let since = await logLength(t);
    await first.frame.evaluate(() => window.scrollBy(0, 37));
    await waitMessage(t, "a", "place", since, 5000);
    await t.sleep(400);
    const kept = (await hostState(t, "a")).place;
    const top = await first.frame.evaluate(() => window.scrollY);
    t.check(kept?.view === "rendered" && kept.line >= 50 && kept.line <= 62 && top > 500, "the host keeps the reader's place", JSON.stringify({ kept, top }));
    // Disposed: the page told, its address answers nothing more.
    await t.page.evaluate(() => window.mockHost.send("a", "dispose"));
    const disposed = await host.dispose(first.made.panel);
    t.check(disposed.status === 200 && (await get(first.made.address)).status === 404, "disposed: its address answers 404");
    await t.page.evaluate(() => window.mockHost.close("a"));
    // Made again of the same snapshot with the place kept (a frame of its own): the reader back there.
    since = await logLength(t);
    const second = await showPanel(t, host, "a", { snapshot, version: one.bundle.artifact, place: kept });
    const back = await waitMessage(t, "a", "place", since, 5000);
    const scrolled = await second.frame.evaluate(() => window.scrollY);
    t.check(second.said?.type === "ready" && second.made.panel !== first.made.panel && back?.data.place.line === kept.line && Math.abs((back.data.place.top ?? 0) - (kept.top ?? 0)) <= 2 && Math.abs(scrolled - top) <= 2, "made again with the place kept: the reader back where they were", JSON.stringify({ kept, back: back?.data.place, top, scrolled }));
    // The rendered view's place opened in the source view (a place's line is the source's either way): that row at the top.
    await t.page.evaluate(() => window.mockHost.send("a", "dispose"));
    await host.dispose(second.made.panel);
    since = await logLength(t);
    const third = await showPanel(t, host, "a", { snapshot, version: one.bundle.artifact, view: "source", place: { ...kept, view: "source", top: 0 } });
    const there = await waitMessage(t, "a", "place", since, 5000);
    const rowTop = (line) => third.frame.evaluate((line) => Math.round(document.querySelectorAll("main.web-source > .ln")[line - 1].getBoundingClientRect().top), line);
    t.check(third.said?.view === "source" && there?.data.place.view === "source" && there.data.place.line === kept.line && Math.abs(await rowTop(kept.line)) <= 2, "made in the source view at that place: its line at the top", JSON.stringify({ there: there?.data.place, row: await rowTop(kept.line) }));
    // The source view's own place: the reader scrolls to about row 40 (the first row shown, the one partly above, is the place), the
    // panel is made again there.
    since = await logLength(t);
    await third.frame.evaluate(() => window.scrollTo(0, document.querySelectorAll("main.web-source > .ln")[39].getBoundingClientRect().top + window.scrollY - 5));
    await waitMessage(t, "a", "place", since, 5000);
    await t.sleep(400);
    const keptSource = (await hostState(t, "a")).place;
    const sourceTop = await third.frame.evaluate(() => window.scrollY);
    await t.page.evaluate(() => window.mockHost.send("a", "dispose"));
    await host.dispose(third.made.panel);
    since = await logLength(t);
    const fourth = await showPanel(t, host, "a", { snapshot, version: one.bundle.artifact, view: "source", place: keptSource });
    const again = await waitMessage(t, "a", "place", since, 5000);
    const sourceScrolled = await fourth.frame.evaluate(() => window.scrollY);
    t.check(keptSource?.view === "source" && keptSource.line >= 38 && keptSource.line <= 40 && again?.data.place.line === keptSource.line && Math.abs((again.data.place.top ?? 0) - (keptSource.top ?? 0)) <= 2 && Math.abs(sourceScrolled - sourceTop) <= 2, "the source view made again at its kept row", JSON.stringify({ keptSource, again: again?.data.place, sourceTop, sourceScrolled }));
  });
}

// ---------- embedStalePanel ----------

export async function embedStalePanel(t) {
  await withHost(t, "embedStalePanel", async (host) => {
    const one = await reportBundle("v1");
    const two = await reportBundle("v2");
    const ids = [(await host.push(one.bundle)).json.snapshot, (await host.push(two.bundle)).json.snapshot];
    const old = await showPanel(t, host, "a", { snapshot: ids[0], version: one.bundle.artifact });
    // The host gives the same frame a new panel (of the second version) and disposes the old one.
    const fresh = await showPanel(t, host, "a", { snapshot: ids[1], version: two.bundle.artifact });
    t.check(fresh.said?.type === "ready" && fresh.made.panel !== old.made.panel, "the frame shows a new panel");
    t.check((await host.dispose(old.made.panel)).status === 200, "the old panel disposed");
    await sendAndWait(t, "a", "reveal", { line: 140 }, "place");
    await t.sleep(300);
    const before = await hostState(t, "a");
    const droppedBefore = await t.page.evaluate(() => window.mockHost.dropped.length);
    // Late messages of the old panel's, through the frame's window (as one posted just before the frame was given the new panel).
    await fresh.frame.evaluate((host, panel) => {
      const envelope = { protocol: "gallery/embed", v: 1, panel };
      parent.postMessage({ ...envelope, type: "place", place: { view: "rendered", line: 3, top: 0 } }, host);
      parent.postMessage({ ...envelope, type: "quote", quote: { artifact: { id: "report-v1", sha256: "0".repeat(64) }, anchor: { kind: "text_range", startLine: 3, endLine: 3 }, excerpt: "旧的", locate: { start: 0, end: 2, quote: "旧的", prefix: "", suffix: "" } } }, host);
      parent.postMessage({ ...envelope, type: "ready", version: { id: "report-v1", sha256: "0".repeat(64) }, snapshot: "0".repeat(64), view: "rendered", lines: 3 }, host);
    }, host.origin, old.made.panel);
    await t.sleep(500);
    const after = await hostState(t, "a");
    const stale = await t.page.evaluate((since) => window.mockHost.dropped.slice(since), droppedBefore);
    t.check(stale.length === 3 && stale.every((each) => each.why === "stale" && each.slot === "a"), "late place, quote and ready of the old panel dropped by the host", JSON.stringify(stale));
    t.check(JSON.stringify(after.place) === JSON.stringify(before.place) && after.quotes.length === before.quotes.length && after.ready?.panel === fresh.made.panel, "the host's place, quotes and ready the new panel's still", JSON.stringify({ before: before.place, after: after.place }));
    // Late messages for the old panel sent to the page: ignored (no answer, no mark, no scroll, not emptied). The reveal of line 140
    // faded first (a mark fresh is data-embed-reveal="", a faded one "faded").
    await t.sleep(1800);
    const scrolled = await fresh.frame.evaluate(() => window.scrollY);
    const since = await logLength(t);
    const sentBefore = await t.page.evaluate(() => window.mockHost.dropped.length);
    await t.page.evaluate((panel, snapshot) => {
      window.mockHost.send("a", "reveal", { line: 120 }, { panel });
      window.mockHost.send("a", "init", { snapshot }, { panel });
      window.mockHost.send("a", "dispose", {}, { panel });
    }, old.made.panel, ids[0]);
    // And messages of the page's side, sent to the page: no page takes them.
    await t.page.evaluate(() => {
      window.mockHost.send("a", "place", { place: { view: "rendered", line: 1 } });
      window.mockHost.send("a", "ready", { version: { id: "x", sha256: "0".repeat(64) }, snapshot: "0".repeat(64), view: "rendered", lines: 1 });
    });
    await t.sleep(800);
    const answered = await t.page.evaluate((since) => window.mockHost.log.slice(since).filter((message) => message.slot === "a"), since);
    const page = await fresh.frame.evaluate(() => ({ marked: Boolean(document.querySelector('[data-embed-reveal=""]')), y: window.scrollY, blocks: document.querySelectorAll("[data-block-id]").length }));
    t.check(answered.length === 0 && (await t.page.evaluate(() => window.mockHost.dropped.length)) === sentBefore && !page.marked && page.y === scrolled && page.blocks > 10, "the old panel's reveal, init and dispose, and messages of the page's side, ignored by the page", JSON.stringify({ answered, page }));
    const place = await sendAndWait(t, "a", "reveal", { line: 140 }, "place");
    const marked = await fresh.frame.evaluate(() => document.querySelector('[data-embed-reveal=""]')?.textContent.trim() ?? null);
    t.check(Boolean(place) && marked === TARGET, "the new panel's own reveal answered", String(marked));
    // A late message of the second slot's panel arriving from the first slot's window: not the first slot's.
    const other = await showPanel(t, host, "b", { snapshot: ids[0], version: one.bundle.artifact });
    const count = await t.page.evaluate(() => window.mockHost.dropped.length);
    await fresh.frame.evaluate((host, panel) => parent.postMessage({ protocol: "gallery/embed", v: 1, panel, type: "place", place: { view: "rendered", line: 9 } }, host), host.origin, other.made.panel);
    await t.sleep(300);
    const crossed = await t.page.evaluate((count) => window.mockHost.dropped.slice(count), count);
    t.check(crossed.length === 1 && crossed[0].why === "stale" && crossed[0].slot === "a", "another slot's panel id from this slot's window: dropped", JSON.stringify(crossed));
    t.check((await get(old.made.address)).status === 404 && (await host.dispose(old.made.panel)).status === 404, "the old panel's address 404, disposing it again: missing");
  });
}

// ---------- embedGuard ----------

export async function embedGuard(t) {
  await withHost(t, "embedGuard", async (host, net) => {
    const bytes = await sample("raw-html/report.md");
    const bundle = bundleOf({ id: "raw-html", path: "docs/report.md", source: bytes });
    const snapshot = (await host.push(bundle)).json.snapshot;
    const { made, said, frame } = await showPanel(t, host, "g", { snapshot, version: bundle.artifact });
    t.check(said?.type === "ready", "the document of HTML of its own shown");
    const embed = made.origin;
    // No capability, a made-up one, another Host: refused.
    const made_up = randomBytes(18).toString("base64url");
    const answers = { root: (await get(`${embed}/`)).status, bare: (await get(`${embed}/e/`)).status, made_up: (await get(`${embed}/e/${made_up}/`)).status, panelId: (await get(`${embed}/e/${made.panel}/`)).status, host: (await get(made.address, { Host: `localhost:${new URL(embed).port}` })).status };
    t.check(answers.root === 404 && answers.bare === 404 && answers.made_up === 404 && answers.panelId === 404 && answers.host === 403, "no capability, a made-up one, the panel's id as one: 404; another Host: 403", JSON.stringify(answers));
    const spare = await host.panel({ snapshot });
    await host.dispose(spare.json.panel);
    t.check((await get(spare.json.address)).status === 404, "a disposed panel's address: 404 (one left unused past its time: tests/unit/embed-guard.mjs, by its clock)");
    // The page's policy, as the browser got it.
    const document_ = net.entries.filter((entry) => entry.url === made.address && entry.headers).at(-1);
    const policy = (document_?.headers?.["content-security-policy"] ?? "").split(";").map((part) => part.trim());
    const directive = (name) => policy.find((part) => part.split(/\s+/)[0] === name) ?? null;
    t.check(directive("default-src") === "default-src 'none'" && directive("script-src") === "script-src 'self'" && directive("connect-src") === "connect-src 'none'" && directive("frame-ancestors") === `frame-ancestors ${host.origin}` && directive("base-uri") === "base-uri 'none'" && directive("form-action") === "form-action 'none'", "its policy: nothing by default, its own scripts, no connection, framed by the host's origin alone, no base, no form", policy.join("; "));
    const fetched = await frame.evaluate(async (main) => fetch(main).then(() => "fetched", () => "refused"), `http://127.0.0.1:${t.port}/__gallery/workspace/info`);
    t.check(fetched === "refused", "the page's fetch of Gallery's main server refused (connect-src 'none')", fetched);
    // No token, no key, in the page, its script or the kit's.
    const info = JSON.parse((await get(`http://127.0.0.1:${t.port}/__gallery/workspace/info`)).body);
    const key = await host.key();
    const scripts = [...new Set(net.entries.filter((entry) => entry.type === "script" && entry.url.startsWith(made.address)).map((entry) => entry.url))];
    const texts = [(await get(made.address)).body, (await get(made.addresses.source)).body, ...(await Promise.all(scripts.map(async (url) => (await get(url)).body)))];
    t.check(info.token && scripts.some((url) => url.endsWith("/embed.js")) && texts.every((text) => text.length > 0 && !text.includes(info.token) && !text.includes(key)), "no edit token and no host key in its pages, its script or the kit's", JSON.stringify(scripts.map((url) => url.slice(made.address.length))));
    // The document's own HTML runs nothing: no script of its, no on… attribute, no frame; its blocks grey lines.
    const inside = await frame.evaluate((base) => ({
      ran: window.ran ?? null,
      scripts: [...document.scripts].filter((script) => !(script.type === "application/json" && script.id === "gallery-embed") && !(script.src && script.src.startsWith(base))).map((script) => script.outerHTML.slice(0, 80)),
      handlers: [...document.querySelectorAll("*")].filter((element) => [...element.attributes].some((attribute) => /^on/i.test(attribute.name))).length,
      frames: document.querySelectorAll("iframe, object, embed").length,
      hidden: document.querySelectorAll("[data-md-hidden] > .doc-md-limit").length,
      box: document.body.innerText.includes("盒子里的字"),
      bold: document.querySelector("strong")?.textContent ?? null,
      inline: [...document.querySelectorAll(".doc-md-atom[data-md-raw]")].map((atom) => atom.textContent),
    }), made.address);
    await frame.evaluate(() => document.querySelector("img[data-ge-src]")?.dispatchEvent(new Event("error")));
    t.check(inside.ran === null && (await frame.evaluate(() => window.ran ?? null)) === null && inside.scripts.length === 0 && inside.handlers === 0 && inside.frames === 0 && inside.hidden === 3 && !inside.box && inside.bold === "粗体" && inside.inline.join() === "<script>window.ran = 'inline'</script>", "the document's own HTML runs nothing: its three blocks grey lines, an inline script its words, no on… attribute, no frame of its; inline formatting kept", JSON.stringify(inside));
    // Every message the page posts is for the host's origin: its posts watched a moment (a quote, then none), then let be.
    await frame.evaluate(() => {
      const real = window.parent;
      window.__posted = [];
      window.parent = { postMessage(message, target) { window.__posted.push(target); real.postMessage(message, target); } };
      window.__real = real;
    });
    const since = await logLength(t);
    await frame.evaluate(selectBlock, "下面是一段原始 HTML 块，快照页不显示它，原文里看得到。");
    await waitMessage(t, "g", "quote", since, 3000);
    await frame.evaluate(() => getSelection().removeAllRanges());
    await t.sleep(600);
    const posted = await frame.evaluate(() => { window.parent = window.__real; return window.__posted; });
    const script = (await get(`${made.address}embed.js`)).body;
    t.check(posted.length >= 2 && posted.every((target) => target === host.origin) && !/postMessage\([^()]*,\s*["'`]\*["'`]\s*\)/.test(script), "every message the page posts names the host's origin, never \"*\"", JSON.stringify(posted));
    t.check(await t.page.evaluate((embed) => window.mockHost.sent.every((each) => each.target === embed), embed), "the host posts for the embed's origin alone");
    // Framed by a page of another origin than the declared one: refused (frame-ancestors), nothing of it there.
    for (const [what, origin] of [["localhost at the host's port", `http://localhost:${host.port}`], ["another port", null]]) {
      const otherHost = origin ? null : await startMockHost({ gallery: { port: t.port, data: path.join(t.root, "data") }, port: 0 });
      const page = await t.page.browserContext().newPage();
      try {
        await page.goto(`${origin ?? otherHost.origin}/`, { waitUntil: "load" });
        await page.evaluate((made) => window.mockHost.open("x", made, { init: { snapshot: made.snapshot } }), { ...made, snapshot });
        await t.sleep(1200);
        const child = page.frames().find((each) => each !== page.mainFrame());
        const there = child ? await child.evaluate(() => Boolean(document.getElementById("gallery-embed"))).catch(() => false) : false;
        const heard = await page.evaluate(() => window.mockHost.log.length);
        t.check(Boolean(child) && !there && heard === 0, `a page of another origin (${what}) may not frame the panel: nothing of it there, nothing said`, JSON.stringify({ url: child?.url(), there, heard }));
      } finally {
        await page.close();
        await otherHost?.close();
      }
    }
  });
}

// ---------- embedDiskIndependent ----------

export async function embedDiskIndependent(t) {
  const data = path.join(t.root, "data");
  const folders = await fs.readFile(path.join(data, "folders.json"), "utf8");
  await withHost(t, "embedDiskIndependent", async (host, net) => {
    // The studio's folder holds docs/report.md and docs/chart.png of its own, the same paths as the snapshot's.
    const disk = path.join(t.studio, "docs");
    await fs.mkdir(disk, { recursive: true });
    await fs.writeFile(path.join(disk, "report.md"), await sample("disk/report.md"));
    await fs.writeFile(path.join(disk, "chart.png"), await sample("disk/chart.png"));
    const one = await reportBundle("v1");
    const two = await reportBundle("v2");
    const snapshot = (await host.push(one.bundle)).json.snapshot;
    const { made, frame } = await showPanel(t, host, "d", { snapshot, version: one.bundle.artifact });
    const first = await shownOf(frame);
    const picture = await pictureOf(net, made);
    t.check(first.words.includes(TARGET) && !first.words.includes("收入下降 5%") && picture === sha256(one.chart), "the snapshot's words and picture, not the disk's", JSON.stringify({ picture }));
    const steps = [
      ["written again", async () => {
        await fs.writeFile(path.join(disk, "report.md"), "# 磁盘上改写过的一份\n\n收入下降 9%。\n");
        await fs.writeFile(path.join(disk, "chart.png"), two.chart);
      }],
      ["renamed", async () => {
        await fs.rename(path.join(disk, "report.md"), path.join(disk, "report-renamed.md"));
        await fs.rename(path.join(disk, "chart.png"), path.join(disk, "chart-renamed.png"));
      }],
      ["deleted", async () => {
        await fs.rm(path.join(disk, "report-renamed.md"));
        await fs.rm(path.join(disk, "chart-renamed.png"));
      }],
    ];
    for (const [what, step] of steps) {
      await step();
      await t.sleep(800);
      const pictures = net.entries.filter((entry) => entry.url.startsWith(`${made.address}r/`)).length;
      const since = await logLength(t);
      await t.page.evaluate(() => window.mockHost.reload("d"));
      const ready = await waitMessage(t, "d", "ready", since, 15_000);
      const now = await shownOf(await frameOf(t, "d"));
      // The picture asked again by the page loaded again (its request may follow `ready`: waited for, its bytes read).
      const fresh = () => net.entries.filter((entry) => entry.url.startsWith(`${made.address}r/`)).slice(pictures);
      for (let waited = 0; waited < 5000 && !(fresh().length && fresh().every((entry) => entry.sha || entry.failed)); waited += 100) await t.sleep(100);
      await t.sleep(300);
      await net.settled();
      const again = fresh();
      t.check(Boolean(ready) && now.html === first.html && now.text === first.text && again.length === 1 && again[0].sha === picture, `the disk's file of the same path ${what}: the page the same, its picture the snapshot's`, JSON.stringify({ ready: Boolean(ready), same: now.html === first.html, text: now.text === first.text, again: again.map((entry) => ({ status: entry.status, sha: entry.sha, failed: entry.failed })) }));
    }
    // What the browser asked for: the host's page and the panel's alone; nothing of Gallery's main server, nothing of a disk.
    const main = new RegExp(`^https?://(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):${t.port}(?:/|$)`);
    const asked = net.entries.filter((entry) => !entry.url.startsWith("data:"));
    const strays = asked.filter((entry) => !(entry.url.startsWith(`${host.origin}/`) || entry.url.startsWith(made.address)));
    t.check(asked.length > 5 && strays.length === 0 && !asked.some((entry) => main.test(entry.url) || /^file:/i.test(entry.url) || /\/__gallery\/|\/~fp-/.test(new URL(entry.url).pathname)), "the browser asked for the host's page and the panel's alone: no route of Gallery's main server, no folder's, no file of a disk", JSON.stringify(strays.map((entry) => entry.url)));
    t.check(host.asks.length > 0 && host.asks.every((ask) => ask.route.startsWith("/__gallery/host/")), "the host asked Gallery for /__gallery/host/* alone", JSON.stringify(host.asks));
  });
  t.check(await fs.readFile(path.join(data, "folders.json"), "utf8") === folders, "no folder added: the folders' registry as it was");
  const kept = await fs.readdir(path.join(data, "snapshots", "manifests")).catch(() => []);
  t.check(kept.length === 1, "the snapshot kept in the data folder's snapshots/ alone", JSON.stringify(kept));
}
