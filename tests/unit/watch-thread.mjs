import { openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// The watch of a folder on Windows in a thread of its own (src/server/watch-thread.mjs, watch-worker.mjs; 0.5.4; docs/folders.md "Watching"):
//   1. it begins, tells what fs.watch tells, holds the folder no more once it is closed, says where it cannot begin;
//   2. the "change" that Windows tells of a file something has read is no news, a file written with its old time put back is; the thread
//      ended, the folder is watched by another and looked over.
if (process.platform === "win32") {
  const { threadWatch, watchWorker } = await import("../../src/server/watch-thread.mjs");
  const DATA = process.env.GALLERY_DATA_DIR;
  const DAY = 86_400_000;

  // ---------- 1. ----------
  {
    const root = path.join(DATA, "watched");
    await fs.mkdir(path.join(root, "in"), { recursive: true });
    const heard = [];
    const watch = threadWatch(root, { recursive: true }, (type, name) => heard.push(`${type} ${name}`));
    assert.equal(await watch.listening, true);
    await fs.writeFile(path.join(root, "in", "a.md"), "# a\n");
    await until(() => heard.includes("rename in\\a.md") && heard.includes("change in\\a.md"));
    await watch.close();
    const count = heard.length;
    await fs.rename(root, `${root} renamed`); // (held while it was watched)
    await fs.writeFile(path.join(`${root} renamed`, "b.md"), "# b\n");
    await sleep(60);
    assert.equal(heard.length, count, "closed: nothing heard");
    await watch.close();

    // A file called "null" is told by its name; news with no name (the folder deleted: this watch is over) by none.
    const other = path.join(DATA, "watched too");
    await fs.mkdir(other);
    const names = [];
    let over = null;
    const one = threadWatch(other, { recursive: true }, (type, name) => names.push(name));
    one.on("error", (error) => { over = error; });
    await one.listening;
    await fs.writeFile(path.join(other, "null"), "x");
    await until(() => names.includes("null"));
    assert.ok(!names.includes(null));
    await fs.rm(other, { recursive: true });
    await until(() => over);
    assert.equal(over.code, "ENOENT");
    const told = names.length;
    await sleep(300);
    assert.equal(names.length, told, "and nothing more of it");
    await one.close();

    const none = threadWatch(path.join(DATA, "not there"), { recursive: true }, () => {});
    let failed = null;
    none.on("error", (error) => { failed = error; });
    assert.equal(await none.listening, false);
    assert.equal(failed?.code, "ENOENT");
    await none.close();
  }

  // ---------- 2. ----------
  {
    const names = Array.from({ length: 30 }, (_, at) => `d-${at % 3}/n-${at}.md`);
    const root = path.join(DATA, "read by others");
    for (const name of names) {
      await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
      await fs.writeFile(path.join(root, name), `# ${name}\n`);
    }
    // Nobody read them for a day.
    const age = async () => { for (const name of names) await fs.utimes(path.join(root, name), new Date(Date.now() - DAY), (await fs.stat(path.join(root, name))).mtime); };
    await age();
    await sleep(2300); // (as old as a disk's times are told by: the worker's SLACK)
    const at = await openFolder({ root, watch: true, looks: { quiet: 20, times: 1, most: 500 } });
    const seen = [];
    const beside = threadWatch(root, { recursive: true }, (type, name, facts) => seen.push([type, name, facts]));
    beside.on("error", () => {});
    await beside.listening;
    const store = at.runtime.store();
    let asked = 0;
    const { reconcile } = store;
    store.reconcile = (...given) => { asked += 1; return reconcile(...given); };
    try {
      for (const name of names) await fs.readFile(path.join(root, name));
      await sleep(700);
      const reads = seen.filter(([type, name]) => type === "change" && name?.endsWith(".md"));
      if (!reads.length) console.log("watch-thread: this disk notes no reads; nothing to leave out");
      assert.deepEqual(reads.filter(([, , facts]) => !facts), [], "each told as not changed");
      if (reads.length) assert.deepEqual([reads[0][2].size, typeof reads[0][2].mtimeMs, typeof reads[0][2].ino], [(await fs.stat(path.join(root, reads[0][1]))).size, "number", "string"]);
      assert.equal(asked, 0, "read by something: no news of any");

      // Written, as long as it was and its old time put back.
      const file = path.join(root, names[4]);
      const { mtime } = await fs.stat(file);
      await fs.writeFile(file, `# ${names[4].replace("n-", "m-")}\n`);
      await fs.utimes(file, new Date(Date.now() - DAY), mtime);
      await until(() => asked > 0, 5000);

      // The thread ended: another one watches, and what changed meanwhile is found.
      await sleep(400);
      const before = watchWorker();
      await before.terminate();
      await fs.writeFile(path.join(root, "d-1/made-meanwhile.md"), "# made\n");
      await until(() => at.idOf("d-1/made-meanwhile.md"), 10_000);
      assert.ok(watchWorker() && watchWorker() !== before);
      await sleep(200);
      await fs.writeFile(path.join(root, "d-2/heard.md"), "# heard\n");
      await until(() => at.idOf("d-2/heard.md"), 10_000);
    } finally {
      await beside.close();
      await at.close();
    }
  }
}

console.log("watch-thread.mjs passed");
