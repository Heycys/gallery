import { openFolder, galleryText } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// Subpages' S2b (docs/folders.md "Subpages"): a page with its subpages' folder moved, deleted and put back as one, on a folder's
// runtime as the server drives it. A move in its column (the folder first, then the page; the page not moved, the folder back;
// its 撤销 bringing both back byte for byte, the order as it was), 成为子页面 (`under`: the folder made where it is not there, taken
// away again by 撤销), never into itself or its own subpages, names taken where it goes, a folder holding files of others' asked
// first, a page with no folder moved beside a folder of its stem paired with it; a delete into the system's bin (two items, one
// 撤销; one of them emptied from the bin: the other back alone, said; the bin taking one and not the other: nothing done, asked),
// Gallery's own trash (an entry of kind folder-page, put back with both, a name taken asked for another); a batch's move and
// delete with a page in it (its folder along, what is chosen in it covered, 撤销), its mixed question once; a move across
// columns (the folder an item of the batch before its page, the folder back where the page did not go); a draft subpage's
// placeholder name kept when its folder moves with its page.

const exists = (target) => fs.access(target).then(() => true, () => false);
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const caseless = process.platform === "win32" || process.platform === "darwin";
const opened = [];
const busy = () => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
// `side` with its store's `name` calls answered by `instead(real, ...args)` (a failure of the disk's, another program's write meanwhile).
const failing = (side, overrides) => ({ ...side, store: new Proxy(side.store, { get: (target, key) => (overrides[key] ? (...args) => overrides[key](target[key].bind(target), ...args) : typeof target[key] === "function" ? target[key].bind(target) : target[key]) }) });
// Every file under `root` (posix paths) with its bytes, to compare a whole before and after.
async function snapshot(root) {
  const out = {};
  const walk = async (relative) => {
    for (const entry of await fs.readdir(path.join(root, ...relative.split("/").filter(Boolean)), { withFileTypes: true })) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out[`${child}/`] = "";
        await walk(child);
      } else out[child] = (await fs.readFile(path.join(root, ...child.split("/")))).toString("base64");
    }
  };
  await walk("");
  return out;
}
const pairFiles = () => ({
  "方案.md": "# 方案\n\n见 [甲](方案/甲.md)，图 ![图](方案/assets/p.png)。\n",
  "方案/甲.md": "# 甲\n\n回 [方案](../方案.md)，看 [乙](乙.md)。\n",
  "方案/乙.md": "# 乙\n",
  "方案/assets/p.png": PNG,
  "其他.md": "# 其他\n\n见 [方案](方案.md) 和 [甲](方案/甲.md)。\n",
  "归档/旧.md": "# 旧\n",
});

try {
  // ---------- moved in its column, and its 撤销 ----------
  {
    const at = await openFolder({ files: { ...pairFiles(), "孤.md": "# 孤\n", "归档/孤/z.md": "# z\n", "单.md": "# 单\n", "丁.md": "# 丁\n" } });
    opened.push(at);
    const plan = at.idOf("方案.md");
    const first = at.idOf("方案/甲.md");
    const before = await snapshot(at.root);

    // Others' links asked about first (其他.md), once for the two; nothing moved meanwhile.
    const asked = await at.post("/__gallery/folder/move", { slug: plan, to: "归档" });
    assert.equal(asked.body?.ask, true, JSON.stringify(asked.body));
    assert.ok(asked.body.count >= 1, "其他.md links to both");
    assert.deepEqual(await snapshot(at.root), before, "a question moves nothing");
    const moved = await at.post("/__gallery/folder/move", { slug: plan, to: "归档", links: "keep" });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual(moved.body.folder, { from: "方案", to: "归档/方案" }, "the folder went with it");
    assert.deepEqual([at.idOf("归档/方案.md"), at.idOf("归档/方案/甲.md")], [plan, first], "both keep their ids");
    assert.ok(!(await exists(path.join(at.root, "方案"))) && !(await exists(path.join(at.root, "方案.md"))), "nothing left at the old place");
    assert.equal(await at.file("归档/方案.md"), pairFiles()["方案.md"], "its links into its folder lead where they did: not written");
    assert.equal(await at.file("归档/方案/甲.md"), pairFiles()["方案/甲.md"], "the subpage's link back to its page holds: not written");
    assert.ok(await exists(path.join(at.root, "归档", "方案", "assets", "p.png")), "the folder's pictures with it");
    const root = (await at.get("/__gallery/folder/tree?dir=%E5%BD%92%E6%A1%A3")).body;
    assert.deepEqual(root.documents.find((doc) => doc.id === plan)?.kids, { dir: "归档/方案", count: 2 }, "paired where it went");

    // 撤销: the two back where they were, every file as it was.
    const undone = await at.post("/__gallery/folder/unmove", { undo: moved.body.undo });
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.deepEqual(undone.body.folder, { from: "归档/方案", to: "方案" });
    assert.deepEqual(await snapshot(at.root), before, "撤销: byte for byte");
    assert.deepEqual([at.idOf("方案.md"), at.idOf("方案/甲.md")], [plan, first]);

    // Never into itself or its own subpages; nothing moved.
    for (const [body, words] of [
      [{ slug: plan, under: plan }, /自己里面/],
      [{ slug: plan, under: first }, /自己的子页面/],
      [{ slug: plan, to: "方案" }, /子页面文件夹/],
      [{ dir: "方案", under: plan }, /自己里面/],
    ]) {
      const out = await at.post("/__gallery/folder/move", { links: "keep", ...body });
      assert.equal(out.body?.reason, "inside", `${JSON.stringify(body)}: ${JSON.stringify(out.body)}`);
      assert.match(out.body.message, words);
      assert.deepEqual(await snapshot(at.root), before, `${JSON.stringify(body)}: nothing moved`);
    }

    // 成为子页面: into the page's folder, listed last there; into a page with none, the folder made and taken away again by 撤销.
    const single = at.idOf("单.md");
    const into = await at.post("/__gallery/folder/move", { slug: single, under: plan, links: "keep" });
    assert.equal(into.status, 200, JSON.stringify(into.body));
    assert.deepEqual([into.body.to, into.body.madeDir], ["方案/单.md", undefined]);
    const level = (await at.get("/__gallery/folder/tree?dir=%E6%96%B9%E6%A1%88")).body;
    assert.equal(level.documents.at(-1)?.id, single, "a page dragged in: the last of the subpages (4.9 of the plan)");
    assert.equal((await at.post("/__gallery/folder/unmove", { undo: into.body.undo })).status, 200);
    assert.equal(at.idOf("单.md"), single);
    const ding = at.idOf("丁.md");
    const made = await at.post("/__gallery/folder/move", { slug: single, under: ding, links: "keep" });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.deepEqual([made.body.to, made.body.madeDir], ["丁/单.md", "丁"], "the folder made for it");
    assert.equal((await at.post("/__gallery/folder/unmove", { undo: made.body.undo })).status, 200);
    assert.ok(!(await exists(path.join(at.root, "丁"))), "撤销 takes the folder it made away again (empty)");

    // A page with no folder moved beside a folder of its stem: moved, the two a pair there (the main session's ruling).
    const lone = await at.post("/__gallery/folder/move", { slug: at.idOf("孤.md"), to: "归档", links: "keep" });
    assert.equal(lone.status, 200, JSON.stringify(lone.body));
    assert.equal(lone.body.folder, undefined, "no folder of its own went along");
    const archive = (await at.get("/__gallery/folder/tree?dir=%E5%BD%92%E6%A1%A3")).body;
    assert.deepEqual(archive.documents.find((doc) => doc.name === "孤.md")?.kids, { dir: "归档/孤", count: 1 }, "paired with the folder beside it");

    // Where it goes has a folder of its stem: refused, nothing moved.
    await fs.mkdir(path.join(at.root, "归档", "方案"));
    const taken = await at.post("/__gallery/folder/move", { slug: plan, to: "归档", links: "keep" });
    assert.equal(taken.body?.reason, "taken", JSON.stringify(taken.body));
    assert.match(taken.body.message, /子页面文件夹放不进去/);
    assert.ok(await exists(path.join(at.root, "方案.md")) && await exists(path.join(at.root, "方案", "甲.md")), "nothing moved");
    await fs.rmdir(path.join(at.root, "归档", "方案"));
    if (caseless) {
      await fs.writeFile(path.join(at.root, "Plan.md"), "# Plan\n");
      await fs.mkdir(path.join(at.root, "Plan"));
      await fs.writeFile(path.join(at.root, "Plan", "x.md"), "# x\n");
      await fs.mkdir(path.join(at.root, "归档", "plan"));
      await at.runtime.refresh();
      const cased = await at.post("/__gallery/folder/move", { slug: at.idOf("Plan.md"), to: "归档", links: "keep" });
      assert.equal(cased.body?.reason, "taken", `a name of another case is the same name here: ${JSON.stringify(cased.body)}`);
      await fs.rmdir(path.join(at.root, "归档", "plan"));
    }
  }

  // ---------- a failure between the two: back as it was ----------
  {
    const at = await openFolder({ files: pairFiles() });
    opened.push(at);
    const plan = at.idOf("方案.md");
    const before = await snapshot(at.root);
    const life = at.runtime.lifecycle;
    const side = at.runtime.side();
    // The page's file not moved (another program holds it): its folder back where it was, said so.
    const kept = await life.move(failing(side, { rename: async () => { throw busy(); } }), { fileId: plan, to: "归档", links: "keep" });
    assert.deepEqual([kept.reason, kept.message?.text], ["busy", "「{0}」没能移动：可能正被别的程序打开着（例如 Excel），或者没有权限。什么都没动，关掉那个程序再试"], "in the reader's words");
    assert.deepEqual(await snapshot(at.root), before, "the folder put back: nothing moved");
    assert.equal(at.idOf("方案/甲.md") !== null && at.idOf("方案.md"), plan, "the records where they were");
    // gallery move's, a new name and the folders of the way in one: the same, and the folders made for it are gone again.
    const named = await life.move(failing(side, { rename: async () => { throw busy(); } }), { fileId: plan, to: "新/深", make: true, name: "方案二.md", links: "keep" });
    assert.equal(named.reason, "busy", JSON.stringify(named));
    assert.deepEqual(await snapshot(at.root), before, "no folder left behind");
    // The folder not moved (a file in it held): nothing done.
    const held = await life.move(failing(side, { renameDir: async () => { throw busy(); } }), { fileId: plan, to: "归档", links: "keep" });
    assert.equal(held.reason, "busy", JSON.stringify(held));
    assert.match(held.message.message ?? held.message, /没能移动/);
    assert.deepEqual(await snapshot(at.root), before);
    // Another program made its name where the folder goes, in the moment between the look and the rename: nothing done.
    const raced = await life.move(failing(side, { renameDir: async (real, from, to) => { await fs.mkdir(path.join(at.root, ...to.split("/")), { recursive: true }); return real(from, to); } }), { fileId: plan, to: "归档", links: "keep" });
    assert.equal(raced.reason, "taken", JSON.stringify(raced));
    await fs.rmdir(path.join(at.root, "归档", "方案"));
    assert.deepEqual(await snapshot(at.root), before, "never over another's folder");
    // The page not moved and its folder not back either (both held): said where the folder is now.
    let calls = 0;
    const stuck = await life.move(failing(side, {
      rename: async () => { throw busy(); },
      renameDir: async (real, from, to) => (++calls === 1 ? real(from, to) : false),
    }), { fileId: plan, to: "归档", links: "keep" }).catch((error) => error);
    assert.equal(stuck.reason, "left", String(stuck.message?.message ?? stuck));
    assert.ok(await exists(path.join(at.root, stuck.left)), "it is where the answer says");
  }

  // ---------- the page not moved and its folder not back, through the routes (the review of S2b: their own hooks) ----------
  {
    const files = () => ({ ...pairFiles(), "散.md": "# 散\n\n见 [其他](其他.md)。\n" });
    // The store's renames held: the page's file (`only`, else any) throws, the folder's first rename goes and none after it (back,
    // or beside its old name) does: the folder left where it went (folderBack's `left`).
    const hold = (store, only = null) => {
      const real = { rename: store.rename, renameDir: store.renameDir };
      let calls = 0;
      store.rename = async (id, to) => {
        if (only === null || id === only) throw busy();
        return real.rename.call(store, id, to);
      };
      store.renameDir = async (from, to) => (++calls === 1 ? real.renameDir.call(store, from, to) : false);
      return () => Object.assign(store, real);
    };
    const at = await openFolder({ files: files() });
    opened.push(at);
    const plan = at.idOf("方案.md");
    const [first, second] = [at.idOf("方案/甲.md"), at.idOf("方案/乙.md")];
    assert.equal((await at.post("/__gallery/folder/order", { dir: "", folders: ["方案", "归档"] })).status, 200);
    assert.equal((await at.post("/__gallery/folder/order", { dir: "方案", docs: [second, first] })).status, 200);
    const store = at.runtime.store();
    let free = hold(store);
    const single = await at.post("/__gallery/folder/move", { slug: plan, to: "归档", links: "keep", place: { docs: [plan] } });
    free();
    assert.deepEqual([single.status, single.body?.reason, single.body?.left], [409, "left", "归档/方案"], JSON.stringify(single.body));
    assert.match(single.body.message, /归档\/方案/, "said where the folder is");
    assert.deepEqual([at.idOf("方案.md"), at.idOf("归档/方案/甲.md")], [plan, first], "the page where it was, its subpages' records where their folder is");
    const order = JSON.parse(await fs.readFile(path.join(store.state, "order.json"), "utf8"));
    assert.ok(!("undefined" in order.dirs), `no level of no name: ${JSON.stringify(order.dirs)}`);
    assert.deepEqual(order.dirs["归档/方案"]?.docs, [second, first], "the subpages' order with their folder");
    assert.deepEqual(order.dirs[""]?.folders, ["归档"], "the folder out of the level it left");
    assert.equal(order.dirs["归档"], undefined, "the drop's place none of it (the page did not go there)");

    const at2 = await openFolder({ files: files() });
    opened.push(at2);
    const [loose, plan2] = [at2.idOf("散.md"), at2.idOf("方案.md")];
    const planned = await at2.post("/__gallery/folder/batch-plan", { op: "move", to: "归档", items: [{ doc: loose }, { doc: plan2 }] });
    assert.equal(planned.status, 200, JSON.stringify(planned.body));
    free = hold(at2.runtime.store(), plan2);
    const ran = await at2.post("/__gallery/folder/batch-run", { batch: planned.body.batch, links: "keep" });
    free();
    assert.equal(ran.status, 200, JSON.stringify(ran.body));
    const results = Object.fromEntries(ran.body.results.map((item) => [item.key, item]));
    assert.deepEqual([results[`doc:${loose}`].state, results[`doc:${plan2}`].state, results[`doc:${plan2}`].reason], ["done", "failed", "left"], JSON.stringify(ran.body.results));
    assert.ok(at2.idOf("归档/方案/甲.md") && at2.idOf("方案.md") === plan2, "the page where it was, the left folder's records where it is");
    assert.equal(await at2.file("归档/散.md"), "# 散\n\n见 [其他](../其他.md)。\n", "what did move: its own link written from where it stands");
    assert.equal(ran.body.undo, true, "what did move kept for 撤销");
    const undone = await at2.post("/__gallery/folder/batch-undo", { batch: planned.body.batch });
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.equal(await at2.file("散.md"), files()["散.md"], "its 撤销: back byte for byte");
  }

  // ---------- a draft subpage's name follows its first title after its page moved or was renamed ----------
  {
    const at = await openFolder({ files: { "方案.md": "# 方案\n", "归档/旧.md": "# 旧\n" } });
    opened.push(at);
    const plan = at.idOf("方案.md");
    const draft = await at.post("/__gallery/folder/new", { under: plan, format: "markdown" });
    assert.equal(draft.status, 200, JSON.stringify(draft.body));
    const draftId = draft.body.doc.id;
    assert.equal(at.runtime.store().placeholder(draftId), true);
    const moved = await at.post("/__gallery/folder/move", { slug: plan, to: "归档", links: "keep" });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(at.runtime.store().placeholder(draftId), true, "carried with its folder: still a draft by its name (S2a's review)");
    const renamed = await at.post("/__gallery/folder/rename", { slug: plan, name: "计划", links: "keep" });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal(at.runtime.store().placeholder(draftId), true, "renamed with its folder: still a draft");
    const titled = await at.runtime.lifecycle.retitle(at.runtime.side(), { fileId: draftId, stem: "第一节" });
    assert.equal(titled?.ok, true, JSON.stringify(titled));
    assert.equal(at.runtime.store().recordOf(draftId).path, "归档/计划/第一节.md", "its first title names it");
  }

  // ---------- a folder holding files of others': asked first ----------
  {
    const at = await openFolder({ files: { ...pairFiles(), "方案/code.ts": "export {};\n" } });
    opened.push(at);
    const plan = at.idOf("方案.md");
    const asked = await at.post("/__gallery/folder/move", { slug: plan, to: "归档", links: "keep" });
    assert.deepEqual([asked.body?.ask, asked.body?.folder, asked.body?.others], ["mixed", "方案", 1], JSON.stringify(asked.body));
    const alone = await at.post("/__gallery/folder/move", { slug: plan, to: "归档", links: "keep", folder: "without" });
    assert.equal(alone.status, 200, JSON.stringify(alone.body));
    assert.equal(alone.body.folder, undefined, "the page alone: its folder stays");
    assert.ok(await exists(path.join(at.root, "方案", "code.ts")));
    assert.equal((await at.post("/__gallery/folder/unmove", { undo: alone.body.undo })).status, 200);
    const trashAsk = await at.post("/__gallery/folder/trash", { slug: plan });
    assert.equal(trashAsk.body?.ask, "mixed", JSON.stringify(trashAsk.body));
    assert.ok(await exists(path.join(at.root, "方案.md")), "a question deletes nothing");
    const both = await at.post("/__gallery/folder/move", { slug: plan, to: "归档", links: "keep", folder: "with" });
    assert.deepEqual(both.body.folder, { from: "方案", to: "归档/方案" }, JSON.stringify(both.body));
    assert.ok(await exists(path.join(at.root, "归档", "方案", "code.ts")), "with it, whatever it holds");
  }

  // ---------- deleted into the system's bin, and its 撤销 ----------
  {
    const at = await openFolder({ files: pairFiles() });
    opened.push(at);
    const plan = at.idOf("方案.md");
    const ids = [plan, at.idOf("方案/甲.md"), at.idOf("方案/乙.md")];
    const before = await snapshot(at.root);
    const gone = await at.post("/__gallery/folder/trash", { slug: plan });
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
    assert.deepEqual([gone.body.where, gone.body.kind, gone.body.dir, gone.body.subpages, Boolean(gone.body.undo)], ["system", "folder-page", "方案", 2, true], JSON.stringify(gone.body));
    assert.ok(gone.body.references.links >= 1, "其他.md's links counted once for the two");
    assert.ok(!(await exists(path.join(at.root, "方案.md"))) && !(await exists(path.join(at.root, "方案"))), "both in the bin");
    for (const id of ids) assert.equal(at.runtime.store().recordOf(id)?.gone, true, `${id}: gone`);
    const back = await at.post("/__gallery/folder/unrecycle", { undo: gone.body.undo });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.deepEqual([back.body.doc?.id, back.body.dir, back.body.parted], [plan, "方案", undefined]);
    assert.deepEqual(await snapshot(at.root), before, "撤销: both back, byte for byte");
    assert.deepEqual(ids.map((id) => at.runtime.store().recordOf(id)?.gone ?? false), [false, false, false], "their records back by their ids");

    // One of the two emptied from the bin by the reader since: the other back, said.
    const again = await at.post("/__gallery/folder/trash", { slug: plan });
    const kept = at.runtime.lifecycle.undoOf(again.body.undo);
    await fs.rm(kept.pair.handle.stored, { recursive: true, force: true });
    if (kept.pair.handle.info) await fs.rm(kept.pair.handle.info, { force: true }); // emptied from the bin: its record of it too
    const half = await at.post("/__gallery/folder/unrecycle", { undo: again.body.undo });
    assert.equal(half.status, 200, JSON.stringify(half.body));
    assert.equal(half.body.parted, "folder", JSON.stringify(half.body));
    assert.match(half.body.message, /子页面文件夹已经不在系统回收站里/);
    assert.ok(await exists(path.join(at.root, "方案.md")) && !(await exists(path.join(at.root, "方案"))), "the page alone back");
  }

  // ---------- the bin taking one and not the other; Gallery's own trash ----------
  {
    const { createDocumentLifecycle } = await import("../../src/server/document-lifecycle.mjs");
    const { systemTrash } = await import("../../src/server/system-trash.mjs");
    const inner = systemTrash();
    const refuse = new Set();
    const bin = { ...inner, kind: inner.kind, put: async (target) => (refuse.has(path.basename(target)) ? { ok: false, reason: "drive" } : inner.put(target)), putMany: undefined, restore: (...args) => inner.restore(...args), available: (...args) => inner.available(...args) };
    const lifecycle = createDocumentLifecycle({ trash: bin, logger: { warn() {}, info() {}, error() {} } });
    const at = await openFolder({ files: { ...pairFiles(), "方案 2.md": "# 占\n" }, lifecycle });
    opened.push(at);
    const plan = at.idOf("方案.md");
    const before = await snapshot(at.root);
    // The page not taken: its folder out of the bin again, nothing done, the bin's question asked for the two.
    refuse.add("方案.md");
    const asked = await at.post("/__gallery/folder/trash", { slug: plan });
    assert.deepEqual([asked.body?.ask, asked.body?.reason, asked.body?.kind, asked.body?.subpages], ["confirm", "drive", "folder-page", 2], JSON.stringify(asked.body));
    assert.deepEqual(await snapshot(at.root), before, "the folder back where it was: nothing deleted");
    // Yes: one entry of Gallery's trash holding both.
    const into = await at.post("/__gallery/folder/trash", { slug: plan, gallery: true, confirm: asked.body.confirm });
    assert.equal(into.status, 200, JSON.stringify(into.body));
    assert.deepEqual([into.body.where, into.body.kind, into.body.subpages], ["gallery", "folder-page", 2]);
    assert.equal(into.body.entry.kind, "folder-page");
    assert.ok(!(await exists(path.join(at.root, "方案.md"))) && !(await exists(path.join(at.root, "方案"))));
    const entryId = into.body.entry.id.slice(into.body.entry.id.indexOf("/") + 1);
    // Something at its name now: asked for another, one both are free at.
    await fs.writeFile(path.join(at.root, "方案.md"), "# 别人的\n");
    const takenBack = await at.post("/__gallery/workspace/restore", { id: entryId });
    assert.equal(takenBack.body?.reason, "taken", JSON.stringify(takenBack.body));
    assert.equal(takenBack.body.free, "方案 3", "free for the page and its folder both (方案 2.md is taken)");
    const renamedBack = await at.post("/__gallery/workspace/restore", { id: entryId, name: takenBack.body.free });
    assert.equal(renamedBack.status, 200, JSON.stringify(renamedBack.body));
    assert.equal(renamedBack.body.dir, "方案 3");
    assert.equal(at.runtime.store().recordOf(plan).path, "方案 3.md", "the page by its id under the new name");
    // Their own links written from where they stand, as a rename of the two writes them (the review of S2b); the others' left.
    assert.equal(await at.file("方案 3.md"), "# 方案\n\n见 [甲](方案%203/甲.md)，图 ![图](方案%203/assets/p.png)。\n", "the page's links into its folder of the new name");
    assert.equal(await at.file("方案 3/甲.md"), "# 甲\n\n回 [方案](../方案%203.md)，看 [乙](乙.md)。\n", "a subpage's link back to its page of the new name, never to another's file at the old one");
    assert.equal(await at.file("方案 3/乙.md"), pairFiles()["方案/乙.md"]);
    assert.equal(await at.file("方案.md"), "# 别人的\n", "another's file at the old name untouched");
    assert.equal(await at.file("其他.md"), pairFiles()["其他.md"], "others' links left as they were");
    assert.ok(await exists(path.join(at.root, "方案 3", "assets", "p.png")));
    await fs.rm(path.join(at.root, "方案.md"));
    // The folder not taken: nothing done, asked.
    refuse.clear();
    refuse.add("方案 3");
    const folderAsk = await at.post("/__gallery/folder/trash", { slug: plan });
    assert.equal(folderAsk.body?.ask, "confirm", JSON.stringify(folderAsk.body));
    assert.ok(await exists(path.join(at.root, "方案 3.md")) && await exists(path.join(at.root, "方案 3", "甲.md")));
    // Its question's yes, part of the folder gone since: refused, nothing moved.
    await fs.rm(path.join(at.root, "方案 3", "乙.md"));
    await at.runtime.noticed(["方案 3/乙.md"]);
    const changed = await at.post("/__gallery/folder/trash", { slug: plan, gallery: true, confirm: folderAsk.body.confirm });
    assert.equal(changed.body?.reason, "changed", JSON.stringify(changed.body));
    assert.ok(await exists(path.join(at.root, "方案 3.md")));
  }

  // ---------- a batch with a page in it ----------
  {
    const at = await openFolder({ files: { ...pairFiles(), "散.md": "# 散\n" } });
    opened.push(at);
    const plan = at.idOf("方案.md");
    const first = at.idOf("方案/甲.md");
    const before = await snapshot(at.root);
    const planned = await at.post("/__gallery/folder/batch-plan", { op: "move", to: "归档", items: [{ doc: plan }, { doc: first }, { doc: at.idOf("散.md") }] });
    assert.equal(planned.status, 200, JSON.stringify(planned.body));
    const items = Object.fromEntries(planned.body.items.map((item) => [item.key, item]));
    assert.deepEqual([items[`doc:${plan}`].with, items[`doc:${plan}`].subpages, items[`doc:${first}`].covered], ["方案", 2, "方案"], JSON.stringify(planned.body.items));
    assert.equal(planned.body.impact.subpages, 2);
    const ran = await at.post("/__gallery/folder/batch-run", { batch: planned.body.batch, links: "keep" });
    assert.equal(ran.status, 200, JSON.stringify(ran.body));
    const results = Object.fromEntries(ran.body.results.map((item) => [item.key, item]));
    assert.deepEqual([results[`doc:${plan}`].state, results[`doc:${plan}`].dir, results[`doc:${first}`].state, results[`doc:${first}`].to], ["done", { from: "方案", to: "归档/方案" }, "done", "归档/方案/甲.md"], JSON.stringify(ran.body.results));
    assert.equal(at.idOf("归档/方案/甲.md"), first);
    const undone = await at.post("/__gallery/folder/batch-undo", { batch: planned.body.batch });
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.deepEqual(await snapshot(at.root), before, "a batch's 撤销: the page and its folder back, byte for byte");

    const trashPlan = await at.post("/__gallery/folder/batch-plan", { op: "trash", items: [{ doc: plan }, { doc: at.idOf("散.md") }] });
    const trashRan = await at.post("/__gallery/folder/batch-run", { batch: trashPlan.body.batch });
    const trashed = Object.fromEntries(trashRan.body.results.map((item) => [item.key, item]));
    assert.deepEqual([trashed[`doc:${plan}`].state, trashed[`doc:${plan}`].subpages], ["done", 2], JSON.stringify(trashRan.body.results));
    assert.ok(!(await exists(path.join(at.root, "方案"))), "its folder in the bin with it");
    const trashBack = await at.post("/__gallery/folder/batch-undo", { batch: trashPlan.body.batch });
    assert.equal(trashBack.status, 200, JSON.stringify(trashBack.body));
    assert.deepEqual(await snapshot(at.root), before, "both back");

    // Its folder changed since the plan: skipped.
    const later = await at.post("/__gallery/folder/batch-plan", { op: "move", to: "归档", items: [{ doc: plan }] });
    await fs.writeFile(path.join(at.root, "方案", "后来.md"), "# 后来\n");
    const skipped = await at.post("/__gallery/folder/batch-run", { batch: later.body.batch, links: "keep" });
    assert.deepEqual([skipped.body.results[0].state, skipped.body.results[0].reason], ["skipped", "changed"], JSON.stringify(skipped.body.results));
    await fs.rm(path.join(at.root, "方案", "后来.md"));

    // A folder holding files of others': asked once, then the pages alone ("without").
    await fs.writeFile(path.join(at.root, "方案", "code.ts"), "export {};\n");
    const mixedPlan = await at.post("/__gallery/folder/batch-plan", { op: "move", to: "归档", items: [{ doc: plan }] });
    assert.equal(mixedPlan.body.mixed?.[0]?.folder, "方案", JSON.stringify(mixedPlan.body));
    const mixedAsk = await at.post("/__gallery/folder/batch-run", { batch: mixedPlan.body.batch, links: "keep" });
    assert.equal(mixedAsk.body.ask, "mixed", JSON.stringify(mixedAsk.body));
    const alone = await at.post("/__gallery/folder/batch-run", { batch: mixedPlan.body.batch, links: "keep", folder: "without" });
    assert.equal(alone.body.results[0].state, "done", JSON.stringify(alone.body));
    assert.ok(await exists(path.join(at.root, "方案", "甲.md")) && await exists(path.join(at.root, "归档", "方案.md")), "the page alone moved");
  }

  // ---------- moved across columns ----------
  {
    const { createAcrossBatches } = await import("../../src/server/folder-batch-across.mjs");
    const src = await openFolder({ files: pairFiles() });
    const dst = await openFolder({ files: { "收.md": "# 收\n" }, lifecycle: src.runtime.lifecycle });
    opened.push(src, dst);
    const runtimes = new Map([[src.id, src.runtime], [dst.id, dst.runtime]]);
    const across = createAcrossBatches({ lifecycle: src.runtime.lifecycle, open: async (id) => runtimes.get(id) ?? null, logger: { warn() {} } });
    const plan = src.idOf("方案.md");
    const first = src.idOf("方案/甲.md");
    const [, planned] = await across.post({ step: "plan", from: src.id, to: dst.id, into: "", items: [{ doc: plan }] });
    assert.equal(planned.ok, true, JSON.stringify(planned));
    const folderItem = planned.items.find((item) => item.along === `doc:${plan}`);
    assert.deepEqual([planned.items.map((item) => item.key), folderItem?.path], [["dir:方案", `doc:${plan}`], "方案"], "its folder an item of its own, before it");
    const [, ran] = await across.post({ step: "run", batch: planned.batch, links: "keep" });
    assert.equal(ran.ok, true, JSON.stringify(ran));
    const page = ran.results.find((each) => each.key === `doc:${plan}`);
    assert.deepEqual([page.state, page.dir], ["done", { from: "方案", to: "方案" }], JSON.stringify(ran.results));
    assert.deepEqual([dst.idOf("方案.md"), dst.idOf("方案/甲.md")], [plan, first], "both across by their ids");
    assert.equal(await dst.file("方案/甲.md"), pairFiles()["方案/甲.md"], "the link to its page holds across: not written");
    assert.ok(await exists(path.join(dst.root, "方案", "assets", "p.png")));
    assert.ok(!(await exists(path.join(src.root, "方案"))) && !(await exists(path.join(src.root, "方案.md"))));

    // The page not across after its folder: the folder moved back, both where they were.
    const src2 = await openFolder({ files: pairFiles(), lifecycle: src.runtime.lifecycle });
    opened.push(src2);
    runtimes.set(src2.id, src2.runtime);
    const plan2 = src2.idOf("方案.md");
    const before = await snapshot(src2.root);
    const [, planned2] = await across.post({ step: "plan", from: src2.id, to: dst.id, into: "归档x", items: [{ doc: plan2 }] }).catch(() => [0, { ok: false }]);
    // 归档x is no folder of dst: refused whole (the plan checks where it goes first).
    assert.equal(planned2.ok, false);
    await dst.write("收件/x.md", "# x\n");
    const [, planned3] = await across.post({ step: "plan", from: src2.id, to: dst.id, into: "收件", items: [{ doc: plan2 }] });
    assert.equal(planned3.ok, true, JSON.stringify(planned3));
    // Another program makes the page's name where it goes once its folder is across: the page refused, the folder back.
    const realAcross = src.runtime.lifecycle.moveAcross;
    let done = 0;
    src.runtime.lifecycle.moveAcross = async (...args) => {
      const out = await realAcross(...args);
      if (++done === 1) await fs.writeFile(path.join(dst.root, "收件", "方案.md"), "# 别人的\n");
      return out;
    };
    const [, ran3] = await across.post({ step: "run", batch: planned3.batch, links: "keep" });
    src.runtime.lifecycle.moveAcross = realAcross;
    const page3 = ran3.results.find((each) => each.key === `doc:${plan2}`);
    assert.equal(page3.state, "failed", JSON.stringify(ran3.results));
    assert.deepEqual(await snapshot(src2.root), before, "its folder back where it was");
    assert.equal(await dst.file("收件/方案.md"), "# 别人的\n", "never over another's file");

    // 取消 while its folder is across (the review of S2b): the page follows it, the two one step; what is after them stays.
    const src3 = await openFolder({ files: { ...pairFiles(), "丙.md": "# 丙\n" }, lifecycle: src.runtime.lifecycle });
    opened.push(src3);
    runtimes.set(src3.id, src3.runtime);
    const [plan3, third] = [src3.idOf("方案.md"), src3.idOf("丙.md")];
    await dst.write("另/y.md", "# y\n");
    const [, planned4] = await across.post({ step: "plan", from: src3.id, to: dst.id, into: "另", items: [{ doc: plan3 }, { doc: third }] });
    assert.equal(planned4.ok, true, JSON.stringify(planned4));
    assert.deepEqual(planned4.items.map((item) => item.key), ["dir:方案", `doc:${plan3}`, `doc:${third}`], "its folder first, then it, then the rest");
    let moves = 0;
    src.runtime.lifecycle.moveAcross = async (...args) => {
      const out = await realAcross(...args);
      if (++moves === 1) assert.equal((await across.post({ step: "cancel", batch: planned4.batch }))[1].running, true);
      return out;
    };
    const [, ran4] = await across.post({ step: "run", batch: planned4.batch, links: "keep" });
    src.runtime.lifecycle.moveAcross = realAcross;
    const states = Object.fromEntries(ran4.results.map((each) => [each.key, each.state]));
    assert.deepEqual([states["dir:方案"], states[`doc:${plan3}`], states[`doc:${third}`]], ["done", "done", "cancelled"], JSON.stringify(ran4.results));
    assert.deepEqual([dst.idOf("另/方案.md"), await exists(path.join(dst.root, "另", "方案", "甲.md"))], [plan3, true], "the two across together");
    assert.ok(!(await exists(path.join(src3.root, "方案.md"))) && !(await exists(path.join(src3.root, "方案"))), "nothing of the two left behind");
    assert.equal(src3.idOf("丙.md"), third, "what was not started stays");
  }
} finally {
  for (const at of opened) await at.close().catch(() => {});
}
console.log("Checked a page with its subpages' folder moved in its column (asked once about others' links, both by their ids, their own links not written, its 撤销 byte for byte), made a subpage (listed last, a folder made and taken away again), never into itself or its subpages, names taken (another case too), a folder of its stem beside it paired, a failure between the two put back, a draft subpage's name kept, a mixed folder asked, deleted into the system's bin and back (one of the two emptied from the bin: the other back, said), the bin taking one and not the other (nothing done, asked), Gallery's own trash (one entry, a name taken asked), a batch's move and delete with its folder along and back, and a move across columns (its folder first, back where the page did not go).");
