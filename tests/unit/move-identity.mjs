import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { moveNoReplace } from "../../src/shared/files.mjs";

// The GPT cross-check of 2026-12-13, S3-6 to S3-9 (docs/folders.md "The
// lifecycle", "Dragging"): what a move takes away (a name, a copy, the original across volumes) is checked to be what the move
// made or copied right before it goes, so that a file another program wrote or put there meanwhile stays, said; and a move's
// 撤销 that fails can be tried again. Each race is made here at a fixed point (the file system's own calls wrapped, the
// registry's move wrapped), never by timing: on the code before the fix each case below loses a file or the 撤销.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-move-identity-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (target) => fs.lstat(target).then(() => true, () => false);
const readOr = (file) => fs.readFile(file, "utf8").catch(() => null);
const quiet = { warn() {}, info() {} };
const busy = () => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
// Another program's save: a new file written beside `file` and renamed over it (its inode another).
const replaced = async (file, text) => {
  const temp = `${file}.other.tmp`;
  await fs.writeFile(temp, text);
  await fs.rename(temp, file);
};
// The file system's `name` call wrapped for one case (the module's own object: src/shared/files.mjs calls through it), put back after.
async function wrapped(name, wrapper, run) {
  const original = fs[name];
  fs[name] = wrapper(original);
  try {
    return await run();
  } finally {
    fs[name] = original;
  }
}

try {
  // ---------- S3-6: moveNoReplace, its old name taken away only while it is the file the new name links ----------
  {
    const dir = path.join(temporary, "link");
    await fs.mkdir(dir, { recursive: true });
    const from = path.join(dir, "from.md");
    const to = path.join(dir, "to.md");
    const reset = async () => {
      for (const name of await fs.readdir(dir)) await fs.rm(path.join(dir, name), { force: true });
      await fs.writeFile(from, "OLD");
    };
    // `from` held (EBUSY) the first `times` times it is taken away; `meanwhile` done as it is held the first time.
    const holding = (times, meanwhile) => (unlink) => {
      let calls = 0;
      return async (file, ...rest) => {
        if (path.resolve(String(file)) === from) {
          calls++;
          if (calls === 1 && meanwhile) await meanwhile();
          if (calls <= times) throw busy();
        }
        return unlink(file, ...rest);
      };
    };

    // Nothing in the way: moved, one name.
    await reset();
    await moveNoReplace(from, to);
    assert.deepEqual([await readOr(from), await readOr(to), Number((await fs.stat(to)).nlink)], [null, "OLD", 1], "moved: its old name gone");

    // The old name held once, and another program writes a new file there meanwhile (its save renamed over it): the new file is
    // not the one linked, so it is never taken away; the move done (the new name holds the file moved), both there.
    await reset();
    const left = await wrapped("unlink", holding(1, () => replaced(from, "NEW")), () => moveNoReplace(from, to));
    assert.deepEqual([await readOr(from), await readOr(to)], ["NEW", "OLD"], "the file written at the old name meanwhile kept (S3-6 replaceFrom)");
    assert.equal(left?.left, "changed", `said: the old name holds another file now (${JSON.stringify(left)})`);

    // The old name held every time, and another program puts a new file at the new name meanwhile: the move given up, the new
    // name not taken away (it is that program's file now), the original where it was.
    await reset();
    await assert.rejects(wrapped("unlink", holding(Infinity, () => replaced(to, "NEW")), () => moveNoReplace(from, to)), { code: "EBUSY" });
    assert.deepEqual([await readOr(from), await readOr(to)], ["OLD", "NEW"], "the file put at the new name meanwhile kept (S3-6 replaceTo)");

    // The old name taken away by another program while it is held (moved or deleted there): the new name the file's, kept; moved.
    await reset();
    await wrapped("unlink", holding(1, () => fs.rm(from)), () => moveNoReplace(from, to));
    assert.deepEqual([await readOr(from), await readOr(to)], [null, "OLD"], "the old name gone meanwhile: the file at its new name kept");

    // Held every time, nothing else: the new name taken away again (it is still the same file), the original as it was.
    await reset();
    await assert.rejects(wrapped("unlink", holding(Infinity), () => moveNoReplace(from, to)), { code: "EBUSY" });
    assert.deepEqual([await readOr(from), await exists(to), Number((await fs.stat(from)).nlink)], ["OLD", false, 1], "held: given up, as it was");

    // A name the disk does not say of right after the link (docs/folders.md "Three answers"): not gone, no other file; looked at again.
    // Never are both names left: the file is under one of them, as its error or its answer says.
    const EPERM = () => Object.assign(new Error("EPERM: operation not permitted, lstat"), { code: "EPERM" });
    const unsaidAfterLink = async (target, times, what = moveNoReplace) => {
      let made = false;
      let left = times;
      return wrapped("link", (link) => async (...args) => { await link(...args); made = true; }, () => wrapped("lstat", (lstat) => async (each, ...rest) => {
        if (made && path.resolve(String(each)) === target && left-- > 0) throw EPERM();
        return lstat(each, ...rest);
      }, () => what(from, to).then((done) => ({ done }), (error) => ({ code: error.code }))));
    };
    for (const [name, target, times, expected] of [
      ["the new name once", to, 1, { done: undefined }], ["the old name once", from, 1, { done: undefined }],
      ["the new name never", to, Infinity, { done: undefined }], ["the old name never", from, Infinity, { code: "UNSAID" }],
    ]) {
      await reset();
      const answer = await unsaidAfterLink(target, times);
      assert.deepEqual(answer, expected, `${name}: ${JSON.stringify(answer)}`);
      const moved = !("code" in expected);
      assert.deepEqual([await readOr(from), await readOr(to)], moved ? [null, "OLD"] : ["OLD", null], `${name}: under one name`);
      assert.equal(Number((await fs.stat(moved ? to : from)).nlink), 1, name);
    }
    // The old name before anything is done: looked at again too; never, nothing done.
    for (const [times, expected, at] of [[1, { done: undefined }, [null, "OLD"]], [Infinity, { code: "UNSAID" }, ["OLD", null]]]) {
      await reset();
      let left = times;
      const answer = await wrapped("lstat", (lstat) => async (each, ...rest) => { if (path.resolve(String(each)) === from && left-- > 0) throw EPERM(); return lstat(each, ...rest); }, () => moveNoReplace(from, to).then((done) => ({ done }), (error) => ({ code: error.code })));
      assert.deepEqual([answer, await readOr(from), await readOr(to)], [expected, ...at]);
    }
    await fs.rm(from, { force: true });
    await assert.rejects(moveNoReplace(from, to), { code: "ENOENT" });
    // Another file at the old name by then, the new name never said: left there, said.
    await reset();
    const renewed = await unsaidAfterLink(to, Infinity, async (...names) => {
      const moving = moveNoReplace(...names);
      setTimeout(() => replaced(from, "NEW"), 200);
      return moving;
    });
    assert.deepEqual([renewed.done?.left, await readOr(from), await readOr(to)], ["changed", "NEW", "OLD"]);
    // A folder, and a disk of no hard links: a new name that is never said is not free, nothing done.
    await reset();
    const [folderFrom, folderTo] = [path.join(dir, "from"), path.join(dir, "to")];
    await fs.mkdir(folderFrom);
    const silent = (target, run) => wrapped("lstat", (lstat) => async (each, ...rest) => { if (path.resolve(String(each)) === target) throw EPERM(); return lstat(each, ...rest); }, run);
    await assert.rejects(silent(folderTo, () => moveNoReplace(folderFrom, folderTo)), { code: "UNSAID" });
    await assert.rejects(silent(to, () => wrapped("link", () => async () => { throw Object.assign(new Error("ENOTSUP"), { code: "ENOTSUP" }); }, () => moveNoReplace(from, to))), { code: "UNSAID" });
    assert.deepEqual([await exists(folderFrom), await exists(folderTo), await readOr(from), await exists(to)], [true, false, "OLD", false]);
    await fs.rmdir(folderFrom);
  }

  // ---------- S3-7, S3-8: a move into another folder across volumes ----------
  const files = sharedFileRegistry();
  const states = createDocumentStates();
  const opened = [];
  // A folder of these files and its runtime (no watcher), on `lifecycle`.
  async function folder(name, contents, lifecycle) {
    const root = path.join(temporary, name);
    for (const [relative, text] of Object.entries(contents)) await write(path.join(root, ...relative.split("/")), text);
    const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, `${name}-state`), watch: false, logger: quiet, lifecycle });
    await runtime.ready;
    opened.push(runtime);
    const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
    return { root, id: runtime.id, side: () => runtime.side(), idAt, at: (relative) => path.join(root, ...relative.split("/")) };
  }
  const exdev = () => Promise.reject(Object.assign(new Error("EXDEV: cross-device link not permitted"), { code: "EXDEV" }));
  // The registry, its move wrapped: `during(call)` done as a record moves (between the copy published and the original taken
  // away); `fail` throws after it, as a registry that cannot write its shard.
  const registry = (during, { fail = false } = {}) => new Proxy(files, {
    get(target, name) {
      if (name === "move") {
        return async (...args) => {
          await during();
          if (fail) throw Object.assign(new Error("EIO: i/o error, write"), { code: "EIO" });
          return target.move(...args);
        };
      }
      const value = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  let step = async () => {};
  const across = createDocumentLifecycle({ files: registry(() => step()), states, logger: quiet, rename: exdev });
  const failingAcross = createDocumentLifecycle({ files: registry(() => step(), { fail: true }), states, logger: quiet, rename: exdev });
  const source = await folder("src", { "a.md": "# A\n\nOLD\n", "b.md": "# B\n\nOLD\n", "c.md": "# C\n\nOLD\n", "d.md": "# D\n\nOLD\n", "x.md": "# X\n\nOLD\n", "y.md": "# Y\n\nOLD\n", "资料/e.md": "# E\n\n![外](../外.png)\n", "外.png": "picture", "盒/一.md": "# 一\n", "盒/子/二.md": "# 二\n", "只读/r.md": "# R\n" }, across);
  const target = await folder("dst", { "已有.md": "# 已有\n" }, across);

  // S3-7 rollback: the copy published at its name, another program writes a new file there, then the record cannot move: the
  // move undone, the new file at the new name never taken away (it is not the copy), the original as it was.
  {
    const a = source.idAt("a.md");
    step = () => replaced(target.at("a.md"), "# A\n\nNEW at the new place\n");
    const failed = await failingAcross.moveAcross(source.side(), target.side(), { fileId: a, to: "" });
    assert.deepEqual([failed.ok, failed.reason], [false, "move"], JSON.stringify(failed));
    assert.equal(await readOr(source.at("a.md")), "# A\n\nOLD\n", "the original as it was");
    assert.equal(await readOr(target.at("a.md")), "# A\n\nNEW at the new place\n", "the file written at the new place meanwhile kept (S3-7 rollback)");
    assert.equal(files.get(a).folderId, source.id.slice(3), "its record where it was");
    assert.match(failed.message.message ?? String(failed.message), /a\.md/, `the file left there said: ${JSON.stringify(failed.message)}`);
    await fs.rm(target.at("a.md"), { force: true });
  }
  // The same, the copy rewritten in place (its size and time as they were): what it holds told, kept.
  {
    const b = source.idAt("b.md");
    step = async () => {
      const file = target.at("b.md");
      const stat = await fs.stat(file);
      const handle = await fs.open(file, "r+");
      await handle.write("# B\n\nNEW\n", 0);
      await handle.close();
      await fs.utimes(file, stat.atime, stat.mtime);
    };
    const failed = await failingAcross.moveAcross(source.side(), target.side(), { fileId: b, to: "" });
    assert.equal(failed.ok, false, JSON.stringify(failed));
    assert.equal(await readOr(target.at("b.md")), "# B\n\nNEW\n", "a copy written over in place meanwhile kept");
    assert.equal(await readOr(source.at("b.md")), "# B\n\nOLD\n");
    await fs.rm(target.at("b.md"), { force: true });
  }
  // Nothing written meanwhile, the record cannot move: the copy taken away, nothing left in the other folder.
  {
    step = async () => {};
    const failed = await failingAcross.moveAcross(source.side(), target.side(), { fileId: source.idAt("b.md"), to: "" });
    assert.equal(failed.ok, false);
    assert.deepEqual((await fs.readdir(target.root)).sort(), ["已有.md"], "the copy taken away: nothing of it left");
    // A folder (its picture copied into it after it is published): the picture and the folder made for it, then the folder.
    const folderFailed = await failingAcross.moveAcross(source.side(), target.side(), { dir: "资料", to: "", links: "keep" });
    assert.deepEqual([folderFailed.ok, folderFailed.reason], [false, "move"], JSON.stringify(folderFailed));
    assert.deepEqual((await fs.readdir(target.root)).sort(), ["已有.md"], "a folder's copy taken away whole, its picture first");
    assert.equal(await readOr(source.at("资料/e.md")), "# E\n\n![外](../外.png)\n");
  }

  // S3-7 gone: the copy published, the record moved, and another program takes the copy away before the original goes: the
  // original never taken away (it is all there is of it), the move undone.
  {
    const c = source.idAt("c.md");
    let once = true;
    step = async () => {
      if (once) await fs.rm(target.at("c.md"));
      once = false;
    };
    const done = await across.moveAcross(source.side(), target.side(), { fileId: c, to: "" });
    assert.equal(await readOr(source.at("c.md")), "# C\n\nOLD\n", `the original kept: its copy gone meanwhile (S3-7 gone): ${JSON.stringify(done)}`);
    assert.equal(done.ok, false, JSON.stringify(done));
    assert.equal(files.get(c).folderId, source.id.slice(3), "its record back where the file is");
  }

  // S3-8: the original rewritten in place after its copy was checked, its size and time as they were (a program that keeps a
  // file's time): its bytes told, never taken away, both said.
  {
    const d = source.idAt("d.md");
    const file = source.at("d.md");
    await fs.utimes(file, 1700000000, 1700000000);
    const before = await fs.stat(file, { bigint: true });
    let once = true;
    step = async () => {
      if (!once) return;
      once = false;
      const handle = await fs.open(file, "r+");
      await handle.write("# D\n\nNEW\n", 0);
      await handle.close();
      await fs.utimes(file, 1700000000, 1700000000);
    };
    const done = await across.moveAcross(source.side(), target.side(), { fileId: d, to: "" });
    const after = await fs.stat(file, { bigint: true }).catch(() => null);
    if (after) assert.deepEqual([after.ino, after.size, after.mtimeNs], [before.ino, before.size, before.mtimeNs], "the case as meant: inode, size and time as they were");
    assert.equal(await readOr(file), "# D\n\nNEW\n", `the original written meanwhile kept (S3-8 sameMeta): ${JSON.stringify(done)}`);
    assert.deepEqual([done.ok, done.kept], [true, "changed"], JSON.stringify(done));
    assert.equal(await readOr(target.at("d.md")), "# D\n\nOLD\n", "the copy as it was checked");
  }
  // The review of this part (2026-12-13), its first finding: the copy published at its name, the original taken away by another
  // program meanwhile, then the record cannot move: the copy is all there is of it now, so the move's undoing keeps it (its path
  // in `left`, said), never taking it back by its digest alone (S3-7's 失败点表: 移走源时，不能保证还有可用原件).
  {
    const x = source.idAt("x.md");
    step = () => fs.rm(source.at("x.md"));
    const failed = await failingAcross.moveAcross(source.side(), target.side(), { fileId: x, to: "" });
    assert.deepEqual([failed.ok, failed.reason], [false, "move"], JSON.stringify(failed));
    assert.equal(await readOr(source.at("x.md")), null, "the case as meant: the original gone meanwhile");
    assert.equal(await readOr(target.at("x.md")), "# X\n\nOLD\n", `the copy kept: the original gone meanwhile, it is all there is (S3-7 rollback, the original gone): ${JSON.stringify(failed)}`);
    assert.deepEqual(failed.left, ["x.md"], "its path said");
    assert.match(failed.message.message ?? String(failed.message), /不见了/, `said where it is: ${JSON.stringify(failed.message)}`);
    await fs.rm(target.at("x.md"), { force: true });
  }
  // The same, the original written meanwhile (another program's save): the copy, the bytes as they were before that save, kept
  // too (both there, said), never taken for one the original holds.
  {
    const y = source.idAt("y.md");
    step = () => replaced(source.at("y.md"), "# Y\n\nNEW at the old place\n");
    const failed = await failingAcross.moveAcross(source.side(), target.side(), { fileId: y, to: "" });
    assert.deepEqual([failed.ok, failed.reason], [false, "move"], JSON.stringify(failed));
    assert.equal(await readOr(source.at("y.md")), "# Y\n\nNEW at the old place\n", "the original as written meanwhile");
    assert.equal(await readOr(target.at("y.md")), "# Y\n\nOLD\n", `the copy kept: the original no longer what was copied: ${JSON.stringify(failed)}`);
    assert.deepEqual(failed.left, ["y.md"], "its path said");
    assert.match(failed.message.message ?? String(failed.message), /两边各有一份/, `said: ${JSON.stringify(failed.message)}`);
    await fs.rm(target.at("y.md"), { force: true });
  }
  // Its second finding: a folder across volumes, a file another program (an Agent) writes into the original after the last look
  // at it and before it is taken away: never taken with it (the original taken away entry by entry, each only while it is what
  // was copied, a folder by rmdir: one still holding something stays), the move done, `kept: "partial"`, said.
  {
    step = async () => {};
    const box = source.at("盒");
    let once = true;
    // Each call that takes something away, wrapped: the first one at or below the original folder writes the new file first.
    const first = (call) => async (file, ...rest) => {
      const at = path.resolve(String(file));
      if (once && (at === box || at.startsWith(`${box}${path.sep}`))) {
        once = false;
        await fs.writeFile(path.join(box, "agent-new.md"), "# 新\n");
      }
      return call(file, ...rest);
    };
    const done = await wrapped("rm", first, () => wrapped("unlink", first, () => wrapped("rmdir", first, () => across.moveAcross(source.side(), target.side(), { dir: "盒", to: "", links: "keep" }))));
    assert.equal(once, false, "the case as meant: a file written as the original is taken away");
    assert.equal(await readOr(path.join(box, "agent-new.md")), "# 新\n", `the file written into the original after the last look kept: ${JSON.stringify(done)}`);
    assert.deepEqual([done.ok, done.kept], [true, "partial"], JSON.stringify(done));
    assert.deepEqual([await readOr(target.at("盒/一.md")), await readOr(target.at("盒/子/二.md"))], ["# 一\n", "# 二\n"], "the folder moved");
    assert.deepEqual([await exists(path.join(box, "一.md")), await exists(path.join(box, "子"))], [false, false], "what was copied taken away");
  }
  // Taken away entry by entry, a read-only file of the original is taken too (as fs.rm took it): the move clean.
  {
    await fs.chmod(source.at("只读/r.md"), 0o444);
    const done = await across.moveAcross(source.side(), target.side(), { dir: "只读", to: "", links: "keep" });
    assert.deepEqual([done.ok, done.kept], [true, null], JSON.stringify(done));
    assert.equal(await exists(source.at("只读")), false, "the original folder taken away, its read-only file too");
    assert.equal(await readOr(target.at("只读/r.md")), "# R\n");
    await fs.chmod(target.at("只读/r.md"), 0o666);
  }
  for (const runtime of opened) await runtime.close().catch(() => {});

  // ---------- S3-9: a move's 撤销 that fails is kept, to be tried again ----------
  {
    const root = path.join(temporary, "drag");
    await write(path.join(root, "a.md"), "# A\n");
    await write(path.join(root, "sub", "b.md"), "# B\n");
    const TOKEN = "e".repeat(32);
    const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state: path.join(temporary, "drag-state"), watch: false, token: TOKEN, logger: quiet });
    await runtime.ready;
    const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
    try {
      const id = runtime.store().list().find((doc) => doc.path === "a.md").id;
      const moved = await post("/__gallery/folder/move", { slug: id, to: "sub" });
      assert.equal(moved.status, 200, JSON.stringify(moved.body));
      // The moved file cannot be moved back now (a second name of it, which no move takes along: as a file another program holds).
      const second = path.join(temporary, "drag-second-name.md");
      await fs.link(path.join(root, "sub", "a.md"), second);
      const failed = await post("/__gallery/folder/unmove", { undo: moved.body.undo });
      assert.equal(failed.body.ok, false, JSON.stringify(failed.body));
      assert.equal(failed.body.retry, true, `said it can be tried again: ${JSON.stringify(failed.body)}`);
      assert.ok(await exists(path.join(root, "sub", "a.md")), "nothing moved");
      await fs.unlink(second);
      const again = await post("/__gallery/folder/unmove", { undo: moved.body.undo });
      assert.equal(again.status, 200, `the same 撤销 tried again (S3-9): ${JSON.stringify(again.body)}`);
      assert.equal(await readOr(path.join(root, "a.md")), "# A\n", "moved back");
      assert.equal((await post("/__gallery/folder/unmove", { undo: moved.body.undo })).status, 404, "done: once");
    } finally {
      server.close();
      await runtime.close().catch(() => {});
    }
  }
  await files.flush().catch(() => {});
  console.log("Checked what a move takes away (S3-6 to S3-9 of the 2026-12-13 cross-check): moveNoReplace's old name only while it is the file linked, its new name only while it is still that file; across volumes the copy taken back only while it is what was copied and the original still holds it (gone or written meanwhile: the copy kept, said), the original taken away only while its copy is at its name and its bytes are what was copied, entry by entry as its last look saw it (a file written into a folder after that look kept, a read-only one taken); a failed 撤销 kept to be tried again.");
} finally {
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
