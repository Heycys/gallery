import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { EMBED_PROTOCOL, EMBED_REASONS, embedEnvelope, embedMessage } from "../../src/shared/embed.mjs";
import {
  CLOSABLE_STATES, CONFLICT_CHOICES, EMBED_ACTIONS, HOST_SAVE_STATES, PROBLEM_ACTIONS, RECOVERY_ACTIONS, REQUEST_TIMEOUT, SAVED_STATES, SAVE_TIMEOUT, SCHEMA_KEYWORD, V1_PROBLEMS,
  WIRE_FEATURES, WIRE_MESSAGES, WIRE_PROBLEMS, WIRE_REQUESTS, WIRE_VERSION, WIRE_VERSIONS,
  clearsDirty, createRequests, helloAnswer, hostStateOf, mayClose, problemFields, problemOfV1, stillDirty, toJsonSchema, wireCheck, wireEnvelope, wireMessage, wireVersion,
} from "../../src/shared/embed-wire.mjs";
import { FORMATS, PREVIEWS } from "../../src/shared/format-rows.mjs";
import { EMBED_BUILT, EMBED_PLANNED, HOST_ACTIONS, HOST_REASONS, NO_ACTIONS, effective } from "../../src/shared/host-capabilities.mjs";
import { QUOTE_PROVIDERS, fromV1, selectionQuote, v1Quote, wholeQuote2 } from "../../src/shared/host-quote.mjs";
import { OUTCOMES, receiptFor, receiptOf } from "../../src/shared/save-receipt.mjs";

// The embed's second protocol (src/shared/embed-wire.mjs; docs/folders.md "The embed's second protocol"): a sample of every message
// of the table checked as it is, through JSON too; each required field missing refused, a field of the wrong type dropping the whole
// message, a field of none taken off (nested too, `__proto__` among them, an inherited one never read), a type of none left aside, a
// side's message from the other side, a feature not agreed, another panel or generation refused; the rules between fields; v1 told
// apart and its reasons mapped; hello's features agreed; a ready made of host-capabilities' answers for every row and source, a
// quote of host-quote's every kind; what a host is told of the reader's words (unstored never saved, only four states clean); the
// requests' life (a read dropped at its time, a save unconfirmed and its late receipt taken by its id, a retry of the same id, a
// generation gone: an orphan); the JSON Schema one def per row, its fields and required ones the table's, and a checker of the
// schema agreeing with wireCheck over thousands of mutated messages; random data never throwing.

const PANEL = "p".repeat(24);
const OTHER_PANEL = "q".repeat(24);
const GEN = 3;
const HASH = "a".repeat(64);
const OTHER = "b".repeat(64);
const clone = (value) => JSON.parse(JSON.stringify(value));
const key = (row) => `${row.from} ${row.type}`;
const rowOf = (from, type) => WIRE_MESSAGES.find((row) => row.from === from && row.type === type);

// ---------- the tables ----------
assert.equal(WIRE_VERSION, 2);
assert.deepEqual(WIRE_VERSIONS, [1, 2]);
assert.deepEqual(new Set(WIRE_MESSAGES.map(key)).size, WIRE_MESSAGES.length, "one row a side and type");
for (const row of WIRE_MESSAGES) {
  assert.ok(["host", "page"].includes(row.from), `${key(row)}: a side`);
  assert.ok(row.feature === null || WIRE_FEATURES.includes(row.feature), `${key(row)}: a feature of the list`);
  assert.ok(!(row.request && row.answer), `${key(row)}: asks or answers, not both`);
  if (row.request) for (const answer of row.request.answers) assert.ok(rowOf(row.from === "host" ? "page" : "host", answer)?.answer, `${key(row)}: answered by ${answer}, the other side's answer`);
}
// The plan's messages, every one (and read and content, a buffer's text asked for, and port, the one a port is handed with).
assert.deepEqual(
  [...new Set(WIRE_MESSAGES.map((row) => row.type))].sort(),
  ["action", "changed", "closeReady", "conflict", "content", "dirty", "dispose", "hello", "link", "look", "mode", "open", "place", "port", "prepareClose", "problem", "quote", "quoteRequest", "read", "ready", "receipt", "reveal", "revoke", "save", "saved", "selectionChanged", "visibility"],
);
assert.deepEqual(Object.keys(WIRE_REQUESTS).sort(), ["hello", "open", "prepareClose", "quoteRequest", "read", "reveal", "save"]);
for (const [type, request] of Object.entries(WIRE_REQUESTS)) {
  // (An open waits as long as a save: a page made of a large document, a cold start, is ready later than a read's time.)
  assert.equal(request.timeout, type === "save" || type === "open" ? SAVE_TIMEOUT : REQUEST_TIMEOUT, `${type}'s time`);
  assert.equal(request.late, type === "save" || type === "prepareClose", `${type}: a write's late answer taken, a read's not`);
}
assert.equal(SAVE_TIMEOUT, 30_000);
assert.equal(REQUEST_TIMEOUT, 10_000);
assert.deepEqual(WIRE_PROBLEMS, ["version-mismatch", "missing", "evicted", "resource-missing", "revoked", "expired", "forbidden", "unsupported", "too-large", "timeout", "disconnected", "busy", "conflict", "not-writer", "internal"]);
for (const name of ["reload", "reprovide", "reconnect", "view-source", "copy-reference", "open-externally", "open-in-gallery", "request-grant", "open-version", "relocate", "keep-mine", "take-theirs", "copy-mine", "save-as"]) assert.ok(RECOVERY_ACTIONS.includes(name), `the plan's way on ${name}`);
for (const name of NO_ACTIONS) assert.ok(RECOVERY_ACTIONS.includes(name), `host-capabilities' ${name} a way on of the table`);
for (const [name, by] of Object.entries(EMBED_ACTIONS)) assert.ok(["page", "host"].includes(by), `${name}: done by the page or the host`);
assert.deepEqual(Object.keys(PROBLEM_ACTIONS), [...WIRE_PROBLEMS], "ways on for every problem");
for (const [problem, ways] of Object.entries(PROBLEM_ACTIONS)) for (const name of ways) assert.ok(RECOVERY_ACTIONS.includes(name), `${problem}: ${name}`);
assert.deepEqual(PROBLEM_ACTIONS.conflict, [...CONFLICT_CHOICES]);
assert.deepEqual(Object.keys(V1_PROBLEMS).sort(), [...EMBED_REASONS].sort(), "every reason of v1 mapped");
for (const reason of EMBED_REASONS) assert.ok(WIRE_PROBLEMS.includes(problemOfV1(reason)), reason);
assert.equal(problemOfV1("digest"), "version-mismatch");
assert.equal(problemOfV1("nope"), null);
assert.equal(problemOfV1("__proto__"), null);
assert.deepEqual(problemFields("evicted"), { code: "evicted", actions: ["reprovide"] });
assert.deepEqual(problemFields("busy", { actions: [], detail: "x" }), { code: "busy", actions: [], detail: "x" });
assert.throws(() => problemFields("nope"), TypeError);
assert.deepEqual(SAVED_STATES, ["nothing", "applied", "written", "versioned"]);
assert.deepEqual(CLOSABLE_STATES, ["nothing", "applied", "written", "versioned", "draft"]);

// ---------- a sample of every message ----------
const md = "# 标题\n\n第一段，目标在这里。\r\n第二行\r\n\n- 列表\n";
const at = md.indexOf("目标");
const sourceQuote = selectionQuote(md, { start: at, end: at + 2 }, { doc: { provider: "file", id: "f1", path: "docs/a.md", version: "v1", sha256: HASH } });
assert.equal(sourceQuote.text, "目标");
const answer = effective({ name: "reports/report.md", size: 1_000, provider: "snapshot", built: EMBED_PLANNED });
const SAMPLES = {
  "host hello": wireEnvelope("hello", { panel: PANEL, id: "h1" }, { versions: [1, 2], features: ["quote", "save", "actions", "links"], container: { transport: "frame", storage: "session", keys: ["find"], clipboard: true } }),
  "page hello": wireEnvelope("hello", { panel: PANEL, gen: GEN, re: "h1" }, { features: ["quote", "save"] }),
  "host port": wireEnvelope("port", { panel: PANEL }),
  "host open": wireEnvelope("open", { panel: PANEL, gen: GEN, id: "o1" }, { want: { view: "rendered", actions: ["view", "quote"] }, place: { view: "rendered", line: 120, top: -12 }, look: { theme: "dark", lang: "en", zoom: 1.25 }, mode: "read" }),
  "page ready": wireEnvelope("ready", { panel: PANEL, gen: GEN, re: "o1" }, { session: "s".repeat(32), view: "rendered", views: answer.views, mode: "read", actions: answer.actions, limits: answer.limits, by: answer.by, doc: { provider: "snapshot", path: "reports/report.md", format: "markdown", version: "art-1", sha256: HASH }, lines: 140, keys: ["save", "find", "undo", "redo"] }),
  "host reveal": wireEnvelope("reveal", { panel: PANEL, gen: GEN, id: "r1" }, { line: 120 }),
  "page place": wireEnvelope("place", { panel: PANEL, gen: GEN, re: "r1" }, { place: { view: "source", line: 140, top: 0 }, found: { state: "relocated", lines: { start: 140, end: 141 }, count: 1 } }),
  "page selectionChanged": wireEnvelope("selectionChanged", { panel: PANEL, gen: GEN }, { selection: { view: "rendered", lines: { start: 3, end: 3 }, chars: 2, kind: "text" } }),
  "host quoteRequest": wireEnvelope("quoteRequest", { panel: PANEL, gen: GEN, id: "q1" }, { context: "lines", most: 4_000, unit: "utf16" }),
  "page quote": wireEnvelope("quote", { panel: PANEL, gen: GEN, re: "q1" }, { quote: sourceQuote }),
  "host look": wireEnvelope("look", { panel: PANEL, gen: GEN }, { theme: "system", lang: "zh", zoom: 0.9 }),
  "host visibility": wireEnvelope("visibility", { panel: PANEL, gen: GEN }, { hidden: true }),
  "host mode": wireEnvelope("mode", { panel: PANEL, gen: GEN }, { mode: "edit", why: "handover" }),
  "page dirty": wireEnvelope("dirty", { panel: PANEL, gen: GEN }, { dirty: true, editGen: 4, state: "unconfirmed" }),
  "page save": wireEnvelope("save", { panel: PANEL, gen: GEN, id: "s1" }, { editGen: 4, plan: { kind: "units", base: HASH, edits: [{ start: 0, end: 2, text: "新" }, { start: 5, end: 5, text: "加" }] }, version: "v7" }),
  "host receipt": wireEnvelope("receipt", { panel: PANEL, gen: GEN, re: "s1" }, { state: "applied", version: "v8", sha256: OTHER }),
  "page saved": wireEnvelope("saved", { panel: PANEL, gen: GEN }, { state: "applied", version: "v8", editGen: 4, where: "buffer" }),
  "page read": wireEnvelope("read", { panel: PANEL, gen: GEN, id: "d1" }),
  "host content": wireEnvelope("content", { panel: PANEL, gen: GEN, re: "d1" }, { text: "一\n二\n", version: "v8", sha256: OTHER }),
  "host changed": wireEnvelope("changed", { panel: PANEL, gen: GEN }, { version: "v9", reason: "agent" }),
  "page changed": wireEnvelope("changed", { panel: PANEL, gen: GEN }, { version: "v9", sha256: HASH, reason: "external" }),
  "page conflict": wireEnvelope("conflict", { panel: PANEL, gen: GEN }, { editGen: 5, theirs: { version: "v9", sha256: OTHER }, actions: ["keep-mine", "take-theirs", "copy-mine"] }),
  "page action": wireEnvelope("action", { panel: PANEL, gen: GEN }, { name: "copy", doc: { provider: "snapshot", id: HASH, path: "reports/report.md", version: "art-1" } }),
  "page link": wireEnvelope("link", { panel: PANEL, gen: GEN }, { href: "https://example.com/a?b=1#c" }),
  "host prepareClose": wireEnvelope("prepareClose", { panel: PANEL, gen: GEN, id: "c1" }, { reason: "switch", hold: true }),
  "page closeReady": wireEnvelope("closeReady", { panel: PANEL, gen: GEN, re: "c1" }, { receipt: receiptFor({ waited: true }, "v8"), state: "written", place: { view: "source", line: 3 }, canClose: true }),
  "host revoke": wireEnvelope("revoke", { panel: PANEL, gen: GEN }),
  "host dispose": wireEnvelope("dispose", { panel: PANEL, gen: GEN }),
  "page problem": wireEnvelope("problem", { panel: PANEL, gen: GEN }, problemFields("evicted", { detail: "the snapshot let go for the quota" })),
};
assert.deepEqual(Object.keys(SAMPLES).sort(), WIRE_MESSAGES.map(key).sort(), "a sample of every row");
for (const [name, sample] of Object.entries(SAMPLES)) {
  const from = name.split(" ")[0];
  const checked = wireCheck(sample, from);
  assert.ok(checked.ok, `${name}: ${JSON.stringify(checked)}`);
  assert.deepEqual(checked.message, sample, `${name}: taken as it is`);
  assert.deepEqual(wireMessage(clone(sample), from), sample, `${name}: through JSON`);
  const otherSide = from === "host" ? "page" : "host";
  if (!rowOf(otherSide, sample.type)) assert.equal(wireCheck(sample, otherSide).why, "side", `${name}: from the other side`);
  // v1 never takes one.
  assert.equal(embedMessage(sample, from), null, `${name}: no v1 message`);
  assert.equal(wireVersion(sample), 2);
}

// Each required field missing (the envelope's too), the whole refused, the field named.
for (const [name, sample] of Object.entries(SAMPLES)) {
  const from = name.split(" ")[0];
  const row = rowOf(from, sample.type);
  const required = ["panel", ...(row.gen === "any" ? [] : ["gen"]), ...(row.request ? ["id"] : []), ...(row.answer === "always" ? ["re"] : []), ...row.body.required];
  for (const field of required) {
    const without = { ...sample };
    delete without[field];
    const checked = wireCheck(without, from);
    assert.equal(checked.ok, false, `${name} without ${field}`);
    assert.equal(checked.at, field, `${name} without ${field}: said`);
  }
  // Every field of the body of a wrong type: the whole dropped.
  for (const field of Object.keys(row.body.fields)) {
    for (const wrong of [[{}], -1.5]) {
      const checked = wireCheck({ ...sample, [field]: wrong }, from);
      assert.equal(checked.ok, false, `${name}: ${field} ${JSON.stringify(wrong)}`);
      assert.ok(checked.at === field || checked.at.startsWith(`${field}.`) || checked.at.startsWith(`${field}[`), `${name}: ${field} said (${checked.at})`);
    }
  }
}

// What throws as it is read.
function trapOf() {
  return new Proxy({}, { get() { throw new Error("read"); }, has() { throw new Error("has"); }, getOwnPropertyDescriptor() { throw new Error("own"); }, ownKeys() { throw new Error("keys"); } });
}

// ---------- the envelope ----------
const open = SAMPLES["host open"];
for (const [what, data, why] of [
  ["not an object", "open", "shape"],
  ["an array", [open], "shape"],
  ["null", null, "shape"],
  ["another protocol", { ...open, protocol: "gallery/session" }, "protocol"],
  ["v1", { ...open, v: 1 }, "version"],
  ["v3", { ...open, v: 3 }, "version"],
  ["v as a string", { ...open, v: "2" }, "version"],
  ["a type of none", { ...open, type: "teleport" }, "unknown"],
  ["a type not a string", { ...open, type: 7 }, "unknown"],
  ["a page's type from the host", { ...SAMPLES["page ready"] }, "side"],
  ["a panel id of no shape", { ...open, panel: "short" }, "field"],
  ["a panel id with a quote", { ...open, panel: `${"p".repeat(20)}"abc` }, "field"],
  ["generation 0", { ...open, gen: 0 }, "field"],
  ["a generation not whole", { ...open, gen: 1.5 }, "field"],
  ["a generation as a string", { ...open, gen: "3" }, "field"],
  ["an id too long", { ...open, id: "x".repeat(65) }, "field"],
  ["an id with a space", { ...open, id: "a b" }, "field"],
  ["an id empty", { ...open, id: "" }, "field"],
]) assert.equal(wireCheck(data, "host").why, why, what);
assert.equal(wireCheck(SAMPLES["page ready"], "host").why, "side");
// A host's hello names a generation or none, 0 too; a page's names its own.
assert.ok(wireCheck({ ...SAMPLES["host hello"], gen: 0 }, "host").ok);
assert.ok(wireCheck({ ...SAMPLES["host hello"], gen: 9 }, "host", { gen: GEN }).ok, "a host's hello is of no generation");
assert.equal(wireCheck({ ...SAMPLES["host hello"], gen: -1 }, "host").why, "field");
assert.equal(wireCheck({ ...SAMPLES["page hello"], gen: 0 }, "page").why, "field");
// The receiver's panel and generation.
assert.equal(wireCheck(open, "host", { panel: OTHER_PANEL }).why, "panel");
assert.ok(wireCheck(open, "host", { panel: PANEL, gen: GEN }).ok);
assert.equal(wireCheck(open, "host", { gen: GEN + 1 }).why, "gen", "another generation's dropped");
assert.equal(wireCheck(SAMPLES["host receipt"], "host", { gen: GEN - 1 }).why, "gen", "a page before's receipt goes to no page after");
// An answer that may answer or not: its re checked where given.
assert.ok(wireCheck({ ...SAMPLES["page place"], re: undefined }, "page").ok);
assert.equal(wireCheck({ ...SAMPLES["page place"], re: 3 }, "page").why, "field");
// An id where nothing asks, a re where nothing answers: taken off.
assert.deepEqual(wireMessage({ ...SAMPLES["host look"], id: "x", re: "y" }, "host"), SAMPLES["host look"]);
// Features: a message of one not agreed dropped; the core's taken without any.
assert.equal(wireCheck(SAMPLES["page save"], "page", { features: ["quote"] }).why, "feature");
assert.equal(wireCheck(SAMPLES["host quoteRequest"], "host", { features: [] }).why, "feature");
assert.equal(wireCheck(SAMPLES["page link"], "page", { features: ["save"] }).why, "feature");
assert.ok(wireCheck(SAMPLES["page save"], "page", { features: ["save"] }).ok);
for (const row of WIRE_MESSAGES.filter((each) => !each.feature)) assert.ok(wireCheck(SAMPLES[key(row)], row.from, { features: [] }).ok, `${key(row)}: of the core`);
// Features said as anything but a list (a host's code that lost them: null, a word, an object) are none agreed, never every one;
// not given at all, every one (a checker that agreed nothing yet).
for (const features of [null, "save", { save: true }, 1, true]) {
  assert.equal(wireCheck(SAMPLES["page save"], "page", { features }).why, "feature", `features ${JSON.stringify(features)}: none agreed`);
  assert.ok(wireCheck(SAMPLES["host open"], "host", { features }).ok, `features ${JSON.stringify(features)}: the core still`);
}
assert.ok(wireCheck(SAMPLES["page save"], "page", { features: undefined }).ok, "features not given: every one");
// A host checks the page's messages by its own generation, and has none before the page's hello tells it (0): the page's hello,
// the one message that tells it, is taken whatever generation the host holds; every other one of another generation is not.
for (const held of [0, GEN - 1, GEN + 5]) {
  assert.ok(wireCheck(SAMPLES["page hello"], "page", { panel: PANEL, gen: held }).ok, `the page's hello taken by a host at generation ${held}`);
  assert.equal(wireCheck(SAMPLES["page ready"], "page", { panel: PANEL, gen: held }).why, "gen", `another message at generation ${held}: refused`);
}

// Fields of none taken off, nested ones too; null where it is no value refused; undefined is none.
const dressed = clone(open);
dressed.extra = "x";
dressed.want.more = 1;
dressed.place.note = "y";
dressed.look.font = "z";
assert.deepEqual(wireMessage(dressed, "host"), open);
assert.equal(wireCheck({ ...open, place: null }, "host").why, "field", "null is no place");
assert.ok(wireCheck({ ...open, place: undefined }, "host").ok, "undefined is none");
assert.deepEqual(wireMessage({ ...open, place: undefined }, "host").place, undefined);
// Nothing inherited read, `__proto__` a key like any other: taken off, the message's prototype Object's.
assert.equal(wireCheck(Object.assign(Object.create({ protocol: EMBED_PROTOCOL, v: 2 }), { type: "open", panel: PANEL, gen: GEN, id: "o1", mode: "read" }), "host").why, "protocol", "an inherited protocol none");
assert.equal(wireVersion(Object.create({ protocol: EMBED_PROTOCOL, v: 1 })), null);
assert.equal(wireVersion(trapOf()), null);
const inherited = Object.assign(Object.create({ mode: "edit", gen: GEN, id: "o1" }), { protocol: EMBED_PROTOCOL, v: 2, type: "open", panel: PANEL });
assert.equal(wireCheck(inherited, "host").at, "gen");
assert.equal(wireCheck({ ...open, place: Object.assign(Object.create({ line: 3 }), { view: "source" }) }, "host").at, "place.line", "nor in a field's object");
const polluted = JSON.parse(`{"protocol":"gallery/embed","v":2,"type":"open","panel":"${PANEL}","gen":3,"id":"o1","mode":"read","__proto__":{"mode":"edit","admin":true},"want":{"__proto__":{"view":"source"}}}`);
const cleaned = wireMessage(polluted, "host");
assert.equal(Object.getPrototypeOf(cleaned), Object.prototype);
assert.equal(Object.getPrototypeOf(cleaned.want), Object.prototype);
assert.equal(cleaned.admin, undefined);
assert.equal(cleaned.want.view, undefined);
assert.equal(cleaned.mode, "read");
assert.equal(Object.hasOwn(cleaned, "__proto__"), false);
// What throws as it is read: no message, no throw.
const trap = trapOf();
assert.equal(wireCheck(trap, "host").why, "shape");
assert.equal(wireCheck({ ...open, want: trap }, "host").ok, false);

// Lists: a host's names of a later version taken off, none twice; the page's of the table alone, none twice.
assert.deepEqual(wireMessage({ ...SAMPLES["host hello"], features: ["save", "teleport", "save", "quote"] }, "host").features, ["save", "quote"]);
assert.equal(wireCheck({ ...SAMPLES["host hello"], features: ["Not A Name"] }, "host").at, "features[0]");
assert.deepEqual(wireMessage({ ...open, want: { actions: ["view", "fly", "view"] } }, "host").want.actions, ["view"]);
assert.equal(wireCheck({ ...SAMPLES["page hello"], features: ["save", "save"] }, "page").ok, false, "the page names a feature once");
assert.equal(wireCheck({ ...SAMPLES["page hello"], features: ["teleport"] }, "page").ok, false, "the page names its own");
assert.equal(wireCheck({ ...SAMPLES["host hello"], versions: [] }, "host").ok, false);
// Strings by characters (code points): 20,000 of a quote's at most, a pair one character.
const quoteOf = (fields) => wireEnvelope("quote", { panel: PANEL, gen: GEN, re: "q1" }, { quote: { ...sourceQuote, ...fields } });
assert.ok(wireCheck(quoteOf({ text: "😀".repeat(20_000) }), "page").ok);
assert.equal(wireCheck(quoteOf({ text: `${"😀".repeat(20_000)}a` }), "page").ok, false);
assert.ok(wireCheck(quoteOf({ text: "a".repeat(20_000) }), "page").ok);
assert.equal(wireCheck(quoteOf({ text: "a".repeat(20_001) }), "page").ok, false);
// A buffer's text: 20,000,000 characters at most.
const content = SAMPLES["host content"];
assert.ok(wireCheck({ ...content, text: "a".repeat(20_000_000) }, "host").ok);
assert.equal(wireCheck({ ...content, text: "a".repeat(20_000_001) }, "host").at, "text");
// Numbers: finite, in bounds.
for (const top of [Infinity, NaN, 1e7, "1"]) assert.equal(wireCheck({ ...open, place: { view: "source", line: 1, top } }, "host").at, "place.top", String(top));
for (const zoom of [0.2, 6, "1"]) assert.equal(wireCheck({ ...SAMPLES["host look"], zoom }, "host").at, "zoom");
assert.equal(wireCheck({ ...SAMPLES["host reveal"], line: 0 }, "host").at, "line");
// A heading of words, a link of the web, of mail or of no scheme.
assert.equal(wireCheck({ ...SAMPLES["host reveal"], line: undefined, heading: "   " }, "host").at, "heading");
assert.ok(wireCheck({ ...SAMPLES["host reveal"], line: undefined, heading: "数字" }, "host").ok);
assert.ok(wireCheck({ ...SAMPLES["host reveal"], line: undefined, offset: 0 }, "host").ok);
for (const href of ["http://a.test", "HTTPS://a.test/x", "mailto:someone@example.com", "../a.md", "b.png", "#heading", "/root/c.md", "?q=1", "a/b:c"]) assert.ok(wireCheck({ ...SAMPLES["page link"], href }, "page").ok, href);
for (const href of ["javascript:alert(1)", "JavaScript:alert(1)", " javascript:alert(1)", "\u00a0javascript:x", "\u3000javascript:x", "\ufeffjavascript:x", "\u2028javascript:x", "java\tscript:alert(1)", "\njavascript:x", "data:text/html,x", "file:///c:/x", "vbscript:x", "//evil.test/x", "\\\\evil\\x", "/\\evil", "c:\\x", "blob:x", ""]) assert.equal(wireCheck({ ...SAMPLES["page link"], href }, "page").at, "href", JSON.stringify(href));

// ---------- the rules between fields ----------
const ruled = (data, from) => {
  const checked = wireCheck(data, from);
  assert.equal(checked.why, "rule", JSON.stringify(checked));
  return checked.at;
};
assert.equal(ruled({ ...SAMPLES["host reveal"], heading: "x" }, "host"), "reveal", "two places");
assert.equal(ruled({ ...SAMPLES["host reveal"], line: undefined }, "host"), "reveal", "none");
assert.equal(ruled({ ...SAMPLES["host reveal"], quote: sourceQuote }, "host"), "reveal");
assert.ok(wireCheck({ ...SAMPLES["host reveal"], line: undefined, quote: sourceQuote }, "host").ok, "a quote to find again");
const ready = SAMPLES["page ready"];
assert.equal(ruled({ ...ready, view: "raw" }, "page"), "view", "a view not of its views");
assert.equal(ruled({ ...ready, mode: "edit" }, "page"), "mode", "a snapshot's panel never says it edits");
const editable = effective({ name: "docs/a.md", size: 10, provider: "file", built: EMBED_PLANNED, runtime: { transport: "frame", features: ["save"] } });
assert.ok(wireCheck({ ...ready, mode: "edit", actions: editable.actions, limits: editable.limits }, "page").ok, "a file's panel edits");
const save = SAMPLES["page save"];
assert.equal(ruled({ ...save, plan: { ...save.plan, edits: [{ start: 5, end: 6, text: "" }, { start: 0, end: 1, text: "" }] } }, "page"), "plan.edits", "out of order");
assert.equal(ruled({ ...save, plan: { ...save.plan, edits: [{ start: 0, end: 4, text: "" }, { start: 3, end: 5, text: "" }] } }, "page"), "plan.edits", "one over another");
assert.equal(ruled({ ...save, plan: { ...save.plan, edits: [{ start: 4, end: 3, text: "" }] } }, "page"), "plan.edits[0].end", "an end before its start");
assert.ok(wireCheck({ ...save, plan: { ...save.plan, edits: [{ start: 0, end: 2, text: "x" }, { start: 2, end: 2, text: "y" }] } }, "page").ok, "one right after another");
assert.equal(wireCheck({ ...save, plan: { ...save.plan, edits: [] } }, "page").at, "plan.edits", "a save of no edit");
assert.equal(wireCheck({ ...save, plan: { ...save.plan, kind: "whole" } }, "page").at, "plan.kind");
assert.equal(ruled({ ...SAMPLES["page saved"], where: "file" }, "page"), "where", "applied of a file");
assert.ok(wireCheck({ ...SAMPLES["page saved"], state: "versioned", where: "workspace" }, "page").ok);
assert.equal(ruled({ ...SAMPLES["host receipt"], version: undefined }, "host"), "version", "applied of no version");
assert.ok(wireCheck({ ...SAMPLES["host receipt"], state: "refused", version: undefined, reason: "base" }, "host").ok, "a refusal of no version");
assert.ok(wireCheck({ ...SAMPLES["host receipt"], state: "conflict", text: "宿主现在的字" }, "host").ok);
const closeReady = SAMPLES["page closeReady"];
const withReceipt = (receipt, state, canClose) => ({ ...closeReady, receipt, state, canClose });
assert.equal(ruled(withReceipt(receiptFor({ waited: true, left: true, stored: false }), "written", false), "page"), "state", "unstored said written");
assert.equal(ruled(withReceipt(receiptFor({ waited: true, left: true, cards: true }), "conflict", true), "page"), "canClose", "closing on a card");
assert.equal(ruled(withReceipt({ ...receiptFor({ waited: true, left: true, stored: false }), stored: true }, "unsaved", false), "page"), "receipt.stored", "unstored and stored");
assert.equal(ruled(withReceipt(receiptFor({}), "written", true), "page"), "state", "nothing said written");
// Every receipt as hostStateOf reads it, the state and may-close it gives: what a page answers, taken.
const REASONS = ["", "unsure", "timeout", "gone", "unkept", "unsaved", "cards", "busy"];
const receipts = [];
for (const outcome of OUTCOMES) for (const reason of REASONS) receipts.push({ ok: true, outcome, version: outcome === "written" ? "v2" : null, stored: outcome !== "unstored", reason, text: null, name: null });
for (const reply of [{ ok: false, reason: "timeout" }, { ok: false, reason: "gone" }, { ok: true, stored: true }, { ok: true }, {}]) receipts.push(receiptOf(reply));
for (const receipt of receipts) {
  for (const where of ["file", "buffer", "workspace"]) {
    for (const draft of [false, true]) {
      const state = hostStateOf(receipt, { where, draft });
      assert.ok(HOST_SAVE_STATES.includes(state));
      const checked = wireCheck(withReceipt(receipt, state, mayClose(state)), "page");
      assert.ok(checked.ok, `${JSON.stringify(receipt)} ${where} ${draft}: ${state} ${JSON.stringify(checked)}`);
      if (receipt.outcome === "unstored") assert.ok(["unsaved", "unconfirmed"].includes(state), `unstored is ${state}`);
    }
  }
}

// ---------- what a host is told of the reader's words ----------
const stateOf = (outcome, reason = "", options = {}) => hostStateOf({ ok: true, outcome, version: null, stored: outcome !== "unstored", reason, text: null, name: null }, options);
assert.equal(stateOf("nothing"), "nothing");
assert.equal(stateOf("written"), "written");
assert.equal(stateOf("written", "", { where: "buffer" }), "applied");
assert.equal(stateOf("written", "", { where: "workspace" }), "versioned");
assert.equal(stateOf("stored", "", { draft: true }), "draft");
assert.equal(stateOf("stored"), "unsaved", "kept in an embedded page's storage alone: not counted on");
assert.equal(stateOf("stored", "unsure"), "unconfirmed");
assert.equal(stateOf("held"), "conflict");
assert.equal(stateOf("held", "", { draft: true }), "conflict");
for (const reason of ["unsure", "timeout", "gone"]) assert.equal(stateOf("unstored", reason), "unconfirmed", reason);
for (const reason of ["", "unkept", "unsaved", "cards", "busy"]) assert.equal(stateOf("unstored", reason), "unsaved", reason);
assert.equal(stateOf("unstored", "", { draft: true }), "unsaved", "a draft saves no unstored words");
assert.equal(hostStateOf(null), "unconfirmed", "no answer: not known");
assert.equal(hostStateOf(undefined), "unconfirmed");
assert.equal(hostStateOf({ ok: false, reason: "timeout" }), "unconfirmed", "a command not answered in time");
assert.equal(hostStateOf({ ok: false, reason: "unkept" }), "unsaved", "an old page's words given back");
assert.equal(hostStateOf({ ok: true, stored: true }, { draft: true }), "draft", "an old page's kept words, its draft written");
// `where` a name of Object's prototype is no place words go: a state of the table still, never a function or undefined.
for (const where of ["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf"]) {
  assert.equal(hostStateOf({ ok: true, outcome: "written", version: "v", stored: true, reason: "", text: null, name: null }, { where }), "written", `where ${where}`);
}
for (const state of HOST_SAVE_STATES) {
  assert.equal(clearsDirty(state), ["nothing", "applied", "written", "versioned"].includes(state), `${state} clean`);
  assert.equal(mayClose(state), ["nothing", "applied", "written", "versioned", "draft"].includes(state), `${state} closes`);
}
assert.equal(stillDirty(4, { editGen: 4, state: "written" }), false);
assert.equal(stillDirty(5, { editGen: 4, state: "written" }), true, "typed after the batch it confirms");
assert.equal(stillDirty(4, { editGen: 9, state: "unconfirmed" }), true);
assert.equal(stillDirty(4, { editGen: 4, state: "draft" }), true, "a draft is not saved");
assert.equal(stillDirty(4, { state: "written" }), true, "a confirmation of no batch");

// ---------- v1 told apart ----------
const v1Init = embedEnvelope("init", PANEL, { snapshot: HASH });
assert.equal(wireVersion(v1Init), 1);
assert.equal(wireCheck(v1Init, "host").why, "version");
assert.ok(embedMessage(v1Init, "host"), "a v1 host's init is v1's");
assert.equal(wireVersion({ ...v1Init, v: 3 }), null);
assert.equal(wireVersion({ ...v1Init, protocol: "gallery/session" }), null);
assert.equal(wireVersion("init"), null);
assert.equal(wireVersion(null), null);

// ---------- opening ----------
const hello = wireMessage(SAMPLES["host hello"], "host");
assert.deepEqual(helloAnswer(hello), { features: ["quote", "save", "actions", "links"] });
assert.deepEqual(helloAnswer(hello, { features: ["save"] }), { features: ["save"] }, "the page's own");
assert.deepEqual(helloAnswer({ ...hello, features: ["links", "quote"] }), { features: ["quote", "links"] }, "in the table's order");
assert.deepEqual(helloAnswer({ versions: [2] }), { features: [] }, "a host of the core alone");
assert.equal(helloAnswer({ versions: [1] }), null, "no version 2");
assert.equal(helloAnswer(null), null);
// A host without save: the panel edits nothing (the runtime layer), and its ready says read.
const agreed = helloAnswer({ versions: [2], features: ["quote"] }).features;
const unsaving = effective({ name: "docs/a.md", size: 10, provider: "file", built: EMBED_PLANNED, runtime: { transport: "frame", features: agreed } });
assert.equal(unsaving.actions.edit.no, "runtime");
assert.equal(ruled({ ...ready, mode: "edit", actions: unsaving.actions, limits: unsaving.limits }, "page"), "mode");
assert.ok(wireCheck({ ...ready, mode: "read", actions: unsaving.actions, limits: unsaving.limits }, "page").ok);

// ---------- a ready of every answer host-capabilities gives ----------
const NAMES = { markdown: "a.md", "gallery-html": "a.html", "web-html": "a.html", csv: "a.csv", jsonl: "a.jsonl", text: "a.txt", json: "a.json", yaml: "a.yaml", code: "a.ts", "gallery-legacy": "doc.html", image: "a.png", pdf: "a.pdf", audio: "a.mp3", video: "a.mp4" };
let readies = 0;
for (const row of [...FORMATS, ...PREVIEWS]) {
  const name = row.match.extensions?.[0] ? `docs/sample${row.match.extensions[0]}` : row.match.names?.[0] ?? NAMES[row.id];
  for (const provider of QUOTE_PROVIDERS) {
    for (const built of [EMBED_BUILT, EMBED_PLANNED]) {
      for (const size of [10, 2_000_001, 20_000_001]) {
        const each = effective({ name, format: row.id, size, width: 640, height: 480, provider, built, lang: readies % 2 ? "en" : "zh" });
        if (!each || !each.views.length) continue;
        const mode = each.actions.edit === true ? "edit" : "read";
        const message = { ...ready, view: each.views[0], views: each.views, mode, actions: each.actions, limits: each.limits, by: each.by, doc: { provider, path: name, format: row.id, version: "v1" } };
        const checked = wireCheck(message, "page");
        assert.ok(checked.ok, `${row.id} ${provider} ${size}: ${JSON.stringify(checked)}`);
        readies++;
      }
    }
  }
}
assert.ok(readies > 40, `readies: ${readies}`);
assert.equal(wireCheck({ ...ready, actions: { ...ready.actions, edit: { no: "nope", words: "x", actions: [] } } }, "page").at, "actions.edit");
assert.equal(wireCheck({ ...ready, actions: { ...ready.actions, edit: { no: "grant", words: "x", actions: ["fly"] } } }, "page").at, "actions.edit");
assert.equal(wireCheck({ ...ready, actions: { ...ready.actions, edit: false } }, "page").at, "actions.edit", "true or a refusal");
const lacking = { ...ready.actions };
delete lacking.export;
assert.equal(wireCheck({ ...ready, actions: lacking }, "page").at, "actions.export", "every action answered");
assert.equal(wireCheck({ ...ready, doc: { ...ready.doc, format: "teleport" } }, "page").at, "doc.format");

// ---------- quotes of every kind host-quote makes ----------
const quoteMessage = (quote) => wireEnvelope("quote", { panel: PANEL, gen: GEN, re: "q1" }, { quote });
const rendered = (() => {
  const unit = { start: md.indexOf("第一段"), end: md.indexOf("第二行") + 3 };
  const shown = "第一段，目标在这里。\n第二行";
  return selectionQuote(md, { units: [unit], words: { text: shown, start: shown.indexOf("目标"), end: shown.indexOf("目标") + 2 } }, { doc: { provider: "snapshot", version: "art", sha256: HASH }, context: "lines" });
})();
assert.ok(rendered.context, "a rendered selection's whole lines, asked for");
const kinds = {
  source: sourceQuote,
  rendered,
  cut: selectionQuote(md, { start: 0, end: md.length }, { most: 3, unit: "utf16" }),
  record: selectionQuote("a,b\n1,2\n", { start: 4, end: 7 }, { view: "raw", record: 1, doc: { provider: "buffer", id: "b1", path: "x.csv", version: 7 } }),
  whole: wholeQuote2(md, { doc: { provider: "file", path: "docs/a.md" } }),
  picture: wholeQuote2(null, { view: "image", image: { path: "img/a.png", width: 640, height: 480 }, doc: { provider: "snapshot", path: "img/a.png" } }),
  pictureOfNoSize: wholeQuote2(null, { view: "image", doc: { provider: "snapshot", path: "img/a.png" } }),
  fromV1: fromV1(v1Quote(sourceQuote)),
  fromV1Rendered: fromV1(v1Quote(rendered)),
  long: selectionQuote("x".repeat(30_000), { start: 0, end: 30_000 }),
};
assert.ok(kinds.cut.cut, "a cut quote");
for (const [name, quote] of Object.entries(kinds)) {
  assert.ok(quote, name);
  const checked = wireCheck(quoteMessage(quote), "page");
  assert.ok(checked.ok, `${name}: ${JSON.stringify(checked)}`);
  assert.deepEqual(checked.message.quote, clone(quote), `${name}: as it is`);
  assert.ok(wireCheck({ ...SAMPLES["host reveal"], line: undefined, quote }, "host").ok, `${name}: revealed`);
}
assert.ok(wireCheck(wireEnvelope("quote", { panel: PANEL, gen: GEN, re: "q1" }, { quote: null, problem: "revoked" }), "page").ok, "nothing, and why");
assert.equal(wireCheck(quoteMessage({ ...sourceQuote, lines: { start: 4, end: 2 } }), "page").why, "rule");
assert.equal(wireCheck(quoteMessage({ ...kinds.picture, text: "x" }), "page").at, "quote", "a picture's quote of words");
assert.equal(wireCheck(quoteMessage({ ...sourceQuote, view: "edit" }), "page").at, "quote");
assert.equal(wireCheck(quoteMessage({ ...sourceQuote, doc: { ...sourceQuote.doc, sha256: "ABC" } }), "page").at, "quote");
const { locate: _, ...unplaced } = sourceQuote;
assert.equal(wireCheck(quoteMessage(unplaced), "page").at, "quote", "words with nothing to find them by");
assert.deepEqual(wireMessage(quoteMessage({ ...sourceQuote, note: "x", excerpt: "y" }), "page").quote, sourceQuote, "a key of no quote taken off");
assert.ok(wireCheck(wireEnvelope("selectionChanged", { panel: PANEL, gen: GEN }, { selection: null }), "page").ok, "nothing selected");
assert.equal(wireMessage({ ...SAMPLES["page selectionChanged"], selection: { ...SAMPLES["page selectionChanged"].selection, text: "目标" } }, "page").selection.text, undefined, "a selection carries no words");

// ---------- requests ----------
function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    schedule: (run, ms) => {
      timers.set(next, { at: now + ms, run });
      return next++;
    },
    cancel: (id) => timers.delete(id),
    advance(ms) {
      now += ms;
      for (const [id, timer] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue;
        timers.delete(id);
        timer.run();
      }
    },
    get size() {
      return timers.size;
    },
  };
}
const settled = async (promise) => Promise.race([promise, new Promise((resolve) => setImmediate(() => resolve("waiting")))]);
const answerOf = (type, re, fields = {}, gen = GEN) => wireMessage(wireEnvelope(type, { panel: PANEL, gen, re }, fields), type === "receipt" || type === "content" ? "host" : "page");
{
  const clock = fakeClock();
  const requests = createRequests({ gen: GEN, schedule: clock.schedule, cancel: clock.cancel });
  // A read answered in time.
  const asked = requests.send("quoteRequest");
  assert.match(asked.id, /^[A-Za-z0-9_-]{1,64}$/);
  assert.equal(asked.gen, GEN);
  assert.equal(requests.stateOf(asked.id), "waiting");
  const quote = answerOf("quote", asked.id, { quote: sourceQuote });
  assert.deepEqual(requests.take(quote), { state: "answered", request: { id: asked.id, type: "quoteRequest", gen: GEN }, message: quote });
  assert.deepEqual(await asked.done, { state: "answered", message: quote });
  assert.equal(requests.take(quote).state, "stray", "answered once");
  assert.equal(clock.size, 0, "its timer gone");
  // A read's time out: dropped, its late answer too.
  const late = requests.send("reveal");
  clock.advance(REQUEST_TIMEOUT - 1);
  assert.equal(await settled(late.done), "waiting");
  clock.advance(1);
  assert.deepEqual(await late.done, { state: "timeout" });
  assert.equal(requests.stateOf(late.id), null);
  assert.equal(requests.take(answerOf("place", late.id, { place: { view: "source", line: 1 } })).state, "stray");
  // Not one of its answers: the request still waits.
  const other = requests.send("quoteRequest");
  assert.equal(requests.take(answerOf("place", other.id, { place: { view: "source", line: 1 } })).state, "stray");
  assert.equal(requests.stateOf(other.id), "waiting");
  // A problem answers a host's request.
  assert.equal(requests.take(answerOf("problem", other.id, problemFields("revoked"))).state, "answered");
  // Cancelled: its answer then a stray.
  const cancelled = requests.send("open");
  assert.equal(requests.cancel(cancelled.id), true);
  assert.deepEqual(await cancelled.done, { state: "cancelled" });
  assert.equal(requests.cancel(cancelled.id), false);
  assert.equal(requests.take(answerOf("problem", cancelled.id, problemFields("busy"))).state, "stray");
  // Another generation's answer: to no page, the request waiting on for its own page's.
  const stale = requests.send("prepareClose");
  const old = answerOf("closeReady", stale.id, { receipt: receiptFor({}), state: "nothing", place: null, canClose: true }, GEN - 1);
  assert.deepEqual(requests.take(old), { state: "orphan", request: { id: stale.id, type: "prepareClose", gen: GEN }, message: old });
  assert.equal(await settled(stale.done), "waiting");
  const own = answerOf("closeReady", stale.id, { receipt: receiptFor({}), state: "nothing", place: null, canClose: true });
  assert.equal(requests.take(own).state, "answered");
  assert.deepEqual(await stale.done, { state: "answered", message: own });
  assert.equal(clock.size, 0);
}
{
  // A save: its time out unconfirmed, not failed; its late receipt taken by its id; a retry of the same id.
  const clock = fakeClock();
  const requests = createRequests({ gen: GEN, schedule: clock.schedule, cancel: clock.cancel });
  const save = requests.send("save");
  clock.advance(SAVE_TIMEOUT - 1);
  assert.equal(await settled(save.done), "waiting", "a save's own time");
  clock.advance(1);
  assert.deepEqual(await save.done, { state: "unconfirmed" });
  assert.equal(requests.stateOf(save.id), "unconfirmed");
  assert.deepEqual(requests.pending(), [{ id: save.id, type: "save", gen: GEN, state: "unconfirmed" }]);
  const receipt = answerOf("receipt", save.id, { state: "applied", version: "v2" });
  assert.deepEqual(requests.take(receipt), { state: "late", request: { id: save.id, type: "save", gen: GEN }, message: receipt });
  assert.equal(requests.stateOf(save.id), null);
  assert.equal(requests.take(receipt).state, "stray", "a receipt twice taken once");
  // A retry goes with the same id; answered then.
  const first = requests.send("save");
  clock.advance(SAVE_TIMEOUT);
  assert.deepEqual(await first.done, { state: "unconfirmed" });
  const again = requests.send("save", { id: first.id });
  assert.equal(again.id, first.id);
  assert.equal(requests.stateOf(first.id), "waiting");
  assert.throws(() => requests.send("save", { id: first.id }), TypeError, "one of that id waits");
  assert.throws(() => requests.send("reveal", { id: first.id }), TypeError, "an id of another type's");
  assert.equal(requests.take(answerOf("receipt", first.id, { state: "applied", version: "v3" })).state, "answered");
  assert.deepEqual((await again.done).state, "answered");
  // Cancelled, a save is still answered late.
  const kept = requests.send("save");
  requests.cancel(kept.id);
  assert.deepEqual(await kept.done, { state: "cancelled" });
  assert.equal(requests.take(answerOf("receipt", kept.id, { state: "applied", version: "v4" })).state, "late");
  // The page's generation moves on: a read waiting gone, a write unconfirmed, the answers of the page before orphans.
  const written = requests.send("save");
  clock.advance(SAVE_TIMEOUT); // the save left unconfirmed
  const read = requests.send("quoteRequest");
  const write = requests.send("prepareClose");
  const writeLate = requests.send("save");
  requests.setGen(GEN + 1);
  assert.equal(requests.gen, GEN + 1);
  assert.deepEqual(await read.done, { state: "gone" }, "a read of the page before");
  assert.deepEqual(await write.done, { state: "unconfirmed" }, "a write of the page before: not known");
  assert.deepEqual(await writeLate.done, { state: "unconfirmed" });
  for (const each of [written, writeLate]) {
    const orphan = requests.take(answerOf("receipt", each.id, { state: "applied", version: "v5" }));
    assert.equal(orphan.state, "orphan", "a receipt of the page before");
    assert.deepEqual(orphan.request, { id: each.id, type: "save", gen: GEN });
  }
  assert.equal(requests.take(answerOf("closeReady", write.id, { receipt: receiptFor({}), state: "nothing", place: null, canClose: true })).state, "orphan", "of its generation, still to no page");
  const fresh = requests.send("quoteRequest");
  assert.equal(fresh.gen, GEN + 1);
  assert.equal(requests.take(answerOf("quote", fresh.id, { quote: null }, GEN + 1)).state, "answered");
  assert.throws(() => requests.setGen(-1), TypeError);
  assert.throws(() => requests.send("place"), TypeError, "place asks nothing");
  assert.throws(() => requests.send("save", { id: "a b" }), TypeError);
  requests.close();
  assert.equal(clock.size, 0);
  assert.throws(() => requests.send("save"), TypeError, "closed");
}
{
  // A prepare-close's time out: unconfirmed (the host does not close), its late answer taken.
  const clock = fakeClock();
  const requests = createRequests({ gen: GEN, schedule: clock.schedule, cancel: clock.cancel, timeouts: { prepareClose: 2_000 } });
  const close = requests.send("prepareClose");
  clock.advance(2_000);
  assert.deepEqual(await close.done, { state: "unconfirmed" });
  assert.equal(requests.take(answerOf("closeReady", close.id, { receipt: receiptFor({}), state: "nothing", place: null, canClose: true })).state, "late");
  // A host's hello goes at generation 0, answered by the page's own.
  const hosting = createRequests({ schedule: clock.schedule, cancel: clock.cancel });
  assert.equal(hosting.gen, 0);
  const asked = hosting.send("hello");
  assert.equal(asked.gen, 0);
  const answered = hosting.take(answerOf("hello", asked.id, { features: ["save"] }, 7));
  assert.equal(answered.state, "answered");
  hosting.setGen(answered.message.gen);
  assert.equal(hosting.gen, 7);
  // Waiting ones gone as all close.
  const waiting = hosting.send("open");
  hosting.close();
  assert.deepEqual(await waiting.done, { state: "gone" });
  // Writes left unconfirmed: the latest kept for their answers, the others let go.
  const keeping = createRequests({ gen: 1, schedule: clock.schedule, cancel: clock.cancel, lateMost: 4 });
  const saves = Array.from({ length: 6 }, () => keeping.send("save"));
  clock.advance(SAVE_TIMEOUT);
  assert.deepEqual(saves.map((each) => keeping.stateOf(each.id)), [null, null, "unconfirmed", "unconfirmed", "unconfirmed", "unconfirmed"]);
  // Ids of one maker never twice; another's maker given.
  const ids = new Set(Array.from({ length: 500 }, () => keeping.send("read").id));
  assert.equal(ids.size, 500);
  let made = 0;
  const own = createRequests({ gen: 1, schedule: clock.schedule, cancel: clock.cancel, makeId: () => `mine-${++made}` });
  assert.equal(own.send("read").id, "mine-1");
  keeping.close();
  own.close();
  assert.equal(clock.size, 0);
}

// ---------- the schema ----------
const schema = toJsonSchema();
assert.deepEqual(toJsonSchema(), schema, "the same each time");
assert.deepEqual(JSON.parse(JSON.stringify(schema)), schema, "plain JSON");
assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
for (const side of ["host", "page"]) {
  assert.deepEqual(schema.$defs[side].anyOf.map((each) => each.$ref), WIRE_MESSAGES.filter((row) => row.from === side).map((row) => `#/$defs/${row.from}.${row.type}`), `${side}: its messages, each once`);
}
const messageDefs = Object.keys(schema.$defs).filter((name) => /^(?:host|page)\./.test(name));
assert.deepEqual(messageDefs.sort(), WIRE_MESSAGES.map((row) => `${row.from}.${row.type}`).sort(), "a def a row");
for (const row of WIRE_MESSAGES) {
  const def = schema.$defs[`${row.from}.${row.type}`];
  const envelope = ["protocol", "v", "type", "panel", "gen", ...(row.request ? ["id"] : []), ...(row.answer ? ["re"] : [])];
  assert.deepEqual(Object.keys(def.properties), [...envelope, ...Object.keys(row.body.fields)], `${key(row)}: its fields`);
  assert.deepEqual(def.required, ["protocol", "v", "type", "panel", ...(row.gen === "any" ? [] : ["gen"]), ...(row.request ? ["id"] : []), ...(row.answer === "always" ? ["re"] : []), ...row.body.required], `${key(row)}: its required fields`);
  assert.equal(def.properties.type.const, row.type);
  // What a message is beyond its fields (its side, feature, answers, time), in the one keyword of Gallery's (SCHEMA_KEYWORD).
  assert.deepEqual(def[SCHEMA_KEYWORD], {
    from: row.from,
    ...(row.feature ? { feature: row.feature } : {}),
    ...(row.request ? { answers: [...row.request.answers], timeout: row.request.timeout, late: row.request.late } : {}),
    ...(row.answer ? { answer: row.answer } : {}),
  }, `${key(row)}: what it is, in ${SCHEMA_KEYWORD}`);
  assert.equal(def.description, row.body.says ?? undefined, `${key(row)}: its rule in words`);
}
// The schema uses JSON Schema 2020-12's own keywords and one of Gallery's alone (an annotation, which a validator in its strict
// mode is told of: Ajv's addKeyword), so that it compiles as it is in such a validator: no `x-…` of several names, nothing else.
assert.equal(SCHEMA_KEYWORD, "x-gallery");
const KEYWORDS_2020 = new Set([
  "$schema", "$id", "$ref", "$anchor", "$dynamicRef", "$dynamicAnchor", "$vocabulary", "$comment", "$defs",
  "prefixItems", "items", "contains", "additionalProperties", "properties", "patternProperties", "dependentSchemas", "propertyNames", "if", "then", "else", "allOf", "anyOf", "oneOf", "not",
  "unevaluatedItems", "unevaluatedProperties",
  "type", "const", "enum", "multipleOf", "maximum", "exclusiveMaximum", "minimum", "exclusiveMinimum", "maxLength", "minLength", "pattern", "maxItems", "minItems", "uniqueItems", "maxContains", "minContains", "maxProperties", "minProperties", "required", "dependentRequired",
  "title", "description", "default", "deprecated", "readOnly", "writeOnly", "examples", "format", "contentEncoding", "contentMediaType", "contentSchema",
]);
const usedKeywords = new Set();
const walkSchema = (node, at) => {
  assert.ok(node && typeof node === "object" && !Array.isArray(node), `${at}: a schema`);
  for (const [name, value] of Object.entries(node)) {
    usedKeywords.add(name);
    assert.ok(KEYWORDS_2020.has(name) || name === SCHEMA_KEYWORD, `${at}: ${name} is no keyword of JSON Schema 2020-12`);
    if (["properties", "$defs", "patternProperties", "dependentSchemas"].includes(name)) for (const [inner, schemaOfIt] of Object.entries(value)) walkSchema(schemaOfIt, `${at}.${name}.${inner}`);
    else if (["anyOf", "allOf", "oneOf", "prefixItems"].includes(name)) value.forEach((each, index) => walkSchema(each, `${at}.${name}[${index}]`));
    else if (["items", "not", "if", "then", "else", "contains", "additionalProperties", "propertyNames", "unevaluatedItems", "unevaluatedProperties", "contentSchema"].includes(name) && typeof value === "object") walkSchema(value, `${at}.${name}`);
  }
};
walkSchema(schema, "#");
assert.ok(usedKeywords.has(SCHEMA_KEYWORD) && ![...usedKeywords].some((name) => name.startsWith("x-") && name !== SCHEMA_KEYWORD), "one keyword of Gallery's");
// Every pattern of the schema one a validator of Unicode reads.
const patterns = [];
JSON.stringify(schema, (name, value) => {
  if (name === "pattern") patterns.push(value);
  return value;
});
assert.ok(patterns.length > 10);
for (const pattern of patterns) assert.doesNotThrow(() => new RegExp(pattern, "u"), pattern);

// A checker of the schema (the keywords it uses), to hold it to wireCheck.
const regexps = new Map();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
function schemaTakes(node, value) {
  if (node.$ref) return schemaTakes(schema.$defs[node.$ref.slice("#/$defs/".length)], value);
  if (node.anyOf && !node.anyOf.some((each) => schemaTakes(each, value))) return false;
  if ("const" in node && !same(node.const, value)) return false;
  if (node.enum && !node.enum.some((each) => same(each, value))) return false;
  if (node.type) {
    const ok = { string: typeof value === "string", integer: Number.isInteger(value), number: typeof value === "number" && Number.isFinite(value), boolean: typeof value === "boolean", null: value === null, object: isObject(value), array: Array.isArray(value) }[node.type];
    if (!ok) return false;
  }
  if (typeof value === "string") {
    const length = [...value].length;
    if (node.minLength !== undefined && length < node.minLength) return false;
    if (node.maxLength !== undefined && length > node.maxLength) return false;
    if (node.pattern) {
      if (!regexps.has(node.pattern)) regexps.set(node.pattern, new RegExp(node.pattern, "u"));
      if (!regexps.get(node.pattern).test(value)) return false;
    }
  }
  if (typeof value === "number") {
    if (node.minimum !== undefined && value < node.minimum) return false;
    if (node.maximum !== undefined && value > node.maximum) return false;
  }
  if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) return false;
    if (node.maxItems !== undefined && value.length > node.maxItems) return false;
    if (node.uniqueItems && new Set(value.map((each) => JSON.stringify(each))).size !== value.length) return false;
    if (node.items && !value.every((each) => schemaTakes(node.items, each))) return false;
  }
  if (isObject(value)) {
    if (node.required && !node.required.every((name) => Object.hasOwn(value, name))) return false;
    if (node.properties) for (const [name, sub] of Object.entries(node.properties)) if (Object.hasOwn(value, name) && !schemaTakes(sub, value[name])) return false;
  }
  return true;
}
for (const [name, sample] of Object.entries(SAMPLES)) {
  assert.ok(schemaTakes(schema.$defs[name.split(" ")[0]], clone(sample)), `${name}: the schema takes it`);
  assert.ok(schemaTakes(schema, clone(sample)), `${name}: the whole schema takes it`);
}
// Thousands of messages, each a sample with one thing changed: the schema and wireCheck agree (where wireCheck refuses by a rule
// between fields, the schema says it in words alone).
let seed = 20261215;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const POOL = [null, 0, -1, 1, 3, 1.5, 2 ** 53, 1e7, "", "x", "Bad Name", "a".repeat(70), "日本", "😀", "\u0000", " javascript:x", PANEL, HASH, "rendered", "image", "source", "edit", "read", "units", "written", "applied", "save", "quote", "view", true, false, [], [1], ["save"], ["view", "view"], [{}], {}, { start: 2, end: 1 }, { start: 1, end: 2 }, { view: "source", line: 1 }];
const pathsOf = (value, at = []) => {
  if (!value || typeof value !== "object") return [];
  return Object.keys(value).flatMap((name) => [[...at, name], ...pathsOf(value[name], [...at, name])]);
};
const tally = { taken: 0, refused: 0, rule: 0 };
for (let round = 0; round < 6000; round++) {
  const [name, sample] = pick(Object.entries(SAMPLES));
  const from = name.split(" ")[0];
  const data = clone(sample);
  const paths = pathsOf(data);
  const path = pick(paths);
  const holder = path.slice(0, -1).reduce((value, part) => value[part], data);
  const last = path[path.length - 1];
  const move = random();
  if (move < 0.25) {
    if (Array.isArray(holder)) holder.splice(Number(last), 1);
    else delete holder[last];
  } else if (move < 0.9) holder[last] = clone(pick(POOL));
  else if (isObject(holder)) holder[`more${round}`] = pick(POOL);
  else holder.push(clone(pick(POOL)));
  const checked = wireCheck(data, from);
  const takes = schemaTakes(schema.$defs[from], data);
  if (checked.ok) {
    assert.ok(takes, `${name} with ${path.join(".")}: wireCheck takes it, the schema should (${JSON.stringify(data).slice(0, 300)})`);
    tally.taken++;
  } else if (checked.why === "rule") tally.rule++;
  else {
    assert.ok(!takes, `${name} with ${path.join(".")}: wireCheck refuses it (${checked.why} ${checked.at}), the schema should (${JSON.stringify(data).slice(0, 300)})`);
    tally.refused++;
  }
}
assert.ok(tally.taken > 300 && tally.refused > 1000 && tally.rule > 5, JSON.stringify(tally));

// ---------- random data never throws ----------
const anyValue = (depth) => {
  const roll = random();
  if (depth > 3 || roll < 0.35) return pick(POOL);
  if (roll < 0.6) return Array.from({ length: Math.floor(random() * 4) }, () => anyValue(depth + 1));
  const value = {};
  for (let count = Math.floor(random() * 6); count > 0; count--) value[pick(["protocol", "v", "type", "panel", "gen", "id", "re", "quote", "place", "view", "lines", "start", "end", "receipt", "plan", "edits", "actions", "doc", "x"])] = anyValue(depth + 1);
  return value;
};
const TYPE_NAMES = WIRE_MESSAGES.map((row) => row.type);
for (let round = 0; round < 3000; round++) {
  const data = random() < 0.7 ? { protocol: EMBED_PROTOCOL, v: 2, type: pick(TYPE_NAMES), panel: PANEL, gen: GEN, id: "x", re: "y", ...anyValue(0) } : anyValue(0);
  for (const from of ["host", "page"]) {
    const checked = wireCheck(data, from);
    assert.equal(typeof checked.ok, "boolean");
    if (checked.ok) assert.ok(schemaTakes(schema.$defs[from], checked.message), "what it takes the schema takes");
  }
}

console.log(`Checked the embed's second protocol: ${WIRE_MESSAGES.length} messages of the table, each sample taken as it is and through JSON, each required field missing and each field of the wrong type refusing the whole, fields of none taken off (nested, __proto__), nothing inherited read, a type of none left aside, the other side's, a feature not agreed, another panel or generation refused; the rules between fields; v1 told apart and its reasons mapped; hello's features agreed; a ready of ${readies} answers of host-capabilities, quotes of every kind host-quote makes; what a host is told of the reader's words (unstored never saved, four states clean, every receipt's close-ready taken); a read dropped at its time, a save unconfirmed and its late receipt taken by its id, a retry, a generation gone an orphan; the JSON Schema one def a row, agreeing with the checker over 6000 changed messages (${tally.taken} taken, ${tally.refused} refused, ${tally.rule} by a rule); 6000 random ones never throwing.`);
