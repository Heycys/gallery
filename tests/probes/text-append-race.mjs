// The random round of tests/unit/text-surface.mjs ("At random: another program appends lines (letters) while the reader types
// digits anywhere…"), run alone, many times, to see why the editor can end without the last append (a round 46 seen once under
// load, 2026-12-15). Not a test of the suite: run it by hand (docs/testing.md names it).
//
//   node --max-old-space-size=2048 tests/probes/text-append-race.mjs [--seeds 31,32] [--rounds 60] [--repeat 10] [--only 46]
//     [--server racy|atomic] [--tear 8] [--jitter 3] [--lag 6] [--late 1500] [--trace] [--case]
//
// --server racy: the test's server in memory as it was (a read's text and version taken at the call, its hash an await later; an
// edit checked on one text and written into the text there is when its check's hashes come back); atomic: each read and each edit
// of one text, as the route's (src/server/folder-text.mjs state(): the text, its version and its hash of one read of the bytes; the
// core checking the file again right before it renames). --tear N: each read 0..N ms longer (the racy one's between its version
// and its hash, the atomic one's after its one text); --jitter N: every SHA-256 (crypto.subtle.digest: the page's, the server's
// and the round's alike) answered 0..N ms later, as on a loaded machine whose thread pool is busy; --lag N: every timer 0..N ms
// later. A round whose editor is not the file after settled() and 10 ms (the test's old wait) is waited on `--late` ms more: caught
// up ("late") or not ("stuck"; the reader then types once more at the end, the summary's stuckThenTyped says what the file and the
// editor are). --case: round 46's times fixed (a read out as the last line is appended, the line's report after its answer, the
// reader's word typed then), and the reader typing twice more after it.

import { ChangeSet, Text } from "@codemirror/state";
import { textDigest, textLayout, unitsProblem, withUnits } from "../../src/shared/text-units.mjs";
import { changeBetween, createTextSaver } from "../../src/editor/page/text-view/saving.mjs";
import { rngOf } from "../fixtures/formats/generate.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1] : fallback;
};
const SEEDS = option("seeds", "31").split(",").map(Number);
const ROUNDS = Number(option("rounds", 60));
const REPEAT = Number(option("repeat", 10));
const JITTER = Number(option("jitter", 0));
const SERVER = option("server", "racy");
const LATE = Number(option("late", 1500));
// --tear N: a read 0..N ms longer: the racy server's between its version and its hash (its text torn from its hash by an append
// meanwhile), the atomic one's after its one text (the same wait, nothing torn).
const TEAR = Number(option("tear", 0));
const TRACE = args.includes("--trace");
const ONLY = option("only", null) === null ? null : Number(option("only", null));

const LAG = Number(option("lag", 0));
if (LAG > 0) {
  // Every timer (the saver's waits, the round's sleeps) late by 0..LAG ms, as on a loaded machine's main thread.
  const setTimer = globalThis.setTimeout;
  const shake = Math.random;
  globalThis.setTimeout = (run, ms = 0, ...rest) => setTimer(run, ms + Math.floor(shake() * (LAG + 1)), ...rest);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
if (JITTER > 0) {
  const subtle = globalThis.crypto.subtle;
  const digest = subtle.digest.bind(subtle);
  const shake = Math.random;
  subtle.digest = async (...rest) => {
    const answer = await digest(...rest);
    await sleep(Math.floor(shake() * (JITTER + 1)));
    return answer;
  };
}

const counts = { torn: 0, crossed: 0 };
function memoryServer(original) {
  const server = { text: original, receipts: new Map(), held: null, sends: 0, lost: 0, writes: 0, gate: null };
  server.version = async () => ({ source: `h:${await textDigest(server.text)}`, interpretation: "i", location: "l", grant: "g" });
  const versionOf = async (text) => ({ source: `h:${await textDigest(text)}`, interpretation: "i", location: "l", grant: "g" });
  if (SERVER === "racy") {
    server.send = async ({ version, request, base, units }) => {
      server.sends++;
      const checked = server.text;
      const kept = server.receipts.get(request);
      if (kept) return { ...kept, again: true };
      let answer;
      let gated;
      if (version.source !== (await server.version()).source || base !== (await textDigest(server.text))) answer = { ok: true, wrote: false, version: await server.version(), conflicts: [{ status: "conflict", reason: "changed" }] };
      else if (unitsProblem(server.text, units)) answer = { ok: true, wrote: false, version: await server.version(), conflicts: [{ status: "conflict", reason: "units" }] };
      else if ((gated = server.gate?.({ units }) ?? null)) return gated;
      else {
        if (server.text !== checked) counts.crossed++;
        server.text = withUnits(server.text, units);
        server.writes++;
        answer = { ok: true, wrote: true, version: await server.version(), conflicts: [] };
      }
      server.receipts.set(request, answer);
      return answer;
    };
    server.read = async () => {
      const text = server.text;
      const answer = { ok: true, text: server.text, version: await server.version(), sse: await (async () => { if (TEAR > 0) await sleep(Math.floor(Math.random() * (TEAR + 1))); return textDigest(server.text); })(), editable: true, why: null, problem: null };
      if (answer.sse !== (await textDigest(text)) || answer.version.source !== `h:${answer.sse}`) counts.torn++;
      return answer;
    };
  } else {
    // One text a read, one text an edit (checked and written under the file's lock, as the route's core does).
    server.send = async ({ version, request, base, units }) => {
      server.sends++;
      const kept = server.receipts.get(request);
      if (kept) return { ...kept, again: true };
      for (;;) {
        const text = server.text;
        const now = await versionOf(text);
        if (server.text !== text) continue; // written meanwhile: checked again (the lock: no write between)
        let answer;
        let gated;
        if (version.source !== now.source || base !== now.source.slice(2)) answer = { ok: true, wrote: false, version: now, conflicts: [{ status: "conflict", reason: "changed" }] };
        else if (unitsProblem(text, units)) answer = { ok: true, wrote: false, version: now, conflicts: [{ status: "conflict", reason: "units" }] };
        else if ((gated = server.gate?.({ units }) ?? null)) return gated;
        else {
          const after = withUnits(text, units);
          server.text = after;
          server.writes++;
          answer = { ok: true, wrote: true, version: await versionOf(after), conflicts: [] };
        }
        server.receipts.set(request, answer);
        return answer;
      }
    };
    server.read = async () => {
      const text = server.text;
      const version = await versionOf(text);
      if (TEAR > 0) await sleep(Math.floor(Math.random() * (TEAR + 1)));
      return { ok: true, text, version, sse: version.source.slice(2), editable: true, why: null, problem: null };
    };
  }
  return server;
}

async function editorOf(server, trace) {
  const state = { doc: Text.of(textLayout(server.text).shown.split("\n")), adopted: 0, appended: 0, paused: null, pauses: 0 };
  const saver = createTextSaver({
    original: server.text, hash: await textDigest(server.text), version: await server.version(), ChangeSet,
    send: async (body) => {
      const answer = await server.send(body);
      trace.push(`send ${body.request.slice(-4)} -> ${answer.ok ? (answer.wrote ? "wrote" : answer.conflicts?.[0]?.reason) : answer.reason}`);
      return answer;
    },
    read: async () => {
      const answer = await server.read();
      trace.push(`read text=${JSON.stringify(answer.text.slice(-12))} sse=${answer.sse.slice(0, 6)}`);
      return answer;
    },
    docText: () => state.doc.toString(),
    onAdopt(shown) {
      const change = changeBetween(state.doc.toString(), shown);
      if (change) state.doc = ChangeSet.of([change], state.doc.length).apply(state.doc);
      state.adopted++;
      trace.push(`adopt ${JSON.stringify(shown.slice(-12))}`);
    },
    onAppend(changes) {
      state.doc = ChangeSet.of(changes, state.doc.length).apply(state.doc);
      state.appended++;
      trace.push(`append ${JSON.stringify(changes.map((change) => change.insert).join(""))}`);
    },
    onPause: (paused) => { state.paused = paused; state.pauses += paused ? 1 : 0; },
    delay: 2, longest: 10, retry: [2, 4],
  });
  state.saver = saver;
  state.type = (from, to, text) => {
    const changes = ChangeSet.of([{ from, to, insert: text }], state.doc.length);
    state.doc = changes.apply(state.doc);
    saver.local(changes);
  };
  return state;
}

if (args.includes("--case")) {
  // Round 46's steps, the times fixed: a read out when the last append lands. The racy server's read takes its text and version
  // first and its hash after (an await between): the page is given the hash of the text with the append, the text without it.
  const trace = [];
  const server = memoryServer("linea\nzz\n");
  const editor = await editorOf(server, trace);
  editor.type(editor.doc.length, editor.doc.length, "253");
  assert(await editor.saver.settled(2000));
  const read = server.read;
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  // The read asked (a report the page does not hold: one that came out of order), its answer held between its text and its hash.
  server.read = async () => {
    server.read = read;
    const textNow = server.text;
    const sseLater = (async () => { await gate; return read(); })();
    if (SERVER === "racy") {
      const later = await sseLater;
      return { ...later, text: textNow, version: { ...later.version, source: `h:${await textDigest(textNow)}` } };
    }
    await gate;
    return { ok: true, text: textNow, version: { source: `h:${await textDigest(textNow)}`, interpretation: "i", location: "l", grant: "g" }, sse: await textDigest(textNow), editable: true, why: null, problem: null };
  };
  editor.saver.external("0000000000000000");
  await sleep(5);
  server.text += "xxx\n";
  open();
  await sleep(20);
  editor.saver.external(await textDigest(server.text));
  await sleep(20);
  editor.type(0, 0, "715");
  assert(await editor.saver.settled(2000));
  await sleep(200);
  console.log(JSON.stringify({ server: SERVER, file: server.text, editor: editor.doc.toString(), same: server.text === editor.doc.toString() }));
  // The reader types once more (the middle, then the very end): what the file and the editor are then, and whether a card came.
  editor.type(1, 1, "8");
  assert(await editor.saver.settled(2000));
  editor.type(editor.doc.length, editor.doc.length, "9");
  assert(await editor.saver.settled(2000));
  await sleep(200);
  console.log(JSON.stringify({ typedAgain: true, file: server.text, editor: editor.doc.toString(), same: server.text === editor.doc.toString(), cards: editor.pauses, appended: editor.appended }));
  console.log(trace.join("\n"));
  process.exit(0);
}
function assert(ok) {
  if (!ok) throw new Error("not settled");
}

const tally = { rounds: 0, ok: 0, late: 0, stuck: 0, card: 0, lost: 0, stuckThenTyped: [] };
for (let pass = 0; pass < REPEAT; pass++) {
  for (const seed of SEEDS) {
    const random = rngOf(seed);
    for (let round = 0; round < ROUNDS; round++) {
      const trace = [];
      const eol = random() < 0.5 ? "\r\n" : "\n";
      const original = Array.from({ length: 1 + Math.floor(random() * 4) }, (_, at) => `line${"abc"[at % 3]}${eol}`).join("");
      const server = memoryServer(original);
      let holding = random() < 0.5;
      const gateRandom = rngOf(1000 + round);
      server.gate = () => (holding && gateRandom() < 0.7 ? { ok: false, reason: "held" } : null);
      const editor = await editorOf(server, trace);
      let appended = "";
      let typed = 0;
      const steps = [];
      for (let step = 0; step < 25; step++) {
        if (random() < 0.4) {
          const line = `${"xyz"[Math.floor(random() * 3)].repeat(1 + Math.floor(random() * 4))}${eol}`;
          appended += line;
          server.text += line;
          trace.push(`APPEND ${JSON.stringify(line)}`);
          const told = await textDigest(server.text);
          trace.push(`report ${told.slice(0, 6)}`);
          editor.saver.external(told);
        } else {
          const at = random() < 0.25 ? editor.doc.length : Math.floor(random() * (editor.doc.length + 1));
          const digits = String(Math.floor(random() * 1000));
          editor.type(at, at, digits);
          trace.push(`TYPE ${digits}@${at}${at === editor.doc.length - digits.length ? " (end)" : ""}`);
          typed += digits.length;
        }
        await sleep(Math.floor(random() * 4));
      }
      holding = false;
      if (ONLY !== null && round !== ONLY) continue;
      tally.rounds++;
      const settled = await editor.saver.settled(4000);
      await sleep(10);
      const same = () => server.text.replace(/\r\n/g, "\n") === editor.doc.toString();
      if (editor.pauses) tally.card++;
      if (!settled || server.text.replace(/\d/g, "") !== original + appended || (server.text.match(/\d/g) ?? []).length !== typed) tally.lost++;
      if (same()) {
        tally.ok++;
        continue;
      }
      const label = { seed, round, pass, original, appended, file: server.text, editor: editor.doc.toString(), state: { hash: editor.saver.state.hash?.slice(0, 6), pending: editor.saver.state.pending } };
      const until = Date.now() + LATE;
      while (!same() && Date.now() < until) await sleep(5);
      if (same()) {
        tally.late++;
        console.log(`late ${JSON.stringify(label)}`);
        if (TRACE) console.log(trace.join("\n"));
        continue;
      }
      tally.stuck++;
      console.log(`STUCK ${JSON.stringify({ ...label, fileHash: (await textDigest(server.text)).slice(0, 6) })}`);
      if (TRACE) console.log(trace.join("\n"));
      // The reader types once more at the very end: what the file and the editor are then.
      const fileBefore = server.text;
      editor.type(editor.doc.length, editor.doc.length, "7");
      const settledAgain = await editor.saver.settled(4000);
      await sleep(50);
      tally.stuckThenTyped.push({ settledAgain, card: editor.paused?.reason ?? null, appendKept: server.text.replace(/7$/, "").includes(fileBefore.replace(/\d+/g, "")) || server.text.replace(/\d/g, "") === fileBefore.replace(/\d/g, ""), same: same(), file: server.text, editor: editor.doc.toString() });
    }
  }
}
console.log(JSON.stringify({ server: SERVER, jitter: JITTER, lag: LAG, ...tally, counts }));
