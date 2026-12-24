import { openFolder } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

// One copy of a folder's names (0.5.4, lf-whole of the large folders' plan; docs/folders.md "Quick open", The walk): quick open lists
// what the folder's own reads read, the walk of the disk reading by itself only the folders the column's rules pass by.
//   1. createFolderNames given a folder's levels (`fed`), no runtime: each file found the moment its level is read, its folder read by
//      nobody again; a dot folder, a Gallery workspace's and an old document's read by the walk, a dependency's by neither; MOST_NAMES
//      counts the walk's alone; a file the column lists kept until the documents' table has it, then once; a level told changed read
//      again by the column's rules, a folder gone let go with all below it; a whole read again drops what it did not find.
//   2. A runtime, 25 rounds of random news (files and folders come, gone, renamed, written, a .gitignore, a workspace's mark): with
//      全部文件 on, exactly the files a walk of the whole disk finds (walkNames, reading every folder itself), each once.
const { createFolderNames, createNameTable, walkNames } = await import("../../src/server/folder-names.mjs");
const { createDiscovery } = await import("../../src/server/folder-discover.mjs");
const { rulesOf } = await import("../../src/server/folder-scan.mjs");

const DATA = process.env.GALLERY_DATA_DIR;
const put = async (root, files) => {
  for (const [relative, text] of Object.entries(files)) {
    const file = path.join(root, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  }
};
const LEGACY = "<!doctype html><html><head><title>n</title></head><body><main class=\"doc-page\"><h1>n</h1></main></body></html>";
const closers = [];
try {
  // ---------- 1. the names given ----------
  {
    const root = path.join(DATA, "names-once");
    await put(root, {
      "n-1.md": "", "n-2.png": "", ".env": "", "n-3.log": "", ".gitignore": "*.log\n",
      "a/n-4.md": "", "a/deep/n-5.ts": "", "a/deep/er/n-6.zip": "",
      ".agent/n-7.md": "", ".agent/sub/n-8.txt": "", ".git/n-9": "", "node_modules/n-10.js": "",
      "space/gallery.json": "{}", "space/n-11.md": "", "space/in/n-12.md": "",
      "old/doc.html": LEGACY, "old/doc.json": "{}", "old/assets/n-13.png": "",
    });
    const table = createNameTable();
    let whole = false;
    const names = createFolderNames({ root, fed: true, docs: () => table, complete: () => whole, most: 12 });
    closers.push(names);
    const find = async () => (await names.find("n", { all: true, limit: 100, wait: 5000 })).results.map((file) => file.path).sort();
    const read = async () => {
      names.reading();
      const run = createDiscovery({ root, rules: rulesOf(root), onLevel: (dir, user, level) => names.given(dir, level) });
      await run.settled();
      names.readWhole();
      const { files } = run.drain();
      run.close();
      return files;
    };
    assert.deepEqual(await find(), [], "nothing read yet: nothing found, no walk of its own");
    assert.equal(names.walk.reads, 0);
    const files = await read();
    const all = ["n-1.md", "n-2.png", "a/n-4.md", "a/deep/n-5.ts", "a/deep/er/n-6.zip", ".agent/n-7.md", ".agent/sub/n-8.txt", "space/n-11.md", "space/in/n-12.md", "old/assets/n-13.png"].sort();
    const named = (list) => list.filter((each) => /(^|\/)n-\d+/.test(each));
    assert.deepEqual(named(await find()), all, "every file found: the column's levels as they were read, the folders it passes by by the walk");
    assert.equal(names.walk.reads, 6, "read by the walk: .agent, .agent/sub, space, space/in, old, old/assets");
    assert.equal(names.walk.progress().read, 11, "counted: the names of those alone");
    assert.deepEqual((await names.find("n", { all: true })).cut, false);

    // a file the column lists: kept until the documents' table has it, then the table's
    assert.deepEqual((await names.find("n-4", { all: true })).results.map((file) => [file.path, file.id]), [["a/n-4.md", undefined]], "no record yet: found by its path");
    for (const [relative] of files) if (!relative.startsWith("old/")) table.set(`id:${relative}`, { id: `id:${relative}`, path: relative, name: relative.split("/").pop() });
    whole = true;
    const before = names.walk.table.size;
    assert.deepEqual(named(await find()), all, "each once still");
    assert.equal((await names.find("n-4", { all: true })).results[0].id, "id:a/n-4.md", "its record's now");
    assert.equal(names.walk.waiting, 0, "none kept twice: the table has them all");
    assert.equal(names.walk.table.size, before);

    // told of a change: that level alone read again, by the column's rules; a folder gone let go with all below it
    let reads = names.walk.reads;
    await put(root, { "a/deep/n-14.bin": "", "a/deep/n-15.log": "", "a/.dot/n-16.md": "" });
    names.touch(["a/deep/n-14.bin", "a/deep/n-15.log", "a/.dot"]);
    assert.deepEqual(named(await find()), [...all, "a/deep/n-14.bin", "a/.dot/n-16.md"].sort());
    assert.equal(names.walk.reads - reads, 3, "a/deep, a and a/.dot");
    await fs.rename(path.join(root, "a", "deep"), path.join(root, "moved"));
    names.touch(["a/deep", "moved"]);
    assert.deepEqual(named(await find()), [...all.filter((each) => !each.startsWith("a/deep/")), "a/.dot/n-16.md"].sort(), "gone from there (its new place's names are its read's)");
    await read();
    assert.deepEqual(named(await find()), [...all.filter((each) => !each.startsWith("a/deep/")), "a/.dot/n-16.md", "moved/er/n-6.zip", "moved/n-14.bin", "moved/n-5.ts"].sort(), "read whole again: there");
    await fs.rm(path.join(root, "space"), { recursive: true });
    await fs.rm(path.join(root, "moved"), { recursive: true });
    await read();
    assert.deepEqual(named(await find()), [...all.filter((each) => !/^(a\/deep|space)\//.test(each)), "a/.dot/n-16.md"].sort(), "what a whole read did not find is let go");

    // MOST_NAMES counts the walk's own alone
    await put(root, Object.fromEntries(Array.from({ length: 40 }, (_, at) => [`many/n-m${at}.bin`, ""])));
    await read();
    let found = await names.find("n-m", { all: true, limit: 100 });
    assert.deepEqual([found.results.filter((file) => file.path.startsWith("many/")).length, found.cut], [40, false], "a folder the column reads: however many");
    await put(root, Object.fromEntries(Array.from({ length: 40 }, (_, at) => [`.many/n-h${at}.bin`, ""])));
    await read();
    found = await names.find("n-", { all: true, limit: 100, wait: 5000 });
    assert.deepEqual([found.cut, found.walk.reasons], [true, ["budget"]], "one it passes by: as far as MOST_NAMES");
    assert.equal(found.results.filter((file) => file.path.startsWith("many/")).length, 40);
  }

  // ---------- 2. a runtime, random news ----------
  {
    const at = await openFolder({ files: { "n-0.md": "# n\n", "a/n-1.md": "# n\n", "a/b/n-2.png": "p", ".d/n-3.md": "# n\n", "c/n-4.ts": "" } });
    closers.push(at);
    let state = Number(process.env.NAMES_SEED ?? 20261223);
    const random = (most) => ((state = (state * 1103515245 + 12345) % 2147483648) >> 8) % most;
    const pick = (list) => list[random(list.length)];
    const DIRS = ["a", "b", "c", ".d", "build", "e f"];
    const ENDS = [".md", ".png", ".ts", ".json", ".html", ".zip", ".log", ""];
    const inDisk = (relative) => path.join(at.root, ...relative.split("/"));
    const place = () => Array.from({ length: random(4) }, () => pick(DIRS)).join("/");
    const under = async (dir = "") => {
      const list = [];
      for (const entry of await fs.readdir(dir ? inDisk(dir) : at.root, { withFileTypes: true })) {
        const child = dir ? `${dir}/${entry.name}` : entry.name;
        list.push({ path: child, folder: entry.isDirectory() });
        if (entry.isDirectory()) list.push(...(await under(child)));
      }
      return list;
    };
    for (let round = 0; round < 25; round++) {
      const news = new Set();
      for (let count = 1 + random(4); count > 0; count--) {
        const there = await under();
        const some = there.length ? pick(there) : null;
        const kind = random(10);
        if (kind < 4 || !some) {
          const relative = [place(), `n-${round}-${count}${pick(ENDS)}`].filter(Boolean).join("/");
          const parts = relative.split("/");
          for (let end = 1; end < parts.length; end++) if (!there.some((each) => each.path === parts.slice(0, end).join("/"))) news.add(parts.slice(0, end).join("/"));
          if (there.some((each) => !each.folder && parts.slice(0, -1).join("/").startsWith(each.path))) continue;
          await put(at.root, { [relative]: "n\n" });
          news.add(relative);
        } else if (kind < 6) {
          await fs.rm(inDisk(some.path), { recursive: true });
          news.add(some.path);
        } else if (kind < 8) {
          const to = [...some.path.split("/").slice(0, -1), some.folder ? pick(DIRS) : `n-r${round}-${count}${pick(ENDS)}`].join("/");
          if (there.some((each) => each.path === to)) continue;
          await fs.rename(inDisk(some.path), inDisk(to));
          news.add(some.path).add(to);
        } else if (kind === 8) {
          await put(at.root, { ".gitignore": pick(["*.log\n", "c/\n", "", "n-1*\n!n-1.md\n"]) });
          news.add(".gitignore");
        } else if (some.folder) {
          await put(at.root, { [`${some.path}/gallery.json`]: "{}" });
          news.add(`${some.path}/gallery.json`);
        }
      }
      await at.runtime.noticed([...news]);
      const answer = await at.runtime.names("n", { all: true, limit: 5000, wait: 10_000 });
      assert.equal(answer.pending, false);
      const found = answer.results.map((file) => file.path).sort();
      const there = (await walkNames(at.root)).files.map((file) => file.path).filter((each) => /n/i.test(each)).sort();
      assert.deepEqual(found, there, `round ${round} after ${JSON.stringify([...news])}`);
    }
  }
  console.log("folder-names-once: every file by the folder's own reads, the walk's where the rules pass by, each once.");
} finally {
  for (const each of closers.splice(0).reverse()) await each.close?.();
}
