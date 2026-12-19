import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { EMBED_PROTOCOL } from "../../src/shared/embed.mjs";
import { REQUEST_TIMEOUT, SAVE_TIMEOUT, wireCheck, wireEnvelope } from "../../src/shared/embed-wire.mjs";
import { EMBED_LIMITS } from "../../src/shared/host-capabilities.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// The embed's client for a host's page (src/embed/client.ts, pool.ts, quote-text.ts; docs/folders.md "The SDK"), bundled by esbuild
// as the release bundles it and driven here by a host's window, a frame and a page made of plain objects, its timers a clock of the
// test's: a panel's hello to its frame's window for the embed's origin alone (never "*"), a message of another window, origin or
// panel unheard; the page's hello its generation, every message of another generation unheard and an answer of a page before an
// orphan; requests' time (a read dropped, its late answer a stray; a write unconfirmed, its late answer taken), cancel; a page
// loaded again hello'd and opened again where the reader was; the same page answering a hello asked again at the frame's load (its
// one generation) the same page, opened, the host's open answered; the page's saves answered once each, a retry the same answer, an
// answer for a page gone sent to none; revoked, the page's saves and reads never the host's and a page loaded again never opened;
// over a port handed to the frame, or one a view's preload handed; a host's mistake a
// TypeError, never a message; a host's documents, one panel writing each and a handover by the writer's receipt, two at once the
// second staying; the pool taking away hidden panels alone, the clean read-only ones first, one with words waiting only once it
// may close; a quote as text; lines as an LF-only program counts them; and tsc --noEmit of src/embed/ passing.

const root = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "embed-client-")));
const bundled = await build({
  entryPoints: [path.join(projectRoot, "src", "embed", "client.ts")],
  bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent", target: "es2022",
});
const file = path.join(root, "client.mjs");
fs.writeFileSync(file, bundled.outputFiles[0].text);
const sdk = await import(pathToFileURL(file).href);
const { connectPanel, createDocuments, createPanelPool, quoteAsText, linesForLf, linesFromLf, cutWords, POOL_MOST } = sdk;

// ---------- a host's window, a frame, a page, a clock ----------
const ORIGIN = "http://127.0.0.1:45001";
const PANEL = "p".repeat(24);
const flush = async (times = 4) => {
  for (let at = 0; at < times; at++) await new Promise((resolve) => setImmediate(resolve));
};
function makeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    schedule(run, ms) {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    cancel(id) {
      timers.delete(id);
    },
    async advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].run();
        await flush();
      }
      now = until;
      await flush();
    },
    get size() {
      return timers.size;
    },
  };
}
function makeWindow() {
  const listeners = new Set();
  return {
    addEventListener: (type, fn) => type === "message" && listeners.add(fn),
    removeEventListener: (type, fn) => listeners.delete(fn),
    dispatch: (event) => [...listeners].forEach((fn) => fn(event)),
    get size() { return listeners.size; },
  };
}
// A frame whose window takes what the host posts (checked as the page would: for the embed's origin alone), and a page in it that
// answers as it is told. `gen` the generation of the page it shows, raised by load().
function makeFrame(host, { origin = ORIGIN, panel = PANEL } = {}) {
  const loads = new Set();
  const inbox = [];
  const contentWindow = {
    postMessage(message, targetOrigin, transfer) {
      assert.equal(targetOrigin, frame.origin, "posted for the embed's origin alone");
      assert.notEqual(targetOrigin, "*");
      inbox.push({ message: JSON.parse(JSON.stringify(message)), transfer });
    },
  };
  const frame = {
    contentWindow,
    src: "",
    origin,
    panel,
    gen: 0,
    inbox,
    addEventListener: (type, fn) => type === "load" && loads.add(fn),
    removeEventListener: (type, fn) => loads.delete(fn),
    // The frame's load event: of the page loaded again (its generation the next), or (`same`) of the page already there, its
    // subresources done after it answered a hello.
    load({ same = false } = {}) {
      if (!same) frame.gen += 1;
      for (const fn of [...loads]) fn();
    },
    // What the page last got of a type.
    last: (type) => [...inbox].reverse().find((each) => each.message.type === type)?.message ?? null,
    all: (type) => inbox.filter((each) => each.message.type === type).map((each) => each.message),
    // The page says `type` (checked as a page's message first: the test's mistake, never the SDK's).
    say(type, head = {}, fields = {}, { from = contentWindow, at = frame.origin } = {}) {
      const message = wireEnvelope(type, { panel: frame.panel, gen: frame.gen, ...head }, fields);
      const checked = wireCheck(message, "page");
      assert.ok(checked.ok, `the test's ${type}: ${checked.why} ${checked.at ?? ""}`);
      host.dispatch({ data: message, origin: at, source: from });
    },
    hello(features = ["quote", "save", "actions", "links"]) {
      const asked = frame.last("hello");
      frame.say("hello", { re: asked.id }, { features: features.filter((each) => asked.features.includes(each)) });
    },
    ready(mode, extra = {}) {
      const asked = frame.last("open");
      frame.say("ready", { re: asked.id }, { ...READY, mode: mode ?? asked.mode, ...extra });
    },
  };
  return frame;
}
const ACTIONS = { view: true, source: true, locate: true, quote: true, annotate: { no: "host-owned", words: "x", actions: [] }, edit: true, export: { no: "not-in-embed", words: "x", actions: [] } };
const READY = { session: "s".repeat(32), view: "rendered", views: ["rendered", "source"], actions: ACTIONS, limits: [], doc: { provider: "snapshot", path: "docs/a.md", format: "markdown", version: "v1" }, lines: 12, keys: ["find"] };
const RECEIPT = (outcome, version = "v2") => ({ outcome, version: outcome === "nothing" ? null : version, stored: outcome !== "unstored", reason: "", text: null, name: null });

// A panel of a frame, hello'd and opened (read by default).
async function opened({ mode, features, ...options } = {}) {
  const host = makeWindow();
  const clock = makeClock();
  const frame = makeFrame(host);
  const panel = connectPanel({ frame, panel: PANEL, origin: ORIGIN, window: host, clock, ...options });
  frame.load();
  const opening = panel.open(mode ? { mode } : {});
  frame.hello(features);
  await flush();
  frame.ready();
  const result = await opening;
  assert.equal(result.state, "ready");
  return { host, clock, frame, panel };
}

// ---------- what a panel is made of ----------
{
  const host = makeWindow();
  const frame = makeFrame(host);
  assert.throws(() => connectPanel({ panel: PANEL, origin: ORIGIN, window: host }), TypeError, "a frame or a port");
  assert.throws(() => connectPanel({ frame, panel: "short", origin: ORIGIN, window: host }), TypeError, "the panel's id");
  for (const origin of ["*", "null", "http://127.0.0.1:45001/e/x", "127.0.0.1:45001"]) assert.throws(() => connectPanel({ frame, panel: PANEL, origin, window: host }), TypeError, `origin ${origin}`);
  assert.throws(() => connectPanel({ frame, panel: PANEL, origin: ORIGIN, window: host, features: ["save"] }), TypeError, "save needs onSave and onRead");
  assert.throws(() => connectPanel({ frame, panel: PANEL, origin: ORIGIN, window: host, onSave: () => ({ state: "refused" }) }), TypeError, "save needs onRead too");
}

// ---------- hello, open, the page's own ----------
{
  const host = makeWindow();
  const clock = makeClock();
  const frame = makeFrame(host);
  const events = [];
  const panel = connectPanel({ frame, panel: PANEL, origin: ORIGIN, address: `${ORIGIN}/e/cap/rendered`, window: host, clock, onSave: () => ({ state: "refused" }), onRead: () => ({ text: "", version: "v" }), onLink: () => {} });
  for (const type of ["page", "ready", "dropped", "orphan", "late", "place"]) panel.on(type, (event) => events.push([type, event]));
  assert.equal(frame.src, `${ORIGIN}/e/cap/rendered`, "the frame loads the panel's address");
  assert.equal(frame.inbox.length, 0, "nothing posted before the page is there");
  frame.load();
  const hello = frame.last("hello");
  assert.ok(hello && hello.protocol === EMBED_PROTOCOL && hello.v === 2 && hello.gen === undefined, "a hello of v2, of no generation");
  assert.deepEqual(hello.features, ["quote", "save", "links"], "the features of the handlers given");
  assert.deepEqual(hello.versions, [2]);
  assert.equal(hello.container.transport, "frame");
  const first = panel.open({ want: { view: "rendered" }, look: { theme: "dark" } });
  assert.equal(frame.all("open").length, 0, "open waits for the page's hello");
  // Another window's message, another origin's, another panel's: unheard.
  frame.say("hello", { re: hello.id }, { features: ["quote"] }, { from: {} });
  frame.say("hello", { re: hello.id }, { features: ["quote"] }, { at: "http://127.0.0.1:9" });
  host.dispatch({ data: wireEnvelope("hello", { panel: "q".repeat(24), gen: 1, re: hello.id }, { features: [] }), origin: ORIGIN, source: frame.contentWindow });
  assert.equal(panel.state.gen, 0, "none of them heard");
  assert.deepEqual(events.map(([type, event]) => [type, event.why]), [["dropped", "origin"]], "another origin's said, nothing else");
  events.length = 0;
  // A page that says a feature the host did not offer: refused, the panel's problem, the open waiting told so.
  frame.say("hello", { re: hello.id }, { features: ["quote", "actions"] });
  assert.deepEqual(events.map(([type, event]) => [type, event.why]), [["dropped", "feature"]]);
  assert.equal(panel.state.gen, 0);
  assert.deepEqual([(await first).state, panel.state.phase, panel.state.problem.code], ["problem", "problem", "unsupported"]);
  events.length = 0;
  const opening = panel.open({ want: { view: "rendered" }, look: { theme: "dark" } });
  frame.load(); // (the page again: its hello asked again)
  frame.hello(["quote", "save"]);
  await flush();
  assert.equal(panel.state.gen, 2);
  assert.deepEqual(panel.state.features, ["quote", "save"]);
  assert.equal(panel.state.phase, "opening");
  const open = frame.last("open");
  assert.equal(open.gen, 2, "open goes to the page's generation");
  assert.equal(open.mode, "read", "a panel reads unless told");
  assert.deepEqual(open.look, { theme: "dark" });
  // The page's messages of another generation: unheard.
  frame.gen = 1;
  frame.say("place", {}, { place: { view: "rendered", line: 4 } });
  frame.gen = 2;
  assert.equal(panel.state.place, null);
  assert.deepEqual(events.filter(([type]) => type === "dropped").map(([, event]) => event.why), ["gen"]);
  frame.ready();
  assert.equal((await opening).state, "ready");
  assert.equal(panel.state.phase, "ready");
  assert.equal(panel.state.ready.doc.path, "docs/a.md");
  // A feature not agreed: its message unheard (links was offered, the page did not take it).
  frame.say("place", {}, { place: { view: "rendered", line: 6, top: -3 } });
  assert.deepEqual(panel.state.place, { view: "rendered", line: 6, top: -3 });
  // The host's mistakes: a TypeError, nothing posted.
  const before = frame.inbox.length;
  assert.throws(() => panel.look({ theme: "blue" }), TypeError);
  assert.throws(() => panel.setMode("write"), TypeError);
  assert.equal(frame.inbox.length, before);
  assert.equal(panel.look({ zoom: 1.5 }), true);
  assert.deepEqual(frame.last("look"), { protocol: EMBED_PROTOCOL, v: 2, type: "look", panel: PANEL, gen: 2, zoom: 1.5 });
  // Loaded again: hello'd, opened where the reader was, in the look kept.
  frame.load();
  assert.equal(panel.state.gen, 0);
  assert.equal(panel.state.phase, "connecting");
  frame.hello(["quote"]);
  await flush();
  const again = frame.last("open");
  assert.equal(again.gen, 3);
  assert.deepEqual(again.place, { view: "rendered", line: 6, top: -3 }, "where the reader was");
  assert.deepEqual(again.look, { theme: "dark", zoom: 1.5 });
  frame.ready();
  await flush();
  assert.equal(panel.state.phase, "ready");
  // The host's open again: where it says, not where the reader was.
  const told = panel.open({ place: { view: "source", line: 30 } });
  assert.deepEqual(frame.last("open").place, { view: "source", line: 30 });
  frame.ready();
  assert.equal((await told).state, "ready");
  // A hello of a page before (a generation below the last): stale, the panel's problem.
  events.length = 0;
  frame.load();
  frame.gen = 2;
  frame.say("hello", { re: frame.last("hello").id }, { features: ["quote"] });
  assert.deepEqual(events.map(([type, event]) => [type, event.why]), [["dropped", "stale"]]);
  assert.deepEqual([panel.state.gen, panel.state.phase], [0, "problem"]);
  panel.dispose();
  assert.equal(frame.last("dispose")?.type, undefined, "a page not hello'd is told nothing");
  assert.equal(host.size, 0, "nothing heard any more");
  assert.equal(panel.state.phase, "closed");
  await clock.advance(REQUEST_TIMEOUT);
  assert.equal(clock.size, 0, "no timer left");
}

// ---------- requests: time, late answers, cancel, generations ----------
{
  const { clock, frame, panel } = await opened({ onSave: () => ({ state: "refused" }), onRead: () => ({ text: "", version: "v" }) });
  const late = [];
  const orphans = [];
  const dropped = [];
  panel.on("late", (event) => late.push(event));
  panel.on("orphan", (event) => orphans.push(event));
  panel.on("dropped", (event) => dropped.push(event));
  // A read with no answer: dropped at its time; its late answer a stray.
  const quoting = panel.quote({ context: "lines" });
  const asked = frame.last("quoteRequest");
  await clock.advance(REQUEST_TIMEOUT - 1);
  let quoted = null;
  void quoting.then((value) => { quoted = value; });
  await flush();
  assert.equal(quoted, null, "not before its time");
  await clock.advance(1);
  assert.deepEqual(quoted, { state: "timeout" });
  frame.say("quote", { re: asked.id }, { quote: null });
  assert.deepEqual(dropped.map((each) => each.why), ["stray"], "a read's late answer: a stray");
  // A read answered in time.
  const revealing = panel.reveal({ line: 7 });
  frame.say("place", { re: frame.last("reveal").id }, { place: { view: "rendered", line: 7 }, found: { state: "exact", lines: { start: 7, end: 7 } } });
  assert.deepEqual(await revealing, { state: "place", place: { view: "rendered", line: 7 }, found: { state: "exact", lines: { start: 7, end: 7 } } });
  assert.deepEqual(panel.state.place, { view: "rendered", line: 7 }, "a reveal's place: where the reader is now (a pool keeps it)");
  // A place answering a reveal past its time is still where the reader is.
  const slow = panel.reveal({ heading: "配置" });
  const slowId = frame.last("reveal").id;
  await clock.advance(REQUEST_TIMEOUT);
  assert.deepEqual(await slow, { state: "timeout" });
  frame.say("place", { re: slowId }, { place: { view: "rendered", line: 9 } });
  assert.deepEqual(panel.state.place, { view: "rendered", line: 9 });
  // Cancelled: by its signal.
  const controller = new AbortController();
  const cancelled = panel.reveal({ offset: 3 }, { signal: controller.signal });
  controller.abort();
  assert.deepEqual(await cancelled, { state: "cancelled" });
  assert.deepEqual(await panel.reveal({ offset: 3 }, { signal: controller.signal }), { state: "cancelled" }, "one cancelled before it is sent: never sent");
  // A write with no answer: unconfirmed, not failed; its late answer taken, the panel clean once it says so.
  frame.say("dirty", {}, { dirty: true, editGen: 4, state: "unconfirmed" });
  assert.equal(panel.state.dirty, true);
  const closing = panel.prepareClose("close");
  const closeId = frame.last("prepareClose").id;
  await clock.advance(REQUEST_TIMEOUT);
  assert.deepEqual(await closing, { answered: false, state: "unconfirmed", canClose: false, receipt: null, place: { view: "rendered", line: 9 } });
  assert.equal(panel.state.dirty, true);
  frame.say("closeReady", { re: closeId }, { receipt: RECEIPT("written"), state: "written", place: { view: "rendered", line: 9 }, canClose: true });
  assert.equal(late.length, 1);
  assert.equal(late[0].type, "closeReady");
  assert.equal(panel.state.dirty, false, "clean once its late receipt says the words were written");
  assert.equal(panel.state.saveState, "written");
  // In time, with what may close.
  const asking = panel.prepareClose("hide", { hold: true });
  assert.equal(frame.last("prepareClose").hold, true);
  frame.say("closeReady", { re: frame.last("prepareClose").id }, { receipt: RECEIPT("held"), state: "conflict", place: null, canClose: false });
  assert.deepEqual(await asking, { answered: true, state: "conflict", canClose: false, receipt: RECEIPT("held"), place: null });
  // The page loaded again: a read waiting gone, a write unconfirmed; the old page's answers orphans, never applied.
  const waitingRead = panel.reveal({ line: 2 });
  const readId = frame.last("reveal").id;
  frame.say("dirty", {}, { dirty: true, editGen: 5, state: "unconfirmed" });
  const waitingWrite = panel.prepareClose("switch");
  const writeId = frame.last("prepareClose").id;
  frame.load();
  assert.deepEqual(await waitingRead, { state: "gone" });
  assert.equal((await waitingWrite).state, "unconfirmed");
  frame.gen = 1;
  frame.say("closeReady", { re: writeId }, { receipt: RECEIPT("written"), state: "written", place: null, canClose: true });
  frame.say("place", { re: readId }, { place: { view: "rendered", line: 2 } });
  assert.deepEqual(orphans.map((each) => [each.type, each.gen]), [["closeReady", 1]], "the old page's receipt: an orphan");
  assert.equal(dropped.at(-1).why, "gen", "its place: of another generation");
  assert.equal(panel.state.dirty, true, "an orphan's receipt makes nothing clean");
  frame.gen = 2;
  frame.hello(["quote", "save"]);
  await flush();
  frame.ready();
  await flush();
  frame.gen = 1;
  frame.say("closeReady", { re: writeId }, { receipt: RECEIPT("written"), state: "written", place: null, canClose: true });
  assert.equal(orphans.length, 1, "the same orphan's answer said twice: told once (its record let go)");
  assert.equal(dropped.at(-1).why, "gen");
  frame.gen = 2;
  // A page's hello unanswered: the panel's problem, an open waiting told its time.
  frame.load();
  const reopening = panel.open();
  await clock.advance(REQUEST_TIMEOUT);
  assert.deepEqual(await reopening, { state: "timeout" });
  assert.equal(panel.state.phase, "problem");
  assert.equal(panel.state.problem.code, "timeout");
  panel.dispose();
  await clock.advance(SAVE_TIMEOUT);
  assert.equal(clock.size, 0);
}

// ---------- open: its own time, a save's ----------
{
  const host = makeWindow();
  const clock = makeClock();
  const frame = makeFrame(host);
  const panel = connectPanel({ frame, panel: PANEL, origin: ORIGIN, window: host, clock });
  frame.load();
  const opening = panel.open();
  frame.hello(["quote"]);
  await flush();
  await clock.advance(REQUEST_TIMEOUT);
  let result = null;
  void opening.then((value) => { result = value; });
  await flush();
  assert.equal(result, null, "a page slow to be ready is waited for past a read's time");
  await clock.advance(SAVE_TIMEOUT - REQUEST_TIMEOUT);
  assert.deepEqual(result, { state: "timeout" });
  panel.dispose();
}

// ---------- the same page's load after its hello: hello'd again, the same page, opened ----------
// (A frame the host loads itself, no address: connected while its page listens but before the frame's load event, its styles and
// pictures still coming. The page answers the hello at once and again as the frame's load says it again, with its one generation.)
{
  const host = makeWindow();
  const clock = makeClock();
  const frame = makeFrame(host);
  frame.gen = 1;
  const dropped = [];
  const pages = [];
  const panel = connectPanel({ frame, panel: PANEL, origin: ORIGIN, window: host, clock, onSave: () => ({ state: "applied", version: "v2" }), onRead: () => ({ text: "", version: "v1" }) });
  panel.on("dropped", (event) => dropped.push(event));
  panel.on("page", (event) => pages.push(event.gen));
  const opening = panel.open({ mode: "edit" });
  let result = null;
  void opening.then((value) => { result = value; });
  const first = frame.last("hello");
  assert.ok(first, "a page that may be there already: hello'd at once");
  frame.hello(["quote", "save"]);
  await flush();
  assert.deepEqual([panel.state.phase, panel.state.gen, frame.all("open").length], ["opening", 1, 1]);
  const firstOpen = frame.last("open");
  frame.load({ same: true });
  const second = frame.last("hello");
  assert.notEqual(second.id, first.id, "hello'd again at the frame's load");
  frame.hello(["quote", "save"]);
  await flush();
  assert.deepEqual(dropped.filter((event) => event.type === "hello"), [], "the same page's second hello is no stale page's");
  assert.deepEqual([panel.state.phase, panel.state.gen, panel.state.problem], ["opening", 1, null]);
  assert.equal(result, null, "the host's open still waits");
  // Its answer to the first open (gone with the load): heard as no request's; the open again: the panel ready, the host's open told.
  frame.say("ready", { re: firstOpen.id }, { ...READY, mode: "edit" });
  await flush();
  assert.equal(panel.state.phase, "opening");
  const again = frame.last("open");
  assert.ok(again && again.id !== firstOpen.id && again.gen === 1, "opened again, at its generation");
  assert.equal(again.mode, "edit", "in the mode the host asked");
  frame.ready();
  await flush();
  assert.equal(panel.state.phase, "ready");
  assert.equal(result?.state, "ready", "the host's open answered by the page's ready");
  assert.deepEqual(pages, [1, 1]);
  // A save of it: heard, at its generation.
  frame.say("save", { id: "s1" }, { editGen: 1, plan: { kind: "units", base: "b".repeat(64), edits: [{ start: 0, end: 0, text: "x" }] }, version: "v1" });
  await flush();
  assert.deepEqual([frame.last("receipt").state, frame.last("receipt").gen], ["applied", 1]);
  // A page loaded again after it, of the next generation: a new page, as ever; one below it still stale.
  frame.load();
  frame.hello(["quote", "save"]);
  await flush();
  assert.deepEqual([panel.state.gen, panel.state.phase], [2, "opening"]);
  frame.load();
  frame.gen = 1;
  frame.hello(["quote", "save"]);
  assert.deepEqual([panel.state.phase, panel.state.problem?.code, dropped.at(-1)?.why], ["problem", "unsupported", "stale"]);
  panel.dispose();
  await clock.advance(SAVE_TIMEOUT);
  assert.equal(clock.size, 0);
}
// (The same over a port handed to the frame: one handed at once, another at the load; the same page answering over the second.)
{
  const host = makeWindow();
  const clock = makeClock();
  const frame = makeFrame(host);
  const channels = [];
  const channel = () => {
    const made = new MessageChannel();
    channels.push(made);
    return made;
  };
  const panel = connectPanel({ frame, panel: PANEL, origin: ORIGIN, window: host, clock, transport: "port", channel });
  const heard = [[], []];
  channels[0].port2.onmessage = (event) => heard[0].push(event.data);
  await flush(8);
  const opening = panel.open();
  channels[0].port2.postMessage(wireEnvelope("hello", { panel: PANEL, gen: 1, re: heard[0][0].id }, { features: ["quote"] }));
  await flush(8);
  assert.deepEqual([panel.state.gen, panel.state.phase], [1, "opening"]);
  frame.load({ same: true });
  channels[1].port2.onmessage = (event) => heard[1].push(event.data);
  await flush(8);
  const second = heard[1].find((message) => message.type === "hello");
  channels[1].port2.postMessage(wireEnvelope("hello", { panel: PANEL, gen: 1, re: second.id }, { features: ["quote"] }));
  await flush(8);
  assert.deepEqual([panel.state.gen, panel.state.phase, panel.state.problem], [1, "opening", null], "the same page over the second port");
  const open = heard[1].find((message) => message.type === "open");
  assert.ok(open, "opened over the second port");
  channels[1].port2.postMessage(wireEnvelope("ready", { panel: PANEL, gen: 1, re: open.id }, { ...READY, mode: "read" }));
  await flush(8);
  assert.equal((await opening).state, "ready");
  panel.dispose();
  for (const made of channels) made.port2.close();
}

// ---------- revoked: the page's saves and reads never the host's, a page loaded again not opened ----------
{
  const saves = [];
  const reads = [];
  let buffer = { text: "secret v1", version: "v1" };
  const { frame, panel, clock } = await opened({
    mode: "edit",
    onSave: (save) => (saves.push(save.id), { state: "applied", version: `v-${save.id}` }),
    onRead: () => (reads.push(buffer.version), buffer),
  });
  const plan = { kind: "units", base: "b".repeat(64), edits: [{ start: 0, end: 0, text: "x" }] };
  frame.say("save", { id: "before" }, { editGen: 1, plan, version: "v1" });
  await flush();
  assert.deepEqual(saves, ["before"]);
  // A save asked of the host before the revoke, its answer after: answered (the host's record tells it, a receipt asked of it).
  let release;
  const slowPanel = await opened({ mode: "edit", onSave: () => new Promise((resolve) => { release = () => resolve({ state: "applied", version: "v-slow" }); }), onRead: () => buffer });
  slowPanel.frame.say("save", { id: "slow" }, { editGen: 1, plan, version: "v1" });
  await flush();
  slowPanel.panel.revoke();
  release();
  await flush();
  assert.deepEqual([slowPanel.frame.last("receipt").re, slowPanel.frame.last("receipt").state], ["slow", "applied"], "the batch in flight as it was revoked: its answer");
  // A read asked before the revoke, the host's words given after: to none.
  let give;
  const slowRead = await opened({ onSave: () => ({ state: "refused" }), onRead: () => new Promise((resolve) => { give = () => resolve({ text: "words", version: "v1" }); }) });
  slowRead.frame.say("read", { id: "slow-read" });
  await flush();
  slowRead.panel.revoke();
  give();
  await flush();
  assert.equal(slowRead.frame.last("content"), null, "a read in flight as it was revoked: its words to none");
  slowRead.panel.dispose();
  slowPanel.panel.dispose();
  const dropped = [];
  panel.on("dropped", (event) => dropped.push([event.why, event.type]));
  assert.equal(panel.revoke(), true);
  assert.equal(frame.last("revoke").gen, frame.gen, "the page told");
  assert.deepEqual([panel.state.phase, panel.state.problem?.code], ["revoked", "revoked"]);
  buffer = { text: "secret v2, written after the revoke", version: "v2" };
  frame.say("save", { id: "after" }, { editGen: 2, plan, version: "v1" });
  frame.say("read", { id: "read-after" });
  await flush();
  assert.deepEqual(saves, ["before"], "a save after the revoke never reaches the host");
  assert.deepEqual(reads, [], "nor a read");
  assert.deepEqual([frame.last("receipt").re, frame.last("receipt").state, frame.last("receipt").reason], ["after", "refused", "revoked"]);
  assert.equal(frame.last("content"), null, "no words of the buffer to it (a read answered by none: the protocol answers one with words alone)");
  assert.deepEqual(dropped, [["revoked", "save"], ["revoked", "read"]], "the host told");
  // A retry of a save answered before: its answer again (nothing of the host asked).
  frame.say("save", { id: "before" }, { editGen: 1, plan, version: "v1" });
  await flush();
  assert.deepEqual([frame.last("receipt").re, frame.last("receipt").state, saves.length], ["before", "applied", 1]);
  // The host's own asks: open refused, edit refused, nothing posted.
  const posted = frame.inbox.length;
  assert.deepEqual(await panel.open({ mode: "edit" }), { state: "problem", problem: panel.state.problem });
  assert.equal(panel.setMode("edit"), false);
  assert.equal(frame.inbox.length, posted, "nothing posted");
  // The page loaded again: hello'd (its generation known, its messages checked), never opened; still revoked.
  frame.load();
  frame.hello(["quote", "save"]);
  await flush();
  assert.equal(frame.inbox.slice(posted).filter((each) => each.message.type === "open").length, 0, "a revoked panel is not opened again");
  assert.deepEqual([panel.state.phase, panel.state.gen], ["revoked", frame.gen]);
  assert.equal(frame.last("revoke").gen, frame.gen, "the page loaded again told it is revoked");
  frame.say("save", { id: "next-page" }, { editGen: 1, plan, version: "v2" });
  await flush();
  assert.deepEqual([saves.length, frame.last("receipt").re, frame.last("receipt").reason], [1, "next-page", "revoked"]);
  // Another grant, another panel in the frame (retarget): opened as ever.
  const next = "r".repeat(24);
  panel.retarget({ panel: next, origin: ORIGIN });
  frame.panel = next;
  frame.hello(["quote", "save"]);
  await flush();
  assert.equal(panel.state.phase, "opening");
  frame.ready();
  await flush();
  assert.equal(panel.state.phase, "ready");
  panel.dispose();
  await clock.advance(SAVE_TIMEOUT);
}
{
  // An open in flight as the panel is revoked: its ready after the revoke makes nothing ready.
  const host = makeWindow();
  const clock = makeClock();
  const frame = makeFrame(host);
  const panel = connectPanel({ frame, panel: PANEL, origin: ORIGIN, window: host, clock });
  frame.load();
  const opening = panel.open();
  frame.hello(["quote"]);
  await flush();
  panel.revoke();
  frame.ready();
  const result = await opening;
  assert.deepEqual([result.state, result.problem?.code, panel.state.phase], ["problem", "revoked", "revoked"]);
  panel.dispose();
  await clock.advance(SAVE_TIMEOUT);
}

// ---------- the page's saves: each answered once, to the page that asked ----------
{
  const saves = [];
  let answer = (save) => ({ state: "applied", version: `v-${save.editGen}` });
  const { frame, panel } = await opened({
    onSave: async (save) => {
      saves.push(save);
      return answer(save);
    },
    onRead: () => ({ text: "# 标题\n", version: "v-0", sha256: "a".repeat(64) }),
  });
  const plan = { kind: "units", base: "b".repeat(64), edits: [{ start: 0, end: 1, text: "x" }] };
  frame.say("save", { id: "s1" }, { editGen: 1, plan, version: "v-0" });
  await flush();
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0], { id: "s1", editGen: 1, version: "v-0", plan });
  const receipt = frame.last("receipt");
  assert.deepEqual([receipt.re, receipt.state, receipt.version, receipt.gen], ["s1", "applied", "v-1", panel.state.gen]);
  // Its retry (the receipt not heard): the same answer, the host's buffer not asked again.
  frame.say("save", { id: "s1" }, { editGen: 1, plan, version: "v-0" });
  await flush();
  assert.equal(saves.length, 1, "a retry is not applied twice");
  assert.equal(frame.all("receipt").length, 2);
  assert.deepEqual(frame.all("receipt")[1], receipt);
  // A conflict; a refusal; a host's answer of no shape (refused, internal); one that throws (refused).
  answer = () => ({ state: "conflict", version: "v-9", text: "theirs" });
  frame.say("save", { id: "s2" }, { editGen: 2, plan, version: "v-1" });
  await flush();
  assert.deepEqual([frame.last("receipt").state, frame.last("receipt").text], ["conflict", "theirs"]);
  answer = () => ({ state: "applied", version: "" });
  frame.say("save", { id: "s3" }, { editGen: 3, plan, version: "v-1" });
  await flush();
  assert.deepEqual([frame.last("receipt").state, frame.last("receipt").reason], ["refused", "internal"]);
  answer = () => { throw new Error("disk"); };
  frame.say("save", { id: "s4" }, { editGen: 4, plan, version: "v-1" });
  await flush();
  assert.deepEqual([frame.last("receipt").re, frame.last("receipt").state], ["s4", "refused"]);
  // A read of the buffer.
  frame.say("read", { id: "r1" });
  await flush();
  assert.deepEqual([frame.last("content").re, frame.last("content").text, frame.last("content").version], ["r1", "# 标题\n", "v-0"]);
  // The same request again from the next page (its words restored with their request's id): the same answer, at its generation.
  {
    frame.load();
    frame.hello(["quote", "save"]);
    await flush();
    frame.ready();
    await flush();
    frame.say("save", { id: "s1" }, { editGen: 1, plan, version: "v-0" });
    await flush();
    assert.equal(saves.filter((save) => save.id === "s1").length, 1, "not applied again");
    assert.deepEqual([frame.last("receipt").re, frame.last("receipt").state, frame.last("receipt").version, frame.last("receipt").gen], ["s1", "applied", "v-1", frame.gen], "at the next page's generation");
    // An id of another save (another version, another edit): another save, applied.
    answer = () => ({ state: "applied", version: "v-7" });
    frame.say("save", { id: "s1" }, { editGen: 9, plan, version: "v-6" });
    await flush();
    assert.deepEqual([saves.filter((save) => save.id === "s1").length, frame.last("receipt").version], [2, "v-7"]);
  }
  // A save whose answer comes once its page is gone: sent to none (the next page never takes the page before's).
  let release;
  answer = () => new Promise((resolve) => { release = () => resolve({ state: "applied", version: "v-5" }); });
  frame.say("save", { id: "s5" }, { editGen: 5, plan, version: "v-1" });
  await flush();
  const count = frame.all("receipt").length;
  frame.load();
  release();
  await flush();
  assert.equal(frame.all("receipt").length, count, "no receipt to the page after");
  // The page's saved and its dirty: the host's state of its words, a confirmation of its batch alone.
  frame.hello(["quote", "save"]);
  await flush();
  frame.ready();
  await flush();
  frame.say("dirty", {}, { dirty: true, editGen: 7, state: "unconfirmed" });
  frame.say("saved", {}, { state: "applied", version: "v-6", editGen: 6, where: "buffer" });
  assert.equal(panel.state.dirty, true, "a confirmation of an earlier batch: still dirty");
  frame.say("saved", {}, { state: "applied", version: "v-7", editGen: 7, where: "buffer" });
  assert.equal(panel.state.dirty, false);
  assert.equal(panel.state.saveState, "applied");
  // Dirty by its state, whatever its flag (the multi-host plan's 3.7): a draft, a conflict, words unsaved never clean.
  for (const state of ["draft", "conflict", "unsaved", "unconfirmed"]) {
    frame.say("dirty", {}, { dirty: false, editGen: 7, state });
    assert.equal(panel.state.dirty, true, `${state}: dirty`);
  }
  frame.say("dirty", {}, { dirty: false, editGen: 7, state: "applied" });
  assert.equal(panel.state.dirty, false, "applied: clean");
  frame.say("conflict", {}, { editGen: 8, theirs: { version: "v-8" }, actions: ["keep-mine"] });
  assert.deepEqual([panel.state.dirty, panel.state.saveState], [true, "conflict"], "a conflict: dirty");
  panel.dispose();
}

// ---------- a read the host cannot answer: none answered (the protocol answers a read with words alone), nothing thrown ----------
{
  const thrown = [];
  const caught = (error) => thrown.push(error);
  process.on("unhandledRejection", caught);
  let read = () => { throw new Error("buffer gone"); };
  const { frame, panel } = await opened({ onSave: () => ({ state: "refused" }), onRead: () => read() });
  frame.say("read", { id: "r-fail" });
  await flush();
  read = () => ({ text: "x".repeat(EMBED_LIMITS.window + 1), version: "v" }); // (past the bound of a message's words)
  frame.say("read", { id: "r-long" });
  await flush();
  assert.deepEqual([frame.all("content").length, frame.all("problem").length], [0, 0], "none answered");
  read = () => ({ text: "ok", version: "v2" });
  frame.say("read", { id: "r-ok" });
  await flush();
  assert.deepEqual([frame.last("content").re, frame.last("content").text], ["r-ok", "ok"]);
  process.off("unhandledRejection", caught);
  assert.deepEqual(thrown, [], "nothing thrown at the host's page");
  panel.dispose();
}

// ---------- the features: actions and links to the host's handlers; one not agreed unheard ----------
{
  const actions = [];
  const links = [];
  const { frame, panel } = await opened({ onAction: (action) => actions.push(action), onLink: (href) => links.push(href), features: ["quote", "actions"] });
  frame.say("action", {}, { name: "open-in-gallery" });
  assert.deepEqual(actions, [{ name: "open-in-gallery" }]);
  const dropped = [];
  panel.on("dropped", (event) => dropped.push(event.why));
  frame.say("link", {}, { href: "https://example.com/" });
  assert.deepEqual(links, [], "links not agreed: the page's link unheard");
  assert.deepEqual(dropped, ["feature"]);
  panel.dispose();
}

// ---------- over a port: one handed to the frame, one a view's preload handed ----------
{
  const host = makeWindow();
  const clock = makeClock();
  const frame = makeFrame(host);
  const channels = [];
  const channel = () => {
    const made = new MessageChannel();
    channels.push(made);
    return made;
  };
  const panel = connectPanel({ frame, panel: PANEL, origin: ORIGIN, window: host, clock, transport: "port", channel });
  // (A page there already as the panel is made is handed one at once; each page loaded is handed another, the one before's closed.)
  assert.equal(channels.length, 1);
  frame.load();
  const handed = frame.inbox.filter((each) => each.message.type === "port");
  assert.equal(handed.length, 2, "a port handed to each page");
  assert.equal(handed[1].transfer.length, 1);
  assert.equal(handed[1].transfer[0], channels[1].port2);
  const page = channels[1].port2;
  const heard = [];
  page.onmessage = (event) => heard.push(event.data);
  await flush();
  assert.equal(heard[0].type, "hello", "the hello over the port");
  assert.equal(heard[0].container.transport, "port");
  // The window's messages are no longer heard: the port alone.
  frame.say("hello", { re: heard[0].id }, { features: ["quote"] });
  assert.equal(panel.state.gen, 0);
  page.postMessage(wireEnvelope("hello", { panel: PANEL, gen: 1, re: heard[0].id }, { features: ["quote"] }));
  await flush(8);
  assert.equal(panel.state.gen, 1);
  panel.dispose();
  page.close();
  channels[0].port2.close();
}
{
  const clock = makeClock();
  const first = new MessageChannel();
  const panel = connectPanel({ port: first.port1, panel: PANEL, origin: ORIGIN, clock });
  const heard = [];
  first.port2.onmessage = (event) => heard.push(event.data);
  await flush(8);
  assert.equal(heard[0].type, "hello");
  first.port2.postMessage(wireEnvelope("hello", { panel: PANEL, gen: 4, re: heard[0].id }, { features: ["quote"] }));
  await flush(8);
  assert.equal(panel.state.gen, 4);
  // The view loaded again, its preload handing another port: hello'd over it.
  const second = new MessageChannel();
  const again = [];
  second.port2.onmessage = (event) => again.push(event.data);
  panel.usePort(second.port1);
  await flush(8);
  assert.equal(panel.state.gen, 0);
  assert.equal(again[0].type, "hello");
  second.port2.postMessage(wireEnvelope("hello", { panel: PANEL, gen: 5, re: again[0].id }, { features: ["quote"] }));
  await flush(8);
  assert.equal(panel.state.gen, 5);
  panel.dispose();
  first.port2.close();
  second.port2.close();
}

// ---------- another panel in the same frame (the server started again) ----------
{
  const { frame, panel } = await opened();
  const next = "n".repeat(24);
  panel.retarget({ panel: next, origin: "http://127.0.0.1:45002", address: "http://127.0.0.1:45002/e/cap2/rendered" });
  assert.equal(frame.src, "http://127.0.0.1:45002/e/cap2/rendered");
  frame.origin = "http://127.0.0.1:45002";
  frame.load();
  const hello = frame.last("hello");
  assert.equal(hello.panel, next);
  frame.say("hello", { re: hello.id }, { features: ["quote"] }); // (still the old panel's id: unheard)
  assert.equal(panel.state.gen, 0);
  frame.panel = next;
  frame.hello(["quote"]);
  await flush();
  assert.equal(panel.state.gen, 2);
  assert.equal(frame.last("open").panel, next, "opened again, as the new panel");
  panel.dispose();
}

// ---------- a host's documents: one writer, a handover by its receipt, two at once ----------
{
  const host = makeWindow();
  const clock = makeClock();
  const documents = createDocuments({ host: "test-host" });
  const doc = { workspace: "w1", provider: "snapshot", id: "a".repeat(64) };
  const frames = {};
  const connect = (view) => {
    frames[view] = makeFrame(host);
    const panel = documents.connect(view, doc, { frame: frames[view], panel: PANEL, origin: ORIGIN, window: host, clock });
    frames[view].load();
    return panel;
  };
  // (Three frames of one panel id would hear each other: each its own window, its own source.)
  const a = connect("A");
  const b = connect("B");
  const c = connect("C");
  for (const [view, panel] of [["A", a], ["B", b], ["C", c]]) {
    const opening = panel.open({ mode: "edit" });
    frames[view].hello(["quote", "save"]);
    await flush();
    frames[view].ready();
    await opening;
  }
  assert.deepEqual([frames.A.last("open").mode, frames.B.last("open").mode, frames.C.last("open").mode], ["edit", "read", "read"], "the first view writes, whatever the others ask");
  assert.equal(documents.writerOf(doc), "A");
  assert.deepEqual([documents.modeOf("A"), documents.modeOf("B")], ["edit", "read"]);
  assert.equal(b.setMode("edit"), false, "a reader's panel never edits while another writes");
  assert.equal(frames.B.last("mode"), null);
  assert.deepEqual(documents.viewsOf(doc).sort(), ["A", "B", "C"]);
  // B asks to edit, and C at once: A asked to hand in what waits (hold), C stays.
  const toB = documents.editHere("B");
  const toC = documents.editHere("C");
  assert.deepEqual(await toC, { grant: "stay", why: "handing", writer: "A" });
  await flush();
  const asked = frames.A.last("prepareClose");
  assert.deepEqual([asked.reason, asked.hold], ["switch", true]);
  frames.A.say("closeReady", { re: asked.id }, { receipt: RECEIPT("written", "v3"), state: "written", place: null, canClose: true });
  assert.deepEqual(await toB, { grant: "edit", why: null, writer: "B" });
  assert.deepEqual([frames.A.last("mode").mode, frames.A.last("mode").why, frames.B.last("mode").mode], ["read", "writer", "edit"]);
  assert.equal(documents.writerOf(doc), "B");
  assert.equal(documents.session(doc).version, "v3", "the version the writer handed in");
  // The writer's words held on a card: it stays the writer.
  const toA = documents.editHere("A");
  await flush();
  frames.B.say("closeReady", { re: frames.B.last("prepareClose").id }, { receipt: RECEIPT("held"), state: "conflict", place: null, canClose: false });
  const stayed = await toA;
  assert.equal(stayed.grant, "stay");
  assert.equal(documents.writerOf(doc), "B");
  // The writer gone (its panel let go of): the next asks and writes at once, nothing to hand in.
  documents.release("B");
  assert.equal(documents.writerOf(doc), null);
  assert.deepEqual(await documents.editHere("C"), { grant: "edit", why: null, writer: "C" });
  assert.equal(frames.C.last("mode").mode, "edit");
  // A page that cannot edit (its ready says read) lets its claim go.
  const d = documents.connect("D", { provider: "snapshot", id: "b".repeat(64) }, { frame: (frames.D = makeFrame(host)), panel: PANEL, origin: ORIGIN, window: host, clock });
  frames.D.load();
  const opening = d.open();
  frames.D.hello(["quote"]);
  await flush();
  assert.equal(frames.D.last("open").mode, "edit");
  frames.D.ready("read");
  await opening;
  assert.equal(documents.writerOf({ provider: "snapshot", id: "b".repeat(64) }), null, "a page that edits nothing writes nothing");
  for (const view of ["A", "C", "D"]) documents.release(view);
  await clock.advance(SAVE_TIMEOUT);
}

// ---------- a host's documents: a save of a view that does not write refused ----------
{
  const host = makeWindow();
  const clock = makeClock();
  const documents = createDocuments({ host: "test-host" });
  const doc = { provider: "buffer", id: "doc-1" };
  const saved = [];
  const frames = {};
  const views = {};
  for (const view of ["A", "B"]) {
    frames[view] = makeFrame(host);
    views[view] = documents.connect(view, doc, { frame: frames[view], panel: PANEL, origin: ORIGIN, window: host, clock, onSave: (save) => (saved.push([view, save.id]), { state: "applied", version: "v-" + save.id }), onRead: () => ({ text: "", version: "v-0" }) });
    frames[view].load();
    const opening = views[view].open({ mode: "edit" });
    frames[view].hello(["quote", "save"]);
    await flush();
    frames[view].ready();
    await opening;
  }
  const plan = { kind: "units", base: "b".repeat(64), edits: [{ start: 0, end: 0, text: "x" }] };
  frames.B.say("save", { id: "b1" }, { editGen: 1, plan, version: "v-0" });
  frames.A.say("save", { id: "a1" }, { editGen: 1, plan, version: "v-0" });
  await flush();
  assert.deepEqual(saved, [["A", "a1"]], "the reader's save never reaches the host's buffer");
  assert.deepEqual([frames.B.last("receipt").state, frames.B.last("receipt").reason, frames.A.last("receipt").state], ["refused", "read-only", "applied"]);
  for (const view of ["A", "B"]) documents.release(view);
  await clock.advance(SAVE_TIMEOUT);
}

// ---------- the pool: hidden panels alone, the clean read-only ones first, words handed in first ----------
{
  assert.equal(POOL_MOST, 8);
  const fake = (mode, dirty, answer) => {
    const asked = [];
    return {
      asked,
      state: { phase: "ready", dirty, mode, place: { view: "rendered", line: 3 } },
      prepareClose: async (reason, options) => {
        asked.push([reason, options]);
        return answer ?? { answered: true, state: "written", canClose: true, receipt: RECEIPT("written"), place: { view: "rendered", line: 5 } };
      },
    };
  };
  const evicted = [];
  let time = 100;
  const pool = createPanelPool({ most: 3, now: () => time, evict: (id, kept) => evicted.push([id, kept]) });
  const panels = {
    edit: fake("edit", false),
    read: fake("read", false),
    dirty: fake("edit", true, { answered: true, state: "unconfirmed", canClose: false, receipt: RECEIPT("unstored"), place: null }),
    dirtyOk: fake("edit", true),
    shown: fake("read", false),
  };
  assert.deepEqual(await pool.add("edit", panels.edit, { visible: false }), { evicted: [], held: [] });
  await pool.add("read", panels.read, { visible: false });
  await pool.add("dirty", panels.dirty, { visible: false });
  assert.deepEqual(evicted, []);
  // A fourth: one goes, the clean read-only one first (though not the one used longest ago).
  assert.deepEqual(await pool.add("shown", panels.shown), { evicted: ["read"], held: [] });
  assert.deepEqual(evicted.map(([id]) => id), ["read"]);
  assert.deepEqual(pool.kept("read"), { id: "read", place: { view: "rendered", line: 3 }, mode: "read", at: 100 });
  // A fifth: the clean one that edits; the dirty one asked to hand in only if the clean ones are not enough.
  await pool.add("dirtyOk", panels.dirtyOk, { visible: false });
  assert.deepEqual(evicted.map(([id]) => id), ["read", "edit"]);
  assert.deepEqual(panels.dirty.asked, []);
  // Past the bound again with only words waiting and the one shown left: each asked, the one that may close taken away (its place
  // the one its answer said), the one that may not kept past the bound and said so.
  pool.show("dirtyOk");
  pool.hide("dirtyOk");
  await pool.add("third", fake("read", false, null), { visible: true });
  const result = await pool.trim();
  assert.deepEqual(panels.dirty.asked, [["suspend", { hold: true }]], "asked to hand its words in, holding them");
  assert.ok(evicted.map(([id]) => id).includes("dirtyOk"));
  assert.deepEqual(pool.kept("dirtyOk").place, { view: "rendered", line: 5 }, "the place its answer said");
  assert.deepEqual(result.held.includes("dirty") || pool.live().includes("dirty"), true, "the dirty one that may not close stays");
  assert.ok(!evicted.some(([id]) => id === "dirty"));
  assert.ok(!evicted.some(([id]) => id === "shown" || id === "third"), "a visible panel never");
  // Made again where it was: what was kept handed back once.
  assert.deepEqual(pool.revive("read").place, { view: "rendered", line: 3 });
  assert.equal(pool.revive("read"), null);
  // The bytes' budget: one past it goes though under the count.
  const small = createPanelPool({ most: 8, budget: 100, evict: (id) => evicted.push([id]) });
  await small.add("x", fake("read", false), { bytes: 60, visible: false });
  await small.add("y", fake("read", false), { bytes: 60, visible: false });
  assert.deepEqual(small.live(), ["y"], "the one used longest ago went");
  // A real panel in the pool: prepareClose suspend, hold, sent to its page.
  const { frame, panel } = await opened({ onSave: () => ({ state: "refused" }), onRead: () => ({ text: "", version: "v" }) });
  frame.say("dirty", {}, { dirty: true, editGen: 1, state: "unconfirmed" });
  const real = createPanelPool({ most: 1, evict: (id) => evicted.push([id]) });
  await real.add("real", panel, { visible: false });
  const trimming = real.add("other", fake("read", false));
  await flush();
  const asked = frame.last("prepareClose");
  assert.deepEqual([asked.reason, asked.hold], ["suspend", true]);
  frame.say("closeReady", { re: asked.id }, { receipt: RECEIPT("written"), state: "written", place: { view: "rendered", line: 8 }, canClose: true });
  assert.deepEqual((await trimming).evicted, ["real"]);
  assert.deepEqual(real.kept("real").place, { view: "rendered", line: 8 });
  panel.dispose();
}

// ---------- a quote as text; lines as an LF-only program counts them; a cut ----------
{
  const quote = { doc: { provider: "snapshot", path: "docs/a.md", version: "v", sha256: "c".repeat(64) }, view: "source", text: "第二行\n第三行", lines: { start: 2, end: 3 } };
  const zh = quoteAsText(quote, { lang: "zh", note: "看这里" });
  assert.match(zh, /^docs\/a\.md:2-3 · 版本 cccccccc\n/);
  assert.match(zh, /第二行\n第三行/);
  assert.match(zh, /看这里$/);
  const en = quoteAsText({ ...quote, text: "x".repeat(30) }, { lang: "en", most: 10 });
  assert.match(en, /version cccccccc/i);
  assert.doesNotMatch(en, /版本/);
  assert.throws(() => quoteAsText(quote, { lang: "fr" }), TypeError);
  assert.throws(() => quoteAsText({ view: "source" }), TypeError);
  const text = "a\rb\r\nc\nd";
  assert.deepEqual(linesForLf(text, { start: 3, end: 4 }), { start: 2, end: 3 }, "a CR alone ends a line for Gallery, not for an LF-only program");
  assert.deepEqual(linesFromLf(text, { start: 2, end: 3 }), { start: 3, end: 4 });
  assert.deepEqual(linesForLf("a\nb\n", { start: 1, end: 2 }), { start: 1, end: 2 });
  assert.throws(() => linesForLf(text, { start: 0, end: 1 }), TypeError);
  assert.deepEqual(cutWords("👍👍👍", { most: 2 }), { text: "👍👍", cut: { total: 3 } });
  assert.deepEqual(cutWords("ab"), { text: "ab", cut: null });
}

// ---------- the types: tsc --noEmit ----------
{
  const tsc = path.join(projectRoot, "node_modules", "typescript", "bin", "tsc");
  const checked = spawnSync(process.execPath, ["--max-old-space-size=2048", tsc, "-p", path.join(projectRoot, "src", "embed", "tsconfig.json")], { encoding: "utf8" });
  assert.equal(checked.status, 0, `tsc of src/embed/: ${checked.stdout}${checked.stderr}`);
}

console.log("Checked the embed's client: a panel's hello for its origin alone, another window's, origin's or panel's message unheard, a feature not offered refused; the page's generation, a page before's messages unheard and its answers orphans; a read dropped at its time and its late answer a stray, a write unconfirmed and its late receipt taken, cancel by a signal; open waiting a save's time; a page loaded again opened where the reader was, the same page's second hello the same page; the page's saves answered once, a retry the same, none to a page gone; revoked, its saves and reads never the host's, never opened again; over a port handed to a frame or a view; another panel in the frame; a host's mistakes TypeErrors; a document's one writer, a handover by its receipt, two at once the second staying, a card keeping the writer; the pool taking hidden panels alone, the clean read-only first, words handed in first; a quote as text, LF lines, a cut; tsc --noEmit.");
