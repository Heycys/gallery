import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { bundleOf, reportBundle, startMockHost } from "../../fixtures/embed-host/host.mjs";

// The embed's second protocol in a browser (docs/folders.md "The embed's second protocol", "Its page", "The mock host"): a host of
// the second protocol (the mock host registered with Gallery's management key, its own key from then on) hands in its bundles,
// asks a grant of each and makes its panels; its page frames each one in a raw slot (v2 原始消息): its hello as each page loads, by
// the frame's window or a port it hands the page, its open once the page's hello came, every message of the page kept as it came,
// and whatever a scenario posts, word for word, with nothing of an SDK between. The browser opens the host's page alone.
//   embedV2Hello       the features both have (a snapshot saves nothing; a word of none dropped), ready read only with its
//                      session, views, document, lines, actions and the reasons of those refused; a host without quote, actions
//                      or links (no selection said, no quote request taken, a link opened apart); a grant of view alone (quote
//                      refused, its way on to ask again); a host of version 1 alone (unsupported); a grant withdrawn while shown
//                      (revoke: nothing of the document left, its way on a button, said as action); a snapshot withdrawn (the page
//                      of a problem: its words, its ways on, its answer to the open).
//   embedV2Quote       two characters selected: the quote's text those two alone, their line, the file's own characters; the
//                      whole line only when asked (context); cut where the host says (most); the selection said by its lines and
//                      characters with no word of it; the source view's the same by the source's offsets.
//   embedV2Stale       a message of another generation dropped by the page; another view asked: the page loads it (no answer
//                      from the page before), the next page's hello one generation on, every word of it that generation, a word of
//                      the page before dropped by the page after.
//   embedTopLevelPort  a panel at the top of a window of its own: a port its own window posts as the document is read (a host's
//                      preload, by CDP) taken and spoken over; a second port, and one an opener's page posts, never.
//   embedV2Look        the host's theme (the kit's page and the embed's own style) and zoom; another language: the page made again
//                      in it; the page of a problem in both themes, its ways on as buttons.
//   embedRelocate      a quote of the first version revealed in the second: found again on its new line; of the same version:
//                      exactly; words of two places: ambiguous, a note with each place a button, the one chosen said; words of none:
//                      lost, the version it is of a way on of the host's.
//   embedV2Guard       the page's half: a word of another window, another origin, another panel, a field of another type, a type
//                      of none, a message of the page's side, a port after ready: nothing taken; every message the page posts for
//                      the host's origin, never "*"; the host's for the embed's; a grant's panel of view alone spoken to in v1:
//                      nothing said, nothing of a selection.
// GALLERY_TEST_EMBED_SHOTS=<folder>: embedV2Look and embedRelocate write their pictures there (the problem page and its ways in
// both themes, the theme and the zoom, a note of places).

const TARGET = "收入比上季度增长 18%，主要来自新签的三家客户。";
const PROTOCOL = "gallery/embed";
const FEATURES = ["quote", "save", "actions", "links"];
const CONTAINER = { transport: "frame", storage: "session", keys: [], clipboard: true };
const HELLO = { versions: [1, 2], features: FEATURES, container: CONTAINER };
const countOf = (text) => text.replace(/^﻿/, "").split(/\r\n|\n|\r/).length - (/[\r\n]$/.test(text) ? 1 : 0);

// A mock host beside the studio's server, registered for the second protocol, its page opened: `use(host, v2)`, then closed.
async function withV2(t, name, use) {
  const host = await startMockHost({ gallery: { port: t.port, data: path.join(t.root, "data") } });
  try {
    const v2 = await host.v2(`宿主 ${name}`);
    await t.page.goto(`${host.origin}/`, { waitUntil: "load" });
    await use(host, v2);
  } finally {
    await host.close();
  }
}

// Bundle `bundle` handed in by host `v2`, a grant of it for the host's page (`actions`), a panel of that grant (`view`, `place`,
// `lang`): { snapshot, grant, made }.
async function grantedPanel(host, v2, bundle, { actions = ["view", "quote"], view = null, place = null, lang = null } = {}) {
  const put = await v2.push(bundle);
  if (put.status !== 201 && put.status !== 200) throw new Error(`a bundle: ${put.status} ${JSON.stringify(put.json)}`);
  const asked = await v2.grant({ workspace: "w", doc: { provider: "snapshot", id: put.json.snapshot }, actions, origin: host.origin });
  if (asked.status !== 201) throw new Error(`a grant: ${asked.status} ${JSON.stringify(asked.json)}`);
  const made = await v2.panel({ grant: asked.json.grant.id, ...(view ? { view } : {}), ...(place ? { place } : {}), ...(lang ? { lang } : {}) });
  if (made.status !== 201) throw new Error(`a panel: ${made.status} ${JSON.stringify(made.json)}`);
  return { snapshot: put.json.snapshot, grant: asked.json.grant, made: made.json };
}

const logLength = (t) => t.page.evaluate(() => window.mockHost.log.length);
async function frameOf(t, slot) {
  const handle = await t.page.$(`iframe[title="${slot}"]`);
  return handle ? handle.contentFrame() : null;
}
// The first raw message of slot `slot` of a type of `types` (answering `re`, when given) from the `since`-th on: its data, or null.
const waitRaw = (t, slot, types, since, { re = null, timeout = 5000 } = {}) => t.page.evaluate((slot, types, since, re, timeout) => window.mockHost.waitFor((message) => message.slot === slot && message.raw && types.includes(message.type) && (re === null || message.data?.re === re), { since, timeout }), slot, [types].flat(), since, re, timeout).then((found) => found?.data ?? null);
// Every raw message of slot `slot` from the `since`-th on.
const rawSince = (t, slot, since) => t.page.evaluate((slot, since) => window.mockHost.log.slice(since).filter((message) => message.slot === slot && message.raw).map((message) => message.data), slot, since);
// A message of the second protocol to slot `slot`'s page (its panel and generation unless `options` say others).
const say = (t, slot, type, fields = {}, options = {}) => t.page.evaluate((slot, type, fields, options) => window.mockHost.v2(slot, type, fields, options), slot, type, fields, options);
// A request to slot `slot`'s page (id `id`) and its answer of `answers`, or null.
async function ask(t, slot, type, fields, answers, { id, timeout = 5000, ...options }) {
  const since = await logLength(t);
  await say(t, slot, type, fields, { id, ...options });
  return waitRaw(t, slot, answers, since, { re: id, timeout });
}
// Panel `made` in raw slot `slot`: its hello (`hello`, by a port when `port`), its open (`open`) as the page says hello; the page's
// answer to that open (ready or problem) and its frame.
async function openRaw(t, slot, made, { hello = HELLO, port = false, open = { mode: "read" }, version = null, label = "" } = {}) {
  const since = await logLength(t);
  await t.page.evaluate((slot, made, raw, version, label) => window.mockHost.open(slot, made, { raw, version, label }), slot, made, { hello, port, open }, version, label);
  const said = await waitRaw(t, slot, ["ready", "problem"], since, { timeout: 15_000 });
  return { said, frame: await frameOf(t, slot), since };
}
const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// A GET of `url` by this process (what a host's process sends): its body.
const get = (url) => new Promise((resolve, reject) => {
  http.get(url, (response) => {
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  }).on("error", reject);
});
// A picture of slot `slot`'s frame where GALLERY_TEST_EMBED_SHOTS says.
async function shot(t, slot, name) {
  const folder = process.env.GALLERY_TEST_EMBED_SHOTS;
  if (!folder) return;
  await fs.mkdir(folder, { recursive: true });
  const handle = await t.page.$(`iframe[title="${slot}"]`);
  await t.sleep(250);
  await handle?.screenshot({ path: path.join(folder, `${name}.png`) });
}

// In a rendered page (run in the frame): from the `from[1]`-th character of the block of words `from[0]` to the `to[1]`-th of `to[0]`.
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
// In a page of lines (run in the frame): from character `from[1]` of line `from[0]` (from 1) to character `to[1]` of line `to[0]`
// (-1: its end). A grant's page of a text's lines is the text surface's: a line drawn (in view) found by its number in the gutter,
// beside it, its words in the spans its language colors; a page of rows (v1's) its .ln.
const selectRows = ({ from, to }) => {
  const surface = Boolean(document.querySelector(".cm-content"));
  const rows = surface ? null : [...document.querySelectorAll("main.web-source > .ln")].map((row) => row.lastElementChild);
  const lineOf = (line) => {
    if (rows) return rows[line - 1];
    const number = [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].find((each) => each.textContent === String(line) && getComputedStyle(each).visibility !== "hidden");
    const top = number?.getBoundingClientRect().top;
    return number ? [...document.querySelectorAll(".cm-content > .cm-line")].find((each) => Math.abs(each.getBoundingClientRect().top - top) < 2) : null;
  };
  const at = (line, offset) => {
    const element = lineOf(line);
    if (!element) throw new Error(`line ${line} is not drawn`);
    let left = offset < 0 ? element.textContent.length : offset;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let last = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (left <= node.length) return [node, left];
      left -= node.length;
      last = node;
    }
    return last ? [last, last.length] : [element, 0];
  };
  const range = document.createRange();
  range.setStart(...at(from[0], from[1]));
  range.setEnd(...at(to[0], to[1]));
  getSelection().removeAllRanges();
  getSelection().addRange(range);
};
// In a rendered page: the innermost block whose words are `words`, all of it.
const selectBlock = (words) => {
  const bare = (value) => value.replace(/\s+/g, "");
  const block = [...document.querySelectorAll("[data-block-id]")].filter((each) => bare(each.textContent) === bare(words)).at(-1);
  const range = document.createRange();
  range.selectNodeContents(block);
  getSelection().removeAllRanges();
  getSelection().addRange(range);
};
const ways = (frame) => frame.evaluate(() => [...document.querySelectorAll(".embed-way")].map((each) => ({ way: each.dataset.way, text: each.textContent, primary: each.hasAttribute("data-primary") })));

// ---------- embedV2Hello ----------

export async function embedV2Hello(t) {
  await withV2(t, "embedV2Hello", async (host, v2) => {
    const one = await reportBundle("v1");
    const source = one.source.toString("utf8");
    const { snapshot, made } = await grantedPanel(host, v2, one.bundle);
    const { said, frame, since } = await openRaw(t, "a", made, { hello: { ...HELLO, features: [...FEATURES, "x-later"] }, open: { mode: "edit" }, version: one.bundle.artifact });
    const heard = await rawSince(t, "a", since);
    const hello = heard.find((message) => message.type === "hello");
    t.check(hello?.re === "h1" && Number.isInteger(hello.gen) && hello.gen >= 1 && sameList(hello.features, ["quote", "actions", "links"]), "hello: the features both have (a snapshot saves nothing, a feature of none left out), the page's generation", JSON.stringify(hello));
    t.check(said?.type === "ready" && said.re === "o1" && said.gen === hello?.gen && said.mode === "read" && said.view === "rendered" && sameList(said.views, ["rendered", "source"]) && said.lines === countOf(source) && sameList(said.keys, []) && /^[A-Za-z0-9_-]{8,128}$/.test(said.session ?? ""), "ready (an open asking edit): read only, its views, its lines, its session", JSON.stringify(said));
    t.check(said?.doc?.provider === "snapshot" && said.doc.id === snapshot && said.doc.path === "docs/report.md" && said.doc.format === "markdown" && said.doc.version === one.bundle.artifact.id && said.doc.sha256 === one.bundle.artifact.sha256, "its document", JSON.stringify(said?.doc));
    t.check(said?.actions?.view === true && said.actions.quote === true && said.actions.edit?.no === "read-only-source" && sameList(said.actions.edit.actions, ["copy", "apply"]) && /快照/.test(said.actions.edit.words) && said.actions.annotate?.no === "host-owned", "its actions: edit refused with its reason, its words and the ways on", JSON.stringify(said?.actions));
    t.check(heard.every((message) => message.protocol === PROTOCOL && message.v === 2 && message.panel === made.panel), "every word of the page's the second protocol's, of its panel");
    t.check(await frame.evaluate(() => document.documentElement.style.visibility) === "", "shown once open");
    const dropped = await t.page.evaluate(() => window.mockHost.dropped.filter((each) => each.slot === "a"));
    t.check(dropped.length === 0, "every message from the panel's frame and the embed's origin", JSON.stringify(dropped));

    // A host without quote, actions or links: nothing of a selection said, no quote request taken, a link opened apart.
    const bare = await grantedPanel(host, v2, one.bundle);
    const plain = await openRaw(t, "b", bare.made, { hello: { versions: [2], features: [] } });
    const plainHello = (await rawSince(t, "b", plain.since)).find((message) => message.type === "hello");
    t.check(plain.said?.type === "ready" && sameList(plainHello?.features, []), "a host of no feature: ready all the same", JSON.stringify(plainHello));
    const sinceSelect = await logLength(t);
    await plain.frame.evaluate(selectAcross, { from: [TARGET, 0], to: [TARGET, 4] });
    await t.sleep(700);
    const quoteAnswer = await ask(t, "b", "quoteRequest", {}, ["quote", "problem"], { id: "q1", timeout: 1500 });
    const saidSince = await rawSince(t, "b", sinceSelect);
    t.check(quoteAnswer === null && !saidSince.some((message) => message.type === "selectionChanged" || message.type === "quote"), "no quote agreed: no selection said, no quote request answered", JSON.stringify(saidSince.map((message) => message.type)));

    // A grant of view alone: no quote, whatever the host offers; the reason grant, its way on to ask again.
    const seen = await grantedPanel(host, v2, one.bundle, { actions: ["view"] });
    const viewOnly = await openRaw(t, "c", seen.made);
    const viewHello = (await rawSince(t, "c", viewOnly.since)).find((message) => message.type === "hello");
    t.check(sameList(viewHello?.features, ["actions", "links"]) && viewOnly.said?.actions?.quote?.no === "grant" && sameList(viewOnly.said.actions.quote.actions, ["request-grant"]), "a grant of view alone: quote not offered, refused by the grant", JSON.stringify({ features: viewHello?.features, quote: viewOnly.said?.actions?.quote }));

    // A host of version 1 alone (it speaks no hello of v2's): unsupported.
    const old = await grantedPanel(host, v2, one.bundle);
    const oldSince = await logLength(t);
    await t.page.evaluate((made) => window.mockHost.open("d", made, { raw: { hello: { versions: [1] }, port: false, open: null } }), old.made);
    const unsupported = await waitRaw(t, "d", "problem", oldSince, { timeout: 15_000 });
    t.check(unsupported?.code === "unsupported" && !(await rawSince(t, "d", oldSince)).some((message) => message.type === "hello"), "a hello of no version 2: problem unsupported, no hello", JSON.stringify(unsupported));

    // The grant withdrawn while shown (the host's revoke): nothing of the document left, its way on a button, chosen: action.
    const sinceRevoke = await logLength(t);
    await say(t, "a", "revoke");
    const revoked = await waitRaw(t, "a", "problem", sinceRevoke);
    const left = await frame.evaluate(() => document.body.innerText);
    t.check(revoked?.code === "revoked" && sameList(revoked.actions, ["request-grant"]) && !left.includes(TARGET) && /授权已收回/.test(left), "a revoke: nothing of the document shown, said as revoked with the way on to ask again (none of the reader's words: nothing was typed)", JSON.stringify({ revoked, left: left.slice(0, 120) }));
    const button = await ways(frame);
    t.check(sameList(button, [{ way: "request-grant", text: "重新申请授权", primary: true }]), "the way on a button, the first a pale blue", JSON.stringify(button));
    const sinceClick = await logLength(t);
    await frame.click('[data-way="request-grant"]');
    const action = await waitRaw(t, "a", "action", sinceClick);
    t.check(action?.name === "request-grant" && action.doc?.id === snapshot && action.doc?.path === "docs/report.md", "chosen: said as action, of its document", JSON.stringify(action));

    // A snapshot withdrawn: its page (made again) the page of a problem, its words, its ways on, its answer to the open.
    const withdrawn = await v2.revoke({ snapshot });
    t.check(withdrawn.status === 200 && withdrawn.json?.panels?.includes(seen.made.panel), "the snapshot withdrawn, its panels named", JSON.stringify(withdrawn.json));
    const sinceReload = await logLength(t);
    await t.page.evaluate(() => window.mockHost.reload("c"));
    const problem = await waitRaw(t, "c", ["problem", "ready"], sinceReload, { timeout: 15_000 });
    const problemFrame = await frameOf(t, "c");
    const problemWays = await ways(problemFrame);
    const words = await problemFrame.evaluate(() => document.querySelector(".embed-problem p")?.textContent ?? "");
    t.check(problem?.type === "problem" && problem.code === "revoked" && problem.re === "o2" && sameList(problem.actions, ["request-grant"]) && words === "这个版本已被撤回，不能再显示。" && sameList(problemWays.map((each) => each.way), ["request-grant"]), "the page of a problem: its words, its ways on as buttons, said in answer to the open", JSON.stringify({ problem, words, problemWays }));
  });
}

// ---------- embedV2Quote ----------

export async function embedV2Quote(t) {
  await withV2(t, "embedV2Quote", async (host, v2) => {
    const one = await reportBundle("v1");
    const { made } = await grantedPanel(host, v2, one.bundle);
    const { said, frame } = await openRaw(t, "a", made, { version: one.bundle.artifact });
    t.check(said?.type === "ready", "ready", JSON.stringify(said));
    const at = TARGET.indexOf("18");
    const since = await logLength(t);
    await frame.evaluate(selectAcross, { from: [TARGET, at], to: [TARGET, at + 2] });
    const changed = await waitRaw(t, "a", "selectionChanged", since);
    t.check(sameList(Object.keys(changed?.selection ?? {}).sort(), ["chars", "kind", "lines", "view"]) && changed.selection.view === "rendered" && changed.selection.lines.start === 120 && changed.selection.lines.end === 120 && changed.selection.chars === 2 && changed.selection.kind === "text", "the selection said by its lines and characters, no word of it", JSON.stringify(changed));
    const quoted = (await ask(t, "a", "quoteRequest", {}, "quote", { id: "q1" }))?.quote;
    t.check(quoted?.text === "18" && quoted.lines.start === 120 && quoted.lines.end === 120 && quoted.source?.text === "18" && quoted.context === undefined && quoted.view === "rendered" && quoted.doc?.version === one.bundle.artifact.id, "two characters selected: the quote's text those two, their line, the file's own characters, no context", JSON.stringify(quoted));
    const withLines = (await ask(t, "a", "quoteRequest", { context: "lines" }, "quote", { id: "q2" }))?.quote;
    t.check(withLines?.text === "18" && withLines.context?.text === TARGET && withLines.context.lines.start === 120 && withLines.context.lines.end === 120, "the whole line only when asked", JSON.stringify(withLines?.context));
    const cut = (await ask(t, "a", "quoteRequest", { most: 1 }, "quote", { id: "q3" }))?.quote;
    t.check(cut?.text === "1" && cut.cut?.total === 2, "cut where the host says", JSON.stringify(cut));
    await frame.evaluate(() => getSelection().removeAllRanges());
    const none = await ask(t, "a", "quoteRequest", {}, "quote", { id: "q4" });
    t.check(none !== null && none.quote === null, "nothing selected: null", JSON.stringify(none));

    // The source view: two characters of line 120 by the source's offsets.
    const sourcePanel = await grantedPanel(host, v2, one.bundle, { view: "source" });
    const shown = await openRaw(t, "s", sourcePanel.made);
    t.check(shown.said?.type === "ready" && shown.said.view === "source", "the source view's ready", JSON.stringify(shown.said));
    // (Line 120 brought into view first: the text surface draws the lines in view alone.)
    await ask(t, "s", "reveal", { line: 120 }, "place", { id: "r1" });
    await shown.frame.evaluate(selectRows, { from: [120, 0], to: [120, 2] });
    const sourceQuote = (await ask(t, "s", "quoteRequest", {}, "quote", { id: "q1" }))?.quote;
    t.check(sourceQuote?.view === "source" && sourceQuote.text === "收入" && sourceQuote.lines.start === 120 && sourceQuote.source?.text === "收入", "the source view: the characters selected, by their offsets", JSON.stringify(sourceQuote));
  });
}

// ---------- embedV2Stale ----------

export async function embedV2Stale(t) {
  await withV2(t, "embedV2Stale", async (host, v2) => {
    const one = await reportBundle("v1");
    const { made } = await grantedPanel(host, v2, one.bundle);
    const { said } = await openRaw(t, "a", made);
    const gen = said?.gen;
    t.check(said?.type === "ready" && Number.isInteger(gen), "ready, its generation", JSON.stringify(said));
    const old = await ask(t, "a", "reveal", { line: 120 }, ["place", "problem"], { id: "r0", gen: gen - 1, timeout: 1500 });
    t.check(old === null, "a reveal of the generation before: dropped");
    const own = await ask(t, "a", "reveal", { line: 120 }, "place", { id: "r1" });
    t.check(own?.gen === gen && own.place?.view === "rendered", "of its own: answered, its generation", JSON.stringify(own));
    // Another view: the page loads it; the page before says no ready; the next one's hello is one generation on.
    const since = await logLength(t);
    await say(t, "a", "open", { mode: "read", want: { view: "source" } }, { id: "m1" });
    const next = await waitRaw(t, "a", "ready", since, { re: "o2", timeout: 15_000 });
    const heard = await rawSince(t, "a", since);
    const helloAt = heard.findIndex((message) => message.type === "hello");
    t.check(next?.view === "source" && next.gen === gen + 1 && !heard.some((message) => message.re === "m1"), "another view: loaded (the page before answers nothing), ready one generation on", JSON.stringify({ next, types: heard.map((message) => `${message.type}:${message.gen}`) }));
    t.check(helloAt >= 0 && heard.slice(helloAt).every((message) => message.gen === gen + 1), "every word of the page after its generation", JSON.stringify(heard.slice(helloAt).map((message) => `${message.type}:${message.gen}`)));
    const late = await ask(t, "a", "reveal", { line: 3 }, ["place", "problem"], { id: "r2", gen, timeout: 1500 });
    t.check(late === null, "a word of the page before to the page after: dropped");
    const now = await ask(t, "a", "reveal", { line: 120 }, "place", { id: "r3" });
    t.check(now?.gen === gen + 1 && now.place?.view === "source" && Number.isInteger(now.place.line), "the page after's own: answered", JSON.stringify(now));
  });
}

// ---------- embedTopLevelPort ----------

export async function embedTopLevelPort(t) {
  await withV2(t, "embedTopLevelPort", async (host, v2) => {
    const one = await reportBundle("v1");
    const { made } = await grantedPanel(host, v2, one.bundle);
    const top = await t.page.browserContext().newPage();
    try {
      // The host's preload (CDP: Page.addScriptToEvaluateOnNewDocument): a port its own window posts to itself as the document is
      // read, a second one a moment later.
      await top.evaluateOnNewDocument((panel) => {
        window.__heard = [];
        window.__second = [];
        document.addEventListener("DOMContentLoaded", () => {
          const channel = new MessageChannel();
          window.__host = channel.port1;
          channel.port1.onmessage = (event) => window.__heard.push(event.data);
          window.postMessage({ protocol: "gallery/embed", v: 2, type: "port", panel }, "*", [channel.port2]);
        }, { once: true });
        window.__postSecond = () => {
          const channel = new MessageChannel();
          window.__other = channel.port1;
          channel.port1.onmessage = (event) => window.__second.push(event.data);
          window.postMessage({ protocol: "gallery/embed", v: 2, type: "port", panel }, "*", [channel.port2]);
        };
      }, made.panel);
      await top.goto(made.address, { waitUntil: "load" });
      t.check(await top.evaluate(() => document.documentElement.style.visibility) === "", "at the top: shown at once");
      const hello = (id) => ({ protocol: PROTOCOL, v: 2, type: "hello", panel: made.panel, id, ...HELLO });
      await top.evaluate((message) => window.__host.postMessage(message), hello("h1"));
      await top.waitForFunction(() => window.__heard.some((message) => message.type === "hello"), { timeout: 5000 }).catch(() => {});
      const answered = await top.evaluate(() => window.__heard.find((message) => message.type === "hello"));
      t.check(answered?.re === "h1" && Number.isInteger(answered.gen), "the window's own port: its hello answered over it", JSON.stringify(answered));
      await top.evaluate((message) => window.__host.postMessage(message), { protocol: PROTOCOL, v: 2, type: "open", panel: made.panel, gen: answered?.gen, id: "o1", mode: "read" });
      await top.waitForFunction(() => window.__heard.some((message) => message.type === "ready"), { timeout: 5000 }).catch(() => {});
      const ready = await top.evaluate(() => window.__heard.find((message) => message.type === "ready"));
      t.check(ready?.re === "o1" && ready.view === "rendered" && ready.doc?.path === "docs/report.md", "ready over the port", JSON.stringify(ready));
      // A second port of that same window: not taken.
      await top.evaluate(() => window.__postSecond());
      await t.sleep(300);
      await top.evaluate((message) => window.__other.postMessage(message), hello("h2"));
      await t.sleep(1000);
      t.check(sameList(await top.evaluate(() => window.__second), []), "a second port: never taken");
    } finally {
      await top.close();
    }
    // A port an opener's page posts (the host's page, another window and origin): never taken.
    const popped = new Promise((resolve) => t.page.once("popup", resolve));
    await t.page.evaluate((address, embed, panel, hello) => {
      window.__popup = window.open(address, "_blank");
      window.__fromOpener = [];
      setTimeout(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => window.__fromOpener.push(event.data);
        window.__popup.postMessage({ protocol: "gallery/embed", v: 2, type: "port", panel }, embed, [channel.port2]);
        channel.port1.postMessage({ protocol: "gallery/embed", v: 2, type: "hello", panel, id: "h1", ...hello });
      }, 1500);
    }, made.address, made.origin, made.panel, HELLO);
    const popup = await popped;
    await t.sleep(3000);
    const fromOpener = await t.page.evaluate(() => window.__fromOpener);
    t.check(sameList(fromOpener, []), "a port an opener's page posts: never taken", JSON.stringify(fromOpener));
    await popup?.close();
  });
}

// ---------- embedV2Look ----------

export async function embedV2Look(t) {
  await withV2(t, "embedV2Look", async (host, v2) => {
    const one = await reportBundle("v1");
    const { snapshot, made } = await grantedPanel(host, v2, one.bundle);
    const { said, frame } = await openRaw(t, "a", made, { open: { mode: "read", look: { theme: "dark", zoom: 1.25 }, place: { view: "rendered", line: 118 } } });
    const looked = () => frame.evaluate(() => ({ embed: document.documentElement.dataset.embedTheme, doc: document.documentElement.dataset.docTheme ?? null, effective: document.documentElement.dataset.docEffectiveTheme ?? null, zoom: document.documentElement.style.zoom, background: `${getComputedStyle(document.documentElement).backgroundColor} ${getComputedStyle(document.body).backgroundColor}` }));
    const dark = await looked();
    t.check(said?.type === "ready" && dark.embed === "dark" && dark.doc === "dark" && dark.effective === "dark" && dark.zoom === "1.25", "the host's look as it opens: dark (the kit's page and the embed's own), zoom 1.25", JSON.stringify(dark));
    await shot(t, "a", "look-dark-zoom");
    await say(t, "a", "look", { theme: "light", zoom: 1 });
    await t.sleep(200);
    const light = await looked();
    t.check(light.embed === "light" && light.doc === "light" && light.zoom === "" && light.background !== dark.background, "light, the page's own zoom", JSON.stringify(light));
    await shot(t, "a", "look-light");
    // Another language: the page made again in it, one generation on.
    const since = await logLength(t);
    await say(t, "a", "look", { lang: "en" });
    const again = await waitRaw(t, "a", "ready", since, { re: "o2", timeout: 15_000 });
    const english = await (await frameOf(t, "a")).evaluate(() => ({ lang: document.documentElement.getAttribute("data-ge-language"), config: JSON.parse(document.getElementById("gallery-embed").textContent).lang }));
    t.check(again?.gen === said.gen + 1 && english.lang === "en" && english.config === "en" && /snapshot/i.test(again.actions?.edit?.words ?? ""), "another language: the page made again in it (its words too)", JSON.stringify({ english, words: again?.actions?.edit?.words }));
    await say(t, "a", "look", { lang: "zh" });
    await waitRaw(t, "a", "ready", since, { re: "o3", timeout: 15_000 });
    // The source view's look: its page has no kit to say it, the embed's color scheme does.
    const source = await grantedPanel(host, v2, one.bundle, { view: "source" });
    const shown = await openRaw(t, "s", source.made, { open: { mode: "read", look: { theme: "dark" } } });
    const sourceDark = await shown.frame.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
    await say(t, "s", "look", { theme: "light" });
    await t.sleep(150);
    const sourceLight = await shown.frame.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
    t.check(shown.said?.view === "source" && sourceDark === "rgb(37, 37, 37)" && sourceLight === "rgb(255, 255, 255)", "the source view: dark, then light, as the host says", JSON.stringify({ sourceDark, sourceLight }));
    await say(t, "s", "look", { theme: "dark" });
    await shot(t, "s", "look-source-dark");
    await t.page.evaluate(() => window.mockHost.close("s"));

    // The page of a problem in both themes, its ways on as buttons.
    await v2.revoke({ snapshot });
    for (const theme of ["light", "dark"]) {
      const sinceTheme = await logLength(t);
      await t.page.evaluate(() => window.mockHost.reload("a"));
      const problem = await waitRaw(t, "a", "problem", sinceTheme, { timeout: 15_000 });
      await say(t, "a", "look", { theme });
      await t.sleep(200);
      const problemFrame = await frameOf(t, "a");
      const state = await problemFrame.evaluate(() => ({ theme: document.documentElement.dataset.embedTheme, background: getComputedStyle(document.documentElement).backgroundColor, ways: [...document.querySelectorAll(".embed-way")].map((each) => ({ way: each.dataset.way, border: getComputedStyle(each).borderTopWidth, background: getComputedStyle(each).backgroundColor })) }));
      t.check(problem?.code === "revoked" && state.theme === theme && state.ways.length === 1 && state.ways[0].way === "request-grant" && state.ways[0].border === "0px" && state.ways[0].background !== "rgba(0, 0, 0, 0)", `the page of a problem, ${theme}: its way on a flat button of a pale fill`, JSON.stringify({ problem, state }));
      t.check(theme === "dark" ? state.background === "rgb(25, 25, 25)" : state.background === "rgb(255, 255, 255)", `${theme}: its background the theme's`, state.background);
      await shot(t, "a", `problem-${theme}`);
    }
  });
}

// ---------- embedRelocate ----------

export async function embedRelocate(t) {
  await withV2(t, "embedRelocate", async (host, v2) => {
    const one = await reportBundle("v1");
    const two = await reportBundle("v2");
    const first = await grantedPanel(host, v2, one.bundle);
    const second = await grantedPanel(host, v2, two.bundle);
    const a = await openRaw(t, "a", first.made, { version: one.bundle.artifact });
    const b = await openRaw(t, "b", second.made, { version: two.bundle.artifact });
    t.check(a.said?.type === "ready" && b.said?.type === "ready", "both versions ready");
    await a.frame.evaluate(selectBlock, TARGET);
    const quote = (await ask(t, "a", "quoteRequest", {}, "quote", { id: "q1" }))?.quote;
    t.check(quote?.text === TARGET && quote.lines.start === 120 && quote.doc?.version === one.bundle.artifact.id, "a quote of the first version, line 120", JSON.stringify(quote));
    const exact = await ask(t, "a", "reveal", { quote }, "place", { id: "r1" });
    t.check(exact?.found?.state === "exact" && exact.found.lines.start === 120, "revealed in its own version: exactly", JSON.stringify(exact));
    const moved = await ask(t, "b", "reveal", { quote }, "place", { id: "r1" });
    const marked = await b.frame.evaluate(() => document.querySelector("[data-embed-reveal]")?.textContent.trim() ?? null);
    t.check(moved?.found?.state === "relocated" && moved.found.lines.start === 140 && moved.found.lines.end === 140 && marked === TARGET, "in the second version: found again on line 140, marked", JSON.stringify({ found: moved?.found, marked }));
    t.check(await b.frame.evaluate(() => document.querySelector(".embed-note") === null), "no note for words found once");

    // Words of two places: ambiguous, each place a button; the one chosen said. (The panel alone in the host's page.)
    await t.page.evaluate(() => { window.mockHost.close("a"); window.mockHost.close("b"); });
    const twice = bundleOf({ id: "twice-2", path: "docs/twice.md", source: "# 两处\n\n同样的一句话。\n\n中间一段。\n\n同样的一句话。\n" });
    const dup = await grantedPanel(host, v2, twice);
    const c = await openRaw(t, "c", dup.made, { version: twice.artifact });
    const older = { doc: { provider: "snapshot", path: "docs/twice.md", version: "twice-1" }, view: "rendered", text: "同样的一句话。", lines: { start: 3, end: 3 }, locate: { start: 6, end: 13, quote: "同样的一句话。", prefix: "", suffix: "" } };
    const sinceTwice = await logLength(t);
    const ambiguous = await ask(t, "c", "reveal", { quote: older }, "place", { id: "r1" });
    const problem = await waitRaw(t, "c", "problem", sinceTwice);
    const note = await c.frame.evaluate(() => ({ text: document.querySelector(".embed-note-text")?.textContent ?? null, places: [...document.querySelectorAll('.embed-note [data-way="relocate"]')].map((each) => each.textContent), ways: [...document.querySelectorAll('.embed-note .embed-way:not([data-way="relocate"])')].map((each) => each.dataset.way) }));
    t.check(c.said?.type === "ready" && ambiguous?.found?.state === "ambiguous" && ambiguous.found.count === 2, "words of two places: ambiguous", JSON.stringify(ambiguous));
    t.check(note.text === "引用的字在这一版里有 2 处，选一处：" && sameList(note.places, ["第 3 行", "第 7 行"]) && sameList(note.ways, ["open-version", "close"]), "a note: each place a button, the version it is of, close", JSON.stringify(note));
    t.check(problem?.code === "version-mismatch" && sameList(problem.actions, ["relocate", "open-version"]) && problem.re === undefined, "said as version-mismatch, its ways on", JSON.stringify(problem));
    for (const theme of ["light", "dark"]) {
      await say(t, "c", "look", { theme });
      await shot(t, "c", `relocate-ambiguous-${theme}`);
    }
    const sinceChoice = await logLength(t);
    await c.frame.click('.embed-note [data-way="relocate"]:nth-of-type(2)');
    const chosen = await waitRaw(t, "c", "place", sinceChoice);
    t.check(chosen?.found?.state === "relocated" && chosen.found.lines.start === 7 && (await c.frame.evaluate(() => document.querySelector(".embed-note") === null)), "the place chosen: said, the note gone", JSON.stringify(chosen));
    // Words of none: lost, the version it is of a way on of the host's.
    const lost = await ask(t, "c", "reveal", { quote: { ...older, text: "没有这句话。", locate: { ...older.locate, quote: "没有这句话。" } } }, "place", { id: "r2" });
    const lostNote = await c.frame.evaluate(() => document.querySelector(".embed-note-text")?.textContent ?? null);
    t.check(lost?.found?.state === "lost" && lostNote === "引用的字在这一版里找不到了。", "words of none: lost, said in a note", JSON.stringify({ lost, lostNote }));
    const sinceVersion = await logLength(t);
    await c.frame.click('.embed-note [data-way="open-version"]');
    const opened = await waitRaw(t, "c", "action", sinceVersion);
    t.check(opened?.name === "open-version" && opened.doc?.path === "docs/twice.md", "the version it is of: the host's to open (action)", JSON.stringify(opened));
  });
}

// ---------- embedV2Guard ----------

export async function embedV2Guard(t) {
  await withV2(t, "embedV2Guard", async (host, v2) => {
    const one = await reportBundle("v1");
    const { made } = await grantedPanel(host, v2, one.bundle);
    const { said, frame } = await openRaw(t, "g", made);
    const gen = said?.gen;
    t.check(said?.type === "ready", "ready");
    const reveal = (id) => ({ protocol: PROTOCOL, v: 2, type: "reveal", panel: made.panel, gen, id, line: 120 });
    const sinceOther = await logLength(t);
    // Another window of the host's origin (a frame beside the panel's) and a window of another origin: nothing taken.
    await t.page.evaluate((message, embed) => {
      const beside = document.createElement("iframe");
      beside.title = "beside";
      beside.srcdoc = "<!doctype html><p>beside</p>";
      document.body.append(beside);
      return new Promise((resolve) => beside.addEventListener("load", () => {
        beside.contentWindow.eval(`parent.document.querySelector('iframe[title="g"]').contentWindow.postMessage(${JSON.stringify(message)}, ${JSON.stringify(embed)})`);
        resolve();
      }));
    }, reveal("w1"), made.origin);
    await t.page.evaluate((origin) => new Promise((resolve) => {
      const other = document.createElement("iframe");
      other.title = "other";
      other.src = origin;
      other.addEventListener("load", () => resolve(), { once: true });
      document.body.append(other);
    }), `http://localhost:${host.port}/`);
    const otherFrame = await frameOf(t, "other");
    await otherFrame.evaluate((message) => window.parent.frames[0].postMessage(message, "*"), reveal("o-1"));
    await say(t, "g", "reveal", { line: 120 }, { id: "p1", panel: "q".repeat(24) });
    await say(t, "g", "reveal", { line: "120" }, { id: "f1" });
    await say(t, "g", "later", { line: 120 }, { id: "u1" });
    await say(t, "g", "ready", { session: "s".repeat(16) }, { id: "s1" });
    await t.sleep(1200);
    const heard = (await rawSince(t, "g", sinceOther)).filter((message) => message.type === "problem" || ["w1", "o-1", "p1", "f1", "u1", "s1"].includes(message.re));
    t.check(heard.length === 0, "a word of another window, another origin, another panel, a field of another type, a type of none, the page's own side: nothing taken, nothing said", JSON.stringify(heard));
    // A port after ready, from the parent itself: not taken.
    const port = await t.page.evaluate((panel, embed, hello) => {
      const channel = new MessageChannel();
      window.__late = [];
      channel.port1.onmessage = (event) => window.__late.push(event.data);
      window.mockHost.sendRaw("g", { protocol: "gallery/embed", v: 2, type: "port", panel }, { window: true, transfer: [channel.port2], target: embed });
      channel.port1.postMessage({ protocol: "gallery/embed", v: 2, type: "hello", panel, id: "h9", ...hello });
      return true;
    }, made.panel, made.origin, HELLO);
    await t.sleep(1000);
    t.check(port && sameList(await t.page.evaluate(() => window.__late), []), "a port after ready: never taken");
    const still = await ask(t, "g", "reveal", { line: 120 }, "place", { id: "r1" });
    t.check(still?.gen === gen, "the host's own word: still answered by the window", JSON.stringify(still));
    // Every message the page posts names the host's origin, never "*".
    await frame.evaluate(() => {
      const real = window.parent;
      window.__posted = [];
      window.parent = { postMessage(message, target) { window.__posted.push(target); real.postMessage(message, target); } };
      window.__real = real;
    });
    await frame.evaluate(selectAcross, { from: [TARGET, 0], to: [TARGET, 2] });
    await t.sleep(600);
    await frame.evaluate(() => window.scrollTo(0, 0));
    await t.sleep(600);
    const posted = await frame.evaluate(() => { window.parent = window.__real; return window.__posted; });
    const script = await get(`${made.address}embed.js`);
    t.check(posted.length >= 2 && posted.every((target) => target === host.origin), "every message the page posts names the host's origin", JSON.stringify(posted));
    t.check(script.length > 1000 && !/postMessage\([^()]*,\s*["'`]\*["'`]\s*\)/.test(script), "the page's script posts for no \"*\"");
    t.check(await t.page.evaluate((embed) => window.mockHost.sent.filter((each) => each.target !== "port").every((each) => each.target === embed), made.origin), "the host posts for the embed's origin alone");

    // A grant's panel of view alone spoken to in v1 (an init its first word, as a host of the first protocol opens a panel): no word
    // of its page's, nothing of a selection said (the first protocol knows no grant to hold the page to).
    const viewOnly = await grantedPanel(host, v2, one.bundle, { actions: ["view"] });
    const v1Since = await logLength(t);
    await t.page.evaluate((made, snapshot) => window.mockHost.open("v1", made, { init: { snapshot } }), viewOnly.made, viewOnly.snapshot);
    await t.page.waitForFunction(() => window.mockHost.state("v1")?.loads >= 1, { timeout: 15_000 });
    const v1Frame = await frameOf(t, "v1");
    await t.sleep(600);
    await v1Frame.evaluate(selectAcross, { from: [TARGET, 0], to: [TARGET, 8] });
    // (The range's words: a hidden page's selection says none of them as its own string.)
    const selectedV1 = await v1Frame.evaluate(() => (getSelection().rangeCount ? getSelection().getRangeAt(0).toString() : ""));
    await t.sleep(1000);
    const v1Said = await t.page.evaluate((since) => [...window.mockHost.log.slice(since), ...window.mockHost.dropped].filter((each) => each.slot === "v1").map((each) => each.type), v1Since);
    t.check(selectedV1 === TARGET.slice(0, 8) && v1Said.length === 0, "a grant's panel of view alone spoken to in v1: nothing said, nothing of the selection", JSON.stringify({ selectedV1, v1Said }));

    // The server's half (D2, a file's grant: docs/folders.md "A file in the embed"): another host's key holds nothing of it; a
    // picture past the grant's root 404; the edit route of another file id 403, of another origin 403, of a panel not the writer 409.
    const files = path.join(t.root, "guard-files");
    await fs.mkdir(path.join(files, "docs", "assets"), { recursive: true });
    const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
    await fs.writeFile(path.join(files, "docs", "note.md"), "# 守卫\n\n![里面](assets/in.png)\n\n![外面](../out.png)\n");
    await fs.writeFile(path.join(files, "docs", "assets", "in.png"), PNG);
    await fs.writeFile(path.join(files, "docs", "beside.png"), PNG);
    await fs.writeFile(path.join(files, "out.png"), PNG);
    const granted = await v2.grant({ workspace: "w", doc: { provider: "file", path: path.join(files, "docs", "note.md") }, actions: ["view", "quote", "edit"], origin: host.origin });
    t.check(granted.status === 201 && granted.json.grant.doc.provider === "file", "a file granted, by its file id", JSON.stringify(granted.json));
    const other = await host.v2("另一个宿主");
    const theirs = await other.panel({ grant: granted.json.grant.id });
    const theirRevoke = await other.ask("revoke", { grant: granted.json.grant.id });
    const theirHand = await other.ask("writer", { panel: "a".repeat(24) });
    t.check(theirs.status === 404 && theirRevoke.json?.grants?.length !== 1 && theirHand.status === 404, "another host's key: no panel of the grant, no withdrawal of it, no writer", JSON.stringify({ panel: theirs.status, revoke: theirRevoke.json, hand: theirHand.status }));
    const mine = (await v2.panel({ grant: granted.json.grant.id, view: "source" })).json;
    const second = (await v2.panel({ grant: granted.json.grant.id, view: "source" })).json;
    const picture = (name) => fetch(`${mine.address}r/${name}`, { headers: { "Sec-Fetch-Dest": "image", "Sec-Fetch-Site": "same-origin" } });
    // (A file opened by itself: its pictures those of the assets folder beside it, as its own page's: docs/folders.md "Files opened by themselves".)
    const inside = await picture("assets/in.png");
    const beside = await picture("beside.png");
    const outside = await picture("out.png");
    const climbed = await picture("..%2Fout.png");
    t.check(inside.status === 200 && beside.status === 404 && outside.status === 404 && climbed.status === 404, "a picture inside the grant's root shown (a file opened by itself: its assets folder's), one past it 404", JSON.stringify([inside.status, beside.status, outside.status, climbed.status]));
    const { frame: fileFrame } = await openRaw(t, "gf", mine);
    const asked = await fileFrame.evaluate(async () => {
      const config = JSON.parse(document.getElementById("gallery-embed").textContent);
      const read = await (await fetch(`${config.base}read`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json();
      const post = async (body) => {
        const answer = await fetch(`${config.base}edit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        return [answer.status, (await answer.json()).reason ?? null];
      };
      return { another: await post({ slug: "f-another", version: read.version, request: "guard-1", base: read.sse, units: [] }) };
    });
    // (Node's requests: a browser's page of the host's origin is refused by the embed's CORS before the server, its console an error.)
    const editOf = (panel, origin) => new Promise((resolve) => {
      const url = new URL(`${panel.address}edit`);
      const body = JSON.stringify({ version: {}, request: "guard-2", base: "0".repeat(16), units: [] });
      const made = http.request({ host: url.hostname, port: url.port, path: url.pathname, method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), Origin: origin } }, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve([response.statusCode, JSON.parse(Buffer.concat(chunks).toString("utf8")).reason]));
      });
      made.end(body);
    });
    const fromHost = await editOf(mine, host.origin);
    const notWriter = await editOf(second, second.origin);
    t.check(asked.another[0] === 403 && fromHost[0] === 403 && notWriter[0] === 409 && notWriter[1] === "not-writer", "its edit route: another file id 403, the host's origin 403, a panel not the writer 409", JSON.stringify({ asked, fromHost, notWriter }));
  });
}
