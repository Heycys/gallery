import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ChangeSet, Text } from "@codemirror/state";
import { createRequests, stillDirty, wireCheck, wireEnvelope } from "../../src/shared/embed-wire.mjs";
import { textLayout, withUnits } from "../../src/shared/text-units.mjs";
import { askOf } from "../../src/editor/page/embed-page/v2.mjs";
import { createHostTransport, editCounter, sha256Hex } from "../../src/editor/page/embed-text.mjs";
import { createTextSaver, followChanges } from "../../src/editor/page/text-view/saving.mjs";

// The embed's text page's saves (src/editor/page/embed-text.mjs; docs/folders.md "Editing in the embed"; the multi-host plan's 3.7,
// H13), in Node: the host transport (createHostTransport) under the folders' text saver (createTextSaver), the page's requests of
// the host the second protocol's (createRequests: a save answered by its receipt, its re), a host in memory that applies a save's
// units to its buffer when their base is the hash of its words now:
//   - a batch applied, said saved with the edits it holds (editCounter): typed while it was out, the panel dirty still (stillDirty);
//   - a receipt that comes after its save's time (late): kept for that batch, which goes again with the same id, never applied
//     twice; one that comes after the batch went again answers it, the second dropped; one of another batch never taken for this
//     one (out of order, a duplicate); a host that keeps no record of its saves answering the batch sent again with a conflict
//     whose words are the batch's: that batch applied, the reader's words not put in twice;
//   - another program's change of the lines the reader changed: the saver's conflict (paused "changed"), the reader's words in the
//     editor and the host's read, both; of other lines, put under the reader's (no card); a refusal paused with its reason;
//   - the page's requests checked as the host checks them (v2's askOf): a replace of every match in a long text (more changes than
//     a save carries) goes as one unit, saved; one the checker drops anyway is the saver's card (unfit), never sent again and again,
//     nothing said to the host of it.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Waits up to `ms` for `check()`; true once it holds.
async function until(check, ms = 2000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await sleep(3);
  return Boolean(check());
}
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");

assert.equal(await sha256Hex("中文 a\n"), sha("中文 a\n"), "the page's hash the host's (SHA-256 of UTF-8)");
{
  const count = editCounter();
  count.typed();
  count.typed();
  count.saw({ saving: true });
  count.typed();
  count.saw({ saving: true });
  assert.deepEqual([count.edits, count.batch], [3, 2], "a batch holds the edits made when it went out");
  count.saw({ saving: false });
  count.saw({ saving: true });
  assert.deepEqual([count.edits, count.batch], [3, 3]);
}

/**
 * A host in memory: its buffer `text`, `version` (a count), the saves it applied by id (`dedupe` false: none kept, a save sent
 * again met as any), `hold` (a save's receipt held until it is let go: hold() → its release), `answers` (every receipt it said).
 */
function memoryHost(text, { dedupe = true } = {}) {
  const host = { text, version: 1, applied: 0, saves: [], kept: new Map(), held: [], holding: 0, dedupe, answers: [], refuse: null };
  host.receive = (message, say) => {
    if (message.type === "read") return say({ type: "content", re: message.id, text: host.text, version: `v${host.version}`, sha256: sha(host.text) });
    if (message.type !== "save") return;
    host.saves.push(message);
    const answer = () => {
      if (host.dedupe && host.kept.has(message.id)) return host.kept.get(message.id);
      if (host.refuse) return { state: "refused", reason: host.refuse };
      if (message.plan.base !== sha(host.text)) return { state: "conflict", version: `v${host.version}`, sha256: sha(host.text) };
      host.text = withUnits(host.text, message.plan.edits);
      host.version += 1;
      host.applied += 1;
      const receipt = { state: "applied", version: `v${host.version}`, sha256: sha(host.text) };
      if (host.dedupe) host.kept.set(message.id, receipt);
      return receipt;
    };
    const receipt = { type: "receipt", re: message.id, ...answer() };
    host.answers.push(receipt);
    if (host.holding > 0) {
      host.holding--;
      host.held.push(() => say(receipt));
    } else say(receipt);
  };
  return host;
}

/**
 * The page over host `host`: its requests (`timeouts`), the transport, the saver, an editor of the host's words. { doc, type,
 * saver, posted (saved said), counts, requests, deliver(receipt) (a receipt reaching the page as v2 takes it: answered, late,
 * stray), taken (what each was) }.
 */
const PANEL = "p-abcdefghijklmnop";
async function pageOf(host, { timeouts = {}, retry = [15, 30], checked = false, check = null, problems = [] } = {}) {
  const gen = checked ? 1 : 0;
  const requests = createRequests({ timeouts, gen });
  const page = { doc: Text.of(textLayout(host.text).shown.split("\n")), saved: [], taken: [], paused: null };
  const count = editCounter();
  let transport = null;
  page.deliver = (message) => {
    const taken = requests.take({ ...message, gen });
    page.taken.push(taken.state);
    if (taken.state === "late") transport.late(message);
  };
  // (checked: the page's own, v2's askOf: its messages checked as the host checks them; a problem said to the host kept in `problems`.)
  const ask = checked
    ? askOf({
      requests,
      check: check ?? ((type, fields, id) => wireCheck(wireEnvelope(type, { panel: PANEL, gen, id }, fields), "page", { panel: PANEL, gen, features: ["save"] })),
      send: (message) => {
        if (message.type === "problem") problems.push(message.code);
        else host.receive(message, page.deliver);
        return true;
      },
    })
    : (type, fields, { id } = {}) => {
      const request = requests.send(type, { id });
      host.receive({ type, id: request.id, ...fields }, page.deliver);
      return request.done;
    };
  transport = createHostTransport({ ask, batchGen: () => count.batch });
  const first = await transport.know(host.text);
  const saver = createTextSaver({
    original: host.text, hash: first.slice(0, 16), version: { source: `h:${first.slice(0, 16)}`, host: `v${host.version}` }, ChangeSet,
    send: (body) => transport.send(body), read: () => transport.read(), docText: () => page.doc.toString(),
    onAdopt(shown) {
      const changes = followChanges(page.doc.toString(), shown);
      if (changes.length) page.doc = ChangeSet.of(changes, page.doc.length).apply(page.doc);
    },
    onAppend(changes) {
      page.doc = ChangeSet.of(changes, page.doc.length).apply(page.doc);
    },
    onWritten(answer) {
      if (answer.applied) page.saved.push({ editGen: answer.applied.editGen, version: answer.applied.version, edits: count.edits });
    },
    onPause: (paused) => { page.paused = paused; },
    onChange: () => count.saw(saver.state),
    delay: 2, longest: 10, retry,
  });
  Object.assign(page, { saver, count, requests, transport });
  page.change = (specs) => {
    const changes = ChangeSet.of(specs, page.doc.length);
    page.doc = changes.apply(page.doc);
    count.typed();
    saver.local(changes);
  };
  page.type = (from, to, text) => page.change([{ from, to, insert: text }]);
  return page;
}

{
  // A batch applied: the host's words the editor's, said saved with its edits; typed while it was out, dirty still.
  const host = memoryHost("一\n二\n三\n");
  host.holding = 1;
  const page = await pageOf(host);
  page.type(1, 1, "A");
  page.type(2, 2, "B");
  void page.saver.flush();
  assert.equal(await until(() => host.held.length === 1), true, "the batch out, its receipt held");
  page.type(page.doc.length, page.doc.length, "C");
  assert.equal(page.saver.state.saving, true);
  host.held.shift()();
  assert.equal(await page.saver.settled(2000), true);
  assert.equal(host.text, "一AB\n二\n三\nC");
  assert.equal(page.doc.toString(), host.text);
  assert.deepEqual(page.saved.map((each) => each.editGen), [2, 3], "each batch said with the edits it holds");
  assert.equal(stillDirty(3, { editGen: page.saved[0].editGen, state: "applied" }), true, "a confirmation of edits before the last: still dirty");
  assert.equal(stillDirty(3, { editGen: page.saved[1].editGen, state: "applied" }), false);
  assert.equal(host.applied, 2);
}

{
  // A receipt after its save's time, before the batch goes again: kept for it, the batch confirmed by it, the host's words applied once.
  const host = memoryHost("alpha\nbeta\n");
  host.holding = 1;
  const page = await pageOf(host, { timeouts: { save: 20 }, retry: [400, 400] });
  page.type(5, 5, "!");
  void page.saver.flush();
  assert.equal(await until(() => page.saver.state.retrying), true, "unconfirmed: the saver waits to send it again");
  assert.equal(page.saver.state.saving, true);
  host.held.shift()(); // the late receipt
  assert.deepEqual(page.taken, ["late"]);
  assert.equal(await page.saver.settled(2000), true);
  assert.equal(host.saves.length, 1, "kept for the batch: not sent again");
  assert.deepEqual([host.applied, host.text, page.doc.toString()], [1, "alpha!\nbeta\n", "alpha!\nbeta\n"]);
}

{
  // A receipt after the batch went again (the same id): it answers the batch; the host's second answer of it dropped (stray).
  const host = memoryHost("alpha\nbeta\n");
  host.holding = 2;
  const page = await pageOf(host, { timeouts: { save: 20 }, retry: [10, 10] });
  page.type(0, 0, ">");
  void page.saver.flush();
  assert.equal(await until(() => host.saves.length === 2), true, "unconfirmed, sent again, its answer held too");
  assert.equal(host.saves[0].id, host.saves[1].id, "sent again with the same id");
  host.held.shift()(); // the first save's receipt: the batch sent again is answered by it
  assert.equal(await page.saver.settled(2000), true);
  host.held.shift()(); // the second: no batch waits for it
  assert.deepEqual(page.taken, ["answered", "stray"]);
  assert.deepEqual([host.applied, host.text, page.doc.toString()], [1, ">alpha\nbeta\n", ">alpha\nbeta\n"]);
}

{
  // A host that keeps no record of its saves: the batch sent again meets its own words as a conflict, whose hash is the batch's
  // words: that batch applied, never put in twice, never a card.
  const host = memoryHost("x\ny\n", { dedupe: false });
  host.holding = 1;
  const page = await pageOf(host, { timeouts: { save: 20 }, retry: [10, 10] });
  page.type(1, 1, "1");
  void page.saver.flush();
  assert.equal(await until(() => host.saves.length === 2), true);
  assert.equal(await page.saver.settled(2000), true);
  host.held.shift()(); // the first receipt, late: no batch waits for it now
  assert.equal(page.paused, null);
  assert.deepEqual([host.applied, host.text, page.doc.toString()], [1, "x1\ny\n", "x1\ny\n"]);
  assert.equal(host.answers[0].state, "applied");
  assert.equal(host.answers[1].state, "conflict");
}

{
  // A receipt of another batch (out of order, a duplicate): never taken for the batch out.
  const host = memoryHost("a\nb\n");
  const page = await pageOf(host);
  page.type(1, 1, "1");
  assert.equal(await page.saver.settled(2000), true);
  const first = host.answers[0];
  host.holding = 1;
  page.type(4, 4, "2");
  void page.saver.flush();
  await sleep(5);
  page.deliver(first); // the first batch's receipt again
  page.deliver({ type: "receipt", re: "zzzz", state: "applied", version: "v9", sha256: sha("a1\nb2\n") }); // of no request
  assert.equal(page.saver.state.saving, true, "the batch out not confirmed by another's receipt");
  host.held.shift()();
  assert.equal(await page.saver.settled(2000), true);
  assert.deepEqual(page.taken, ["answered", "stray", "stray", "answered"]);
  assert.deepEqual([host.text, page.doc.toString(), host.applied], ["a1\nb2\n", "a1\nb2\n", 2]);
}

{
  // Another program's change of the line the reader changed: the conflict, the reader's words in the editor, the host's read; its
  // change of another line, put under the reader's (no card).
  const host = memoryHost("one\ntwo\nthree\n");
  const page = await pageOf(host);
  host.text = "one\ntwo!\nthree\n";
  host.version += 1;
  page.type(3, 3, "1"); // "one1"
  assert.equal(await page.saver.settled(2000), true);
  assert.equal(page.paused, null, "another line: no card");
  assert.deepEqual([host.text, page.doc.toString()], ["one1\ntwo!\nthree\n", "one1\ntwo!\nthree\n"]);

  host.text = "ONE\ntwo!\nthree\n";
  host.version += 1;
  page.type(4, 4, "x"); // "one1x"
  await page.saver.settled(500);
  assert.equal(page.paused?.reason, "changed", "both changed the first line: the conflict");
  assert.equal(page.doc.toString(), "one1x\ntwo!\nthree\n", "the reader's words kept in the editor");
  assert.equal(page.transport.lastRead?.sha256, sha("ONE\ntwo!\nthree\n"), "the host's words read: the card's other side");
  assert.equal(host.text, "ONE\ntwo!\nthree\n", "nothing of the reader's written over theirs");
  await page.saver.choose(() => page.saver.keepMine());
  assert.equal(await page.saver.settled(2000), true);
  assert.equal(host.text, "one1x\ntwo!\nthree\n", "保留我的: the reader's line");
}

{
  // A refusal: paused with its reason, nothing written; 再试一次 once the host takes it.
  const host = memoryHost("k\n");
  host.refuse = "read-only";
  const page = await pageOf(host);
  page.type(1, 1, "!");
  await page.saver.settled(300);
  assert.equal(page.paused?.reason, "refused");
  assert.equal(page.paused?.message, "read-only");
  assert.equal(host.text, "k\n");
  host.refuse = null;
  await page.saver.choose(() => page.saver.retry());
  assert.equal(await page.saver.settled(2000), true);
  assert.equal(host.text, "k!\n");
}

{
  // A transport stopped (the grant withdrawn): nothing more asked.
  let asked = 0;
  const transport = createHostTransport({ ask: async () => { asked++; return { state: "gone" }; } });
  const key = (await transport.know("t")).slice(0, 16);
  transport.stop();
  assert.deepEqual(await transport.send({ version: { host: "v1" }, request: "r1", base: key, units: [] }), { ok: false, reason: "revoked" });
  assert.equal(asked, 0);
  // A base the page never held: read again (the conflict's way), never a save made of other words.
  const other = createHostTransport({ ask: async () => { asked++; return { state: "gone" }; } });
  assert.equal((await other.send({ version: { host: "v1" }, request: "r2", base: "0000000000000000", units: [] })).reason, "changed");
  assert.equal(asked, 0);
}

{
  // A replace of every match in a long text (the surface's 全部替换: a change each, more than a save carries): one unit from the
  // first change to the last, saved, the host's words the reader's; what is typed after it saved too; nothing said to the host
  // of a message dropped.
  const N = 12_000;
  const words = Array.from({ length: N }, (_, at) => `- item ${at} foo`).join("\n") + "\n";
  const host = memoryHost(words);
  const problems = [];
  const page = await pageOf(host, { checked: true, problems });
  const shown = page.doc.toString();
  const specs = [];
  for (let at = shown.indexOf("foo"); at >= 0; at = shown.indexOf("foo", at + 3)) specs.push({ from: at, to: at + 3, insert: "bar" });
  assert.equal(specs.length, N);
  page.change(specs);
  assert.equal(await page.saver.settled(4000), true, "the replace saved");
  assert.equal(host.text, words.replaceAll("foo", "bar"), "every match in the host's words");
  assert.deepEqual([host.saves.length, host.saves[0].plan.edits.length, page.paused, problems], [1, 1, null, []], "one save of one unit, no card, nothing dropped");
  page.type(0, 0, "X");
  assert.equal(await page.saver.settled(2000), true);
  assert.equal(host.text, `X${words.replaceAll("foo", "bar")}`, "typed after it: saved too");
}

{
  // A batch the checker drops anyway: the saver's card (unfit), never a loop of tries, nothing said to the host; 再试一次 tries once more.
  const host = memoryHost("a\nb\n");
  const problems = [];
  let refuse = true;
  let checks = 0;
  const check = (type, fields, id) => {
    checks++;
    return type === "save" && refuse ? { ok: false, why: "field", at: "plan.edits" } : wireCheck(wireEnvelope(type, { panel: PANEL, gen: 1, id }, fields), "page", { panel: PANEL, gen: 1, features: ["save"] });
  };
  const page = await pageOf(host, { checked: true, check, problems, retry: [5, 5] });
  page.type(1, 1, "!");
  assert.equal(await until(() => page.paused !== null, 1000), true, "the card");
  await sleep(150);
  assert.deepEqual([page.paused?.reason, page.saver.state.retrying, checks, host.saves.length, problems], ["unfit", false, 1, 0, []], "unfit: one try, nothing sent, nothing said");
  refuse = false;
  await page.saver.choose(() => page.saver.retry());
  assert.equal(await page.saver.settled(2000), true);
  assert.equal(host.text, "a!\nb\n");
}

console.log("embed-text: ok");
