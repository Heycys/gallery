import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { linkedFolder } from "../linked-folder.mjs";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { reachedPlainly } from "../../src/server/document-writes.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { linksOf } from "../../src/server/folder-batch-across.mjs";
import { beyondRoots, mentionsOf, movesOf, relinkHtml, relinkMarkdown } from "../../src/server/folder-relink.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { READ_AT_ONCE, eachAtOnce, eachText } from "../../src/server/texts-read.mjs";

// The questions that go over all of a folder's notes (docs/folders.md "Eight notes at once"): whose links lead to what is renamed,
// moved or deleted. Read eight at a time since 0.5.4; what they answer is what reading one after another answered, note for note, in
// the same order: on made-up folders with every kind of link (../linked-folder.mjs), plain and vaults, the plan of each move compared
// with the loop as 0.5.3 had it, and each question across two folders with the same question whose reads are one after another.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-asked-")));
const quiet = { warn() {}, info() {}, log() {}, error() {} };
const files = sharedFileRegistry();
const lifecycle = createDocumentLifecycle({ files, states: createDocumentStates(), logger: quiet });
const runtimes = [];
let made = 0;
async function folder(options) {
  const root = path.join(temporary, `f${++made}`);
  const holds = await linkedFolder(root, options);
  const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, `s${made}`), watch: false, logger: quiet, lifecycle });
  await runtime.ready;
  runtimes.push(runtime);
  return { root, runtime, ...holds };
}

// relinkPlan as 0.5.3 had it: each document read after the one before it.
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
async function oneByOne(side, moves, { own = null } = {}) {
  const moved = movesOf(moves);
  const before = side.store.list();
  const after = before.map((doc) => ({ ...doc, path: moved(doc.path) ?? doc.path }));
  const there = new Set(await fs.readdir(side.root, { recursive: true }).then((names) => names.map((name) => name.split(path.sep).join("/").toLowerCase())));
  const on = (relative) => relative === "" || there.has(path.posix.normalize(relative).toLowerCase());
  const exists = (relative) => on(relative) || Boolean(moved(relative) && on(moved(relative)));
  const linking = side.linking();
  const beyond = beyondRoots(side.root, []);
  const mentioned = mentionsOf(moves.map(({ from }) => nameOf(from).replace(/\.(?:md|markdown)$/i, "")));
  const plan = [];
  for (const doc of before) {
    const page = doc.format === "web-html";
    if (doc.format !== "markdown" && doc.format !== "gallery-html" && !page) continue;
    const mine = Boolean(own?.has(doc.id));
    if (page && (mine || moved(doc.path) !== null)) continue;
    const got = await side.textOf(doc.id);
    if (!got || got.problem) continue;
    if (!mine && !mentioned(got.text, { html: doc.format !== "markdown" })) continue;
    const to = moved(doc.path) ?? doc.path;
    const out = doc.format !== "markdown"
      ? relinkHtml(got.text, { from: doc.path, to, moved, beyond })
      : relinkMarkdown(got.text, { from: doc.path, to, moved, dialect: linking, docsBefore: before, docsAfter: after, exists, beyond });
    const left = out.kept?.length ?? 0;
    if (out.changes.length || left) plan.push({ docId: doc.id, from: doc.path, to, own: mine, page, left, leftOnly: Boolean(left && !out.changes.length), text: out.changes.length ? out.text : null });
  }
  return plan;
}
const seen = async (side, plan) => Promise.all(plan.map(async (entry) => ({
  docId: entry.docId, from: entry.from, to: entry.to, own: entry.own, page: Boolean(entry.page), left: entry.left ?? 0, leftOnly: Boolean(entry.leftOnly),
  text: entry.change((await side.textOf(entry.docId)).text)?.file ?? null,
})));

let compared = 0;
let entries = 0;
try {
  // ---------- one folder: a document's and a folder's rename, move and delete ----------
  for (const [seed, vault] of [[1, false], [2, true], [3, true]]) {
    const f = await folder({ seed, vault });
    const side = f.runtime.side();
    const docs = side.store.list();
    const taken = docs.filter((_, at) => at % 14 === seed);
    const moves = [
      ...taken.map((doc) => ({ list: [{ from: doc.path, to: doc.path.replace(/([^/]+)(\.\w+)$/, "改了名 $1$2") }], own: new Set([doc.id]) })),
      ...taken.map((doc) => ({ list: [{ from: doc.path, to: `笔记/深/再深/${nameOf(doc.path)}` }], own: new Set([doc.id]) })),
      ...taken.map((doc) => ({ list: [{ from: doc.path, to: `${doc.path}\u0000gone` }], own: null })),
      ...f.dirs.map((dir) => ({ list: [{ from: dir, to: `${dir} 新` }], own: new Set(docs.filter((doc) => doc.path.startsWith(`${dir}/`)).map((doc) => doc.id)) })),
      { list: taken.slice(0, 5).map((doc) => ({ from: doc.path, to: `归档/${nameOf(doc.path)}` })), own: new Set(taken.slice(0, 5).map((doc) => doc.id)) },
    ];
    for (const { list, own } of moves) {
      const plan = await lifecycle.relinkPlan(side, list, { own });
      const said = await seen(side, plan);
      assert.deepEqual(said, await oneByOne(side, list, { own }), `seed ${seed}: ${list[0].from} -> ${list[0].to}`);
      compared++;
      entries += said.length;
    }
  }
  assert.ok(entries > 150, `links were found: ${entries}`);

  // ---------- two folders: the question of a move across, and the order of a batch ----------
  {
    const from = await folder({ seed: 4, vault: false, notes: 80 });
    const to = await folder({ seed: 5, vault: true, notes: 60 });
    const [source, target] = [from.runtime.side(), to.runtime.side()];
    // A side whose reads are one after another (the question as it was), and one whose reads end in another order than they began.
    const queued = (side) => {
      let last = Promise.resolve();
      return { ...side, textOf: (id, options) => (last = last.then(() => side.textOf(id, options))) };
    };
    const shuffled = (side) => {
      let n = 0;
      return { ...side, textOf: async (id, options) => {
        const got = await side.textOf(id, options);
        await new Promise((resolve) => setTimeout(resolve, (n++ * 7) % 5));
        return got;
      } };
    };
    const docs = source.store.list();
    let asked = 0;
    for (const item of [...docs.filter((_, at) => at % 12 === 0).map((doc) => doc.path), ...from.dirs]) {
      const move = { key: item, from: item, to: `收/${nameOf(item)}` };
      const inside = docs.filter((doc) => doc.path === item || doc.path.startsWith(`${item}/`)).map((doc) => ({ docId: doc.id, from: doc.path, to: `${move.to}${doc.path.slice(item.length)}`, format: doc.format }));
      const ask = (wrap) => lifecycle.acrossQuestion(wrap(source), wrap(target), { moves: [move], inside: inside.map((each) => ({ ...each })) });
      const [now, before] = [await ask(shuffled), await ask(queued)];
      assert.deepEqual(now, before, `across: ${item}`);
      if (now) asked++;
      const all = await linksOf(queued(source), target, [move]);
      assert.deepEqual(await linksOf(shuffled(source), target, [move]), all, `a batch across: ${item}`);
      assert.deepEqual((await linksOf(shuffled(source), target, [move], { staying: false })).within, all.within, `…its order, what stays not read: ${item}`);
      compared++;
    }
    assert.ok(asked > 5, `asked about: ${asked}`);
  }

  // ---------- eight at once, in order, a failure where it stands ----------
  {
    let now = 0;
    let most = 0;
    const visited = [];
    const docs = Array.from({ length: 40 }, (_, id) => ({ id }));
    const side = { textOf: async (id) => {
      most = Math.max(most, ++now);
      await new Promise((resolve) => setTimeout(resolve, (id * 5) % 7));
      now--;
      if (id === 30 || id === 31) throw new Error(`no ${id}`);
      return { text: String(id) };
    } };
    await assert.rejects(eachText(side, docs, (doc, got) => visited.push(got.text)), /no 30/);
    assert.deepEqual(visited, Array.from({ length: 30 }, (_, id) => String(id)), "in the order of the list, up to the one that failed");
    assert.equal(most, READ_AT_ONCE, "eight at once, no more");
    now = most = 0;
    const did = [];
    await eachAtOnce(docs, async ({ id }) => { most = Math.max(most, ++now); await null; now--; did.push(id); });
    assert.equal(did.length, 40);
    assert.equal(most, READ_AT_ONCE);
    await eachText(side, [], () => assert.fail("none"));
  }

  // ---------- a folder on the way asked once for the files beside each other (reachedPlainly's `dirs`) ----------
  {
    const root = path.join(temporary, "way");
    await fs.mkdir(path.join(root, "a", "b"), { recursive: true });
    await fs.mkdir(path.join(temporary, "out"));
    for (const file of [path.join(root, "a", "b", "one.md"), path.join(root, "top.md"), path.join(temporary, "out", "one.md")]) await fs.writeFile(file, "x");
    await fs.symlink(path.join(temporary, "out"), path.join(root, "link"), "junction");
    const dirs = new Map();
    const at = (...parts) => path.join(root, ...parts);
    for (const [file, plain] of [[at("a", "b", "one.md"), true], [at("top.md"), true], [at("a", "b", "none.md"), true], [at("none", "none.md"), true], [at("link", "one.md"), false], [at("a", "b", "..", "..", "..", "out", "one.md"), false], [root, false]]) {
      assert.equal(await reachedPlainly(root, file), plain, file);
      for (let again = 0; again < 2; again++) assert.equal(await reachedPlainly(root, file, { dirs }), plain, `${file}, what its folder answered kept`);
    }
    // the folder swapped for a link to one outside: said after a second at most
    await fs.rename(at("a", "b"), at("a", "was"));
    await fs.symlink(path.join(temporary, "out"), at("a", "b"), "junction");
    assert.equal(await reachedPlainly(root, at("a", "b", "one.md")), false);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    assert.equal(await reachedPlainly(root, at("a", "b", "one.md"), { dirs }), false, "asked again after a second");
  }
  console.log(`links-asked: ${compared} questions the same as one note after another, ${entries} documents in the answers of one folder's`);
} finally {
  for (const runtime of runtimes) await runtime.close?.();
}
