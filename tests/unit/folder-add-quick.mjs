import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { gapsSaid } from "../../src/cli/folder.mjs";
import { previewFolder } from "../../src/server/folder-scan.mjs";
import { createRequestCheck } from "../../src/server/request-check.mjs";
import { folderRefusal, readFolders } from "../../src/shared/folders.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { shortPath } from "../../src/shared/short-path.mjs";
import { createWorkspaceService } from "../../src/workbench/service.mjs";

// 按一次就添加（the large folders plan's stage A, docs/folders.md "Adding a folder"）:
//   1. previewFolder counts a second at most: over it, or its `signal` aborted, it answers { counted: false } at once and opens no
//      folder more; in time, the count as before.
//   2. the card's request gone (folder-preview's `signal`): the count's signal aborted; a request answered, not.
//   3. folderRefusal learns whether the folder can be listed without reading its root level; one it may not list still refused (win32).
//   4. gallery folder add of a folder slow to count: added, nothing said of a count (tests/fixtures/slow-opendir.mjs).
//   5. shortPath: a long path cut in its middle.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const temps = [];
const temporary = async (name) => {
  const made = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), `gallery-add-${name}-`)));
  temps.push(made);
  return made;
};
const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const user = os.userInfo().username;
const readdir = fs.readdir;
const settings = { exclude: [], gitignore: true };

// A folder of 40 folders, each a document, and one at its root; each of the 40 read `late` ms late (0: at once).
const root = await temporary("scan");
await write(path.join(root, "root.md"), "# root\n");
for (let at = 0; at < 40; at++) await write(path.join(root, `慢-${String(at).padStart(2, "0")}`, "a.md"), "# a\n");
const opened = [];
let late = 0;
const slowly = async (target, options, ...rest) => {
  if (options?.withFileTypes) { // (a level's read: folder-scan.mjs readDirents)
    opened.push(String(target));
    if (late && String(target).includes("慢-")) await sleep(late);
  }
  return readdir(target, options, ...rest);
};
fs.readdir = slowly;

try {
  // ---------- 1. the count: a second at most ----------
  {
    const whole = await previewFolder(root, settings);
    assert.deepEqual([whole.documents, whole.folders, whole.counted], [41, 41, undefined], "in time: the count as before");

    late = 800; // 40 folders, eight at once: four seconds
    opened.length = 0;
    let started = Date.now();
    const over = await previewFolder(root, settings);
    let took = Date.now() - started;
    assert.deepEqual(over, { counted: false }, "over a second: no count");
    assert.ok(took >= 900 && took < 2500, `answered after a second: ${took} ms`);
    let at = opened.length;
    await sleep(1500);
    assert.equal(opened.length, at, `no folder opened after it gave up (${at} opened of 41)`);
    assert.ok(at < 41, `${at}`);

    opened.length = 0;
    const gone = new AbortController();
    setTimeout(() => gone.abort(), 100);
    started = Date.now();
    assert.deepEqual(await previewFolder(root, settings, { signal: gone.signal }), { counted: false }, "nobody waiting: no count");
    took = Date.now() - started;
    assert.ok(took < 900, `answered as the request went: ${took} ms`);
    at = opened.length;
    await sleep(1200);
    assert.equal(opened.length, at, "no folder opened after the request went");

    opened.length = 0;
    assert.deepEqual(await previewFolder(root, settings, { signal: AbortSignal.abort() }), { counted: false });
    assert.equal(opened.length, 0, "gone before it began: nothing read");

    const patient = await previewFolder(root, settings, { most: 60_000 });
    assert.equal(patient.documents, 41, "with the time, the whole count");
    late = 0;
  }

  // ---------- 2. the card's request gone: the count stopped ----------
  {
    const seen = [];
    let answer = null; // null: held until the signal goes
    const edits = createRequestCheck({ token: "t" });
    const service = createWorkspaceService({
      edits,
      folders: {
        preview: (folder, given, { signal } = {}) => {
          seen.push(signal);
          return answer ?? new Promise((resolve) => signal.addEventListener("abort", () => resolve({ counted: false }), { once: true }));
        },
        pick: async () => ({ ok: false, reason: "none" }),
        defaultFolder: () => null,
      },
    });
    const server = http.createServer((request, response) => service.handle(request, response, "folder-preview"));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const ask = (signal) => fetch(`http://127.0.0.1:${port}/__gallery/workspace/folder-preview`, { method: "POST", signal, headers: { Origin: `http://127.0.0.1:${port}`, "Content-Type": "application/json", "X-Gallery-Token": "t" }, body: JSON.stringify({ path: root }) });
    const until = async (test) => {
      for (let tries = 0; tries < 200 && !test(); tries++) await sleep(20);
      return test();
    };
    try {
      const page = new AbortController();
      const asked = ask(page.signal).catch((error) => error.name);
      assert.ok(await until(() => seen.length === 1), "the count asked");
      assert.equal(seen[0]?.aborted, false, "waited for: not stopped");
      page.abort();
      assert.equal(await asked, "AbortError");
      assert.ok(await until(() => seen[0].aborted), "the request gone: the count's signal aborted");

      answer = { documents: 1, folders: 1, gitignored: 0, obsidian: false, cut: false };
      const answered = await (await ask()).json();
      assert.equal(answered.documents, 1, JSON.stringify(answered));
      await sleep(200);
      assert.equal(seen[1].aborted, false, "a request answered is not one gone");
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }

  // ---------- 3. may it be listed: asked without reading it ----------
  {
    const registry = readFolders();
    const read = [];
    fs.readdir = async (target, ...rest) => {
      read.push(path.resolve(String(target)).toLowerCase());
      return readdir(target, ...rest);
    };
    try {
      assert.equal(await folderRefusal(root, { registry }), null);
      assert.ok(!read.includes(root.toLowerCase()), "the root's names not read");
    } finally {
      fs.readdir = slowly;
    }
    if (process.platform === "win32") {
      const locked = await temporary("locked");
      await write(path.join(locked, "a.md"), "# a\n");
      execFileSync("icacls", [locked, "/deny", `${user}:(RD)`], { stdio: "ignore" });
      try {
        assert.equal((await folderRefusal(locked, { registry }))?.reason, "missing", "one it may not list: refused");
      } finally {
        execFileSync("icacls", [locked, "/remove:d", user], { stdio: "ignore" });
      }
    }
  }

  // ---------- 4. gallery folder add of one slow to count ----------
  {
    const slow = await temporary("cli");
    await write(path.join(slow, "root.md"), "# root\n");
    for (let at = 0; at < 8; at++) await write(path.join(slow, `slow-inside-${at}`, "a.md"), "# a\n");
    const data = await temporary("cli-data");
    const preload = pathToFileURL(path.join(projectRoot, "tests", "fixtures", "slow-opendir.mjs")).href;
    const env = { ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: path.join(data, "ws"), GALLERY_ASSETS_DIR: path.join(data, "assets"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_PACKS: "1", GALLERY_LANGUAGE: "zh", SLOW_OPENDIR_MARK: "slow-inside", SLOW_OPENDIR_MS: "3000" };
    const { stdout } = await promisify(execFile)(process.execPath, ["--import", preload, path.join(projectRoot, "src", "cli", "bin.mjs"), "folder", "add", slow], { env, windowsHide: true });
    const lines = stdout.trim().split("\n");
    assert.match(lines[0], /^添加了本地文件夹「gallery-add-cli-/, `added, nothing said of a count it did not finish: ${stdout}`);
    assert.ok(!stdout.includes("找到"), stdout);
  }

  // ---------- 5. a long path, cut in its middle ----------
  {
    assert.equal(shortPath("work/2026/plan"), "work/2026/plan", "a short one as it is");
    const long = "paper3_planning/raw_logs_and_checkpoints_of_the_second_rebuttal_round/private_correspondence_of_the_program_chair";
    const cut = shortPath(long);
    assert.equal([...cut].length, 48);
    assert.ok(long.startsWith(cut.split("…")[0]) && long.endsWith(cut.split("…")[1]), cut);
    assert.ok(cut.split("…")[1].length > cut.split("…")[0].length, "its end, the folder's own name, kept the longer");
    assert.equal([...shortPath("😀".repeat(60), 20)].length, 20, "no character cut in two");
    // The commands' line for folders not read: three of a kind at most, each cut.
    const gaps = Array.from({ length: 5 }, (_, at) => ({ path: `${long}/${at}`, reason: "denied" }));
    const said = gapsSaid({ state: "partial", count: 5, reasons: { denied: 5 }, gaps });
    assert.match(said, /^5 个文件夹没有权限读取：[^、]+…[^、]+\/0、[^、]+…[^、]+\/1、[^、]+…[^、]+\/2 等$/, said);
    assert.ok(said.length < 160, `${said.length} characters`);
  }
  console.log("folder-add-quick: a count a second at most, stopped with its request; a refusal without reading the root; the command adds without waiting.");
} finally {
  fs.readdir = readdir;
  for (const made of temps) await fs.rm(made, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
