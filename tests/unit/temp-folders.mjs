import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { leftIn, removeTree, sweepStaleTemp } from "../sweep-temp.mjs";

// The tests' temporary folders (tests/sweep-temp.mjs, docs/testing.md "Temporary folders"): a runner's own folder (tests/own-temp.mjs)
// given to it and every process it starts, with no compile cache, taken away as it ends, passed or failed; a process started
// with one keeping it for its runner; a test's own folder taken away when an assertion throws (removedAtExit); what a run
// left told apart from the empty folders it leaves; the sweep of what earlier runs left (a runner's folder made over three
// hours ago whose runner is gone, a unit file's data folder, an old browser profile), never one whose runner runs, never through a link,
// never a folder of another name.

const ownTemp = pathToFileURL(path.resolve(import.meta.dirname, "..", "own-temp.mjs")).href;
const sweepModule = pathToFileURL(path.resolve(import.meta.dirname, "..", "sweep-temp.mjs")).href;
const scratch = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-temp-folders-")));
const outside = path.join(scratch, "outside");
fs.mkdirSync(outside);
fs.writeFileSync(path.join(outside, "kept.txt"), "kept");
// A junction on Windows (no rights needed), a symbolic link elsewhere.
const link = (target, at) => fs.symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");
const node = (code, env = {}) => spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: { ...process.env, ...env } });
// The environment of a process no runner started (this test's own may be a runner's: run-units, kit:check).
const plain = { GALLERY_RUN_TEMP: "", GALLERY_SYSTEM_TEMP: "", GALLERY_TEST_TEMP: "", NODE_DISABLE_COMPILE_CACHE: "", TEMP: scratch, TMP: scratch, TMPDIR: scratch };

// ---------- removeTree: links as links ----------
{
  const tree = path.join(scratch, "tree");
  fs.mkdirSync(path.join(tree, "deep"), { recursive: true });
  fs.writeFileSync(path.join(tree, "deep", "file.txt"), "x");
  link(outside, path.join(tree, "deep", "link"));
  assert.equal(removeTree(tree), true, "the tree gone");
  assert.equal(fs.readFileSync(path.join(outside, "kept.txt"), "utf8"), "kept", "what its link pointed to untouched");
}

// ---------- a runner's own folder ----------
{
  // Its own os.tmpdir(), passed on to a process it starts with no compile cache, a file written there; gone as it ends.
  const runner = (fails) => node(`
    import ${JSON.stringify(ownTemp)};
    import fs from "node:fs";
    import os from "node:os";
    import path from "node:path";
    import { spawnSync } from "node:child_process";
    fs.writeFileSync(path.join(os.tmpdir(), "made.txt"), "x");
    const child = spawnSync(process.execPath, ["-e", "const m = require('node:module'); console.log(JSON.stringify({ tmp: require('node:os').tmpdir(), cache: m.enableCompileCache?.().status }))"], { encoding: "utf8" });
    console.log(JSON.stringify({ tmp: os.tmpdir(), system: process.env.GALLERY_SYSTEM_TEMP, child: JSON.parse(child.stdout) }));
    if (${fails}) throw new Error("an assertion of the run's");
  `, plain);
  for (const fails of [false, true]) {
    const ran = runner(fails);
    assert.equal(ran.status, fails ? 1 : 0, ran.stderr);
    const said = JSON.parse(ran.stdout.trim().split("\n").at(-1));
    assert.equal(path.dirname(said.tmp), scratch, "in the system's temporary folder");
    assert.match(path.basename(said.tmp), /^gallery-run-\d+-/, "named for its runner");
    assert.equal(said.system, scratch, "the system's said to what it starts");
    assert.equal(said.child.tmp, said.tmp, "a process it starts has it too");
    assert.equal(said.child.cache, 3, "and no compile cache (DISABLED)");
    assert.equal(fs.existsSync(said.tmp), false, fails ? "gone after an error thrown" : "gone as it ended");
  }
  // A process started with one (GALLERY_RUN_TEMP its temporary folder, as run-units and --shards start theirs) keeps it.
  const given = path.join(scratch, "given");
  fs.mkdirSync(given);
  const adopted = node(`import ${JSON.stringify(ownTemp)}; import os from "node:os"; console.log(os.tmpdir());`, { ...plain, TEMP: given, TMP: given, TMPDIR: given, GALLERY_RUN_TEMP: given });
  assert.equal(adopted.stdout.trim(), given, adopted.stderr);
  assert.equal(fs.existsSync(given), true, "left for its runner to take away");
}

// ---------- the folder this machine names for the runners' own (GALLERY_TEST_TEMP) ----------
{
  const place = path.join(scratch, "elsewhere");
  fs.mkdirSync(place);
  const said = (env) => {
    const ran = node(`import ${JSON.stringify(ownTemp)}; import { SYSTEM_TEMP, RUNS_TEMP } from ${JSON.stringify(sweepModule)}; import os from "node:os";
      import { spawnSync } from "node:child_process";
      const inner = spawnSync(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(`import { SYSTEM_TEMP, RUNS_TEMP } from ${JSON.stringify(sweepModule)}; console.log(JSON.stringify([SYSTEM_TEMP, RUNS_TEMP]));`)}], { encoding: "utf8" });
      console.log(JSON.stringify({ tmp: os.tmpdir(), system: SYSTEM_TEMP, runs: RUNS_TEMP, inner: JSON.parse(inner.stdout) }));`, { ...plain, ...env });
    assert.equal(ran.status, 0, ran.stderr);
    return { ...JSON.parse(ran.stdout.trim().split("\n").at(-1)), warned: ran.stderr };
  };
  const there = said({ GALLERY_TEST_TEMP: place });
  assert.equal(path.dirname(there.tmp), place, "a run's folder made in the folder named");
  assert.deepEqual([there.system, there.runs, there.inner], [scratch, place, [scratch, place]], "the system's still said, to what it starts too");
  assert.deepEqual(fs.readdirSync(place), [], "and gone as it ended");
  for (const wrong of [path.join(scratch, "not-there"), "elsewhere", path.join(outside, "kept.txt")]) {
    const fallen = said({ GALLERY_TEST_TEMP: wrong });
    assert.equal(path.dirname(fallen.tmp), scratch, `${wrong}: the system's`);
    assert.match(fallen.warned, /is not a folder that is there/, "and said");
  }
  assert.equal(said({}).warned, "", "none named: nothing said");

  // The sweep with no folder given goes through both.
  const swept = path.join(scratch, "both");
  const [one, two] = ["system", "runs"].map((name) => path.join(swept, name));
  for (const each of [one, two]) fs.mkdirSync(path.join(each, "gallery-smoke-old"), { recursive: true });
  const count = node(`import { sweepStaleTemp } from ${JSON.stringify(sweepModule)}; console.log(sweepStaleTemp({ now: Date.now() + 7 * 3_600_000 }));`, { ...plain, TEMP: one, TMP: one, TMPDIR: one, GALLERY_TEST_TEMP: two });
  assert.equal(count.stdout.trim(), "2", count.stderr);
  assert.deepEqual([fs.readdirSync(one), fs.readdirSync(two)], [[], []], "the system's and the one named");
}

// ---------- a test's own folder: removedAtExit ----------
{
  const failed = node(`
    import fs from "node:fs";
    import os from "node:os";
    import path from "node:path";
    import { removedAtExit } from ${JSON.stringify(sweepModule)};
    const mine = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-mine-")));
    fs.writeFileSync(path.join(mine, "a.txt"), "x");
    console.log(mine);
    throw new Error("an assertion of the test's");
  `, plain);
  assert.equal(failed.status, 1);
  assert.equal(fs.existsSync(failed.stdout.trim()), false, "gone though the test failed");
}

// ---------- leftIn ----------
{
  const run = path.join(scratch, "left");
  fs.mkdirSync(path.join(run, "gallery-unit-data"), { recursive: true });
  fs.mkdirSync(path.join(run, "gallery-html-abc"));
  fs.writeFileSync(path.join(run, "gallery-html-abc", "doc.html"), "x");
  fs.writeFileSync(path.join(run, "loose.txt"), "x");
  assert.deepEqual(leftIn(run), ["gallery-html-abc", "loose.txt"], "an empty folder is not something left");
  assert.deepEqual(leftIn(path.join(scratch, "none")), [], "nothing of a folder not there");
}

// ---------- sweepStaleTemp ----------
{
  const temp = path.join(scratch, "system");
  fs.mkdirSync(temp);
  const gone = spawnSync(process.execPath, ["-e", "0"]).pid; // a pid no process has now
  const folder = (name) => {
    const at = path.join(temp, name);
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, "file.txt"), "x");
    return at;
  };
  folder(`gallery-run-${gone}-aaaaaa`);
  link(outside, path.join(temp, `gallery-run-${gone}-aaaaaa`, "link"));
  folder(`gallery-run-${process.pid}-bbbbbb`); // its runner running
  folder(`gallery-unit-data/${gone}-xyz`);
  folder(`gallery-unit-data/${process.pid}-xyz`);
  folder("puppeteer_dev_chrome_profile-abc");
  folder("gallery-html-abc"); // a test's own: not the sweep's
  folder("other");
  link(outside, path.join(temp, `gallery-run-${gone}-cccccc`)); // a link of the run folders' name: never gone through
  const names = () => [...fs.readdirSync(temp), ...fs.readdirSync(path.join(temp, "gallery-unit-data")).map((name) => `gallery-unit-data/${name}`)].sort();
  const before = names();
  assert.equal(sweepStaleTemp({ directory: temp }), 0, "nothing made three hours ago yet");
  assert.deepEqual(names(), before);
  const later = Date.now() + 7 * 3_600_000;
  assert.equal(sweepStaleTemp({ directory: temp, now: later }), 3, "the run's folder and the unit data folder of runners gone, the old profile");
  assert.deepEqual(names(), [`gallery-run-${gone}-cccccc`, "gallery-html-abc", `gallery-run-${process.pid}-bbbbbb`, "gallery-unit-data", `gallery-unit-data/${process.pid}-xyz`, "other"].sort());
  assert.equal(fs.readFileSync(path.join(outside, "kept.txt"), "utf8"), "kept", "what a link in a swept folder pointed to untouched");
}

console.log("Checked the tests' temporary folders: a runner's own folder given to it and what it starts, with no compile cache, gone as it ends passed or failed, kept by a process started with one; a test's own folder gone after a failed assertion; what a run left told apart from empty folders; the sweep of earlier runs' folders whose runner is gone, never one too young, one whose runner runs, a link or a folder of another name.");
