import "./workspace-env.mjs";
import assert from "node:assert/strict";
import nodeFs from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { removedAtExit } from "./workspace-env.mjs";
import { sameFile, sameIdentity } from "../../src/shared/same-file.mjs";
import { folderIdentityNow, rootReplaced } from "../../src/shared/folders.mjs";
import { rulesOf } from "../../src/server/folder-scan.mjs";
import { openStamped } from "../../src/server/media-route.mjs";

// A file told by its volume and its number there (0.5.4; src/shared/same-file.mjs). Node 22.12 to 22.16 on Windows 11 24H2 answers a stat
// by a path with the volume 0, one of an open handle with the volume's own: here every stat by a path answers so, whatever Node runs this.
const root = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-same-file-")));
await fs.mkdir(path.join(root, "kept"));
await fs.writeFile(path.join(root, ".gitignore"), "kept/\n");
await fs.writeFile(path.join(root, "one.png"), "one");
await fs.writeFile(path.join(root, "two.png"), "two");

const stats = await Promise.all(["one.png", "two.png"].map((name) => fs.stat(path.join(root, name), { bigint: true })));
const as = (stat, more) => ({ dev: 7n, ino: stat.ino, birthtimeNs: stat.birthtimeNs, ...more });
const [one, two] = stats.map((stat) => as(stat));
assert.ok(sameFile(one, { ...one }));
assert.ok(sameFile(one, { ...one, dev: 0n }) && sameFile({ ...one, dev: 0n }, one));
assert.ok(!sameFile(one, two) && !sameFile(one, { ...two, dev: 0n }));
assert.ok(!sameFile(one, { ...one, dev: 8n }), "another volume");
assert.ok(!sameFile(one, { ...one, dev: 0n, birthtimeNs: one.birthtimeNs + 1n }), "the number of one there no more, given again");
assert.ok(!sameFile(one, null) && !sameFile(null, null));
assert.ok(sameIdentity("7:12", "7:12") && sameIdentity("0:12", "7:12") && sameIdentity("7:12", "0:12"));
assert.ok(!sameIdentity("7:12", "8:12") && !sameIdentity("0:12", "7:13") && !sameIdentity(null, null) && !sameIdentity("7:12", null));

const identity = folderIdentityNow(root);
const real = { stat: fs.stat, lstat: fs.lstat };
for (const name of ["stat", "lstat"]) fs[name] = async (target, options) => {
  const stat = await real[name](target, options);
  stat.dev = options?.bigint ? 0n : 0;
  return stat;
};
try {
  const rules = rulesOf(root);
  await rules.load("", [".gitignore"]);
  assert.deepEqual([rules.problems(), rules.check("kept", true)], [[], "gitignore"], "a .gitignore counts");
  const at = path.join(root, "one.png");
  const open = await openStamped(at, async () => at);
  assert.ok(open, "a picture is served");
  await open.handle.close();
  assert.equal(await openStamped(at, async () => path.join(root, "two.png")).catch(() => null), null, "never one put in its place");
} finally {
  Object.assign(fs, real);
}
// A folder added by such a Node, asked by another: the folder it was.
if (identity) {
  const [, number] = identity.split(":");
  assert.equal(rootReplaced({ root, identity: `0:${number}` }), false);
  assert.equal(rootReplaced({ root, identity: `0:${number}1` }), true);
}
assert.ok(nodeFs.existsSync(root));

console.log("same-file.mjs passed");
