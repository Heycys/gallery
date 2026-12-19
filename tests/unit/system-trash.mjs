import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { moveNoReplace } from "../../src/server/document-writes.mjs";
import { REASONS, residentShell, systemTrash, windowsHelper } from "../../src/server/system-trash.mjs";
import { fitsGallery, releaseTrashEntry } from "../../src/server/trash-policy.mjs";

// 3p's system recycle bin and its review (H1, M1; docs/folders.md "The lifecycle"): never the user's real bin in a test (the
// tests' folder bin, GALLERY_SYSTEM_TRASH, or "off"). moveNoReplace (a file by a hard link, never over one; a folder by a rename,
// never over one), the folder bin's put and restore (back never over a file that came at the old path), the reasons said, and on
// Windows the helper's checks and its refusal without the bin: a UNC path (\\localhost\<drive>$\…, no bin there) is said a
// network one by available(), and the helper's Recycle() past the checks is refused by its sink (PreDeleteItem: no
// TSF_DELETE_RECYCLE_IF_POSSIBLE), the file still there. Nothing here deletes into the real bin. trash-many: putMany by one
// PowerShell a block of 16 (an executor of the test's counts them and answers for them: ⌈N/16⌉, no path in a command line, each
// item's answer its own, one never told `shell`, one not there never given, stopped between two), and three UNC paths by one real
// PowerShell, each refused as a network one by its Check() before anything is recycled. tree-place (the user's 2026-12-17 item 36):
// the resident PowerShell (residentShell) by a fake child of the test's (one started for many questions, each answer its own by
// its id, one stopping half way answered `shell` and the next starting another, one that does not load passed over: the bin then a
// PowerShell of its own each, a question past its time stopped), systemTrash's put and putMany through it (none of the test's
// executor run), and on Windows the real one with UNC paths alone: started once, a check, a check of its place alone (volume) and a
// put of a UNC path refused as a network one, the file still there.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-system-trash-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (target) => fs.access(target).then(() => true, () => false);

try {
  assert.ok(process.env.GALLERY_SYSTEM_TRASH && !["off", ""].includes(process.env.GALLERY_SYSTEM_TRASH), "the tests' bin is a folder (workspace-env.mjs)");
  assert.deepEqual([...REASONS], ["network", "drive", "policy", "nuke", "size", "cloud", "long", "refused", "check", "missing", "shell", "off"]);

  // A page and its subpages share a budget; clearing keeps the archive recoverable.
  // The macOS adapter is exercised with a private home, never the desktop's trash.
  {
    const home = path.join(temporary, "mac-home");
    const archive = path.join(home, "gallery", "trash", "abc-123");
    const doc = path.join(archive, "item", "note.md");
    const children = path.join(archive, "item", "note");
    const sub = path.join(children, "inner.bin");
    await write(doc, "a");
    await write(sub, "");
    await fs.truncate(sub, 10 * 1024 * 1024);
    assert.equal(await fitsGallery(0, doc), false);
    assert.equal(await fitsGallery(10, children), true);
    assert.equal(await fitsGallery(10, doc, children), false);
    assert.equal(await fitsGallery(100, doc, children), true);
    const off = systemTrash({ env: { GALLERY_SYSTEM_TRASH: "off" } });
    assert.equal((await releaseTrashEntry(archive, off))[0], 409);
    assert.equal(await fs.readFile(doc, "utf8"), "a", "a refusal keeps the only copy");
    const mac = systemTrash({ platform: "darwin", env: {}, home });
    assert.equal((await releaseTrashEntry(archive, mac))[0], 200);
    assert.ok(await exists(path.join(home, ".Trash", "abc-123", "item", "note.md")));
    assert.ok(!await exists(archive));
  }

  // ---------- moveNoReplace ----------
  {
    const a = path.join(temporary, "move", "a.md");
    const b = path.join(temporary, "move", "b.md");
    await write(a, "A");
    const before = await fs.stat(a, { bigint: true });
    await moveNoReplace(a, b);
    const after = await fs.stat(b, { bigint: true });
    assert.ok(!(await exists(a)) && (await fs.readFile(b, "utf8")) === "A", "moved");
    assert.deepEqual([after.ino, after.birthtimeNs, after.nlink], [before.ino, before.birthtimeNs, 1n], "the same file (its inode, its time of making), one name");
    await write(a, "another");
    await assert.rejects(moveNoReplace(a, b), { code: "EEXIST" }, "a file there: refused");
    assert.deepEqual([await fs.readFile(a, "utf8"), await fs.readFile(b, "utf8")], ["another", "A"], "neither written over");
    const d1 = path.join(temporary, "move", "d1");
    const d2 = path.join(temporary, "move", "d2");
    await write(path.join(d1, "x.md"), "x");
    await write(path.join(d2, "y.md"), "y");
    await assert.rejects(moveNoReplace(d1, d2), { code: "EEXIST" }, "a folder there: refused");
    assert.ok((await exists(path.join(d1, "x.md"))) && (await exists(path.join(d2, "y.md"))));
    await moveNoReplace(d1, path.join(temporary, "move", "d3"));
    assert.ok(await exists(path.join(temporary, "move", "d3", "x.md")), "a folder moved");
  }

  // ---------- the folder bin (the tests'): put, back, never over a file ----------
  {
    const bin = systemTrash({ env: { GALLERY_SYSTEM_TRASH: path.join(temporary, "bin") } });
    assert.equal(bin.kind, "folder");
    const file = path.join(temporary, "work", "doc.md");
    await write(file, "# doc\n");
    const put = await bin.put(file);
    assert.equal(put.ok, true, JSON.stringify(put));
    assert.ok(!(await exists(file)) && (await exists(put.handle.stored)), "in the bin");
    await write(file, "# a new one made meanwhile\n");
    assert.deepEqual(await bin.restore(put.handle), { ok: false, reason: "taken" }, "its old path taken: refused");
    assert.equal(await fs.readFile(file, "utf8"), "# a new one made meanwhile\n", "the new file never written over");
    await fs.rm(file);
    assert.deepEqual(await bin.restore(put.handle), { ok: true });
    assert.equal(await fs.readFile(file, "utf8"), "# doc\n", "back");
    assert.deepEqual(await bin.restore(put.handle), { ok: false, reason: "gone" });
    const off = systemTrash({ env: { GALLERY_SYSTEM_TRASH: "off" } });
    assert.deepEqual(await off.put(file), { ok: false, reason: "off" });
  }

  // ---------- Windows: the helper's checks and its refusal, without the bin ----------
  if (process.platform === "win32") {
    const real = systemTrash({ platform: "win32", env: {} });
    assert.equal(real.kind, "windows");
    const drive = path.parse(temporary).root.slice(0, 1);
    const local = path.join(temporary, "unc", "sink.md");
    await write(local, "sink test\n");
    const unc = `\\\\localhost\\${drive}$${local.slice(2)}`;
    assert.deepEqual(await real.available(path.join(temporary, "unc", "none.md")), { ok: false, reason: "missing" });
    if (await exists(unc)) {
      assert.deepEqual(await real.available(unc), { ok: false, reason: "network" }, "a UNC path: a network one, no bin");
      // The helper's Recycle() past the checks: its sink refuses, nothing deleted (and a network path has no bin to reach).
      const dll = path.join(os.tmpdir(), `gallery-recycle-${windowsHelper.hash}.dll`);
      assert.ok(await exists(dll), "the helper compiled once, kept by its source's hash");
      const script = path.join(temporary, "sink.ps1");
      await fs.writeFile(script, `Add-Type -Path '${dll}'\n[GalleryRecycle.Recycler]::Recycle('${unc}')\n`);
      const said = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-STA", "-File", script], { encoding: "utf8" }).trim();
      assert.equal(said, "refused", "the system would not recycle it: refused by the sink");
      assert.equal(await fs.readFile(local, "utf8"), "sink test\n", "nothing deleted");
      // trash-many: several UNC paths by one real PowerShell (WINDOWS_PUT_MANY): each said a network one by its Check(), never
      // given to Recycle(), every file still there.
      const many = [];
      for (const name of ["一.md", "二 空格.md", "three.md"]) {
        const file = path.join(temporary, "unc", name);
        await write(file, `${name}\n`);
        many.push({ file, unc: `\\\\localhost\\${drive}$${file.slice(2)}` });
      }
      let shells = 0;
      const counted = systemTrash({ platform: "win32", env: {}, run: (file, args, options) => {
        shells++;
        return new Promise((resolve) => execFile(file, args, options, (error, stdout, stderr) => resolve({ error, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") })));
      } });
      const answers = await counted.putMany(many.map(({ unc }) => unc));
      assert.deepEqual(answers, many.map(() => ({ ok: false, reason: "network" })), JSON.stringify(answers));
      assert.equal(shells, 1, "three paths, one PowerShell");
      for (const { file } of many) assert.ok(await exists(file), `${file} still there`);
      // tree-place: the resident, real: started once; a check, its place alone, a put of a UNC path refused as a network one by its
      // Check() before anything is recycled; the file still there.
      const resident = residentShell();
      const kept = systemTrash({ platform: "win32", env: {}, shell: resident });
      assert.equal(await kept.warm(), true, "started");
      assert.deepEqual(await kept.available(path.join(temporary, "unc", "none.md")), { ok: false, reason: "missing" });
      assert.deepEqual(await kept.available(unc), { ok: false, reason: "network" });
      const place = await kept.available(path.join(temporary, "unc"), { volume: true });
      assert.ok(place.ok || REASONS.includes(place.reason), JSON.stringify(place));
      assert.deepEqual(await kept.put(many[0].unc), { ok: false, reason: "network" });
      assert.deepEqual(await kept.putMany(many.map(({ unc }) => unc)), many.map(() => ({ ok: false, reason: "network" })));
      assert.equal(resident.starts(), 1, "one PowerShell for all of it");
      for (const { file } of many) assert.ok(await exists(file), `${file} still there`);
      resident.close();
    } else console.log("system-trash: no \\\\localhost\\<drive>$ share here: the UNC checks skipped");
  }

  // ---------- tree-place: the resident PowerShell, by a fake child (never PowerShell, never the bin) ----------
  {
    // A child of the test's: `ready` its first line (or a failure), each question answered by `answer(question)` (null: never).
    const children = [];
    const fake = ({ ready = { ready: true }, answer = (question) => ({ ok: true, op: question.op }) } = {}) => (file, args, options) => {
      const child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.killed = false;
      child.kill = () => { if (child.killed) return; child.killed = true; setImmediate(() => child.emit("exit", null, "SIGTERM")); };
      child.unref = () => {};
      child.asked = [];
      child.file = file;
      child.args = args;
      children.push(child);
      let rest = "";
      child.stdin.setEncoding("utf8");
      child.stdin.on("data", (chunk) => {
        const lines = (rest + chunk).split("\n");
        rest = lines.pop();
        for (const line of lines) {
          const question = JSON.parse(line);
          child.asked.push(question);
          const told = answer(question, child);
          if (told) child.stdout.write(`${JSON.stringify({ id: question.id, ...told })}\r\n`);
        }
      });
      setImmediate(() => child.stdout.write(`WARNING: a line of PowerShell's\r\n${JSON.stringify(ready)}\r\n`));
      return child;
    };
    const shell = residentShell({ start: fake({ answer: (question) => (question.op === "put" ? { ok: false, reason: "network" } : { ok: true }) }) });
    assert.deepEqual(await shell.ask("check", "C:\\x\\一.md"), { ok: true });
    assert.deepEqual(await shell.ask("volume", "C:\\x"), { ok: true });
    assert.deepEqual(await shell.ask("put", "C:\\x\\二.md"), { ok: false, reason: "network" });
    assert.equal(shell.starts(), 1, "one started for many questions");
    const [first] = children;
    assert.deepEqual(first.asked.map((question) => [question.op, question.path]), [["check", "C:\\x\\一.md"], ["volume", "C:\\x"], ["put", "C:\\x\\二.md"]], "each question its line, the names as they are");
    assert.ok(first.args.includes("-File") && !first.args.some((arg) => arg.includes("一")), "no path in its command line");
    // Asked at once: one at a time, each answer its own.
    const both = await Promise.all([shell.ask("check", "C:\\a"), shell.ask("put", "C:\\b")]);
    assert.deepEqual(both, [{ ok: true }, { ok: false, reason: "network" }]);
    shell.close();
    assert.ok(first.killed, "closed: stopped");

    // One stopping half way: that question `shell` (the lifecycle's UNSURE), the next one another PowerShell.
    children.length = 0;
    const stopping = residentShell({ start: fake({ answer: (question, child) => { if (question.path === "C:\\stop") { child.kill(); return null; } return { ok: true, stored: "C:\\$Recycle.Bin\\$R1" }; } }) });
    assert.equal((await stopping.ask("put", "C:\\stop")).reason, "shell", "stopped half way: shell");
    assert.deepEqual(await stopping.ask("put", "C:\\next"), { ok: true, stored: "C:\\$Recycle.Bin\\$R1" });
    assert.equal(stopping.starts(), 2, "another started");
    stopping.close();
    // One past its time: stopped, `shell`.
    const slow = residentShell({ start: fake({ answer: () => null }) });
    const late = await slow.ask("check", "C:\\slow", { timeout: 200 });
    assert.deepEqual([late.ok, late.reason], [false, "shell"]);
    assert.ok(children.at(-1).killed, "past its time: stopped");
    slow.close();
    // One whose helper does not load: no question asked of it (null), passed over for a while.
    const broken = residentShell({ start: fake({ ready: { ready: false, message: "Add-Type failed" } }) });
    assert.equal(await broken.ask("check", "C:\\x"), null, "could not start: null");
    assert.equal(broken.usable(), false, "passed over");
    assert.equal(await broken.warm(), false);
    assert.equal(await broken.ask("check", "C:\\y"), null, "still passed over: none started again");
    assert.equal(broken.starts(), 1);
    // Its start throwing (no powershell.exe): the same.
    const none = residentShell({ start: () => { throw Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }); } });
    assert.equal(await none.ask("check", "C:\\x"), null);
    assert.equal(none.starts(), 0);

    // systemTrash through it: put and putMany by the resident, none of the test's executor run; one it could not start: a
    // PowerShell of its own each, as before.
    const ran = [];
    const run = async (file, args, options) => { ran.push(options.env.GALLERY_TRASH_LIST ? "many" : "one"); return { error: null, stdout: '{"ok":false,"reason":"network"}\r\n', stderr: "" }; };
    children.length = 0;
    const via = residentShell({ start: fake({ answer: (question) => (question.op === "put" ? { ok: false, reason: "refused" } : { ok: true }) }) });
    const bin = systemTrash({ platform: "win32", env: {}, run, shell: via });
    const one = path.join(temporary, "resident", "一.md");
    await write(one, "one\n");
    const others = [1, 2, 3].map((at) => path.join(temporary, "resident", `${at}.md`));
    for (const each of others) await write(each, "x\n");
    assert.deepEqual(await bin.available(one), { ok: true });
    assert.deepEqual(await bin.available(path.dirname(one), { volume: true }), { ok: true });
    assert.equal(children[0].asked.at(-1).op, "volume", "the place alone: volume");
    assert.deepEqual(await bin.put(one), { ok: false, reason: "refused" });
    const told = [];
    let asked = 0;
    const many = await bin.putMany([...others, path.join(temporary, "resident", "none.md")], { cancelled: () => asked++ >= 2, each: async (index) => told.push(index) });
    assert.deepEqual(many, [{ ok: false, reason: "refused" }, { ok: false, reason: "refused" }, { ok: false, cancelled: true }, { ok: false, cancelled: true }], JSON.stringify(many));
    assert.deepEqual(told, [0, 1, 2, 3], "each told as it is known");
    assert.deepEqual(ran, [], "none of the executor's PowerShells");
    assert.equal(via.starts(), 1);
    for (const each of others) assert.ok(await exists(each), "nothing taken");
    via.close();
    const fallen = systemTrash({ platform: "win32", env: {}, run, shell: broken });
    assert.deepEqual(await fallen.available(one), { ok: false, reason: "network" });
    assert.deepEqual(await fallen.putMany(others), others.map(() => ({ ok: false, reason: "shell", message: "PowerShell did not tell what it did with it" })));
    assert.deepEqual(ran, ["one", "many"], "could not start: a PowerShell of its own each, as before");
    assert.equal(await systemTrash({ platform: "win32", env: {}, run }).warm(), false, "the tests' executor: no resident");
    assert.equal(await systemTrash({ env: { GALLERY_SYSTEM_TRASH: "off" } }).warm(), false);
  }

  // ---------- trash-many: putMany by an executor of the test's (V18 of the batch plan), never PowerShell, never the bin ----------
  {
    const started = [];
    const fakeBin = path.join(temporary, "fake-recycle");
    await fs.mkdir(fakeBin, { recursive: true });
    const lists = [];
    // What it answers of each path in the list: "net…" a network one, "quiet…" never told (PowerShell stopped half way), the
    // rest "recycled" (moved into the test's folder, its place told as PostDeleteItem tells it).
    const run = async (file, args, options) => {
      started.push({ file, args });
      const list = options.env.GALLERY_TRASH_LIST;
      if (!list) return { error: null, stdout: '{"ok":false,"reason":"network"}\r\n', stderr: "" }; // available()'s one item
      lists.push(list);
      const targets = JSON.parse(await fs.readFile(list, "utf8"));
      const lines = [];
      for (const [i, target] of targets.entries()) {
        const name = path.basename(target);
        if (name.startsWith("net")) lines.push({ i, ok: false, reason: "network" });
        else if (name.startsWith("quiet")) continue;
        else {
          const stored = path.join(fakeBin, `$R${started.length}-${i}`);
          await fs.rename(target, stored);
          lines.push({ i, ok: true, stored });
        }
      }
      return { error: lines.length < targets.length ? Object.assign(new Error("timed out"), { killed: true }) : null, stdout: `${lines.map((line) => JSON.stringify(line)).join("\r\n")}\r\n`, stderr: "" };
    };
    const fake = systemTrash({ platform: "win32", env: {}, run });
    assert.equal(fake.kind, "windows");
    // The executor is the one used (a harmless Check of one first): only then is anything given to putMany.
    const probe = path.join(temporary, "many", "probe.md");
    await write(probe, "probe\n");
    assert.deepEqual(await fake.available(probe), { ok: false, reason: "network" });
    assert.equal(started.length, 1, "the test's executor, not PowerShell");
    started.length = 0;

    const names = Array.from({ length: 40 }, (_, at) => (at === 5 ? "net-五.md" : at === 20 ? "quiet-二十.md" : `图 ${at}.md`));
    const targets = names.map((name) => path.join(temporary, "many", name));
    for (const [at, target] of targets.entries()) if (at !== 33) await write(target, `${names[at]}\n`); // 33: not there
    const told = [];
    const answers = await fake.putMany(targets, { each: async (index, answer) => told.push([index, answer.ok]) });
    assert.equal(started.length, Math.ceil(39 / 16), "⌈N/16⌉ PowerShells (39 there)");
    for (const { args } of started) {
      assert.ok(!targets.some((target) => args.some((arg) => arg.includes(path.basename(target)))), "no path in a command line");
      assert.ok(args.includes("-File"), "a script of its own");
    }
    assert.deepEqual(JSON.parse(JSON.stringify(told.map(([index]) => index))), targets.map((_, at) => at), "each answer told, in order");
    assert.deepEqual(answers[5], { ok: false, reason: "network" });
    assert.equal(answers[20].reason, "shell", "one never told: shell (the lifecycle's UNSURE)");
    assert.deepEqual(answers[33], { ok: false, reason: "missing" }, "one not there: never given to PowerShell");
    assert.ok(await exists(targets[20]), "never told, still there");
    for (const at of [0, 15, 16, 39]) {
      assert.equal(answers[at].ok, true, JSON.stringify(answers[at]));
      assert.equal(answers[at].handle.original, targets[at]);
      assert.ok(answers[at].handle.identity?.ino, "its identity as it went in");
      assert.ok(!(await exists(targets[at])));
    }
    for (const list of lists) assert.ok(!(await exists(list)), "the list file taken away");
    // The list is UTF-8 JSON with the names as they are (read by the executor above, every name found again).
    assert.equal(await fs.readFile(answers[1].handle.stored, "utf8"), "图 1.md\n");
    assert.deepEqual(await fake.restore(answers[1].handle), { ok: true });
    assert.equal(await fs.readFile(targets[1], "utf8"), "图 1.md\n", "put back");

    // Stopped after the first PowerShell: the rest never given to one.
    started.length = 0;
    const again = Array.from({ length: 20 }, (_, at) => path.join(temporary, "many", `再 ${at}.md`));
    for (const target of again) await write(target, "again\n");
    const stopped = await fake.putMany(again, { cancelled: () => started.length >= 1 });
    assert.equal(started.length, 1);
    assert.deepEqual([stopped.slice(0, 16).every((each) => each.ok), stopped.slice(16)], [true, Array(4).fill({ ok: false, cancelled: true })]);
    for (const target of again.slice(16)) assert.ok(await exists(target), "never given: still there");

    // The folder bin and "off" have a putMany too (one at a time).
    const folder = systemTrash({ env: { GALLERY_SYSTEM_TRASH: path.join(temporary, "bin2") } });
    const two = [path.join(temporary, "many", "f1.md"), path.join(temporary, "many", "f2.md")];
    for (const target of two) await write(target, "f\n");
    const foldered = await folder.putMany(two, { cancelled: (() => { let asked = 0; return () => asked++ >= 1; })() });
    assert.deepEqual([foldered[0].ok, foldered[1]], [true, { ok: false, cancelled: true }]);
    assert.deepEqual(await systemTrash({ env: { GALLERY_SYSTEM_TRASH: "off" } }).putMany([two[1]]), [{ ok: false, reason: "off" }]);
  }
  console.log("system-trash ok (the resident PowerShell too)");
} finally {
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
