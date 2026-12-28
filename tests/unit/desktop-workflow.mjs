import "./workspace-env.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import YAML from "yaml";
import { installerName } from "../../src/cli/updates.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// The workflow that builds the desktop installers (.github/workflows/desktop.yml, docs/desktop.md): nothing here runs GitHub Actions;
// it reads the file, holds what must stay true of it, and runs its scripts in this machine's bash with stand-ins for `git ls-remote`
// and `gh`. It starts only from a release or by hand (never a pull request: the repository is public); what it builds is one commit
// of this repository's own branches and tags, the same on the three machines, and a release gets its tag's code only; the token is
// read-only except in the one job that puts files on a release; the macOS signing secrets are an environment's, read only by a run
// that signs and then all five of them; a release's file is never replaced unless asked; every action is GitHub's own and named by a
// commit; the installers it names are the ones the app's "check for updates" looks for.
// DESKTOP_WORKFLOW_FILE and DESKTOP_PACKAGE_FILE read another copy of the two files (a test of this test: break a copy, see it fail).

const root = path.resolve(import.meta.dirname, "..", "..");
const workflowFile = process.env.DESKTOP_WORKFLOW_FILE || path.join(root, ".github", "workflows", "desktop.yml");
const text = fs.readFileSync(workflowFile, "utf8");
const workflow = YAML.parse(text);
const jobs = workflow.jobs;
const stepOf = (job, test) => jobs[job].steps.find(test);
const named = (job, name) => stepOf(job, (step) => step.name === name);

// ---------- when it starts ----------
assert.deepEqual(Object.keys(workflow.on).sort(), ["release", "workflow_dispatch"], "it starts from a release or by hand, and from nothing else (no pull request, no push)");
assert.deepEqual(workflow.on.release.types, ["published"], "a release being published");
const inputs = workflow.on.workflow_dispatch.inputs;
assert.deepEqual(Object.keys(inputs).sort(), ["ref", "release_tag", "replace", "sign_test"], "by hand: a ref to build, optionally a release to put the installers on, and whether to replace its files");
assert.deepEqual([inputs.sign_test.type, inputs.sign_test.default], ["boolean", false]);
assert.equal(inputs.release_tag.default, "", "by hand, nothing goes on a release unless one is named");
assert.ok(inputs.replace.type === "boolean" && inputs.replace.default === false, "a release's file is replaced only when that is ticked");

// ---------- what the token may do ----------
assert.deepEqual(workflow.permissions, {}, "the workflow grants nothing; each job asks");
assert.deepEqual(Object.keys(jobs).sort(), ["build", "plan", "publish", "sign_mac", "verify"], "building, signing, smoke and publishing have separate runners");
assert.deepEqual(jobs.plan.permissions, {}, "planning needs no permission (the branches and tags of a public repository are listed without one)");
assert.deepEqual(jobs.build.permissions, { contents: "read" }, "the build, which runs the repository's scripts and the npm packages, only reads");
assert.deepEqual(jobs.publish.permissions, { contents: "write", "id-token": "write", attestations: "write" }, "the job that puts files on the release writes them and their provenance, and nothing else does");
assert.ok(jobs.publish.steps.every((step) => !step.run || !/npm |node /.test(step.run)), "and runs nothing of the repository's or of npm's");
assert.ok(String(jobs.publish.if).includes("!cancelled()") && String(jobs.publish.if).includes("needs.plan.outputs.tag"), "it runs after a failed leg too, and only for a release tag");
assert.deepEqual(jobs.publish.needs.slice().sort(), ["plan", "sign_mac", "verify"]);
assert.ok(jobs.publish.if.includes("inputs.sign_test != true") && jobs.publish.if.includes("needs.plan.outputs.tag != ''"));
assert.ok(jobs.publish.if.includes("needs.verify.result == 'success'") && jobs.publish.if.includes("needs.plan.outputs.signing == 'false' && needs.verify.result == 'failure'"));
assert.deepEqual(jobs.sign_mac.permissions, {});
assert.deepEqual(jobs.verify.permissions, { contents: "read" });

// ---------- the shell ----------
assert.equal(workflow.defaults?.run?.shell, "bash", "every script runs in bash, Windows's too (its default would be PowerShell, which reads none of them)");
for (const [name, job] of Object.entries(jobs)) {
  assert.ok(!job.defaults?.run?.shell || job.defaults.run.shell === "bash", `${name}: no other shell`);
  for (const step of job.steps) assert.ok(!step.shell || step.shell === "bash", `${name}: ${step.name}: no other shell`);
}
// The build's scripts run on macOS's bash too, 3.2: nothing of bash 4 or later.
for (const step of [...jobs.build.steps, ...jobs.sign_mac.steps, ...jobs.verify.steps].filter((each) => each.run)) {
  assert.ok(!/declare -[An]|local -n|mapfile|readarray|coproc|\|&|&>>|\$\{[A-Za-z_]\w*(\^\^|,,|\^|,)\}/.test(step.run), `${step.name}: nothing bash 3.2 (macOS) does not have`);
}

// ---------- the steps ----------
const steps = Object.values(jobs).flatMap((job) => job.steps);
const used = steps.filter((step) => step.uses).map((step) => step.uses);
assert.ok(used.length >= 4, "it uses actions");
for (const uses of used) {
  assert.match(uses, /^actions\/[\w-]+@[0-9a-f]{40}$/, `${uses}: GitHub's own action, named by its full commit`);
  const line = text.split("\n").find((each) => each.includes(`uses: ${uses}`));
  assert.match(line, /# v\d+\.\d+\.\d+$/, `${uses}: the line says which release the commit is`);
}
for (const line of text.split("\n")) {
  const usesLine = /^\s*(?:-\s+)?uses:\s*(\S+)/.exec(line);
  if (usesLine) assert.ok(usesLine[1].startsWith("actions/"), `${usesLine[1]}: no action but GitHub's own is used (commented-out ones aside)`);
}
for (const step of steps) {
  if (!step.run) continue;
  assert.ok(!step.run.includes("${{"), `${step.name}: a script holds no expression; what it needs comes in through env`);
  assert.ok(!/echo[^\n]*\$\{?(CSC_|APPLE_API_KEY\b)/.test(step.run), `${step.name}: a secret is never echoed`);
}
const active = text.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n"); // without the comment lines
const secrets = new Set([...active.matchAll(/secrets\.([A-Z_]+)/g)].map((match) => match[1]));
assert.deepEqual([...secrets].sort(), ["APPLE_API_ISSUER", "APPLE_API_KEY", "APPLE_API_KEY_ID", "CSC_KEY_PASSWORD", "CSC_LINK", "GITHUB_TOKEN"], "the secrets it reads: the five signing ones and the workflow's own token");
for (const step of steps) {
  const reads = JSON.stringify(step.env ?? {}).match(/secrets\.(CSC_|APPLE_)/);
  if (reads) assert.ok(jobs.sign_mac.steps.includes(step), `${step.name}: only the signer can read Apple credentials`);
}
assert.ok(!/pull_request/.test(active), "pull_request is named nowhere but in a comment");
assert.ok(!steps.some((step) => step.uses?.startsWith("actions/checkout") && step.with?.["persist-credentials"] !== false), "the checkout does not leave the token in the clone");

// What the build steps run exists, and how.
const rootPackage = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const desktopPackage = JSON.parse(fs.readFileSync(process.env.DESKTOP_PACKAGE_FILE || path.join(root, "desktop", "package.json"), "utf8"));
const runs = steps.map((step) => step.run).filter(Boolean).join("\n");
for (const script of ["release:build", "desktop:install"]) {
  assert.ok(rootPackage.scripts[script] && runs.includes(`npm run ${script}`), `npm run ${script}: the script is there and the workflow runs it`);
}
assert.ok(desktopPackage.scripts.dist && runs.includes("npm run dist --prefix desktop"), "the electron-builder script is there and the workflow runs it");
for (const script of ["dist", "dist:dir"]) {
  assert.match(desktopPackage.scripts[script], /(^|\s)--publish never(\s|$)/, `desktop/package.json ${script}: --publish never (else electron-builder publishes by itself on a tag, and the build has no token for it)`);
}
for (const file of ["desktop/scripts/stage.mjs", "desktop/scripts/mac-icons.mjs", "desktop/tests/smoke.mjs", "desktop/tests/smoke-mac.mjs"]) {
  assert.ok(fs.existsSync(path.join(root, file)) && runs.includes(file), `${file}: the file is there and the workflow runs it`);
}
assert.ok(text.includes("signpath/github-action-submit-signing-request@<") && !used.some((uses) => uses.startsWith("signpath")), "the SignPath step is a comment, waiting for the approval");
const buildOrder = jobs.build.steps.map((step) => step.name);
const icons = named("build", "Check and pack the icons (macOS)");
assert.ok(icons.if === "runner.os == 'macOS'" && ["Stage the macOS app for signing", "Build the installers (macOS, unsigned preview)"].every((name) => buildOrder.indexOf(icons.name) < buildOrder.indexOf(name)), "iconutil has read and packed the icons before the app is, signed or not");
const install = named("build", "Install the dependencies").run;
assert.ok(/^npm ci --ignore-scripts$/m.test(install) && /^npm run desktop:install -- --ignore-scripts$/m.test(install), "no npm package's install script runs in the build");
assert.ok(!/npm (ci|install|i)\b(?![^\n]*--ignore-scripts)/.test(runs.replace(/npm run desktop:install -- --ignore-scripts/, "")), "nor anywhere else");

// ---------- one commit, the plan's ----------
assert.deepEqual(Object.keys(jobs.plan.outputs).sort(), ["ref", "sha", "signing", "tag"]);
const checkout = stepOf("build", (step) => step.uses?.startsWith("actions/checkout"));
assert.equal(checkout.with.ref, "${{ needs.plan.outputs.sha }}", "the three machines check out the one commit the plan resolved, not a name that may move");
const checked = named("build", "Check the commit and the versions");
assert.ok(checked.env.PLAN_SHA === "${{ needs.plan.outputs.sha }}" && /git rev-parse HEAD/.test(checked.run) && /"\$head" != "\$PLAN_SHA"/.test(checked.run), "and the build stops when the checkout is not it");

// ---------- macOS signing ----------
assert.deepEqual(Object.keys(jobs).filter((job) => jobs[job].environment), ["sign_mac"]);
const signer = jobs.sign_mac;
assert.equal(signer.environment, "mac-signing");
assert.deepEqual(signer.needs, ["plan", "build"]);
assert.equal(signer["timeout-minutes"], 180);
for (const guard of ["needs.plan.outputs.signing == 'true'", "github.repository == 'Heycys/gallery'", "github.ref_type == 'tag'", "needs.plan.outputs.ref == github.ref", "needs.plan.outputs.sha == github.sha"]) assert.ok(signer.if.includes(guard), guard);
assert.deepEqual(signer.steps.filter((step) => step.uses).map((step) => step.uses.split("@")[0]), ["actions/download-artifact", "actions/upload-artifact"]);
for (const [name, job] of Object.entries(jobs)) {
  if (name !== "sign_mac") assert.doesNotMatch(JSON.stringify(job), /secrets\.(?:CSC_|APPLE_)/);
}
const signerScripts = signer.steps.map((step) => step.run || "").join("\n");
assert.doesNotMatch(signerScripts, /\b(?:npm|npx|yarn|pnpm|git|curl|wget|open -a|osascript|electron-builder)\b|node (?:desktop|\.\/)|^\s*source /m);
const signed = named("build", "Stage the macOS app for signing");
const unsigned = named("build", "Build the installers (macOS, unsigned preview)");
assert.equal(signed.if, "runner.os == 'macOS' && needs.plan.outputs.signing == 'true'");
assert.equal(unsigned.if, "runner.os == 'macOS' && needs.plan.outputs.signing != 'true'");
assert.equal(signed.env.CSC_IDENTITY_AUTO_DISCOVERY, "false");
assert.match(signed.run, /dist:dir .*--config\.mac\.identity=null/);
assert.ok(unsigned.run.includes("--config.mac.identity=-") && unsigned.run.includes("--config.mac.hardenedRuntime=false") && !unsigned.env);
const builder = YAML.parse(fs.readFileSync(path.join(root, "desktop", "electron-builder.yml"), "utf8"));
assert.equal(builder.mac.hardenedRuntime, true);
const preflight = named("sign_mac", "Validate and unpack Gallery.app");
const sign = named("sign_mac", "Sign and notarize the app and disk image");
const cleanup = named("sign_mac", "Remove temporary signing material");
assert.deepEqual(signer.steps.filter((step) => /secrets\./.test(JSON.stringify(step))), [sign]);
assert.deepEqual(Object.keys(sign.env).filter((key) => key !== "MATRIX_ID").sort(), [...secrets].filter((key) => key !== "GITHUB_TOKEN").sort());
for (const key of Object.keys(sign.env).filter((name) => name !== "MATRIX_ID")) assert.equal(sign.env[key], "${{ secrets." + key + " }}");
assert.ok(signer.steps.indexOf(preflight) < signer.steps.indexOf(sign) && signer.steps.indexOf(sign) < signer.steps.indexOf(cleanup));
assert.equal(cleanup.if, "always()");
for (const step of [sign, cleanup]) {
  assert.match(step.run, /security delete-keychain/);
  assert.ok(step.run.includes('rm -rf "$vault"'));
}
for (const fragment of ["trap cleanup EXIT", "umask 077", "--timestamp --options runtime", "notarytool submit", "--wait", "$status == Accepted", "stapler validate", 'notarize "$base.dmg" "$base.dmg"', 'codesign --verify --deep --strict "$app"']) assert.ok(sign.run.includes(fragment), fragment);
assert.ok(sign.run.indexOf('notarize "$vault/submit.zip" "$app"') < sign.run.indexOf('ditto -c -k --keepParent "$app" "$base.zip"'));
assert.doesNotMatch(sign.run, /codesign (?!.*--verify).*--deep/);
const entitlementKeys = (plist) => [...plist.matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map((entry) => entry[1]).sort();
assert.deepEqual(entitlementKeys(sign.run), entitlementKeys(fs.readFileSync(path.join(root, "desktop/build/entitlements.mac.plist"), "utf8")));
assert.equal(signer.steps[0].with.name, named("build", "Hand off the build").with.name);
assert.equal(signer.steps[0].with["digest-mismatch"], "error");
assert.deepEqual(jobs.verify.needs, ["plan", "build", "sign_mac"]);
assert.match(jobs.verify.if, /needs\.sign_mac\.result == 'success'/);
assert.match(jobs.verify.if, /needs\.plan\.outputs\.signing == 'false' && needs\.sign_mac\.result == 'skipped'/);
assert.deepEqual(jobs.verify.strategy.matrix, jobs.build.strategy.matrix);
assert.deepEqual(signer.strategy.matrix.include.map(({ id, runner }) => [id, runner]), jobs.build.strategy.matrix.include.slice(1).map(({ id, runner }) => [id, runner]));
assert.equal(stepOf("verify", (step) => step.uses?.startsWith("actions/checkout")).with.ref, checkout.with.ref);
assert.equal(named("verify", "Keep the installer as an artifact").with.name, "gallery-desktop-${{ matrix.id }}");
const smokeMacStep = named("verify", "Smoke test (macOS: mount the disk image, start the app)");
assert.equal(smokeMacStep.env.SIGNED, "${{ needs.plan.outputs.signing }}");
assert.ok(smokeMacStep.run.includes("--expect-signed --expect-notarized --check-update-zip"));

// ---------- the matrix ----------
assert.deepEqual(jobs.build.strategy.matrix.include.map((each) => `${each.id} ${each.runner}`), ["win-x64 windows-latest", "mac-arm64 macos-15", "mac-x64 macos-15-intel"], "Windows x64, an Apple silicon Mac and an Intel Mac");
assert.equal(jobs.build.strategy["fail-fast"], false, "one platform failing does not stop the others");
const platformOf = { "win-x64": ["win32", "x64"], "mac-arm64": ["darwin", "arm64"], "mac-x64": ["darwin", "x64"] };
const globToRegExp = (glob) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
const expand = (pattern, ext, arch) => pattern.replace("${version}", "9.8.7").replace("${arch}", arch).replace("${ext}", ext);
for (const each of jobs.build.strategy.matrix.include) {
  const [platform, arch] = platformOf[each.id];
  const wanted = installerName("9.8.7", platform, arch);
  assert.ok(wanted, `the app's update check names an installer for ${each.id}`);
  assert.match(wanted, globToRegExp(each.installer), `${each.id}: the pattern the workflow collects (${each.installer}) matches the name "check for updates" looks for (${wanted})`);
  const built = platform === "win32" ? expand(builder.nsis.artifactName, "exe", arch) : expand(builder.mac.artifactName, "dmg", arch);
  assert.equal(built, wanted, `${each.id}: electron-builder's artifactName makes exactly the name "check for updates" looks for`);
}
for (const each of jobs.build.strategy.matrix.include) {
  for (const other of jobs.build.strategy.matrix.include.filter((next) => next !== each)) {
    const [platform, arch] = platformOf[other.id];
    assert.doesNotMatch(installerName("9.8.7", platform, arch), globToRegExp(each.installer), `${each.id}'s pattern does not take ${other.id}'s installer`);
  }
}

// ---------- publish ----------
const fetches = jobs.publish.steps.filter((step) => step.uses?.startsWith("actions/download-artifact"));
assert.deepEqual(fetches.map((step) => [step.with.name, step.with.path, step["continue-on-error"], step.id]), ["win-x64", "mac-arm64", "mac-x64"].map((id) => [`gallery-desktop-${id}`, `installers/gallery-desktop-${id}`, true, `fetch-${id}`]), "each machine's artifact by its exact name into a folder of its own (a failed machine has none)");
assert.ok(fetches.every((step) => !step.with.pattern && !step.with["merge-multiple"]), "never merged into one folder");
const checkStep = named("publish", "Check each installer against its own machine's checksum");
const attest = stepOf("publish", (step) => step.uses?.startsWith("actions/attest-build-provenance"));
const putStep = named("publish", "Put them on the release");
const order = (step) => jobs.publish.steps.indexOf(step);
assert.ok(checkStep && attest && putStep && order(fetches.at(-1)) < order(checkStep) && order(checkStep) < order(attest) && order(attest) < order(putStep), "fetch, check, attest the provenance, then put on the release");
assert.equal(attest.with["subject-path"], "release-files/Gallery-*", "the provenance names the checked installers");
assert.ok(!jobs.build.steps.some((step) => step.uses?.startsWith("actions/attest")), "the build (which runs npm's packages) mints no attestation");
for (const id of ["WIN_X64", "MAC_ARM64", "MAC_X64"]) assert.equal(checkStep.env[`FETCHED_${id}`], `\${{ steps.fetch-${id.toLowerCase().replace("_", "-")}.outcome }}`, `the check knows whether ${id}'s artifact came`);
// A fetch that failed while every machine built is not a machine that failed: the check knows the build's result, and says which
// to the step that puts the files on, which fails the run after the others went on.
assert.ok(checkStep.id === "check" && checkStep.env.BUILD_RESULT === "${{ needs.verify.result }}" && putStep.env.UNFETCHED === "${{ steps.check.outputs.unfetched }}" && putStep.env.BUILD_RESULT === "${{ needs.verify.result }}", "the check and the put know the build's result and what was built but not fetched");
assert.ok(!checkStep["continue-on-error"] && !putStep["continue-on-error"] && !attest["continue-on-error"], "only the fetches may fail without failing the job");
assert.equal(putStep.env.REPLACE, "${{ inputs.replace }}", "replacing is the input's alone");
assert.equal(putStep.env.SIGNING, "${{ needs.plan.outputs.signing }}", "use the plan's publication policy");
for (const name of ["Gallery-Setup-$version-x64.exe", "Gallery-$version-arm64.dmg", "Gallery-$version-x64.dmg"]) assert.ok(checkStep.run.includes(`"${name}"`), `the release gets ${name} and nothing named otherwise`);
const publishScripts = jobs.publish.steps.map((step) => step.run).filter(Boolean).join("\n");
assert.ok(!/latest\S*\.yml|blockmap/.test(publishScripts));
assert.ok(signed.run.includes("extraMetadata.gallerySigned=yes") && !unsigned.run.includes("gallerySigned"));
assert.ok(checkStep.run.includes('mac-* && "$SIGNING" == true') && checkStep.run.includes("sha256sum -c -"));
assert.ok(checkStep.run.includes("https://github.com/Heycys/gallery/releases/download/%s/%s"));
assert.ok(/^\s*rm -rf out\n\s*mkdir out$/m.test(named("verify", "Collect the installer and its checksum").run), "the artifact's folder starts empty");

// ---------- the scripts parse ----------
const bash = spawnSync("bash", ["--version"], { encoding: "utf8" });
if (bash.status === 0) {
  for (const step of steps) {
    if (!step.run) continue;
    const syntax = spawnSync("bash", ["-n"], { input: step.run, encoding: "utf8" });
    assert.equal(syntax.status, 0, `${step.name}: bash reads the script (${syntax.stderr})`);
  }
} else console.log("desktop-workflow: bash is not here, the scripts' syntax was not read");

// ---------- the scripts run ----------
if (bash.status === 0) {
  const scratch = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-desktop-workflow-")));
  const posix = (file) => file.replace(/\\/g, "/");
  const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
  let counter = 0;
  /** Runs a step's script in bash in `cwd`, with `bin` before PATH: { status, said, outputs, summary }. */
  const runStep = (step, env, { cwd = scratch, bin = null } = {}) => {
    const at = path.join(scratch, `run-${++counter}`);
    fs.mkdirSync(at, { recursive: true });
    // Git Bash prepends its own tools at startup. Put the fixtures first inside bash too.
    const prefix = bin && process.platform === "win32" ? 'export PATH="$(cygpath -u "$TEST_TOOLS"):$PATH"\n' : "";
    fs.writeFileSync(path.join(at, "script.sh"), prefix + step.run);
    for (const name of ["output", "summary"]) fs.writeFileSync(path.join(at, name), "");
    fs.mkdirSync(path.join(at, "temp"));
    const result = spawnSync("bash", [path.join(at, "script.sh")], {
      cwd, encoding: "utf8",
      env: { ...process.env, ...(bin && { TEST_TOOLS: bin, PATH: `${bin}${path.delimiter}${process.env.PATH}` }), GITHUB_OUTPUT: path.join(at, "output"), GITHUB_STEP_SUMMARY: path.join(at, "summary"), RUNNER_TEMP: path.join(at, "temp"), GITHUB_REPOSITORY: "Heycys/gallery", ...env },
    });
    const outputs = Object.fromEntries(fs.readFileSync(path.join(at, "output"), "utf8").split("\n").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
    return { status: result.status, said: `${result.stdout}${result.stderr}`, outputs, summary: fs.readFileSync(path.join(at, "summary"), "utf8"), temp: path.join(at, "temp") };
  };
  const tool = (folder, name, body) => {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, name), `#!/bin/bash\n${body}`);
    fs.chmodSync(path.join(folder, name), 0o755);
  };

  // ---- the plan: what is built, from which commit, and where it goes ----
  {
    const MAIN = "3dc318ffe52b39642cac91662734cde19620806f";
    const PULL = "4ed87fe56fd83da9f30857142c4ee9b909419d6b";
    const bin = path.join(scratch, "plan-bin");
    // `git ls-remote` of a repository with main, a pull request, an annotated tag (with its peeled line), a lightweight tag and a
    // name that is both a branch and a tag.
    fs.writeFileSync(path.join(scratch, "refs.txt"), [`${MAIN}\tHEAD`, `${MAIN}\trefs/heads/main`, `${"1".repeat(40)}\trefs/heads/v9`, `${PULL}\trefs/pull/1/head`, `${"7".repeat(40)}\trefs/tags/v0.4.3`, `${MAIN}\trefs/tags/v0.4.3^{}`, `${"2".repeat(40)}\trefs/tags/v9`, `${"5".repeat(40)}\trefs/tags/v0.5.0`, ""].join("\n"));
    tool(bin, "git", `[ "$1" = ls-remote ] && [ "$2" = "https://github.com/Heycys/gallery" ] || { echo "stand-in git: $*" >&2; exit 2; }\ncat "${posix(path.join(scratch, "refs.txt"))}"\n`);
    const plan = stepOf("plan", (step) => step.id === "plan");
    const base = { EVENT: "workflow_dispatch", SIGN_TEST: "", REPLACE: "", RELEASE_TAG: "", INPUT_REF: "", INPUT_TAG: "", RUN_REF: "refs/heads/main", RUN_SHA: MAIN, REPOSITORY_URL: "https://github.com/Heycys/gallery", MAC_SIGNING: "" };
    const planned = (env) => runStep(plan, { ...base, ...env }, { bin });
    const builds = (label, env, sha, ref, tag = "", signing = "false") => {
      const result = planned(env);
      assert.equal(result.status, 0, `plan, ${label}: ${result.said}`);
      assert.deepEqual(result.outputs, { sha, ref, tag, signing }, `plan, ${label}`);
    };
    const refuses = (label, env, pattern) => {
      const result = planned(env);
      assert.equal(result.status, 1, `plan, ${label}: refused (${result.said})`);
      assert.match(result.said, pattern, `plan, ${label}: says why`);
      assert.deepEqual(result.outputs, {}, `plan, ${label}: no output`);
      assert.ok(!/\n(?!::error::)[^\n]*::/.test(`\n${result.said.trim()}`) && result.said.trim().split("\n").length === 1, `plan, ${label}: one line, no workflow command smuggled in by a line break`);
    };
    builds("a release", { EVENT: "release", RELEASE_TAG: "v0.4.3", RUN_REF: "refs/tags/v0.4.3" }, MAIN, "refs/tags/v0.4.3", "v0.4.3");
    builds("a release, MAC_SIGNING=required", { EVENT: "release", RELEASE_TAG: "v0.4.3", RUN_REF: "refs/tags/v0.4.3", MAC_SIGNING: "required" }, MAIN, "refs/tags/v0.4.3", "v0.4.3", "true");
    refuses("a release whose tag moved", { EVENT: "release", RELEASE_TAG: "v0.4.3", RUN_SHA: "9".repeat(40) }, /the tag moved/);
    builds("release_tag, ref empty: the tag's commit (peeled)", { INPUT_TAG: "v0.4.3" }, MAIN, "refs/tags/v0.4.3", "v0.4.3");
    builds("release_tag, ref the same tag", { INPUT_TAG: "v0.4.3", INPUT_REF: "refs/tags/v0.4.3" }, MAIN, "refs/tags/v0.4.3", "v0.4.3");
    refuses("release_tag with a pull request's ref", { INPUT_TAG: "v0.4.3", INPUT_REF: "refs/pull/7/head" }, /built from v0\.4\.3 itself: leave ref empty/);
    refuses("release_tag with a branch", { INPUT_TAG: "v0.4.3", INPUT_REF: "main" }, /built from v0\.4\.3 itself/);
    refuses("release_tag with a commit", { INPUT_TAG: "v0.4.3", INPUT_REF: MAIN }, /built from v0\.4\.3 itself/);
    refuses("release_tag of no tag", { INPUT_TAG: "v7.7.7" }, /no tag v7\.7\.7/);
    refuses("release_tag with a line break", { INPUT_TAG: "v0.5.0\nref=refs/pull/7/head" }, /'v0\.5\.0\\nref=refs\/pull\/7\/head' is not a version tag/);
    refuses("release_tag with ..", { INPUT_TAG: "v0.5.0-rc..1" }, /not a version tag/);
    refuses("release_tag not a version", { INPUT_TAG: "latest" }, /not a version tag/);
    refuses("MAC_SIGNING required, release_tag run from a branch", { INPUT_TAG: "v0.4.3", MAC_SIGNING: "required" }, /made from the tag itself/);
    builds("MAC_SIGNING required, release_tag run from the tag", { INPUT_TAG: "v0.4.3", RUN_REF: "refs/tags/v0.4.3", MAC_SIGNING: "required" }, MAIN, "refs/tags/v0.4.3", "v0.4.3", "true");
    builds("MAC_SIGNING required, artifacts only: not signed", { MAC_SIGNING: "required" }, MAIN, "refs/heads/main");
    const testRun = { SIGN_TEST: "true", RUN_REF: "refs/tags/v0.4.3", MAC_SIGNING: "required" };
    builds("sign_test signs the current tag without a release destination", testRun, MAIN, testRun.RUN_REF, "", "true");
    refuses("sign_test from main", { ...testRun, RUN_REF: "refs/heads/main" }, /Choose a version tag/);
    refuses("sign_test with no signing", { ...testRun, MAC_SIGNING: "" }, /requires MAC_SIGNING/);
    refuses("sign_test from another repository", { ...testRun, GITHUB_REPOSITORY: "other/gallery" }, /may request signing/);
    refuses("sign_test moved tag", { ...testRun, RUN_SHA: "8".repeat(40) }, /tag moved/);
    refuses("signed manual release moved tag", { ...testRun, SIGN_TEST: "false", INPUT_TAG: "v0.4.3", RUN_SHA: "8".repeat(40) }, /tag moved/);
    for (const extra of [{ INPUT_REF: "main" }, { INPUT_TAG: "v0.4.3" }, { REPLACE: "true" }]) {
      refuses("sign_test with another input", { ...testRun, ...extra }, /cannot be combined/);
    }
    refuses("MAC_SIGNING another word", { MAC_SIGNING: "yes" }, /MAC_SIGNING is 'yes'/);
    for (const ref of ["refs/pull/7/head", "refs/pull/7/merge"]) refuses(`ref ${ref}`, { INPUT_REF: ref }, /a pull request's/);
    for (const ref of ["main\nfoo bar;$(id)", "main\r", "-c", "--upload-pack=touch", "../x", "main..v0.4.3", "a//b", "/main", "main/", ".hidden", "x.lock", "a b", "main;id"]) {
      refuses(`ref ${JSON.stringify(ref)}`, { INPUT_REF: ref }, /is no branch, tag or commit of this repository's shape/);
    }
    refuses("ref refs/remotes/…", { INPUT_REF: "refs/remotes/origin/main" }, /neither a branch .* nor a tag/);
    builds("ref main", { INPUT_REF: "main" }, MAIN, "refs/heads/main");
    builds("ref refs/heads/main", { INPUT_REF: "refs/heads/main" }, MAIN, "refs/heads/main");
    builds("ref a tag by its name", { INPUT_REF: "v0.4.3" }, MAIN, "refs/tags/v0.4.3");
    builds("ref a lightweight tag", { INPUT_REF: "refs/tags/v0.5.0" }, "5".repeat(40), "refs/tags/v0.5.0");
    refuses("ref both a branch and a tag", { INPUT_REF: "v9" }, /Both a branch and a tag are named v9/);
    builds("ref the full SHA of main's tip", { INPUT_REF: MAIN }, MAIN, "refs/heads/main");
    refuses("ref a pull request's commit", { INPUT_REF: PULL }, /not at the tip of a branch or a tag of this repository/);
    refuses("ref a fork's commit", { INPUT_REF: "abcdef".repeat(6) + "abcd" }, /not at the tip of a branch or a tag/);
    refuses("ref a short SHA", { INPUT_REF: "3dc318f" }, /no branch or tag 3dc318f \(a commit is given by its full 40-character SHA\)/);
    builds("nothing: what the run is made from", {}, MAIN, "refs/heads/main");
    // (GitHub gives no ref with a line break; the last check before GITHUB_OUTPUT would stop one all the same.)
    refuses("the run's own ref with a line break", { RUN_REF: "refs/heads/main\nsigning=true" }, /A line break in 'refs\/heads\/main\\nsigning=true'/);
    builds("a push (a first run's temporary trigger): artifacts only", { EVENT: "push", RUN_REF: "refs/heads/desktop-ci" }, MAIN, "refs/heads/desktop-ci");
    {
      const result = planned({ REPOSITORY_URL: "https://github.com/another-owner/gallery" });
      assert.ok(result.status === 1 && /Could not list the branches and tags/.test(result.said) && !Object.keys(result.outputs).length, `plan: ls-remote failing, stopped (${result.said})`);
    }
  }

  // ---- Missing values fail before any file is written. Never pass real credentials to these tests. ----
  {
    const five = Object.fromEntries(["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"].map((key) => [key, "fixture-" + key]));
    for (const left of Object.keys(five)) {
      const result = runStep(sign, { ...five, [left]: "" });
      assert.equal(result.status, 1, result.said);
      assert.ok(result.said.includes("has no " + left) && !result.said.includes("fixture-"), result.said);
      assert.deepEqual(result.outputs, {});
      assert.deepEqual(fs.readdirSync(result.temp), []);
    }
  }

  // Run the actual control flow with inert substitutes. No Mac tools or credentials are used here.
  {
    const folder = path.join(scratch, "signing fixture");
    const tools = path.join(scratch, "sign-tools");
    const signScript = sign.run
      .replace("export PATH=/usr/bin:/bin:/usr/sbin:/sbin", "")
      .replace("/usr/bin/base64 -D", "cat")
      .replace("/usr/bin/file -b", "fixture-kind")
      .replace('[[ -x "$entry" ]] || continue', ':'); // Git Bash does not preserve the fixture's executable bit.
    tool(tools, "fixture-kind", 'echo "Mach-O 64-bit executable"');
    tool(tools, "security", `case "$1" in
  import)
    case "$2" in
      */certificate.p12) [[ "$VERDICT" == Invalid ]] || exit 1 ;;
      */import.p12) [[ -f "$2" ]] || exit 1; echo reimport >> operations ;;
      *) exit 1 ;;
    esac ;;
  list-keychains) [[ "$2 $3 $4" == "-d user -s" && "$5" == */gallery.keychain-db ]] || exit 1; echo visible >> operations ;;
  find-identity)
    if [[ "$#" == 4 ]]; then
      grep -q '^visible$' operations && [[ "$VERDICT" != Hidden ]] || exit 0
    fi
    echo '1) 0123456789ABCDEF0123456789ABCDEF01234567 "Developer ID Application: fixture"' ;;
esac`);
    tool(tools, "codesign", 'echo "sign ${@: -1}" >> operations');
    tool(tools, "openssl", `if [[ "$1" == rand ]]; then echo temporary; exit 0; fi
[[ "$1" == pkcs12 ]] || exit 1
if [[ "$2" == -export ]]; then
  [[ "$TRANSFER_PASS" == temporary && "$*" == *' -passin env:TRANSFER_PASS -passout env:TRANSFER_PASS '* ]] || exit 1
  output="$6"
else
  [[ "$SOURCE_PASS" == fixture-password && "$TRANSFER_PASS" == temporary && "$*" == *' -aes256 -out '* ]] || exit 1
  echo verify >> operations
  [[ "$VERDICT" != Corrupt ]] || exit 1
  output="\${@: -1}"
fi
echo fixture > "$output"`);
    tool(tools, "ditto", 'echo fixture > "${@: -1}"');
    tool(tools, "hdiutil", 'echo image > "${@: -1}"');
    tool(tools, "plutil", 'if [[ $2 == status ]]; then echo "$VERDICT"; else echo request; fi');
    tool(tools, "xcrun", 'echo "$1 $2" >> operations');
    // Git Bash may create a copy of /Applications for ln -s. Skip that link in the fixture.
    tool(tools, "ln", "exit 0");
    for (const verdict of ["Invalid", "Accepted", "Corrupt", "Hidden"]) {
      const cwd = path.join(folder, verdict);
      const contents = path.join(cwd, "image", "Gallery.app", "Contents");
      const nodePath = path.join(contents, "Resources", "node", "bin", "node");
      fs.mkdirSync(path.dirname(nodePath), { recursive: true });
      fs.writeFileSync(nodePath, "fixture");
      fs.mkdirSync(path.join(contents, "Frameworks", "Helper.app"), { recursive: true });
      const framework = path.join(contents, "Frameworks", "Electron Framework.framework", "Versions", "A");
      fs.mkdirSync(framework, { recursive: true });
      fs.writeFileSync(path.join(framework, "Electron Framework"), "fixture");
      fs.mkdirSync(path.join(framework, "Helpers"));
      fs.writeFileSync(path.join(framework, "Helpers", "app_shim_loader"), "fixture");
      const result = runStep({ run: signScript }, {
        CSC_LINK: "fixture-link", CSC_KEY_PASSWORD: "fixture-password", APPLE_API_KEY: "fixture-key",
        APPLE_API_KEY_ID: "fixture-id", APPLE_API_ISSUER: "fixture-issuer", VERDICT: verdict,
        MATRIX_ID: "mac-arm64", GITHUB_REF_NAME: "v1.2.3",
      }, { cwd, bin: tools });
      assert.deepEqual(fs.readdirSync(result.temp), [], "temporary credentials gone on success and failure");
      assert.doesNotMatch(result.said, /fixture-/);
      const operations = fs.readFileSync(path.join(cwd, "operations"), "utf8");
      assert.equal(/^verify$/m.test(operations), verdict !== "Invalid", "only retry if direct import failed");
      assert.equal(/^reimport$/m.test(operations), ["Accepted", "Hidden"].includes(verdict));
      if (verdict === "Corrupt" || verdict === "Hidden") {
        assert.notEqual(result.status, 0);
        assert.doesNotMatch(operations, /sign |notarytool|stapler/);
        assert.ok(!fs.existsSync(path.join(cwd, "signed")));
        continue;
      }
      assert.ok(operations.indexOf("/Helper.app") >= 0 && operations.indexOf("/Helper.app") < operations.indexOf("/image/Gallery.app\n"));
      assert.ok(operations.includes("/Resources/node/bin/node"));
      assert.doesNotMatch(operations, /Versions\/A\/Electron Framework$/m);
      assert.match(operations, /Helpers\/app_shim_loader\n[\s\S]*Electron Framework\.framework\/Versions\/A\n/);
      if (verdict === "Invalid") {
        assert.notEqual(result.status, 0);
        assert.ok(!operations.includes("stapler"));
        assert.deepEqual(fs.readdirSync(path.join(cwd, "signed")), []);
      } else {
        assert.equal(result.status, 0, result.said);
        assert.deepEqual(fs.readdirSync(path.join(cwd, "signed")).sort(), ["Gallery-1.2.3-arm64.dmg", "Gallery-1.2.3-arm64.zip"]);
        assert.equal(operations.match(/stapler validate/g)?.length, 2);
      }
    }
  }

  // ---- collect, check, put on the release: one installer each machine, its checksum, what the release already has ----
  {
    const collect = named("verify", "Collect the installer and its checksum");
    const machines = { "win-x64": "Gallery-Setup-1.2.3-x64.exe", "mac-arm64": "Gallery-1.2.3-arm64.dmg", "mac-x64": "Gallery-1.2.3-x64.dmg" };
    const patternOf = Object.fromEntries(jobs.build.strategy.matrix.include.map((each) => [each.id, each.installer]));
    const bytesOf = (id, build = 1) => Buffer.from(`${id} installer, build ${build}`);
    /** One machine's artifact as the collect step makes it: { folder, hash }. */
    const collected = (id, build = 1, sign = false) => {
      const checkout = path.join(scratch, `checkout-${id}-${build}-${++counter}`);
      fs.mkdirSync(path.join(checkout, "desktop", "dist"), { recursive: true });
      fs.mkdirSync(path.join(checkout, "out"));
      fs.writeFileSync(path.join(checkout, "out", "Gallery-9.9.9-arm64.dmg"), "left in out/ by somebody");
      fs.writeFileSync(path.join(checkout, "desktop", "dist", machines[id]), bytesOf(id, build));
      fs.writeFileSync(path.join(checkout, "desktop", "dist", "Gallery-1.2.3-arm64.zip"), "a zip beside it");
      const zip = machines[id].replace(/\.dmg$/, ".zip");
      if (sign) fs.writeFileSync(path.join(checkout, "desktop", "dist", zip), "signed ZIP fixture");
      const result = runStep(collect, { SIGNED: String(sign), INSTALLER: patternOf[id], MATRIX_ID: id, MATRIX_NAME: id }, { cwd: checkout });
      assert.equal(result.status, 0, `collect ${id}: ${result.said}`);
      assert.deepEqual(fs.readdirSync(path.join(checkout, "out")).sort(), [machines[id], `SHA256SUMS-${id}.txt`, ...(sign ? [zip, `SHA256SUMS-${id}-zip.txt`] : [])].sort(), `collect ${id}: the installer and its checksum, nothing else (out/ starts empty)`);
      assert.equal(fs.readFileSync(path.join(checkout, "out", `SHA256SUMS-${id}.txt`), "utf8"), `${sha(bytesOf(id, build))}  ${machines[id]}\n`, `collect ${id}: "<sha256>  <name>", one line`);
      assert.ok(result.summary.includes(sha(bytesOf(id, build))), `collect ${id}: the SHA-256 in the run's summary`);
      return { folder: path.join(checkout, "out"), hash: sha(bytesOf(id, build)) };
    };
    {
      const two = path.join(scratch, "checkout-two");
      fs.mkdirSync(path.join(two, "desktop", "dist"), { recursive: true });
      for (const name of ["Gallery-1.2.3-x64.dmg", "Gallery-1.2.4-x64.dmg"]) fs.writeFileSync(path.join(two, "desktop", "dist", name), name);
      assert.equal(runStep(collect, { INSTALLER: patternOf["mac-x64"], MATRIX_ID: "mac-x64", MATRIX_NAME: "x" }, { cwd: two }).status, 1, "collect: two installers of the pattern, stopped");
    }

    const check = (folders, outcomes = {}) => {
      const job = path.join(scratch, `publish-${++counter}`);
      for (const [id, folder] of Object.entries(folders)) fs.cpSync(folder, path.join(job, "installers", `gallery-desktop-${id}`), { recursive: true });
      fs.mkdirSync(job, { recursive: true });
      const env = { SIGNING: "false", TAG: "v1.2.3", BUILD_RESULT: "success", FETCHED_WIN_X64: "success", FETCHED_MAC_ARM64: "success", FETCHED_MAC_X64: "success" };
      for (const id of Object.keys(machines)) if (!folders[id]) env[`FETCHED_${id.toUpperCase().replace("-", "_")}`] = "failure";
      return { job, ...runStep(checkStep, { ...env, ...outcomes }, { cwd: job }) };
    };
    const build1 = Object.fromEntries(Object.keys(machines).map((id) => [id, collected(id)]));
    const folders1 = Object.fromEntries(Object.entries(build1).map(([id, each]) => [id, each.folder]));
    const signedFolders = { ...folders1 };
    for (const id of ["mac-arm64", "mac-x64"]) signedFolders[id] = collected(id, 1, true).folder;
    const signedEnv = { SIGNING: "true" };
    for (const arch of ["arm64", "x64"]) {
      const folder = signedFolders["mac-" + arch];
      const hashStep = named("sign_mac", "Record the hashes before the smoke test");
      const hash = runStep({ run: hashStep.run.replace("cd signed", "cd out").replaceAll("shasum -a 256", "sha256sum") }, { MATRIX_ID: "mac-" + arch, GITHUB_REF_NAME: "v1.2.3" }, { cwd: path.dirname(folder) });
      assert.equal(hash.status, 0, hash.said);
      const receipt = named("verify", "Verify receipt of both signed files");
      const validate = (digest) => runStep({ run: receipt.run.replaceAll("shasum -a 256", "sha256sum") }, {
        MATRIX_ID: "mac-" + arch, GITHUB_REF_NAME: "v1.2.3", EXPECTED: digest,
      }, { cwd: path.dirname(folder) });
      assert.equal(validate(hash.outputs[arch]).status, 0);
      assert.notEqual(validate("0".repeat(64)).status, 0);
      signedEnv["SIGNED_" + arch.toUpperCase()] = hash.outputs[arch];
    }
    const signedRun = check(signedFolders, signedEnv);
    assert.equal(signedRun.status, 0, signedRun.said);
    for (const arch of ["arm64", "x64"]) {
      const name = "Gallery-1.2.3-" + arch;
      const feed = JSON.parse(fs.readFileSync(path.join(signedRun.job, "release-files", name + ".json"), "utf8"));
      assert.equal(feed.url, "https://github.com/Heycys/gallery/releases/download/v1.2.3/" + name + ".zip");
    }
    assert.notEqual(check(signedFolders, { ...signedEnv, SIGNED_X64: "0".repeat(64) }).status, 0, "independent signer digest is mandatory");
    assert.notEqual(check({ "mac-arm64": signedFolders["mac-arm64"], "mac-x64": signedFolders["mac-x64"] }, { ...signedEnv, FETCHED_WIN_X64: "failure" }).status, 0, "no partial signed releases");
    assert.notEqual(check(signedFolders).status, 0, "unsigned jobs reject extra update packages");
    fs.appendFileSync(path.join(signedFolders["mac-arm64"], "Gallery-1.2.3-arm64.zip"), "corrupt");
    assert.notEqual(check(signedFolders, signedEnv).status, 0, "corrupted signed update stopped");
    let checkedRun = check(folders1);
    assert.equal(checkedRun.status, 0, `check: three machines' artifacts (${checkedRun.said})`);
    assert.deepEqual(fs.readdirSync(path.join(checkedRun.job, "release-files")).sort(), Object.values(machines).sort(), "check: the three installers, ready for the provenance and the release");
    assert.ok(checkedRun.outputs.unfetched === "" && !/::(?:error|warning)::/.test(checkedRun.said), `check: nothing missing, nothing said (${checkedRun.said})`);
    // An artifact that holds more, or another machine's file, or a checksum that is not its file's: stopped before anything is attested.
    const tampered = (label, change, pattern) => {
      const copy = path.join(scratch, `tampered-${++counter}`);
      fs.cpSync(folders1["win-x64"], copy, { recursive: true });
      change(copy);
      const result = check({ ...folders1, "win-x64": copy });
      assert.ok(result.status === 1 && pattern.test(result.said), `check: ${label} (${result.said})`);
    };
    tampered("an extra file in an artifact", (copy) => fs.writeFileSync(path.join(copy, "Gallery-1.2.3-arm64.dmg"), "from the Windows machine"), /must hold exactly/);
    tampered("another machine's installer in its place", (copy) => {
      fs.renameSync(path.join(copy, machines["win-x64"]), path.join(copy, machines["mac-arm64"]));
    }, /must hold exactly/);
    tampered("an installer that is not its checksum's", (copy) => fs.appendFileSync(path.join(copy, machines["win-x64"]), "changed"), /but its machine recorded/);
    tampered("a checksum file of two lines", (copy) => fs.appendFileSync(path.join(copy, "SHA256SUMS-win-x64.txt"), `${"0".repeat(64)}  ${machines["mac-x64"]}\n`), /is not one line/);
    tampered("a checksum in Windows's binary form", (copy) => fs.writeFileSync(path.join(copy, "SHA256SUMS-win-x64.txt"), `${build1["win-x64"].hash} *${machines["win-x64"]}\n`), /is not one line/);
    // A machine whose build failed (the run is failed by it already): a warning, and the others go on.
    const partial = check({ "win-x64": folders1["win-x64"], "mac-arm64": folders1["mac-arm64"] }, { BUILD_RESULT: "failure" });
    assert.ok(partial.status === 0 && /::warning::No installer from the mac-x64 machine/.test(partial.said) && !/::error::/.test(partial.said) && partial.outputs.unfetched === "", `check: a machine that failed is said and left out (${partial.said})`);
    assert.deepEqual(fs.readdirSync(path.join(partial.job, "release-files")).sort(), [machines["mac-arm64"], machines["win-x64"]].sort());
    // Every machine built, but one artifact could not be fetched (the network; a digest that did not match): the others go on, and
    // the put fails the run at its end (below), so the run is never green with an installer missing.
    const fetchFailed = check(folders1, { FETCHED_MAC_X64: "failure" });
    assert.ok(fetchFailed.status === 0 && !fs.readdirSync(path.join(fetchFailed.job, "release-files")).includes(machines["mac-x64"]), "check: an artifact whose fetching failed (a digest that did not match) is not used, even when its files are there");
    assert.ok(fetchFailed.outputs.unfetched === "mac-x64" && /::error::The mac-x64 machine built its installer, but fetching its artifact failed/.test(fetchFailed.said), `check: a fetch that failed while every machine built is an error, handed to the put (${fetchFailed.said})`);
    const twoUnfetched = check(folders1, { FETCHED_WIN_X64: "failure", FETCHED_MAC_X64: "cancelled" });
    assert.ok(twoUnfetched.status === 0 && twoUnfetched.outputs.unfetched === "win-x64 mac-x64", `check: each one that was not fetched is named (${twoUnfetched.outputs.unfetched})`);
    const builtNoneFetched = check(folders1, { FETCHED_WIN_X64: "failure", FETCHED_MAC_ARM64: "failure", FETCHED_MAC_X64: "failure" });
    assert.ok(builtNoneFetched.status === 1 && /No installer was fetched/.test(builtNoneFetched.said), "check: all three built and none fetched, stopped");
    assert.equal(check({}).status, 1, "check: no installer at all, stopped");

    // The release, as gh sees it: its files (a marker file makes one an older file without a digest) and the calls made.
    const release = path.join(scratch, "release");
    const ghBin = path.join(scratch, "gh-bin");
    tool(ghBin, "gh", `set -euo pipefail
r="${posix(release)}"
echo "gh $*" >> "$r/calls.log"
hash() { sha256sum "$1" | cut -d ' ' -f 1; }
if [ "$1" = api ]; then
  [ "$2" = "repos/Heycys/gallery/releases/tags/v1.2.3" ] && [ -e "$r/published" ] || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
  for file in "$r"/files/*; do
    [ -e "$file" ] || continue
    name=$(basename "$file")
    if [ -e "$r/no-digest-$name" ]; then printf '%s\\t\\n' "$name"; else printf '%s\\tsha256:%s\\n' "$name" "$(hash "$file")"; fi
  done
  exit 0
fi
if [ "$1 $2 $3" = "release upload v1.2.3" ]; then
  shift 3
  clobber=no
  files=()
  while [ $# -gt 0 ]; do
    case $1 in --clobber) clobber=yes ;; --repo) shift ;; *) files+=("$1") ;; esac
    shift
  done
  for file in "\${files[@]}"; do
    if [ -e "$r/files/$(basename "$file")" ] && [ $clobber = no ]; then echo "a file named $(basename "$file") is there already" >&2; exit 1; fi
  done
  for file in "\${files[@]}"; do cp "$file" "$r/files/"; rm -f "$r/no-digest-$(basename "$file")"; done
  exit 0
fi
if [ "$1 $2 $3" = "release download v1.2.3" ]; then
  shift 3
  while [ $# -gt 0 ]; do
    case $1 in --pattern) pattern=$2; shift ;; --dir) dir=$2; shift ;; --repo) shift ;; esac
    shift
  done
  cp "$r/files/$pattern" "$dir/"
  exit 0
fi
echo "stand-in gh: $*" >&2
exit 2
`);
    const setRelease = (files = {}, { published = true, noDigest = [] } = {}) => {
      fs.rmSync(release, { recursive: true, force: true });
      fs.mkdirSync(path.join(release, "files"), { recursive: true });
      if (published) fs.writeFileSync(path.join(release, "published"), "");
      for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(release, "files", name), bytes);
      for (const name of noDigest) fs.writeFileSync(path.join(release, `no-digest-${name}`), "");
    };
    const put = (job, replace = "", { buildResult = "success", unfetched = "", signing = false } = {}) => {
      fs.writeFileSync(path.join(release, "calls.log"), "");
      const result = runStep(putStep, { TAG: "v1.2.3", SIGNING: String(signing), REPLACE: replace, BUILD_RESULT: buildResult, UNFETCHED: unfetched, GH_TOKEN: "x" }, { cwd: job, bin: ghBin });
      const uploads = fs.readFileSync(path.join(release, "calls.log"), "utf8").split("\n").filter((line) => line.startsWith("gh release upload")).map((line) => line.replace(" --repo Heycys/gallery", "").replace(/release-files\//g, ""));
      return { ...result, uploads };
    };
    const onRelease = (name) => fs.readFileSync(path.join(release, "files", name));
    const sums = (entries) => `${entries.map(([hash, name]) => `${hash}  ${name}`).sort((a, b) => (a.slice(66) < b.slice(66) ? -1 : 1)).join("\n")}\n`;
    const all1 = Object.entries(machines).map(([id, name]) => [build1[id].hash, name]);

    setRelease();
    let putRun = put(checkedRun.job);
    assert.equal(putRun.status, 0, `put: ${putRun.said}`);
    assert.deepEqual(putRun.uploads, [`gh release upload v1.2.3 ${Object.values(machines).join(" ")}`, "gh release upload v1.2.3 SHA256SUMS.txt --clobber"], "put: a new release gets the three installers (no --clobber) and SHA256SUMS.txt");
    assert.equal(onRelease("SHA256SUMS.txt").toString(), sums(all1), "put: SHA256SUMS.txt lists the three, \"<sha256>  <name>\" sorted by name");
    putRun = put(checkedRun.job);
    assert.ok(putRun.status === 0 && putRun.uploads.length === 0, `put: the same files again (a run re-run): nothing uploaded (${putRun.uploads})`);

    // "Re-run failed jobs": the two that passed are the same bytes, the third is new; SHA256SUMS.txt grows to three.
    setRelease({ [machines["win-x64"]]: bytesOf("win-x64"), [machines["mac-arm64"]]: bytesOf("mac-arm64"), "SHA256SUMS.txt": sums(all1.slice(0, 2)) });
    putRun = put(checkedRun.job);
    assert.deepEqual(putRun.uploads, [`gh release upload v1.2.3 ${machines["mac-x64"]}`, "gh release upload v1.2.3 SHA256SUMS.txt --clobber"], "put: only the missing installer, and the list");
    assert.equal(onRelease("SHA256SUMS.txt").toString(), sums(all1));

    // A build of other bytes for a file the release has (the workflow run again): left as it is, unless replace.
    const build2 = Object.fromEntries(Object.keys(machines).map((id) => [id, collected(id, 2)]));
    const checked2 = check(Object.fromEntries(Object.entries(build2).map(([id, each]) => [id, each.folder])));
    setRelease({ [machines["win-x64"]]: bytesOf("win-x64"), "SHA256SUMS.txt": sums(all1.slice(0, 1)) });
    putRun = put(checked2.job);
    assert.equal(putRun.status, 1, `put: a file the release has with other bytes stops the run (${putRun.said})`);
    assert.deepEqual(putRun.uploads, [`gh release upload v1.2.3 ${machines["mac-arm64"]} ${machines["mac-x64"]}`, "gh release upload v1.2.3 SHA256SUMS.txt --clobber"], "put: the missing two go on all the same, the one already there is not replaced");
    assert.ok(onRelease(machines["win-x64"]).equals(bytesOf("win-x64")) && putRun.said.includes(`::error::v1.2.3 has ${machines["win-x64"]} already, with other bytes`), "put: the release keeps the file people may have downloaded, and the run says so");
    assert.ok(putRun.summary.includes("left as it was: the release has other bytes"), "put: and so does the summary");
    assert.equal(onRelease("SHA256SUMS.txt").toString(), sums([[build1["win-x64"].hash, machines["win-x64"]], [build2["mac-arm64"].hash, machines["mac-arm64"]], [build2["mac-x64"].hash, machines["mac-x64"]]]), "put: SHA256SUMS.txt says what the release holds (its own Windows installer, not this run's)");
    putRun = put(checked2.job, "true");
    assert.equal(putRun.status, 0, putRun.said);
    assert.deepEqual(putRun.uploads, [`gh release upload v1.2.3 ${machines["win-x64"]} --clobber`, "gh release upload v1.2.3 SHA256SUMS.txt --clobber"], "put: with replace, that one is replaced");
    assert.ok(onRelease(machines["win-x64"]).equals(bytesOf("win-x64", 2)) && /replaced \(it was [0-9a-f]{64}\)/.test(putRun.summary), "put: and the summary says it was");

    // An older file without a digest: its bytes are fetched and compared.
    setRelease({ [machines["win-x64"]]: bytesOf("win-x64"), [machines["mac-arm64"]]: bytesOf("mac-arm64"), [machines["mac-x64"]]: bytesOf("mac-x64"), "SHA256SUMS.txt": sums(all1) }, { noDigest: [machines["win-x64"], "SHA256SUMS.txt"] });
    putRun = put(checkedRun.job);
    assert.ok(putRun.status === 0 && putRun.uploads.length === 0, `put: a file without a digest but the same bytes: nothing uploaded (${putRun.uploads})`);

    // Built everywhere, one artifact not fetched: the two go on, the list says what the release holds, and the run fails at the end;
    // "Re-run failed jobs" runs publish again, which fetches all three and puts on only the missing one.
    setRelease();
    putRun = put(fetchFailed.job, "", { unfetched: fetchFailed.outputs.unfetched });
    assert.equal(putRun.status, 1, `put: built but not fetched fails the run (${putRun.said})`);
    assert.deepEqual(putRun.uploads, [`gh release upload v1.2.3 ${machines["win-x64"]} ${machines["mac-arm64"]}`, "gh release upload v1.2.3 SHA256SUMS.txt --clobber"], "put: the other two go on first");
    assert.ok(/::error::Built but not fetched, so not on v1\.2\.3: mac-x64\. Use "Re-run failed jobs"/.test(putRun.said) && putRun.summary.includes("Built but not fetched, so not put on: mac-x64"), `put: the run and the summary say which, and what to do (${putRun.said})`);
    assert.equal(onRelease("SHA256SUMS.txt").toString(), sums(all1.slice(0, 2)), "put: SHA256SUMS.txt lists the two that are on");
    putRun = put(checkedRun.job);
    assert.ok(putRun.status === 0 && putRun.uploads.join("|") === `gh release upload v1.2.3 ${machines["mac-x64"]}|gh release upload v1.2.3 SHA256SUMS.txt --clobber`, `put: the re-run puts on the missing one (${putRun.uploads})`);
    assert.equal(onRelease("SHA256SUMS.txt").toString(), sums(all1));
    // A machine whose build failed: the run is failed by that build already; the put warns and does not fail it again.
    setRelease();
    putRun = put(partial.job, "", { buildResult: "failure", unfetched: partial.outputs.unfetched });
    assert.ok(putRun.status === 0 && /::warning::A platform.s build did not succeed \(failure\)/.test(putRun.said) && putRun.uploads.length === 2, `put: after a failed build, the others go on with a warning (${putRun.said})`);

    // A previous signed build left a ZIP on the release. A new run must not publish a feed pointing at those bytes.
    const putSigned = (replace = "") => put(signedRun.job, replace, { signing: true });
    const zip = "Gallery-1.2.3-x64.zip";
    const feed = "Gallery-1.2.3-x64.json";
    const signedFile = (name) => fs.readFileSync(path.join(signedRun.job, "release-files", name));
    assert.ok(fs.readFileSync(path.join(signedRun.job, "sums-this-run.txt"), "utf8").split("\n").includes(`${sha(signedFile(feed))}  ${feed}`), "feed uses the same two-space checksum format on every host");
    setRelease({ [zip]: "previous build", "SHA256SUMS.txt": "previous manifest" }, { noDigest: [zip] });
    putRun = putSigned();
    assert.equal(putRun.status, 1, putRun.said);
    assert.deepEqual(putRun.uploads, [], "a signed conflict stops even the missing files and checksum manifest");
    assert.ok(putRun.said.includes(zip) && /Nothing uploaded.*Re-run failed jobs.*release_tag.*replace/.test(putRun.said), putRun.said);
    assert.equal(onRelease(zip).toString(), "previous build");
    assert.equal(onRelease("SHA256SUMS.txt").toString(), "previous manifest");

    putRun = putSigned("true");
    assert.equal(putRun.status, 0, putRun.said);
    const replacing = putRun.uploads.findIndex((line) => line.includes(zip) && line.includes("--clobber"));
    assert.ok(replacing >= 0 && putRun.uploads.findIndex((line) => line.includes(feed)) > replacing, "publish the feed after replacing its ZIP");
    assert.deepEqual(onRelease(zip), signedFile(zip));
    assert.deepEqual(onRelease(feed), signedFile(feed));
    assert.ok(onRelease("SHA256SUMS.txt").toString().includes(`${sha(signedFile(zip))}  ${zip}\n`));

    setRelease({ [zip]: "previous build", [feed]: "previous feed" });
    putRun = putSigned("true");
    assert.equal(putRun.status, 0, putRun.said);
    const replacedZip = putRun.uploads.findIndex((line) => line.includes(zip) && line.includes("--clobber"));
    const replacedFeed = putRun.uploads.findIndex((line) => line.includes(feed) && line.includes("--clobber"));
    assert.ok(replacedZip >= 0 && replacedFeed > replacedZip, "never replace a ZIP and its feed in the same upload");
    assert.deepEqual(onRelease(feed), signedFile(feed));

    setRelease({ [zip]: signedFile(zip) });
    putRun = putSigned();
    assert.equal(putRun.status, 0, putRun.said);
    assert.ok(putRun.uploads.every((line) => !line.includes(zip)), "a retry reuses matching signed bytes");
    assert.deepEqual(onRelease(feed), signedFile(feed));

    setRelease({}, { published: false });
    putRun = put(checkedRun.job);
    assert.ok(putRun.status === 1 && /no published release of v1\.2\.3/.test(putRun.said) && putRun.uploads.length === 0, "put: no published release, nothing uploaded");
  }
}

// ---------- the macOS smoke ----------
const smokeMac = path.join(root, "desktop", "tests", "smoke-mac.mjs");
const checkedSmoke = spawnSync(process.execPath, ["--check", smokeMac], { encoding: "utf8" });
assert.equal(checkedSmoke.status, 0, `smoke-mac.mjs is valid JavaScript (${checkedSmoke.stderr})`);
const smokeText = fs.readFileSync(smokeMac, "utf8");
for (const wanted of ["--expect-signed", "--expect-notarized", "hdiutil", "GALLERY_NO_AUTOSTART", "GALLERY_DESKTOP_TEST", "GALLERY_SYSTEM_TRASH", "codesign", "X_OK"]) assert.ok(smokeText.includes(wanted), `smoke-mac.mjs: ${wanted}`);
assert.ok(!smokeText.includes("/Applications/Gallery"), "and never installs into /Applications (it copies the app into a temporary folder)");
// M1-M3, the file types (docs/desktop.md "Opening files from the system"): the plist's document types against the list, and, where
// registering the copy with Launch Services is no one's loss (GitHub Actions' Macs, or --assoc), the default programs before and after
// lsregister -f, the candidates, files opened by `open --env … -a` cold and warm, and lsregister -u at the end.
for (const wanted of ["CFBundleDocumentTypes", "LSHandlerRank", "\"Alternate\"", "LSItemContentTypes", "main\", \"file-types.json", "lsregister", "\"-f\", app", "\"-u\", app", "URLForApplicationToOpenURL", "URLsForApplicationsToOpenURL", "\"--env\"", "\"-a\", app", "GALLERY_DESKTOP_TEST_QUIT", "process.env.GITHUB_ACTIONS === \"true\"", "flag(\"assoc\")"]) assert.ok(smokeText.includes(wanted), `smoke-mac.mjs (M1-M3): ${wanted}`);
{
  // The workflow's Mac smoke runs M2 and M3 (GitHub Actions sets GITHUB_ACTIONS=true in every step): nothing in it takes that away.
  const step = /- name: "Smoke test \(macOS[^"]*"[\s\S]*?node desktop\/tests\/smoke-mac\.mjs[^\n]*/.exec(text)?.[0] ?? "";
  assert.ok(step && !/GITHUB_ACTIONS/.test(step), "the workflow's Mac smoke leaves GITHUB_ACTIONS as Actions sets it (M2, M3 run)");
}
{
  // Off a Mac it says it was skipped; on one, a disk image that is not there is refused before anything is mounted.
  const asked = spawnSync(process.execPath, [smokeMac, "--dmg", path.join(root, "desktop", "dist", "no-such-image.dmg")], { encoding: "utf8" });
  if (process.platform === "darwin") assert.ok(asked.status === 2 && /is not there/.test(asked.stderr), "a missing disk image is refused");
  else assert.ok(asked.status === 0 && /SKIPPED/.test(asked.stdout), "off a Mac it says it was skipped");
}

// ---------- the command a Mac runs is executable, in this checkout and in the public repository's ----------
{
  const listed = spawnSync("git", ["ls-files", "-s", "--", "desktop/bin"], { cwd: root, encoding: "utf8" });
  if (listed.status === 0 && listed.stdout.trim()) {
    const modes = Object.fromEntries(listed.stdout.trim().split("\n").map((line) => [line.split("\t")[1], line.split(" ")[0]]));
    assert.deepEqual(modes, { "desktop/bin/gallery": "100755", "desktop/bin/gallery.cmd": "100644", "desktop/bin/gallery.ps1": "100644" }, "desktop/bin/gallery is committed executable (100755), the Windows commands not");
  } else console.log("desktop-workflow: not a git checkout, the commands' modes were not read");
  // The export to the public repository keeps the modes (its folder is on a Windows disk, which keeps none: git add records 100644).
  // The export's own tools are this repository's alone; elsewhere this part is skipped.
  const modesTool = path.join(root, "notes", "public-repo", "modes.mjs");
  if (fs.existsSync(modesTool)) {
    const { checkModes, syncModes, treeModes } = await import(pathToFileURL(modesTool).href);
    const git = (cwd, ...args) => {
      const result = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
      assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
      return result.stdout;
    };
    const temporary = removedAtExit(fs.mkdtempSync(path.join(os.tmpdir(), "gallery-desktop-modes-")));
    const source = path.join(temporary, "source");
    const out = path.join(temporary, "out");
    for (const folder of [source, out]) {
      fs.mkdirSync(path.join(folder, "bin"), { recursive: true });
      git(folder, "init", "-q");
      git(folder, "config", "core.fileMode", "false");
      for (const name of ["run", "plain", "was-run"]) fs.writeFileSync(path.join(folder, "bin", name), `${name}\n`);
    }
    git(source, "add", "-A");
    git(source, "update-index", "--chmod=+x", "--", "bin/run");
    git(source, "commit", "-q", "-m", "source");
    // The public copy had bin/was-run executable before; this commit makes it plain.
    git(out, "add", "-A");
    git(out, "update-index", "--chmod=+x", "--", "bin/was-run");
    git(out, "commit", "-q", "-m", "earlier");
    fs.writeFileSync(path.join(out, "bin", "run"), "run\n");
    git(out, "add", "-A");
    const wanted = treeModes("HEAD", { cwd: source });
    assert.deepEqual(checkModes(out, wanted).map((each) => `${each.path} ${each.index}/${each.wanted}`).sort(), ["bin/run 100644/100755", "bin/was-run 100755/100644"], "git add -A on a disk without modes: the new executable is 100644, the old one stays 100755");
    assert.deepEqual(syncModes(out, wanted).map((each) => `${each.path} ${each.to}`).sort(), ["bin/run 100755", "bin/was-run 100644"], "syncModes sets both");
    assert.deepEqual(checkModes(out, wanted), [], "and nothing differs after");
    fs.writeFileSync(path.join(out, "stray"), "not in the commit");
    git(out, "add", "-A");
    assert.deepEqual(checkModes(out, wanted).map((each) => each.path), ["stray"], "a file the commit has not is reported");
    for (const tool of ["export.mjs", "publish.mjs"]) {
      const code = fs.readFileSync(path.join(path.dirname(modesTool), tool), "utf8");
      assert.match(code, /\["add", "-A"\]\);\n[\s\S]{0,200}syncModes\(out, /, `${tool} sets the modes right after its git add -A`);
      assert.match(code, /checkModes\(out, [\s\S]{0,120}fail\(/, `${tool} stops when a mode still differs`);
    }
  }
}

// What the workflow and the macOS smoke say goes to the public repository: no pointer into the private notes.
for (const [name, content] of [["desktop.yml", text], ["smoke-mac.mjs", smokeText]]) {
  assert.ok(!/notes\/|\.proto\/|CLAUDE\.md/.test(content), `${name} points into no private folder`);
}
console.log("desktop-workflow ok");
