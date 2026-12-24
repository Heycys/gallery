import "./workspace-env.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import YAML from "yaml";
import { removedAtExit } from "./workspace-env.mjs";

// The workflow that publishes the npm package (.github/workflows/npm-publish.yml, docs/internals.md "Publishing") and the digest it
// compares by (src/cli/release-digest.mjs). Nothing here asks npm or GitHub: the file is read, what must stay true of it is held, and
// its scripts run in this machine's bash with stand-ins for curl and npm.

const root = path.resolve(import.meta.dirname, "..", "..");
const text = fs.readFileSync(path.join(root, ".github", "workflows", "npm-publish.yml"), "utf8");
const { on, permissions, defaults, jobs } = YAML.parse(text);
const named = (job, name) => jobs[job].steps.find((step) => step.name === name);
const temp = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-npm-workflow-")));

// ---------- when it starts, and what it may do ----------
assert.deepEqual(Object.keys(on), ["workflow_dispatch"], "by hand only");
assert.deepEqual(Object.keys(on.workflow_dispatch.inputs), ["digest"]);
assert.equal(on.workflow_dispatch.inputs.digest.required, true);
assert.deepEqual(permissions, {});
assert.equal(defaults.run.shell, "bash");
assert.deepEqual(Object.keys(jobs), ["build", "publish"]);
assert.deepEqual(jobs.build.permissions, { contents: "read" }, "the job that runs the repository's and its dependencies' code cannot ask for npm's trust");
assert.equal(jobs.build.environment, undefined);
assert.deepEqual(jobs.publish.permissions, { "id-token": "write" });
assert.equal(jobs.publish.environment, "npm", "the reviewed environment, the one npm's trusted publisher names");
assert.equal(jobs.publish.needs, "build");
assert.ok(!jobs.publish.steps.some((step) => step.uses?.startsWith("actions/checkout")), "the publishing job has nothing of the repository's");
const active = text.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");
assert.doesNotMatch(active, /secrets\.|NODE_AUTH_TOKEN|_authToken/, "no token is kept or read");

const steps = Object.values(jobs).flatMap((job) => job.steps);
const desktop = fs.readFileSync(path.join(root, ".github", "workflows", "desktop.yml"), "utf8");
for (const step of steps) {
  if (step.uses) {
    assert.match(step.uses, /^actions\/[\w-]+@[0-9a-f]{40}$/);
    assert.ok(desktop.includes(`uses: ${step.uses} #`), `${step.uses}: the same commit as in desktop.yml`);
  }
  if (step.run) assert.ok(!step.run.includes("${{"), `${step.name}: a script holds no expression`);
}
const checkout = jobs.build.steps.find((step) => step.uses?.startsWith("actions/checkout"));
assert.deepEqual(checkout.with, { ref: "${{ github.sha }}", "persist-credentials": false });
assert.equal(named("build", "Install the dependencies").run, "npm ci --ignore-scripts");
const order = ["Build the package", "Compare it with the package the gate tried", "Pack it", "Keep the package for the publishing job"].map((name) => jobs.build.steps.indexOf(named("build", name)));
assert.ok(order[0] > 0 && order.every((at, index) => index === 0 || at > order[index - 1]), "built, compared, packed, handed on");
assert.equal(named("publish", "Fetch the package").with.name, named("build", "Keep the package for the publishing job").with.name);
assert.equal(named("publish", "Fetch the package").with["digest-mismatch"], "error");
assert.equal((active.match(/npm publish "/g) ?? []).length, 1);

// npm compares the package's repository with the one the run is in, letter for letter.
assert.ok(fs.readFileSync(path.join(root, "src", "cli", "release-build.mjs"), "utf8").includes('url: "git+https://github.com/Heycys/gallery.git"'), "the repository's name as GitHub writes it");

// ---------- the digest ----------
const digestOf = (folder, ...more) => spawnSync(process.execPath, [path.join(root, "src", "cli", "release-digest.mjs"), folder, ...more], { encoding: "utf8" });
const packageAt = (name, { built = "2026-01-01T00:00:00.000Z", code = "one", version = "1.2.3" } = {}) => {
  const folder = path.join(temp, name);
  fs.mkdirSync(path.join(folder, "dist"), { recursive: true });
  fs.writeFileSync(path.join(folder, "package.json"), JSON.stringify({ name: "@heycys/gallery", version }));
  fs.writeFileSync(path.join(folder, "release.json"), JSON.stringify({ name: "@heycys/gallery", version, built, stamps: { editor: "a" } }));
  fs.writeFileSync(path.join(folder, "dist", "cli.mjs"), code);
  return folder;
};
const first = packageAt("first");
const digest = digestOf(first).stdout.slice(0, 64);
assert.match(digest, /^[0-9a-f]{64}$/);
assert.equal(digestOf(packageAt("later", { built: "2026-02-02T00:00:00.000Z" })).stdout.slice(0, 64), digest, "the time of the build is no difference");
const other = packageAt("other", { code: "two" });
assert.notEqual(digestOf(other).stdout.slice(0, 64), digest, "a byte of a file is");
const more = packageAt("more");
fs.writeFileSync(path.join(more, "dist", "extra.mjs"), "");
assert.notEqual(digestOf(more).stdout.slice(0, 64), digest, "so is one file more, an empty one too");
assert.equal(digestOf(first, "--expect", digest, "--version", "1.2.3").status, 0);
assert.equal(digestOf(other, "--expect", digest).status, 1);
assert.equal(digestOf(first, "--expect", digest, "--version", "1.2.4").status, 1);
assert.equal(digestOf(path.join(temp, "nothing")).status, 1);

// ---------- the scripts ----------
if (spawnSync("bash", ["--version"]).status !== 0) console.log("no bash here: the scripts are not run");
else {
  for (const step of steps.filter((each) => each.run)) {
    const syntax = spawnSync("bash", ["-n"], { input: step.run, encoding: "utf8" });
    assert.equal(syntax.status, 0, `${step.name}: ${syntax.stderr}`);
  }

  const check = (env) => {
    const output = path.join(temp, "output");
    fs.writeFileSync(output, "");
    const run = spawnSync("bash", ["-s"], { input: named("build", "Check what the run is made from").run, encoding: "utf8", cwd: temp,
      env: { ...process.env, GITHUB_OUTPUT: "output", GITHUB_REPOSITORY: "Heycys/gallery", GITHUB_REF: "refs/tags/v1.2.3", DIGEST: digest, ...env } });
    return { status: run.status, output: fs.readFileSync(output, "utf8") };
  };
  assert.deepEqual(check({}), { status: 0, output: "version=1.2.3\n" });
  for (const env of [{ GITHUB_REF: "refs/heads/main" }, { GITHUB_REF: "refs/heads/v1.2.3" }, { GITHUB_REF: "refs/tags/v1.2.3-beta.1" }, { GITHUB_REPOSITORY: "someone/gallery" },
    { DIGEST: "" }, { DIGEST: digest.toUpperCase().replace(/^./, "A") }, { DIGEST: `${digest}\nx` }]) assert.deepEqual(check(env), { status: 1, output: "" }, JSON.stringify(env));

  // npm's registry is a file here: what it answers for the version, which the stand-in for `npm publish` writes.
  const bytes = Buffer.from("a package");
  const mine = `sha512-${crypto.createHash("sha512").update(bytes).digest("base64")}`;
  const publish = (name, { live = null, takes = mine, code = "", sha256 = crypto.createHash("sha256").update(bytes).digest("hex") } = {}) => {
    const folder = path.join(temp, `publish-${name}`);
    fs.mkdirSync(path.join(folder, "packed"), { recursive: true });
    fs.writeFileSync(path.join(folder, "packed", "gallery.tgz"), bytes);
    const answer = (integrity) => JSON.stringify({ dist: { integrity } });
    if (live) fs.writeFileSync(path.join(folder, "live.json"), answer(live));
    if (takes) fs.writeFileSync(path.join(folder, "taken.json"), answer(takes));
    const standIns = `
curl() { if [ -n "$CODE" ]; then printf '%s' "$CODE"; elif [ -f live.json ]; then cp live.json answer.json; printf 200; else printf 404; fi; }
npm() { echo "$*" >> asked; if [ -f taken.json ]; then cp taken.json live.json; fi; }
sleep() { :; }
`;
    const run = spawnSync("bash", ["-s"], { input: `${standIns}${named("publish", "Publish it").run}`, encoding: "utf8", cwd: folder,
      env: { ...process.env, GITHUB_STEP_SUMMARY: "summary", VERSION: "1.2.3", SHA256: sha256, CODE: code } });
    const asked = path.join(folder, "asked");
    return { status: run.status, asked: fs.existsSync(asked) ? fs.readFileSync(asked, "utf8") : "", said: run.stdout + run.stderr };
  };
  const command = "publish ./packed/gallery.tgz --access public --ignore-scripts\n";
  const fresh = publish("fresh");
  assert.deepEqual([fresh.status, fresh.asked], [0, command], fresh.said);
  const again = publish("again", { live: mine });
  assert.deepEqual([again.status, again.asked], [0, ""], "a run made again finds its own package there");
  for (const [name, options, asked] of [
    ["taken", { live: "sha512-another" }, ""],
    ["unanswered", { code: "503" }, ""],
    ["changed", { sha256: "0".repeat(64) }, ""],
    ["unseen", { takes: null }, command],
    ["swapped", { takes: "sha512-another" }, command],
  ]) {
    const run = publish(name, options);
    assert.deepEqual([run.status, run.asked], [1, asked], `${name}: ${run.said}`);
  }
}
console.log("npm workflow: by hand from a version tag, the gate's package alone, no token, never a version twice");
