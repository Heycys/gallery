import { openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// Gallery's own reads are no news (0.5.4; docs/folders.md "Watching"; src/server/folder-watch.mjs `read`). Windows notes when a folder was
// last read, at most once an hour, and its watch tells that as a change of the folder: a large folder added after an hour's rest told of
// every folder as it was read, each was read again with all below it, and 刷新 waited behind them for minutes.
//   1. watchFolder: a folder's own "change" left out where the runtime has read it, on Windows alone; a file's, one of a folder it has
//      not read, any "rename", a .gitignore told as ever;
//   1b. a watch that tells of too many of them in one whole read let go until that read is over, once: the read after it keeps its watch;
//   2. a runtime with a real watch, its folders untouched for days: each read once by the first read, once by a refresh, none after;
//   3. what is made, written, renamed, moved and deleted in them (and a folder's own rename) still seen by its own news;
//   4. the same runtime whose watch is let go for its first read (1b): what is made, renamed and deleted meanwhile in folders read already seen
//      by the read after it, each folder read twice in all, its watch there again after.

const DATA = process.env.GALLERY_DATA_DIR;
const { watchFolder } = await import("../../src/server/folder-watch.mjs");

// ---------- 1. ----------
for (const platform of ["win32", "darwin"]) {
  const heard = [];
  let tell = null;
  const watcher = watchFolder(DATA, (relative) => heard.push(relative), {
    platform, folders: false, watch: (root, options, listener) => { tell = listener; return { on() {}, close() {} }; }, read: (relative) => ["a", "a/b"].includes(relative),
  });
  for (const [event, name] of [["change", "a"], ["change", path.join("a", "b")], ["change", path.join("a", "x.md")], ["change", "new"], ["rename", "a"], ["change", path.join("a", ".gitignore")], ["change", null]]) tell(event, name);
  const own = platform === "win32" ? [] : ["a", "a/b"];
  assert.deepEqual(heard, [...own, "a/x.md", "new", "a", "a/.gitignore", null], platform);
  watcher.close();
}

// ---------- 1b. ----------
{
  const heard = [];
  const live = new Set();
  let reading = true;
  let away = false;
  const watcher = watchFolder(DATA, (relative) => heard.push(relative), {
    platform: "win32", folders: false, ownMost: 3, every: 20, read: (relative) => relative.startsWith("d"), whole: () => reading,
    watch: (root, options, listener) => {
      if (away) throw Object.assign(new Error("away"), { code: "ENOENT" });
      const one = { tell: listener, on() {}, close: () => live.delete(one) };
      live.add(one);
      return one;
    },
  });
  const tell = (event, name) => { for (const one of [...live]) one.tell(event, name); };
  const reads = (count) => { for (let at = 0; at < count; at++) tell("change", `d${at}`); };
  reads(3);
  assert.equal(live.size, 1, "as many as it takes");
  assert.equal(watcher.resume(), false, "a read over, its watch there all along: nothing to read again");
  reads(4);
  assert.equal(live.size, 0, "one more in one read: let go");
  assert.deepEqual(watcher.folders, []);
  assert.equal(watcher.resume(), true, "that read over: there again, the folder to be read once more");
  assert.equal(live.size, 1);
  reads(50);
  assert.equal(live.size, 1, "the read after it keeps its watch");
  assert.equal(watcher.resume(), false, "and is the last");
  reading = false;
  reads(50);
  assert.equal(live.size, 1, "no whole read: never let go");
  assert.deepEqual(heard, []);
  tell("rename", "d1");
  assert.deepEqual(heard, ["d1"]);
  // The folder away as it is taken up again: tried again, and read once it is there.
  reading = true;
  reads(4);
  away = true;
  assert.equal(watcher.resume(), false);
  assert.equal(watcher.resume(), false, "asked again meanwhile");
  assert.deepEqual([live.size, heard.length], [0, 1]);
  away = false;
  await until(() => live.size === 1);
  assert.deepEqual(heard, ["d1", null], "read again, once");
  reads(4);
  watcher.close();
  assert.equal(watcher.resume(), false);
  assert.equal(live.size, 0, "closed for good");
}

if (process.platform === "win32") {
  const root = path.join(DATA, "own-reads");
  const dirs = [];
  for (let one = 0; one < 12; one++) for (let two = 0; two < 12; two++) dirs.push(`d${one}/e${two}`);
  for (const dir of dirs) {
    await fs.mkdir(path.join(root, dir), { recursive: true });
    await fs.writeFile(path.join(root, dir, "note.md"), `# ${dir}\n`);
  }
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  const age = async () => {
    for (const dir of [...dirs, ...new Set(dirs.map((dir) => dir.split("/")[0]))]) await fs.utimes(path.join(root, dir), old, old).catch((error) => { if (error.code !== "ENOENT") throw error; }); // (3. deletes some)
    await sleep(300);
  };
  await age();
  // What Gallery reads of the disk's folders, each by its path (folder-scan.mjs readDirents).
  const reads = new Map();
  const { opendir, readdir } = fs;
  let before = null; // (4.: awaited before a read)
  const counted = (read) => async (target, options, ...rest) => {
    const relative = path.relative(root, String(target)).split(path.sep).join("/");
    if (!relative.startsWith("..") && (read === opendir || options?.withFileTypes)) {
      await before?.();
      reads.set(relative, (reads.get(relative) ?? 0) + 1);
    }
    return read(target, options, ...rest);
  };
  fs.opendir = counted(opendir);
  fs.readdir = counted(readdir);
  const all = dirs.length + 12 + 1;
  const most = () => Math.max(...reads.values());

  // ---------- 2. ----------
  const at = await openFolder({ root, watch: true });
  try {
    await sleep(1200); // (past the watch's quiet moment and the batch it would settle)
    assert.equal(reads.size, all, "every folder read");
    assert.equal(most(), 1, `once each by the first read: ${JSON.stringify([...reads].filter(([, times]) => times > 1).slice(0, 5))}`);
    await age();
    await sleep(1200);
    reads.clear();
    await at.runtime.refresh();
    await sleep(1200);
    assert.deepEqual([reads.size, most()], [all, 1], "once each by a refresh");
    reads.clear();
    await sleep(600);
    assert.equal(reads.size, 0, "none after it");

    // ---------- 3. ----------
    const listed = (relative) => at.idOf(relative) !== null;
    await fs.writeFile(path.join(root, "d3/e4/new.md"), "# new\n");
    await until(() => listed("d3/e4/new.md"));
    assert.deepEqual([...reads.keys()].filter((dir) => !["d3", "d3/e4", ""].includes(dir)), [], "a file made reads no other folder");
    const id = at.idOf("d5/e5/note.md");
    await fs.rename(path.join(root, "d5/e5/note.md"), path.join(root, "d6/e6/moved.md"));
    await until(() => listed("d6/e6/moved.md") && !listed("d5/e5/note.md"));
    assert.equal(at.idOf("d6/e6/moved.md"), id, "moved: the same document");
    await fs.unlink(path.join(root, "d7/e7/note.md"));
    await until(() => !listed("d7/e7/note.md"));
    await fs.mkdir(path.join(root, "d8/e8/made/deep"), { recursive: true });
    await fs.writeFile(path.join(root, "d8/e8/made/deep/in.md"), "# in\n");
    await until(() => listed("d8/e8/made/deep/in.md"));
    await fs.rename(path.join(root, "d8/e8/made"), path.join(root, "d9/made"));
    await until(() => listed("d9/made/deep/in.md") && !listed("d8/e8/made/deep/in.md"));
    await fs.writeFile(path.join(root, "d9/made/deep/late.md"), "# late\n");
    await until(() => listed("d9/made/deep/late.md"));
    await fs.rm(path.join(root, "d9"), { recursive: true });
    await until(() => !listed("d9/made/deep/late.md") && !listed("d9/e1/note.md"));
    await fs.mkdir(path.join(root, "d9"));
    await fs.writeFile(path.join(root, "d9/again.md"), "# again\n");
    await until(() => listed("d9/again.md"));
  } finally {
    await at.close();
  }

  // ---------- 4. the watch let go for the first read: what is changed meanwhile in folders read already ----------
  await age();
  reads.clear();
  let changed = null;
  before = async () => {
    if (reads.size >= 130 && !changed) {
      const [one, two, three] = [...reads.keys()].filter((dir) => /^d[0-7]\/e\d+$/.test(dir) && !["d5/e5", "d7/e7"].includes(dir));
      changed = { made: `${one}/made-meanwhile.md`, gone: `${two}/note.md`, from: `${three}/note.md`, to: `${three}/renamed-meanwhile.md` };
      await fs.writeFile(path.join(root, changed.made), "# made\n");
      await fs.unlink(path.join(root, changed.gone));
      await fs.rename(path.join(root, changed.from), path.join(root, changed.to));
    }
  };
  const large = await openFolder({ root, watch: true, watching: { ownMost: 40 } });
  try {
    await until(() => large.idOf(changed.made) && !large.idOf(changed.gone) && large.idOf(changed.to) && !large.idOf(changed.from));
    await sleep(1200);
    const above = new Set(["", ...Object.values(changed).flatMap((relative) => relative.split("/").slice(0, -1).map((_, at, parts) => parts.slice(0, at + 1).join("/")))]);
    assert.deepEqual([...reads].filter(([dir, times]) => times > (above.has(dir) ? 4 : 2)), [], "looked over once more, and no more than that (and where something changed, what changed taken in)");
    reads.clear();
    await fs.writeFile(path.join(root, "d1/e1/after.md"), "# after\n");
    await until(() => large.idOf("d1/e1/after.md"));
    assert.ok(reads.size < 5, `its watch there again: one file's news, not a whole read (${reads.size})`);
  } finally {
    Object.assign(fs, { opendir, readdir });
    await large.close();
  }
}

console.log("folder-own-reads.mjs passed");
