import { TOKEN, galleryText, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { getEventListeners } from "node:events";
import http from "node:http";
import path from "node:path";

// ③ of the file tree's plan (docs/folders.md "Scanning"): a folder's discovery (src/server/folder-discover.mjs), the gate of reads all
// the folders share, and the runtime's first read on it. The large samples read a tree in memory (a fake level read), the small ones
// the disk.
//   1. A/Z (排查记录 §1.1): A of 20,001 folders and A/first.md, Z/last.md: Z and Z/last.md read past the budget all the same (what is not
//      read four folders of A's, "budget"), one of them read once asked for; A's folders hanging, Z read meanwhile; the same with the
//      branches the other way round, and with three large branches beside a small deep one (each read in turn).
//   2. A level that does not read: EACCES not read again ("denied"), EBUSY read again until it reads (never said complete meanwhile:
//      "paused"), one busy each time failed "io" after three more; a level changed while it was read (its first answer dropped, a file
//      deleted meanwhile never back), one changed once read and not given out read again.
//   3. The gate: one folder's background holds all the slots but one at most (its read asked for not held back by them), a read asked for
//      first (as many at most), a slot held past `slow` given back; no listener left on the signal by a ticket granted, a discovery closed.
//      The server's own (lf-whole of 0.5.4): eight at once, seven of one folder's background, a read asked for granted while they hang.
//      A folder of thousands of names read in one go (readDirents: fs.readdir), its names taken in 500 at a time, the server's turn between.
//   4. The runtime, on the disk (a budget of 50): A's folders hanging, Z/last.md listed and located before the read is done (taken in
//      part way); a folder denied keeps its registered document; a level asked for answered in TREE_WAIT's time with its documents while
//      the background is held; two folders sharing a gate, one hanging, the other's asked level answered and its read done; a folder
//      read and given out to a slow take part way: pending meanwhile, never 404.
//   5. The random check (20 seeds): files moved, a folder moved, files deleted and made while Gallery was not running; the folder read
//      again with levels delayed at random and a take part way after each: no take part way marks missing a file that is at its path,
//      none registers a moved file anew; once read, every moved file keeps its id, the documents those of a complete read of it.

const { createDiscovery, createReadGate, READ_SLOTS, READS_AT_ONCE, SLOW_READ, USER_SLOTS } = await import("../../src/server/folder-discover.mjs");
const { DEEPEST, MOST_FOLDERS, readDirents, readLevel, rulesOf, scanFolder } = await import("../../src/server/folder-scan.mjs");
const { createFolderRuntime, TREE_WAIT } = await import("../../src/server/folder-runtime.mjs");
const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
const { createDocumentStates } = await import("../../src/server/document-states.mjs");
const { newFolderId } = await import("../../src/core/ids.mjs");
const DATA = process.env.GALLERY_DATA_DIR;
const quiet = { warn() {}, info() {}, error() {} };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");

// ---------- a tree in memory ----------
// dir -> { files: [paths], dirs: [paths] }; read(dir) answers as readLevel does. `hang(dir)`: a promise its read waits for first (or
// null); `fail(dir, count)`: { error, code } for its count-th read (or null).
function memoryTree() {
  const tree = new Map([["", { files: [], dirs: [] }]]);
  const dir = (at) => {
    if (tree.has(at)) return tree.get(at);
    const entry = { files: [], dirs: [] };
    tree.set(at, entry);
    dir(parentOf(at)).dirs.push(at);
    return entry;
  };
  const file = (at) => dir(parentOf(at)).files.push(at);
  return { tree, dir, file };
}
function memoryRead(tree, { hang = () => null, fail = () => null } = {}) {
  const calls = new Map();
  const read = async (at, { signal } = {}) => {
    const count = (calls.get(at) ?? 0) + 1;
    calls.set(at, count);
    const held = hang(at);
    if (held) await Promise.race([held, new Promise((resolve) => signal?.addEventListener?.("abort", resolve, { once: true }))]);
    if (signal?.aborted) return { cancelled: true };
    const failed = fail(at, count);
    if (failed) return { files: [], dirs: [], extra: 0, gitignored: 0, ...failed };
    const entry = tree.get(at);
    if (!entry) return { files: [], dirs: [], extra: 0, gitignored: 0, error: "changed", code: "ENOENT" };
    return { files: entry.files.map((each) => [each, "markdown"]), dirs: [...entry.dirs], extra: 0, gitignored: 0 };
  };
  return { read, calls };
}
const held = () => {
  let open;
  const gate = new Promise((resolve) => { open = resolve; });
  return { gate, open };
};
const files = (found) => new Set(found.files.map(([relative]) => relative));

// ---------- 1. A/Z, the large branches ----------
{
  const { tree, dir, file } = memoryTree();
  dir("A");
  file("A/first.md");
  for (let at = 0; at < 20_001; at++) dir(`A/d${String(at).padStart(5, "0")}`);
  file("Z/last.md");
  const { read } = memoryRead(tree);
  // (0.5.4: no budget of its own, every folder read, where 20,000 were)
  const every = createDiscovery({ root: "memory", read });
  await every.settled();
  assert.deepEqual([every.drain().levels.length, every.unresolved().length, every.progress().state], [20_004, 0, "complete"], "every folder read");
  every.close();
  const discovery = createDiscovery({ root: "memory", read, budget: 20_000 });
  await discovery.settled();
  const found = discovery.drain();
  assert.ok(files(found).has("Z/last.md") && files(found).has("A/first.md"), "Z/last.md and A/first.md read, whatever A holds");
  const left = discovery.unresolvedMap();
  assert.equal(left.size, 4, "20,004 levels, a budget of 20,000: four not read");
  assert.ok([...left].every(([at, reason]) => at.startsWith("A/") && reason === "budget"), `the four A's, past the budget: ${JSON.stringify([...left])}`);
  assert.equal(discovery.stopped, true);
  assert.deepEqual([discovery.progress().state, discovery.running()], ["partial", false]);
  const one = [...left.keys()][0];
  assert.equal(discovery.stateOf(one), "pending");
  assert.equal(await discovery.want(one), "read", "a folder past the budget read once asked for");
  assert.deepEqual(discovery.drain().levels, [one]);
  assert.equal(discovery.unresolved().length, 3);
  discovery.close();

  // A's folders hanging: Z read meanwhile.
  const hold = held();
  const hanging = memoryRead(tree, { hang: (at) => (at.startsWith("A/") ? hold.gate : null) });
  const slow = createDiscovery({ root: "memory", read: hanging.read, budget: 20_000 });
  await until(() => slow.stateOf("Z") === "held" || slow.stateOf("Z") === "read", 3000);
  assert.ok(files(slow.drain()).has("Z/last.md"), "Z/last.md read while A's folders hang");
  assert.equal(slow.running(), true, "the read goes on");
  assert.ok(slow.unresolved().length > 20_000 - 10, "A's folders not read yet");
  hold.open();
  await slow.settled();
  slow.drain();
  assert.ok([...slow.unresolvedMap()].every(([at, reason]) => at.startsWith("A/") && reason === "budget"), "once they read: what is not read A's alone, past the budget");
  slow.close();
}
{
  // The other way round: Z of 20,001 folders, A/first.md.
  const { tree, dir, file } = memoryTree();
  file("A/first.md");
  for (let at = 0; at < 20_001; at++) dir(`Z/d${at}`);
  file("Z/last.md");
  const discovery = createDiscovery({ root: "memory", read: memoryRead(tree).read });
  await discovery.settled();
  const found = files(discovery.drain());
  assert.ok(found.has("A/first.md") && found.has("Z/last.md"), "the large branch first by name: A read all the same");
  assert.ok(discovery.unresolved().every((at) => at.startsWith("Z/")));
  discovery.close();
}
{
  // Folders without end (a disk that makes them up: 0.5.4, no budget to stop at): a chain is read DEEPEST levels down, folders that
  // each hold more of them as far as the budget; both end, and one not read is read as it is opened, the next one below it not.
  assert.deepEqual([DEEPEST, MOST_FOLDERS], [100, 500_000]);
  let asked = 0;
  const chain = createDiscovery({ root: "memory", read: async (at) => { asked++; return { files: [[at ? `${at}/n.md` : "n.md", "markdown"]], dirs: [at ? `${at}/a` : "a"], extra: 0, gitignored: 0 }; } });
  await chain.settled();
  const at = (depth) => Array.from({ length: depth }, () => "a").join("/");
  assert.deepEqual([asked, chain.drain().levels.length, chain.progress().state], [DEEPEST + 1, DEEPEST + 1, "partial"], "the root and DEEPEST levels below it");
  assert.deepEqual([...chain.unresolvedMap()], [[at(DEEPEST + 1), "budget"]], "the one below them not read, said as past the budget");
  assert.deepEqual([chain.answer(""), chain.answer(at(DEEPEST + 1)), chain.running()], ["unsaid", "unsaid", false], "nothing on its way");
  assert.equal(await chain.want(at(DEEPEST + 1)), "read", "opened: read");
  assert.deepEqual([asked, chain.drain().levels, [...chain.unresolvedMap()]], [DEEPEST + 2, [at(DEEPEST + 1)], [[at(DEEPEST + 2), "budget"]]], "that one alone");
  assert.equal(await chain.want(at(DEEPEST + 4)), "read", "a deeper one: those on its way too");
  assert.equal(asked, DEEPEST + 5);
  chain.close();
  const wide = createDiscovery({ root: "memory", budget: 3000, read: async (each) => ({ files: [], dirs: ["x", "y", "z"].map((name) => (each ? `${each}/${name}` : name)), extra: 0, gitignored: 0 }) });
  await wide.settled();
  assert.deepEqual([wide.drain().levels.length, wide.stopped, wide.running()], [3000, true, false]);
  wide.close();
}
{
  // Three large branches and a small deep one: each read in turn, the deep document found.
  const { tree, dir, file } = memoryTree();
  for (const big of ["B1", "B2", "B3"]) for (let at = 0; at < 10_000; at++) dir(`${big}/d${at}`);
  file("S/a/b/c/deep.md");
  const discovery = createDiscovery({ root: "memory", read: memoryRead(tree).read, budget: 6000 });
  await discovery.settled();
  assert.ok(files(discovery.drain()).has("S/a/b/c/deep.md"), "the small deep branch read whole");
  const left = discovery.unresolved();
  for (const big of ["B1", "B2", "B3"]) {
    const unread = left.filter((at) => at.startsWith(`${big}/`)).length;
    assert.ok(unread < 10_000 - 1500 && unread > 10_000 - 2500, `${big}: about a third of the budget read (${10_000 - unread})`);
  }
  discovery.close();
}

{
  // Given out a few levels at a time (0.5.4), as they are read and once they all are: the same as at once, what is left, counted and
  // answered after each piece as when every level is counted out by itself.
  const { tree, file, dir } = memoryTree();
  for (let at = 0; at < 300; at++) file(`b${at % 5}/c${at % 7}/d${at % 13}/n${at}.md`);
  for (let at = 0; at < 40; at++) dir(`b1/empty/e${at}`);
  file("denied/x.md");
  const fail = (at) => (at === "denied" || at === "b2/c3" ? { error: "denied", code: "EACCES" } : null);
  const whole = createDiscovery({ root: "memory", read: memoryRead(tree, { fail }).read });
  await whole.settled();
  const once = whole.drain();
  for (const most of [1, 3, 50]) {
    const discovery = createDiscovery({ root: "memory", read: memoryRead(tree, { fail }).read });
    const got = { files: [], dirs: [], levels: [] };
    const every = [...tree.keys()];
    while (discovery.running() || discovery.heldCount()) {
      const waiting = discovery.heldCount();
      const piece = discovery.drain(most);
      assert.equal(piece.levels.length, Math.min(most, waiting));
      assert.equal(discovery.heldCount(), waiting - piece.levels.length);
      for (const key of Object.keys(got)) got[key].push(...piece[key]);
      // What it counts by folder, against what it says of each folder.
      const open = discovery.unresolved();
      for (const at of every) {
        const under = open.filter((each) => each === at || each.startsWith(`${at}/`) || at === "");
        assert.equal(Boolean(discovery.openAt(at)), under.length > 0, `${at || "the root"}: open below it`);
        const kids = new Set(under.filter((each) => each !== at && each).map((each) => (at ? `${at}/` : "") + each.slice(at ? at.length + 1 : 0).split("/")[0]));
        assert.deepEqual(discovery.left(at).sort(), [...kids].sort(), `${at || "the root"}: its folders left`);
      }
      if (!discovery.heldCount()) await new Promise((resolve) => setImmediate(resolve));
    }
    for (const key of Object.keys(got)) assert.deepEqual(got[key].map(String).sort(), once[key].map(String).sort(), `${most} at a time: ${key}`);
    assert.equal(discovery.heldFiles(), 0);
    assert.deepEqual([...discovery.unresolvedMap()].sort(), [["b2/c3", "denied"], ["denied", "denied"]]);
    discovery.close();
  }
  whole.close();
}

// ---------- 2. levels that do not read, levels changed ----------
{
  const { tree, dir, file } = memoryTree();
  file("ok/a.md");
  file("denied/b.md");
  file("busy/c.md");
  file("stuck/d.md");
  dir("ok/sub");
  const { read, calls } = memoryRead(tree, {
    fail: (at, count) => (at === "denied" ? { error: "denied", code: "EACCES" } : at === "busy" && count <= 2 ? { error: "io", code: "EBUSY" } : at === "stuck" ? { error: "io", code: "EBUSY" } : null),
  });
  const discovery = createDiscovery({ root: "memory", read, retry: [20, 40, 60] });
  await discovery.settled();
  const first = discovery.drain();
  assert.ok(files(first).has("ok/a.md"));
  assert.equal(discovery.stateOf("denied"), "failed");
  assert.equal(discovery.reasonAt("denied"), "denied");
  assert.equal(discovery.progress().state, "paused", "a level to read again: not complete, not empty");
  assert.ok(discovery.progress().failed.some((each) => each.dir === "busy"));
  await until(() => discovery.stateOf("busy") === "held", 2000);
  assert.ok(files(discovery.drain()).has("busy/c.md"), "EBUSY: read again until it reads");
  assert.equal(calls.get("busy"), 3);
  await until(() => discovery.progress().state !== "paused", 3000);
  assert.deepEqual([calls.get("denied"), calls.get("stuck")], [1, 4], "EACCES read once; EBUSY each time: once and three more");
  assert.deepEqual([...discovery.unresolvedMap()].sort(), [["denied", "denied"], ["stuck", "io"]]);
  assert.equal(discovery.progress().state, "partial");
  // News of the folder denied (the watcher's): read again.
  assert.equal(discovery.changed("denied"), true);
  await until(() => calls.get("denied") === 2, 2000);
  discovery.close();
}
{
  // A level changed while it is read: its first answer dropped, the file deleted meanwhile never taken in.
  const { tree, file } = memoryTree();
  file("g/a.md");
  file("g/b.md");
  file("h/x.md");
  const hold = held();
  let firstOfG = true;
  const { read, calls } = memoryRead(tree, { hang: (at) => (at === "g" && firstOfG ? ((firstOfG = false), hold.gate) : null) });
  const discovery = createDiscovery({ root: "memory", read });
  await until(() => calls.get("g") === 1 && discovery.stateOf("h") === "held", 2000);
  tree.get("g").files = ["g/a.md"]; // b.md deleted while g is read
  assert.equal(discovery.changed("g"), true);
  hold.open();
  await discovery.settled();
  const found = files(discovery.drain());
  assert.equal(calls.get("g"), 2, "read again");
  assert.ok(found.has("g/a.md") && !found.has("g/b.md"), "the stale answer dropped: b.md never back");
  // One read and not given out yet, changed: read again, its new answer given.
  tree.get("h").files.push("h/y.md");
  await discovery.want("h");
  file("g/c.md");
  assert.equal(discovery.changed("g"), false, "one given out is the batch's (the runtime reads it again)");
  discovery.close();
  const counted = memoryRead(tree);
  const again = createDiscovery({ root: "memory", read: counted.read });
  await again.settled();
  tree.get("h").files = ["h/y.md"]; // x.md deleted after h was read, before it was given out
  assert.equal(again.changed("h"), true, "held, changed: read again");
  await again.settled();
  const fresh = files(again.drain());
  assert.ok(fresh.has("h/y.md") && !fresh.has("h/x.md"), "its first answer dropped");
  assert.equal(counted.calls.get("h"), 2);
  again.close();
}

// ---------- 3. the gate ----------
{
  const gate = createReadGate({ slots: 4, reserved: 1, slow: 0 });
  const take = (kind, key) => {
    const ticket = gate.take(kind, key);
    const state = { release: null };
    void ticket.granted.then((release) => { state.release = release; });
    return Object.assign(state, ticket);
  };
  const a = Array.from({ length: 5 }, () => take("background", "a"));
  await sleep(5);
  assert.equal(a.filter((each) => each.release).length, 3, "one folder's background: three slots at most");
  const aUser = take("user", "a");
  await sleep(5);
  assert.ok(aUser.release, "a's read asked for: the fourth, never held back by a's own background (its reads hanging)");
  const b = take("user", "b");
  await sleep(5);
  assert.equal(b.release, null, "every slot taken: waits");
  a[0].release();
  await sleep(5);
  assert.ok(b.release, "asked for: before a's background");
  assert.equal(a.filter((each) => each.release).length, 3);
  const releaseAll = async (list) => {
    for (let round = 0; round < 4; round++) {
      for (const each of list) each.release?.();
      await sleep(5);
    }
  };
  await releaseAll([...a, b, aUser]);
  assert.equal(gate.state().busy, 0);
  // Reads asked for: three at most, the fourth slot the background's.
  const users = ["u1", "u2", "u3", "u4"].map((key) => take("user", key));
  const back = take("background", "z");
  await sleep(5);
  assert.deepEqual([users.filter((each) => each.release).length, Boolean(back.release)], [3, true]);
  await releaseAll([...users, back]);
  assert.equal(gate.state().busy, 0);

  // A slot held past `slow` given back (a hanging folder's), never given back twice.
  const quick = createReadGate({ slots: 2, slow: 150 });
  const first = quick.take("background", "x");
  const second = quick.take("background", "x");
  const releaseFirst = await first.granted;
  let secondGranted = false;
  void second.granted.then(() => { secondGranted = true; });
  await sleep(20);
  assert.equal(secondGranted, false, "x holds one of two");
  await until(() => secondGranted, 1000);
  releaseFirst();
  assert.deepEqual([quick.state().busy, quick.state().holding], [1, { x: 1 }], "the slow one's release counts nothing twice");
  (await second.granted)();
  assert.equal(quick.state().busy, 0);
  assert.equal(SLOW_READ, 2000);

  // (③'s review) The runtime's signal outlives every whole read (a refresh, a .gitignore's news, the ENOSPC poll every 5 s): a ticket
  // granted, and a discovery closed, leave no listener on it (each had kept its ticket, its discovery whole, for as long as the runtime ran).
  const stop = new AbortController();
  const signalled = createReadGate();
  for (let at = 0; at < 30; at++) (await signalled.take(at % 2 ? "user" : "background", "s", stop.signal).granted)();
  assert.equal(getEventListeners(stop.signal, "abort").length, 0, "granted tickets: no listener left");
  const { tree: small, dir: smallDir } = memoryTree();
  for (let at = 0; at < 20; at++) smallDir(`d${at}`);
  for (let round = 0; round < 3; round++) {
    const run = createDiscovery({ root: "/x", read: memoryRead(small).read, gate: signalled, signal: stop.signal });
    await run.settled();
    run.close();
  }
  assert.equal(getEventListeners(stop.signal, "abort").length, 0, "discoveries closed: no listener left");
}
{
  // The server's own gate: eight levels at once (0.5.4; four before), one folder's background seven of them, the eighth a reader's.
  assert.deepEqual([READS_AT_ONCE, READ_SLOTS, USER_SLOTS], [8, 8, 7]);
  const { tree, dir } = memoryTree();
  for (let at = 0; at < 40; at++) dir(`d${at}`);
  const hold = held();
  const { read, calls } = memoryRead(tree, { hang: (at) => (at && at !== "d39" ? hold.gate : null) });
  const gate = createReadGate();
  const big = createDiscovery({ root: "big", read, gate, key: "big" });
  await until(() => calls.size === 8, 2000); // (the root, then seven of its folders)
  await sleep(20);
  assert.equal(calls.size, 8, "seven of the folder's at once, no more");
  assert.equal(await big.want("d39"), "read", "a level opened: read while the folder's background hangs");
  const { tree: other, file } = memoryTree();
  file("a/b.md");
  const small = createDiscovery({ root: "small", read: memoryRead(other).read, gate, key: "small" });
  await small.settled();
  assert.ok(files(small.drain()).has("a/b.md"), "another folder read meanwhile");
  hold.open();
  await big.settled();
  assert.equal(big.drain().levels.length, 41);
  big.close();
  small.close();
}
{
  // A folder of thousands of names: read in one go, its names judged 500 at a time (the server's turn between two batches), stopped by its signal.
  const root = path.join(DATA, "discover-wide");
  await fs.mkdir(root, { recursive: true });
  await Promise.all(Array.from({ length: 3000 }, (_, at) => fs.writeFile(path.join(root, `n-${at}.md`), "")));
  const opendir = fs.opendir;
  fs.opendir = () => { throw new Error("read through a handle"); };
  try {
    let turns = 0;
    let reading = true;
    const count = () => { if (reading) { turns++; setImmediate(count); } };
    const level = readLevel(root, "", rulesOf(root));
    count();
    assert.equal((await level).files.length, 3000);
    reading = false;
    assert.ok(turns >= 5, `the server's turn given: ${turns}`);
    await assert.rejects(readDirents(root, { signal: AbortSignal.abort() }), { name: "AbortError" });
    assert.deepEqual(await readLevel(root, "", rulesOf(root), { signal: AbortSignal.abort() }), { cancelled: true });
  } finally {
    fs.opendir = opendir;
  }
  const some = await readDirents(root, { most: 700 });
  assert.deepEqual([some.length, some.more], [700, true], "`most`: that many read, the rest left");
}

// ---------- 4. the runtime on the disk ----------
const put = async (root, list) => {
  for (const [relative, text] of Object.entries(list)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  }
};
async function runtimeOf(root, options = {}) {
  const id = options.id ?? `fp-${newFolderId()}`;
  const told = [];
  const runtime = createFolderRuntime({ id, root, state: path.join(DATA, "folders", id.slice(3)), data: DATA, watch: false, token: TOKEN, logger: quiet, onTree: (moved, dirs) => told.push(dirs ?? null), ...options, id });
  const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = error ? 500 : 404; response.end(String(error?.stack ?? "")); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const answer = async (response) => ({ status: response.status, body: await response.json().catch(() => null) });
  return {
    id, runtime, told,
    get: (route) => fetch(`${origin}${route}`).then(answer),
    post: (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(answer),
    idOf: (relative) => runtime.store().list({ explicit: true }).find((doc) => doc.path === relative)?.id ?? null,
    async close() { server.close(); await runtime.close(); },
  };
}
// A level read as readLevel reads it, held first while `hold(dir, user)` answers a promise (until the runtime closes).
const heldRead = (hold) => async (root, dir, rules, options = {}) => {
  const waiting = hold(dir, options.user);
  if (waiting) await Promise.race([waiting, new Promise((resolve) => options.signal?.addEventListener?.("abort", resolve, { once: true }))]);
  if (options.signal?.aborted) return { cancelled: true };
  return readLevel(root, dir, rules, options);
};
{
  const root = path.join(DATA, "discover-az");
  const list = { "A/first.md": "# first\n", "Z/z.txt": "z\n", "locked/kept.md": "# kept\n" };
  for (let at = 0; at < 60; at++) list[`A/d${String(at).padStart(2, "0")}/.keep`] = "";
  await put(root, list);
  // Registered once (a read as it was), then read again with A's folders hanging, `locked` denied.
  const first = await runtimeOf(root);
  await first.runtime.ready;
  const kept = first.idOf("locked/kept.md");
  assert.ok(kept);
  await first.close();
  await put(root, { "Z/last.md": "# last\n" }); // written while Gallery was not running: no record of it
  const hold = held();
  const read = async (folder, dir, rules, options = {}) => (dir === "locked" ? { files: [], dirs: [], extra: 0, gitignored: 0, error: "denied", code: "EACCES" } : heldRead((at) => (at.startsWith("A/") ? hold.gate : null))(folder, dir, rules, options));
  const at = await runtimeOf(root, { id: first.id, read, budget: 50, midway: { gap: 0, times: 0 } });
  await at.runtime.opened;
  await until(async () => (await at.get("/__gallery/folder/tree?dir=Z")).body?.documents?.some((doc) => doc.name === "last.md"), 3000);
  const located = await at.post("/__gallery/folder/locate", { path: "Z/last.md" });
  assert.equal(located.status, 200, "Z/last.md located while A's folders hang");
  assert.equal(at.runtime.stillReading(), true, "before the read is done");
  const level = (await at.get("/__gallery/folder/tree?dir=")).body;
  assert.ok(level.pending && level.folders.some((folder) => folder.name === "Z"), "Z listed, the column pending");
  hold.open();
  await at.runtime.ready;
  assert.equal(at.idOf("locked/kept.md"), kept, "a folder denied: its registered document kept, never missing");
  const done = (await at.get("/__gallery/folder/tree?dir=")).body;
  assert.equal(done.coverage.state, "partial");
  assert.equal(done.coverage.reasons.denied, 1);
  assert.ok(done.coverage.reasons.budget > 0, "63 levels, a budget of 50");
  const progress = (await at.get("/__gallery/folder/progress")).body.progress;
  assert.equal(progress.state, "partial");
  assert.ok(progress.failed.some((each) => each.dir === "locked" && each.reason === "denied"));
  // The folder denied in the column: its level says so (`direct`), its document listed (the registry's).
  const locked = (await at.get("/__gallery/folder/tree?dir=locked")).body;
  assert.deepEqual([locked.coverage.direct, locked.coverage.reason, locked.documents.map((doc) => doc.name)], ["failed", "denied", ["kept.md"]]);
  // 0.5.2 (the column reads its levels by pages, folder/level): the same words, the same rows, in the same order.
  const lockedPage = (await at.get("/__gallery/folder/level?view=documents&dir=locked")).body;
  assert.deepEqual([lockedPage.coverage.direct, lockedPage.coverage.reason, lockedPage.rows.map((row) => row.name)], ["failed", "denied", ["kept.md"]], "folder/level: the folder denied");
  const treeA = (await at.get("/__gallery/folder/tree?dir=A")).body;
  const pageA = (await at.get("/__gallery/folder/level?view=documents&dir=A&limit=1000")).body;
  const notRead = treeA.folders.filter((folder) => folder.partial);
  assert.ok(notRead.length > 0 && notRead.length < 60, `A's folders not read are rows of the level, those read and empty none (0.5.4): ${notRead.length}`);
  assert.deepEqual(pageA.rows.filter((row) => row.kind === "dir").map((row) => row.path), treeA.folders.map((folder) => folder.path), "folder/level: the same folders in the same order");
  assert.ok(pageA.rows.every((row) => !("unknown" in row)), "rows like any other");
  const keysA = (await at.get("/__gallery/folder/level?view=documents&dir=A&limit=1000&fields=keys")).body;
  assert.deepEqual(keysA.rows.map((row) => row.key), pageA.rows.map((row) => row.key), "a choice's keys: the same rows");
  await at.close();
}
for (const gated of [false, true]) {
  // A level asked for while the background is held: answered in TREE_WAIT's time, its documents listed. Gated: the server's gate,
  // the folder's background holding all of its slots but one (the scenario folderEarlyOpen's hold): its read asked for never waits for them.
  const root = path.join(DATA, gated ? "discover-want-gated" : "discover-want");
  await put(root, { "top.md": "# top\n", "deep/a/b/c/doc.md": "# doc\n", "other/x.md": "# x\n", "more/y.md": "# y\n" });
  const hold = held();
  const at = await runtimeOf(root, { ...(gated ? { gate: createReadGate() } : {}), read: heldRead((dir, user) => (dir && !user ? hold.gate : null)) });
  await at.runtime.opened;
  await until(async () => (await at.get("/__gallery/folder/tree?dir=")).body?.documents?.length > 0, 3000);
  const started = Date.now();
  const deep = await at.get("/__gallery/folder/tree?dir=deep%2Fa%2Fb%2Fc");
  const took = Date.now() - started;
  assert.equal(deep.status, 200);
  assert.ok(took < TREE_WAIT + 800, `answered in TREE_WAIT's time (${took} ms)`);
  await until(async () => (await at.get("/__gallery/folder/level?view=documents&dir=deep%2Fa%2Fb%2Fc")).body?.rows?.some((row) => row.name === "doc.md"), 1000); // (0.5.4: by its name)
  assert.equal(at.runtime.stillReading(), true, "the background still held");
  hold.open();
  await at.runtime.ready;
  await at.close();
}
{
  // Two folders sharing a gate: one's reads hanging, the other's asked level answered and its read done.
  const gate = createReadGate();
  const slowRoot = path.join(DATA, "discover-slow");
  const fastRoot = path.join(DATA, "discover-fast");
  const slowList = {};
  for (let at = 0; at < 12; at++) slowList[`s${at}/n.md`] = "# n\n";
  await put(slowRoot, slowList);
  await put(fastRoot, { "a.md": "# a\n", "deep/a/b/doc.md": "# doc\n", "w/x.md": "# x\n" });
  const never = held();
  const slow = await runtimeOf(slowRoot, { gate, read: heldRead((dir) => (dir ? never.gate : null)) });
  await slow.runtime.opened;
  await until(() => gate.state().holding[slow.id] === USER_SLOTS, 3000); // (one folder's background: every slot but one)
  const fast = await runtimeOf(fastRoot, { gate });
  const started = Date.now();
  const deep = await fast.get("/__gallery/folder/tree?dir=deep%2Fa%2Fb");
  assert.equal(deep.status, 200);
  assert.ok(Date.now() - started < TREE_WAIT + 800, `the fast folder's level answered (${Date.now() - started} ms)`);
  assert.ok(await Promise.race([fast.runtime.ready.then(() => true), sleep(5000).then(() => false)]), "the fast folder read whole while the other hangs");
  assert.ok((await fast.get("/__gallery/folder/tree?dir=deep%2Fa%2Fb")).body.documents.some((doc) => doc.name === "doc.md"));
  assert.equal(slow.runtime.stillReading(), true);
  await fast.close();
  await slow.close();
}
{
  // (③'s review) A folder read and given out to a take part way that outlasts TREE_WAIT (a large folder's): asked for meanwhile, it is
  // never 404 (its documents not in the registry yet): folder/level lists them by their names (0.5.4), folder/tree says `pending` (direct
  // "pending") and lists them once the take is done. A folder read that holds no document: 404 once the read is done.
  const registry = sharedFileRegistry({ data: DATA, states: createDocumentStates({ data: DATA }), logger: quiet });
  const reconcile = registry.reconcile;
  registry.reconcile = async (...args) => {
    if (args[2]?.defer) await sleep(800);
    return reconcile(...args);
  };
  const root = path.join(DATA, "discover-in-take");
  await put(root, { "a/x.md": "# x\n", "e/data.bin": "0", "slow/s1/z.md": "# z\n" });
  const hold = held();
  const at = await runtimeOf(root, { read: heldRead((dir, user) => (dir.startsWith("slow/") && !user ? hold.gate : null)), midway: { gap: 0, times: 0 } });
  await at.runtime.opened;
  await sleep(300);
  const answers = [];
  const pages = [];
  for (let round = 0; round < 6; round++) {
    answers.push(await at.get("/__gallery/folder/tree?dir=a"));
    pages.push(await at.get("/__gallery/folder/level?view=documents&dir=a"));
    await sleep(150);
  }
  assert.ok(answers.every((each) => each.status === 200), `never 404 while its documents are taken in: ${answers.map((each) => each.status)}`);
  assert.ok(answers.some((each) => each.body.coverage?.direct === "pending"), "said pending meanwhile");
  assert.ok(answers.at(-1).body.documents.some((doc) => doc.name === "x.md"), "its documents once the take is done");
  assert.ok(pages.every((each) => each.status === 200), `folder/level too: never 404 while its documents are taken in: ${pages.map((each) => each.status)}`);
  assert.ok(pages.every((each) => each.body.rows.some((row) => row.name === "x.md") && each.body.coverage.direct === undefined), "folder/level: its document there from the start");
  assert.ok(pages.at(-1).body.rows.every((row) => row.id), "with its id once the take is done");
  assert.equal(at.runtime.stillReading(), true);
  hold.open();
  await at.runtime.ready;
  registry.reconcile = reconcile;
  assert.equal((await at.get("/__gallery/folder/tree?dir=e")).status, 404, "read, no document: 404 once the read is done");
  assert.equal((await at.get("/__gallery/folder/level?view=documents&dir=e")).status, 404, "folder/level too");
  await at.close();
}

// ---------- 5. the random check ----------
{
  const registry = sharedFileRegistry({ data: DATA, states: createDocumentStates({ data: DATA }), logger: quiet });
  const reconcile = registry.reconcile;
  const totals = { takes: 0, deferred: 0, lost: 0 };
  for (let seed = 1; seed <= 20; seed++) {
    let state = seed * 7919;
    const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
    const pick = (list) => list[Math.floor(random() * list.length)];
    const root = path.join(DATA, `discover-random-${seed}`);
    const dirs = [""];
    for (let at = 0; at < 18; at++) {
      const parent = pick(dirs.filter((dir) => dir.split("/").length < 4));
      dirs.push(parent ? `${parent}/f${at}` : `f${at}`);
    }
    const list = {};
    for (let at = 0; at < 30; at++) {
      const dir = pick(dirs);
      list[dir ? `${dir}/n${at}.md` : `n${at}.md`] = `# note ${seed} ${at}\n\n${"x".repeat(at)}\n`;
    }
    for (let at = 0; at < 4; at++) {
      const dir = pick(dirs);
      const nativeId = `00000000-0000-4000-8000-${String(seed * 100 + at).padStart(12, "0")}`;
      list[dir ? `${dir}/g${at}.html` : `g${at}.html`] = await galleryText(`gallery ${seed} ${at}`, { nativeId });
    }
    await put(root, list);
    for (const dir of dirs) if (dir) await fs.mkdir(path.join(root, ...dir.split("/")), { recursive: true });
    const first = await runtimeOf(root);
    await first.runtime.ready;
    const ids = new Map(Object.keys(list).map((relative) => [relative, first.idOf(relative)]));
    assert.ok([...ids.values()].every(Boolean), `seed ${seed}: each registered`);
    // (Opened once, so that Gallery knows its Native ID.)
    for (const [relative, docId] of ids) if (relative.endsWith(".html")) assert.equal((await first.get(`/generated/${docId}.html`)).status, 200);
    await first.close();

    // While Gallery is not running: files moved to other folders, a folder moved, files deleted and made.
    const where = new Map(Object.keys(list).map((relative) => [relative, relative])); // first path -> path now (null: deleted)
    const now = () => [...where].filter(([, at]) => at);
    const moveFile = async (from, to) => {
      await fs.mkdir(path.dirname(path.join(root, ...to.split("/"))), { recursive: true });
      await fs.rename(path.join(root, ...from.split("/")), path.join(root, ...to.split("/")));
    };
    for (let at = 0; at < 6; at++) {
      const [original, from] = pick(now());
      const dir = pick(dirs);
      const to = dir ? `${dir}/m${at}-${path.posix.basename(from)}` : `m${at}-${path.posix.basename(from)}`;
      await moveFile(from, to);
      where.set(original, to);
    }
    // Copied, then the first deleted (another inode, the same Native ID): told by nothing but its words, so put off until its old place is read.
    for (const [original, from] of now().filter(([original]) => /(?:^|\/)g[01]\.html$/.test(original))) {
      const dir = pick(dirs);
      const to = dir ? `${dir}/c-${path.posix.basename(from)}` : `c-${path.posix.basename(from)}`;
      await fs.copyFile(path.join(root, ...from.split("/")), path.join(root, ...to.split("/")));
      await fs.rm(path.join(root, ...from.split("/")));
      where.set(original, to);
    }
    const movable = dirs.filter((dir) => dir && dir.split("/").length >= 2);
    if (movable.length) {
      const from = pick(movable);
      const into = pick(dirs.filter((dir) => dir !== from && !dir.startsWith(`${from}/`) && dir !== parentOf(from)));
      const to = into ? `${into}/moved-${path.posix.basename(from)}` : `moved-${path.posix.basename(from)}`;
      await fs.rename(path.join(root, ...from.split("/")), path.join(root, ...to.split("/")));
      for (const [original, at] of where) if (at && at.startsWith(`${from}/`)) where.set(original, `${to}${at.slice(from.length)}`);
    }
    for (let at = 0; at < 3; at++) {
      const [original, from] = pick(now());
      await fs.rm(path.join(root, ...from.split("/")));
      where.set(original, null);
    }
    const made = [];
    for (let at = 0; at < 3; at++) {
      const dir = pick(dirs.filter((each) => !each || existsSync(path.join(root, ...each.split("/")))));
      const relative = dir ? `${dir}/new${at}.md` : `new${at}.md`;
      await put(root, { [relative]: `# new ${seed} ${at}\n` });
      made.push(relative);
    }

    // Read again: each level delayed at random, a take part way after each level that found a file.
    const calls = [];
    registry.reconcile = async (...args) => {
      const done = await reconcile(...args);
      calls.push(done);
      return done;
    };
    const delayed = async (folder, dir, rules, options) => {
      await sleep(Math.floor(random() * 12));
      return readLevel(folder, dir, rules, options);
    };
    const at = await runtimeOf(root, { id: first.id, read: delayed, midway: { gap: 0, times: 0 } });
    await at.runtime.ready;
    registry.reconcile = reconcile;
    const movedTo = new Set([...where].filter(([original, now]) => now && now !== original).map(([, now]) => now));
    totals.takes += calls.length;
    for (const done of calls) {
      totals.deferred += done.deferred?.length ?? 0;
      totals.lost += done.lost?.length ?? 0;
      for (const { path: lost } of done.lost ?? []) assert.ok(!existsSync(path.join(root, ...lost.split("/"))), `seed ${seed}: marked missing only where its file is not: ${lost}`);
      for (const relative of done.made ?? []) assert.ok(!movedTo.has(relative), `seed ${seed}: a moved file never registered anew: ${relative}`);
    }
    for (const [original, relative] of where) if (relative) assert.equal(at.idOf(relative), ids.get(original), `seed ${seed}: ${original} -> ${relative} keeps its id`);
    for (const relative of made) assert.ok(at.idOf(relative) && ![...ids.values()].includes(at.idOf(relative)), `seed ${seed}: ${relative} a new id`);
    const whole = await scanFolder(root);
    const listed = at.runtime.store().list().map((doc) => doc.path).sort();
    assert.deepEqual(listed, [...whole.docs.keys()].sort(), `seed ${seed}: the documents those of a complete read`);
    await at.close();
  }
  // Takes part way made (more than the one at the end each), some of them putting a moved file off (`defer`: one its inode tells is followed at
  // once since 0.5.4, its old place looked at by itself).
  assert.ok(totals.takes > 40 && totals.deferred > 0, JSON.stringify(totals));
  console.log(`folder-discover: the random check, ${JSON.stringify(totals)}`);
}

function existsSync(file) {
  try {
    return Boolean(statSync(file));
  } catch {
    return false;
  }
}
import { statSync } from "node:fs";

console.log("folder-discover: ok");
