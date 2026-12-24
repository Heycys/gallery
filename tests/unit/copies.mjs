import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { copiesHere } from "../../src/cli/update-target.mjs";
import { createCopies } from "../../src/server/copies.mjs";
import { galleryVersion } from "../../src/shared/preview-server.mjs";
import { standInCopies } from "../fixtures/copies-stand-in.mjs";

// GET and POST /__gallery/copies (src/server/copies.mjs, docs/internals.md): how the Gallery copies of this computer stand, and the
// run that brings them to one version, on a real server with a computer made up in a temporary folder and an npm of the test's own
// (tests/fixtures/copies-stand-in.mjs): refused to another Host, another Origin, no token and an opaque origin; nothing of the body
// taken; one run at a time, joined by a second click, the server answering meanwhile; its end said for each part, a failing npm's
// with why and the command; a checkout and npx refused, and a checkout that a test did not keep to a home of its own as well.

const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-copies-")));
const until = async (test, what, timeout = 20000) => {
  for (const end = Date.now() + timeout; ; await wait(25)) {
    const value = await test();
    if (value) return value;
    assert.ok(Date.now() < end, what);
  }
};

// ---------- one run, whoever asks (no server) ----------
{
  const stand = { desktop: { version: "1.1.0" }, npm: { version: "1.0.0" }, behind: { copy: "npm", version: "1.0.0", to: "1.1.0" }, newest: "1.1.0", skills: [], left: [] };
  const asked = [], said = [];
  let finish = null, reads = 0;
  const env = { GALLERY_INSTALLS_HOME: base, GALLERY_TEST_DISTRIBUTION: "desktop" };
  const copies = createCopies({ version: "1.1.0", env, read: () => { reads++; return stand; }, update: (options) => { asked.push(options); return new Promise((resolve, reject) => { finish = { resolve, reject }; }); }, logger: { warn: (line) => said.push(line) } });
  assert.deepEqual(copies.status(), { ok: true, copies: 1, distribution: "desktop", changes: true, running: false, ...stand, last: null });
  const [first, begun] = copies.sync();
  assert.deepEqual([first, begun.running, begun.behind], [202, true, stand.behind], "begun, answered at once");
  assert.equal(copies.sync()[0], 202);
  await until(() => finish, "started");
  copies.sync();
  assert.deepEqual(asked, [{ version: "1.1.0", from: "desktop", copies: true, env }], "three clicks, one run, with no release looked up");
  const read = reads;
  assert.deepEqual([copies.status().running, copies.status().npm, reads], [true, stand.npm, read], "while it runs: what stood as it began, the files not read half way");
  finish.resolve({ ok: false, action: "synced", npm: { ok: false, action: "no-permission", version: "1.0.0", to: "1.1.0", code: "EACCES", command: "npm i -g @heycys/gallery@1.1.0" }, skills: { version: "1.1.0", updated: ["a"], skipped: ["b"], pending: ["c"], kept: [{ folder: "a", kept: "d" }], left: [] } });
  const over = await until(() => (copies.status().running ? null : copies.status()), "ended");
  assert.deepEqual({ ...over.last, at: typeof over.last.at }, { at: "number", ok: false, npm: { ok: false, action: "no-permission", version: "1.0.0", to: "1.1.0", code: "EACCES", command: "npm i -g @heycys/gallery@1.1.0" }, skills: { updated: ["a"], pending: ["c"], kept: [{ folder: "a", kept: "d" }] } }, "how each part ended");
  finish = null;
  assert.equal(copies.sync()[1].last, null, "a new run: the last one's end no longer said");
  (await until(() => finish, "again")).reject(new Error("broken"));
  await until(() => !copies.status().running, "a run that throws ends too");
  assert.deepEqual([copies.status().last.ok, said.length], [false, 1]);
  // Not an installed Gallery: nothing looked for, nothing done.
  for (const [distribution, given] of [["dev", { GALLERY_INSTALLS_HOME: base }], ["npx", { GALLERY_INSTALLS_HOME: base, GALLERY_TEST_DISTRIBUTION: "npx" }], ["dev", { GALLERY_TEST_DISTRIBUTION: "desktop" }]]) {
    const none = createCopies({ version: "1.1.0", env: given, read: (options) => { assert.equal(options.from, "dev"); return copiesHere(options); }, update: assert.fail });
    assert.deepEqual([none.status().distribution, none.status().changes, none.status().behind, none.status().skills], [distribution, false, null, []]);
    const [code, answer] = none.sync();
    assert.deepEqual([code, answer.ok, answer.reason, typeof answer.message], [409, false, distribution, "string"], "refused, with why");
  }
}

// ---------- the route, on a server ----------
if (["win32", "darwin"].includes(process.platform)) {
  const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR", "GALLERY_INSTALLS_HOME", "GALLERY_TEST_DISTRIBUTION", "GALLERY_REGISTRY", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PATH"].map((name) => [name, process.env[name]]));
  const computer = standInCopies(path.join(base, "computer"));
  Object.assign(process.env, computer.env, { GALLERY_DATA_DIR: path.join(base, "data"), GALLERY_ASSETS_DIR: path.join(base, "assets"), GALLERY_DEFAULT_WORKSPACE: path.join(base, "mine"), GALLERY_REGISTRY: "https://registry.npmjs.org/" });
  const quiet = { log() {}, warn() {}, info() {}, error: console.error };
  const { startProductionServer } = await import("../../src/server/production.mjs");
  // The files' records held back while the server starts, as a large data folder's are for a second: this route asks nothing of them
  // and is answered meanwhile (projects.mjs EARLY), one that does waits.
  const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
  const { createDocumentStates } = await import("../../src/server/document-states.mjs");
  const { readAnnouncement } = await import("../../src/shared/preview-server.mjs");
  const records = sharedFileRegistry({ states: createDocumentStates(), logger: quiet, server: true });
  const { load } = records;
  const held = Promise.withResolvers();
  let asked = false;
  records.load = async () => { asked = true; await held.promise; return load(); };
  const starting = startProductionServer({ port: 0, web: null, signals: false, log: quiet });
  starting.catch(() => {});
  try {
    await until(() => asked, "the records asked for");
    const at = `http://127.0.0.1:${(await readAnnouncement()).port}/__gallery`;
    const resolved = fetch(`${at}/workspace/resolve?path=x`).then((response) => response.arrayBuffer());
    assert.equal((await (await fetch(`${at}/copies`, { signal: AbortSignal.timeout(10000) })).json()).distribution, "dev", "answered before the records are read");
    assert.equal(await Promise.race([resolved.then(() => "answered"), wait(200, "waits")]), "waits", "what asks of the files waits for them");
    held.resolve();
    await resolved;
  } finally {
    held.resolve();
  }
  const server = await starting;
  try {
    const port = server.port, origin = `http://127.0.0.1:${port}`;
    const { token } = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
    // (A body's length said: Node says none for a DELETE's, and the server reads such a body as another request, a bad one: 400.)
    const ask = (method = "GET", headers = {}, body = "{}") => new Promise((resolve, reject) => {
      const request = http.request({ host: "127.0.0.1", port, path: "/__gallery/copies", method, headers: { Host: `127.0.0.1:${port}`, ...(method === "GET" ? {} : { Origin: origin, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), "X-Gallery-Token": token }), ...headers } }, (response) => {
        let text = "";
        response.setEncoding("utf8").on("data", (chunk) => { text += chunk; }).on("end", () => resolve({ status: response.statusCode, json: JSON.parse(text) }));
      });
      request.on("error", reject);
      request.end(method === "GET" ? undefined : body);
    });
    const ended = () => until(async () => { const { json } = await ask(); return json.running ? null : json; }, "the run ended");

    // From a checkout: nothing said, nothing done.
    computer.set({ desktop: galleryVersion, npm: "0.0.1", skills: { ".factory": "0.0.1" } });
    computer.npm();
    const checkout = await ask();
    assert.deepEqual([checkout.status, checkout.json.distribution, checkout.json.changes, checkout.json.behind], [200, "dev", false, null]);
    const refused = await ask("POST");
    assert.deepEqual([refused.status, refused.json.reason, refused.json.message], [409, "dev", "从源码运行的 Gallery 不改这台电脑上装好的"]);

    process.env.GALLERY_TEST_DISTRIBUTION = "desktop";
    const behind = { copy: "npm", version: "0.0.1", to: galleryVersion };
    const before = (await ask()).json;
    assert.deepEqual([before.running, before.desktop, before.npm, before.behind, before.skills.map(({ version }) => version), before.last], [false, { version: galleryVersion }, { version: "0.0.1" }, behind, ["0.0.1"], null]);
    // Who may not: another Host (localhost too, as POST /__gallery/startup), another Origin, an opaque one, no token, a wrong one.
    for (const headers of [{ Host: `attacker.example:${port}` }, { Host: `localhost:${port}`, Origin: `http://localhost:${port}` }, { Origin: "http://attacker.example" }, { Origin: "null" }, { Origin: "" }, { "X-Gallery-Token": "" }, { "X-Gallery-Token": "wrong" }]) assert.equal((await ask("POST", headers)).status, 403, JSON.stringify(headers));
    assert.equal((await ask("GET", { Host: `localhost:${port}` })).status, 403);
    assert.equal((await ask("POST", { "Content-Type": "text/plain" })).status, 415);
    assert.equal((await ask("POST", {}, JSON.stringify({ pad: "x".repeat(2000) }))).status, 413);
    assert.equal((await ask("DELETE")).status, 405);
    await wait(100);
    assert.deepEqual([(await ask()).json.running, computer.calls()], [false, []], "none of them started npm");

    // npm held: the POST answers at once, a second one joins, other routes answer; the body names nothing that is used.
    computer.npm({ held: true });
    const [one, two] = await Promise.all([ask("POST", {}, JSON.stringify({ version: "9.9.9", command: "x", folder: base, from: "npm" })), ask("POST")]);
    assert.deepEqual([one.status, one.json.running, two.status, two.json.running], [202, true, 202, true]);
    await until(() => computer.calls().some(([name]) => name === "install"), "npm installs");
    assert.equal((await fetch(`${origin}/__gallery/about`)).status, 200, "the server answers while npm runs");
    const during = (await ask()).json;
    assert.deepEqual([during.running, during.behind, during.last], [true, behind, null], "another window sees it running");
    computer.release();
    const done = await ended();
    assert.deepEqual([done.behind, done.npm, done.skills, done.last.ok, done.last.npm.action, done.last.skills.updated.length, done.last.skills.pending], [null, { version: galleryVersion }, [], true, "updated", 1, []]);
    assert.deepEqual(computer.calls().map((call) => call.slice(0, 3)), [["root", "-g"], ["install", "-g", `@heycys/gallery@${galleryVersion}`]], "one npm, at the app's version, whatever the body said");
    assert.deepEqual([computer.npmVersion(), computer.skillVersion(".factory")], [galleryVersion, galleryVersion]);

    // npm fails: its part says why and what to run, the skills are done all the same; then it works.
    for (const [mode, action, version] of [[{ fail: "EACCES" }, "no-permission", "0.0.1"], [{ fail: "ENOTFOUND" }, "install-failed", "0.0.1"], [{ fail: "EIO", remove: true }, "install-failed", null]]) {
      computer.set({ desktop: galleryVersion, npm: "0.0.1", skills: { ".factory": "0.0.1" } });
      computer.npm(mode);
      assert.equal((await ask("POST")).status, 202);
      const failed = await ended();
      assert.deepEqual(failed.last.npm, { action, code: mode.fail, ok: false, version, to: galleryVersion, command: `npm i -g @heycys/gallery@${galleryVersion}` });
      assert.deepEqual([failed.last.ok, failed.last.skills.updated.length, failed.behind, failed.npm], [false, 1, version && behind, version && { version }], action);
    }
    computer.set({ desktop: galleryVersion, npm: "0.0.1" });
    computer.npm();
    await ask("POST");
    assert.deepEqual([(await ended()).last.ok, computer.npmVersion()], [true, galleryVersion]);
    // npm ended half way, its package.json naming the new version already: not installed whole, by this answer and by what the files
    // say to any later server; the next run installs it.
    computer.set({ desktop: galleryVersion, npm: "0.0.1", skills: { ".factory": "0.0.1" } });
    computer.npm({ cut: true });
    await ask("POST");
    const cut = await ended();
    const half = { copy: "npm", version: null, to: galleryVersion };
    assert.equal(computer.npmVersion(), galleryVersion);
    assert.deepEqual([cut.last.ok, cut.last.npm.action, cut.last.npm.version, cut.last.npm.command, cut.npm, cut.behind], [false, "install-failed", null, `npm i -g @heycys/gallery@${galleryVersion}`, { version: null }, half]);
    assert.deepEqual(copiesHere({ version: galleryVersion, from: "desktop" }).behind, half);
    computer.npm();
    await ask("POST");
    const mended = await ended();
    assert.deepEqual([mended.last.ok, mended.npm, mended.behind], [true, { version: galleryVersion }, null]);
    // A skill left to the user (in a git work tree): said with the command that updates it, a run or none.
    computer.set({ desktop: galleryVersion, npm: "0.0.1", skills: { ".codex": "0.0.1" } });
    await fs.writeFile(path.join(base, "computer", ".codex", ".git"), "");
    const folder = computer.skillFolder(".codex");
    await ask("POST");
    const kept = await ended();
    assert.deepEqual([kept.last.ok, kept.skills, kept.left, computer.skillVersion(".codex")], [true, [], [{ folder, version: "0.0.1", to: galleryVersion, why: "git", command: "gallery skill install" }], "0.0.1"]);
  } finally {
    await server.close?.();
    for (const [name, value] of Object.entries(kept)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}
await fs.rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
console.log("Copies checks passed");
