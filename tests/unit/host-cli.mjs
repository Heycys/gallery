import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { sha256Of } from "../../src/core/snapshots.mjs";
import { HOSTS_FILE, createHostRegistry } from "../../src/server/host-registry.mjs";
import { supportsAnswer } from "../../src/shared/host-capabilities.mjs";
import { portIsFree } from "../../src/shared/preview-server.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";

// gallery host (src/cli/host.mjs; docs/folders.md "The host's command"), run as a user runs it, in a data folder, an asset folder
// and a 我的文档 of the test's own: add (a key given once, on the output or only in a key file made new, 0o600), list, remove, grants,
// revoke and supports, with no server (the registry's file alone, under its lock) and with the server the commands start (by the
// management key: the host's grants, panels and snapshots counted, withdrawn, closed and deleted by the server that holds them),
// each a host's own and never another's, in either language, with --json for a program. Every host and document here is made up.

const run = promisify(execFile);
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-host-cli-")));
const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4200, 4260]).slice(1).map(Number);
async function freePort() {
  for (let port = high; port >= low; port--) if (await portIsFree(port)) return port;
  throw new Error(`No free port in ${low}-${high}`);
}
const started = new Set(); // the processes of servers started here, stopped in the end
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const HEX = /^[0-9a-f]{64}$/;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");

try {
  const data = path.join(root, "udata");
  const assets = path.join(root, "uassets");
  const mine = path.join(root, "我的文档");
  const childEnv = (extra = {}) => {
    const env = { ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_ASSETS_DIR: assets, GALLERY_SYSTEM_TRASH: path.join(root, "utrash"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PREVIEW: "", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", ...extra };
    delete env.GALLERY_UNIFIED;
    delete env.GALLERY_WORKSPACE;
    return env;
  };
  const gallery = async (args, env = {}) => {
    try {
      const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd: root, env: childEnv(env), timeout: 120_000 });
      return { code: 0, stdout, stderr };
    } catch (error) {
      if (typeof error.code !== "number") throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
  const asJson = (result) => JSON.parse(result.stdout);
  const hostsFile = () => fs.readFile(path.join(data, HOSTS_FILE), "utf8").catch(() => null);
  const registry = createHostRegistry({ data });
  const exists = (file) => fs.access(file).then(() => true, () => false);
  const names = async () => (await registry.list()).map((host) => host.name).sort();

  // ---------- no server: the registry's file alone ----------
  {
    const empty = await gallery(["host", "list", "--json"]);
    assert.equal(empty.code, 0, empty.stderr);
    assert.deepEqual(asJson(empty), { ok: true, server: false, hosts: [{ id: "local", name: "local", added: null, snapshots: 0, grants: 0, panels: 0 }] }, "the built-in host alone, none of the rest made for asking");
    assert.equal(await hostsFile(), null, "asking registers nothing");
    assert.equal(await exists(mine), false, "gallery host makes no 我的文档");
    const said = await gallery(["host", "list"]);
    assert.match(said.stdout, /^Gallery 没在运行：授权和面板只在运行时才有/);
    assert.match(said.stdout, /还没有登记别的宿主/);

    // add, the key in a file: the file made new, its owner's alone, the key nowhere else.
    const keyFile = path.join(root, "编辑器.key");
    const first = await gallery(["host", "add", "编辑器", "--key-file", keyFile]);
    assert.equal(first.code, 0, first.stderr);
    const key = (await fs.readFile(keyFile, "utf8")).trimEnd();
    assert.match(key, HEX);
    assert.ok(!first.stdout.includes(key) && !first.stderr.includes(key), "the key is in the file alone");
    assert.match(first.stdout, /登记了宿主「编辑器」（编号 h-[0-9a-f]{20}）/);
    assert.equal((await fs.readFile(keyFile, "utf8")), `${key}\n`);
    const text = await hostsFile();
    assert.ok(!text.includes(key) && text.includes(sha256Of(key)), "Gallery keeps its hash alone");
    if (process.platform !== "win32") assert.equal((await fs.stat(keyFile)).mode & 0o777, 0o600, "the key file its owner's alone");
    else {
      // On Windows a file has its folder's rights (the data folder's way): none of everyone's or the machine's users' where the folder is the user's.
      const rights = spawnSync("icacls", [keyFile], { encoding: "utf8" });
      if (rights.status === 0 && !/\b(Everyone|BUILTIN\\Users|Authenticated Users)/i.test(spawnSync("icacls", [root], { encoding: "utf8" }).stdout ?? "")) assert.doesNotMatch(rights.stdout, /\b(Everyone|BUILTIN\\Users|Authenticated Users|NT AUTHORITY\\Authenticated)/i, `the key file's rights: ${rights.stdout}`);
    }
    const mineHost = await registry.hostOf(key);
    assert.equal(mineHost?.name, "编辑器", "the key opens its host");

    // add again at the same path: never over a file, and no host for a key with nowhere to go.
    const again = await gallery(["host", "add", "另一个", "--key-file", keyFile]);
    assert.equal(again.code, 1);
    assert.match(again.stderr, /^问题：.* 已经有文件了/);
    assert.equal(await fs.readFile(keyFile, "utf8"), `${key}\n`, "the file as it was");
    assert.deepEqual(await names(), ["编辑器"], "no host of it");
    const nowhere = await gallery(["host", "add", "另一个", "--key-file", path.join(root, "no-such-folder", "k.key"), "--json"]);
    assert.equal(nowhere.code, 1);
    assert.deepEqual([asJson(nowhere).ok, asJson(nowhere).reason], [false, "key-file"]);
    assert.deepEqual(await names(), ["编辑器"]);
    // A name taken (any case), the key file named for it not left behind.
    const taken = path.join(root, "taken.key");
    const conflict = await gallery(["host", "add", "编辑器", "--key-file", taken, "--json"]);
    assert.equal(conflict.code, 1);
    assert.deepEqual([asJson(conflict).ok, asJson(conflict).reason], [false, "conflict"]);
    assert.equal(await exists(taken), false, "a key file for no host is not left");
    const insensitive = await gallery(["host", "add", "Alpha"]);
    assert.equal(insensitive.code, 0, insensitive.stderr);
    const alphaKey = insensitive.stdout.split(/\r?\n/).find((line) => HEX.test(line));
    assert.ok(alphaKey, "the key on the output when no file is named, once");
    assert.equal((await gallery(["host", "add", "ALPHA"])).code, 1, "one host to a name, in any case");
    assert.equal((await gallery(["host", "add", "local"])).code, 1, "not the built-in host's name");
    assert.equal((await gallery(["host", "add", ""])).code, 1, "a name of nothing");

    // list: ids, names, no key and no hash.
    const listed = asJson(await gallery(["host", "list", "--json"]));
    assert.deepEqual(listed.hosts.map((host) => host.name), ["local", "编辑器", "Alpha"]);
    for (const host of listed.hosts) assert.deepEqual(Object.keys(host), ["id", "name", "added", "snapshots", "grants", "panels"]);
    const shown = (await gallery(["host", "list"])).stdout;
    for (const secret of [key, alphaKey, sha256Of(key), sha256Of(alphaKey)]) assert.ok(!shown.includes(secret) && !JSON.stringify(listed).includes(secret), "a list says no key nor what is kept of one");

    // --json of add: the key (a host that named no file) or the file (never the key).
    const json = asJson(await gallery(["host", "add", "Beta", "--json"]));
    assert.deepEqual([json.ok, json.server, Object.keys(json.host).sort(), HEX.test(json.key)], [true, false, ["added", "id", "name"], true]);
    const jsonFile = path.join(root, "beta2.key");
    const filed = await gallery(["host", "add", "Gamma", "--key-file", jsonFile, "--json"]);
    const filedJson = asJson(filed);
    assert.deepEqual([filedJson.ok, filedJson.keyFile, filedJson.key], [true, jsonFile, undefined]);
    assert.ok(!filed.stdout.includes((await fs.readFile(jsonFile, "utf8")).trim()), "not in --json either");

    // remove: by name (any case) or id; its key opens nothing from then; an id is never given again.
    const idOf = (name) => listed.hosts.find((host) => host.name === name)?.id;
    assert.equal((await registry.hostOf(alphaKey))?.name, "Alpha");
    const removed = await gallery(["host", "remove", "alpha", "--json"]);
    assert.equal(removed.code, 0, removed.stderr);
    assert.deepEqual(asJson(removed), { ok: true, host: { id: idOf("Alpha"), name: "Alpha", added: asJson(removed).host.added }, grants: [], closed: [], snapshots: 0, server: false });
    assert.equal(await registry.hostOf(alphaKey), null, "its key opens nothing");
    assert.equal((await registry.hostOf(key))?.name, "编辑器", "another's still does");
    const removedById = await gallery(["host", "remove", idOf("编辑器")]);
    assert.equal(removedById.code, 0, removedById.stderr);
    assert.match(removedById.stdout, /^移除了宿主「编辑器」：它的钥匙从现在起不能用。/);
    assert.equal(await registry.hostOf(key), null);
    const reborn = asJson(await gallery(["host", "add", "Alpha", "--json"]));
    assert.notEqual(reborn.host.id, idOf("Alpha"), "a host registered anew by the name is another");
    assert.equal(await registry.hostOf(alphaKey), null, "and the old key still opens nothing");
    for (const refused of [["host", "remove", "local"], ["host", "remove", "没有这个宿主"], ["host", "remove", "h-00000000000000000000"]]) {
      const answer = await gallery([...refused, "--json"]);
      assert.equal(answer.code, 1, refused.join(" "));
      assert.equal(asJson(answer).ok, false);
    }
    assert.match((await gallery(["host", "remove", "没有这个宿主"])).stderr, /^问题：没有叫「没有这个宿主」的宿主/);
    assert.match((await gallery(["host", "remove", "local"])).stderr, /^问题：local 是内置的宿主，不能移除/, "the built-in host says why");

    // grants and revoke with no server: none to find; a host that is not registered still refused.
    const none = await gallery(["host", "grants", "--json"]);
    assert.deepEqual(asJson(none), { ok: true, server: false, grants: [] });
    assert.equal((await gallery(["host", "grants", "Beta"])).code, 0);
    assert.equal((await gallery(["host", "grants", "没有这个宿主"])).code, 1);
    const revoked = await gallery(["host", "revoke", "Beta", "--all", "--json"]);
    assert.deepEqual([revoked.code, asJson(revoked)], [0, { ok: true, host: json.host.id, grants: [], closed: [], server: false }]);
    assert.equal((await gallery(["host", "revoke", "没有这个宿主", "--all"])).code, 1);

    // the registry's file that is none: said, never written over.
    const mended = await hostsFile();
    await fs.writeFile(path.join(data, HOSTS_FILE), "{ not a registry");
    for (const args of [["host", "list"], ["host", "add", "Delta"], ["host", "remove", "Beta"]]) {
      const answer = await gallery([...args, "--json"]);
      assert.equal(answer.code, 1, args.join(" "));
      assert.equal(asJson(answer).reason, "registry", args.join(" "));
    }
    assert.equal(await hostsFile(), "{ not a registry", "left as it was");
    await fs.writeFile(path.join(data, HOSTS_FILE), mended);
    assert.equal((await gallery(["host", "list"])).code, 0, "and mended, it reads again");

    // words follow the system's language; the marks stay Chinese.
    const english = await gallery(["host", "list"], { GALLERY_LANGUAGE: "en" });
    assert.match(english.stdout, /^Gallery isn't running: grants and panels exist only while it runs/);
    assert.match(english.stdout, /Hosts \(local is the built-in one/);
    assert.match(english.stdout, /snapshots 0 · grants 0 · panels 0/);
    const englishFailure = await gallery(["host", "remove", "nobody"], { GALLERY_LANGUAGE: "en" });
    assert.deepEqual([englishFailure.code, englishFailure.stderr.trim()], [1, "问题：No host is called \"nobody\" (gallery host list says which are registered)。"]);
    assert.match((await gallery(["host", "add", "Epsilon"], { GALLERY_LANGUAGE: "en" })).stdout, /^Registered the host "Epsilon" \(id h-[0-9a-f]{20}\)\.\nIts key \(shown this once;/);
    const englishJson = asJson(await gallery(["host", "remove", "nobody", "--json"], { GALLERY_LANGUAGE: "en" }));
    assert.deepEqual([englishJson.ok, englishJson.reason, englishJson.message], [false, "missing", "No host is called \"nobody\" (gallery host list says which are registered)"]);

    // the command line: said before anything is done, exit 2.
    const before = await hostsFile();
    for (const wrong of [[], ["bogus"], ["add"], ["add", "a", "b"], ["list", "extra"], ["list", "--key-file", "x"], ["add", "Zeta", "--all"], ["add", "Zeta", "--grant", "x"], ["remove"], ["remove", "a", "b"], ["grants", "a", "b"], ["revoke", "Beta"], ["revoke", "Beta", "--all", "--grant", "A".repeat(24)], ["revoke", "Beta", "--grant", "short"], ["revoke", "Beta", "--workspace", ""], ["revoke"], ["supports"], ["supports", "a", "b"], ["supports", "x.md", "--provider", "other"], ["list", "--bogus"], ["add", "Zeta", "--key-file"]]) {
      const answer = await gallery(["host", ...wrong]);
      assert.equal(answer.code, 2, `gallery host ${wrong.join(" ")}: ${answer.stderr}`);
      assert.equal(answer.stdout, "", "nothing on the output of a mistake");
    }
    assert.equal(await hostsFile(), before, "a mistake of the command line registers nothing");
    // --workspace is the old option everywhere but here (the dispatcher passes it to gallery host: the host's word for a workspace).
    const retired = await gallery(["list", "--workspace", "x"]);
    assert.deepEqual([retired.code, /^--workspace 在 0.5.0 去掉了/.test(retired.stderr)], [1, true]);
    assert.equal((await gallery(["host", "list", "--workspace", "x"])).code, 2, "taken by revoke alone");
    assert.equal((await gallery(["host", "revoke", "Beta", "--workspace=w", "--json"])).code, 0, "--workspace=<word> too");
    assert.equal(await exists(path.join(root, "Zeta")), false);
    const help = await gallery(["help", "host"]);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /^Usage: gallery host add <name> \[--key-file <path>\] \[--json\]/);
    for (const word of ["list", "remove", "grants", "revoke", "supports", "--key-file", "--provider", "Authorization: Bearer"]) assert.ok(help.stdout.includes(word), word);
    assert.equal((await gallery(["host", "--help"])).stdout, help.stdout);

    // Windows only: a key file in a folder others read from is said to be (not changed).
    if (process.platform === "win32") {
      const shared = path.join(root, "shared");
      await fs.mkdir(shared);
      if (spawnSync("icacls", [shared, "/grant", "*S-1-5-32-545:(OI)(CI)R", "/Q"]).status === 0) {
        const loose = await gallery(["host", "add", "Eta", "--key-file", path.join(shared, "k.key"), "--json"]);
        assert.deepEqual([loose.code, asJson(loose).warning], [0, "key-file-shared"]);
        assert.match((await gallery(["host", "add", "Theta", "--key-file", path.join(shared, "t.key")])).stdout, /提示：这个文件的权限还给了本机的其他账户/);
      }
    }
  }

  // ---------- supports: asks nobody ----------
  {
    const files = path.join(root, "supports");
    await fs.mkdir(files);
    const make = async (name, bytes) => {
      await fs.writeFile(path.join(files, name), bytes);
      return path.join(files, name);
    };
    const ask = async (file, ...more) => {
      const answer = await gallery(["host", "supports", file, "--json", ...more]);
      assert.equal(answer.code, 0, `${file}: ${answer.stdout}${answer.stderr}`);
      return asJson(answer);
    };
    const same = (shown, body) => {
      const { file, ...answer } = shown;
      assert.deepEqual(answer, supportsAnswer({ lang: "zh", ...body }), "the table's own answer, as a server gives it");
      return file;
    };
    const note = await make("note.md", "# 笔记\n");
    assert.equal(same(await ask(note), { name: "note.md", size: Buffer.byteLength("# 笔记\n") }), note);
    const one = await ask(note, "--provider", "snapshot");
    assert.deepEqual(Object.keys(one.answers), ["snapshot"], "--provider names one source");
    same(one, { name: "note.md", size: Buffer.byteLength("# 笔记\n"), provider: "snapshot" });
    assert.equal(one.answers.snapshot.actions.view, true);

    const picture = await make("图.png", PNG);
    const shownPicture = await ask(picture);
    same(shownPicture, { name: "图.png", size: PNG.length, width: 1, height: 1 });
    assert.equal(shownPicture.kind, "preview");

    // A text that is not UTF-8 is a snapshot's refusal (a snapshot takes UTF-8 alone), one that is, none.
    const latin = await make("latin.md", Buffer.from([0x23, 0x20, 0xe9, 0xe8, 0x0a]));
    const refused = await ask(latin, "--provider", "snapshot");
    same(refused, { name: "latin.md", size: 5, provider: "snapshot", encoding: "non-UTF-8" });
    assert.equal(refused.answers.snapshot.actions.view.no, "encoding");
    const utf16 = await make("wide.md", Buffer.from("\ufeff# wide\n", "utf16le"));
    assert.equal((await ask(utf16, "--provider", "snapshot")).answers.snapshot.actions.view.no, "encoding", "a BOM of UTF-16");
    assert.equal((await ask(note, "--provider", "snapshot")).answers.snapshot.actions.view, true);

    // The size is the file's: past 2 MB it is not edited here.
    const big = await make("big.md", Buffer.alloc(2_100_000, "字\n"));
    const bigAsked = await ask(big, "--provider", "file");
    same(bigAsked, { name: "big.md", size: 2_100_000, provider: "file" });
    assert.equal(bigAsked.answers.file.actions.edit.no, "too-large");

    // An .html is a Gallery document where its head says so, a plain page where it does not.
    const galleryDoc = await make("文档.html", "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"gallery:format\" content=\"1\"><title>t</title></head><body><main class=\"doc-page\"><h1>t</h1></main></body></html>\n");
    const plain = await make("page.html", "<!doctype html><html><head><title>p</title></head><body><p>x</p></body></html>\n");
    const [docAnswer, plainAnswer] = [await ask(galleryDoc), await ask(plain)];
    same(docAnswer, { name: "文档.html", size: (await fs.stat(galleryDoc)).size, format: "gallery-html" });
    same(plainAnswer, { name: "page.html", size: (await fs.stat(plain)).size });
    assert.notEqual(docAnswer.format, plainAnswer.format);
    // A file of no kind has nothing; a text of any name is a text.
    const unknown = await ask(await make("data.zzz", "x"));
    assert.deepEqual([unknown.kind, unknown.format, unknown.label], ["unknown", null, null]);
    assert.equal(unknown.answers.file.actions.view.no, "format");
    // An empty file is asked about as a file of no bytes.
    same(await ask(await make("empty.txt", "")), { name: "empty.txt", size: 0 });

    // In the words of the language, in the lines too.
    const lines = (await gallery(["host", "supports", note])).stdout.split(/\r?\n/);
    assert.equal(lines[0], `note.md（${Buffer.byteLength("# 笔记\n")} B）：Markdown`);
    assert.ok(lines.includes("来源 snapshot：") && lines.includes("来源 buffer：") && lines.includes("来源 file："));
    assert.ok(lines.some((line) => /^ {2}view {5}可以$/.test(line)), lines.join("\n"));
    assert.ok(lines.some((line) => /^ {2}annotate 不行（host-owned）：批注由宿主自己保存，这个面板只给引用$/.test(line)), lines.join("\n"));
    assert.ok(lines.some((line) => /^ {2}视图 .*；定位 .*；引用 /.test(line)));
    const english = (await gallery(["host", "supports", note, "--provider", "file"], { GALLERY_LANGUAGE: "en" })).stdout.split(/\r?\n/);
    assert.equal(english[0], `note.md (${Buffer.byteLength("# 笔记\n")} B): Markdown`);
    assert.ok(english.includes("Source file:"));
    assert.ok(english.some((line) => /^ {2}annotate No \(host-owned\): Notes are kept by the host; this panel gives quotes$/.test(line)), english.join("\n"));
    assert.ok(english.some((line) => /^ {2}views .*; located by .*; quoted by /.test(line)));
    assert.equal(asJson(await gallery(["host", "supports", note, "--json", "--provider", "file"], { GALLERY_LANGUAGE: "en" })).answers.file.actions.annotate.words, "Notes are kept by the host; this panel gives quotes", "the words of a --json answer in the language too");

    // Not there, not a file.
    const missing = await gallery(["host", "supports", path.join(files, "nowhere.md"), "--json"]);
    assert.deepEqual([missing.code, asJson(missing).ok, asJson(missing).reason], [1, false, "missing"]);
    assert.equal((await gallery(["host", "supports", files])).code, 1);
    assert.equal(await exists(mine), false, "no 我的文档 made by any of it");
  }

  // ---------- with the server the commands start ----------
  {
    await fs.rm(path.join(data, HOSTS_FILE), { force: true }); // (the hosts of the parts before: none)
    const port = await freePort();
    const started1 = await gallery(["new", path.join(mine, "live.html"), "实时文档"], { GALLERY_PORT: String(port) });
    assert.equal(started1.code, 0, started1.stdout + started1.stderr);
    const announced = JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8"));
    started.add(announced.pid);
    assert.equal(announced.port, port);

    const asked = (where, { key = null, body = {}, method = "POST" } = {}) => new Promise((resolve, reject) => {
      const text = JSON.stringify(body);
      const request = http.request({ host: "127.0.0.1", port, path: where, method, headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), ...(key ? { Authorization: `Bearer ${key}` } : {}) } }, (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const said = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(said);
          } catch {}
          resolve({ status: response.statusCode, json, text: said });
        });
      });
      request.on("error", reject);
      request.end(text);
    });
    const v2 = (name, key, body) => asked(`/__gallery/host/v2/${name}`, { key, body });
    const open = (address) => new Promise((resolve, reject) => {
      const where = new URL(address);
      http.get({ host: where.hostname, port: where.port, path: where.pathname, headers: { Host: where.host } }, (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode));
      }).on("error", reject);
    });
    const bundle = (text) => {
      const source = Buffer.from(text);
      return { artifact: { id: "doc-1", sha256: sha256Of(source) }, path: "docs/report.md", format: "markdown", source: source.toString("base64"), resources: [] };
    };
    const ORIGIN = "http://127.0.0.1:5173";

    // Registered through the server: its key works at once, the file registry the server reads is the one the command wrote.
    const empty = asJson(await gallery(["host", "list", "--json"]));
    assert.equal(empty.server, true);
    assert.equal(empty.hosts.length, 1);
    const management = (await fs.readFile(path.join(data, "host.key"), "utf8")).trim(); // (made by the command that asked the server)
    assert.match(management, HEX);
    const keyFile = path.join(root, "served.key");
    const added = await gallery(["host", "add", "甲", "--key-file", keyFile, "--json"]);
    assert.equal(added.code, 0, added.stderr);
    assert.deepEqual([asJson(added).server, asJson(added).key], [true, undefined]);
    const keyA = (await fs.readFile(keyFile, "utf8")).trim();
    const idA = asJson(added).host.id;
    const keyB = asJson(await gallery(["host", "add", "乙", "--json"])).key;
    const idB = (await registry.list()).find((host) => host.name === "乙").id;
    assert.match(keyB, HEX);
    assert.equal((await gallery(["host", "add", "甲"])).code, 1, "a name taken, the server's refusal said");
    assert.match((await gallery(["host", "add", "甲"])).stderr, /^问题：已经有叫「甲」的宿主了/);
    assert.equal((await gallery(["host", "add", "x".repeat(81)])).code, 1);

    // A snapshot each hands in, and a grant, and panels.
    const sent = bundle("# 报告\n\n只有宿主才有的正文。\n");
    const snapshots = [];
    for (const key of [keyA, keyB]) {
      const answer = await v2("snapshot", key, sent);
      assert.equal(answer.status, 201, answer.text);
      snapshots.push(answer.json.snapshot);
    }
    assert.equal(snapshots[0], snapshots[1]);
    const doc = { provider: "snapshot", id: snapshots[0] };
    const grant = async (key, workspace) => {
      const made = await v2("grant", key, { workspace, doc, actions: ["view", "quote"], origin: ORIGIN });
      assert.equal(made.status, 201, made.text);
      return made.json.grant;
    };
    const [a1, a2, a3] = [await grant(keyA, "ws-1"), await grant(keyA, "ws-1"), await grant(keyA, "ws-2")];
    const b1 = await grant(keyB, "ws-1");
    const panel = async (key, granted) => {
      const made = await v2("panel", key, { grant: granted.id });
      assert.equal(made.status, 201, made.text);
      return made.json.address;
    };
    const [pa1, pa2, pb1] = [await panel(keyA, a1), await panel(keyA, a2), await panel(keyB, b1)];
    for (const address of [pa1, pa2, pb1]) assert.equal(await open(address), 200, "a panel answers");

    // list and grants: counted by the server that holds them.
    const counts = asJson(await gallery(["host", "list", "--json"])).hosts;
    assert.deepEqual(counts.filter((host) => host.id !== "local").map(({ id, name, snapshots: s, grants: g, panels: p }) => [id, name, s, g, p]).sort(), [[idA, "甲", 1, 3, 2], [idB, "乙", 1, 1, 1]].sort());
    const allGrants = asJson(await gallery(["host", "grants", "--json"]));
    assert.deepEqual([allGrants.server, allGrants.grants.map((each) => each.id).sort()], [true, [a1.id, a2.id, a3.id, b1.id].sort()]);
    const onlyA = asJson(await gallery(["host", "grants", "甲", "--json"])).grants;
    assert.deepEqual(onlyA.map((each) => each.id).sort(), [a1.id, a2.id, a3.id].sort());
    assert.deepEqual(onlyA.find((each) => each.id === a1.id), { ...a1, panels: 1 }, "a grant as the server says it, with its panels");
    const listedGrants = (await gallery(["host", "grants", "乙"])).stdout.split(/\r?\n/).filter(Boolean);
    assert.equal(listedGrants.length, 1);
    assert.match(listedGrants[0], new RegExp(`^${b1.id}  宿主「乙」  工作区 ws-1  snapshot:${snapshots[0]}  view,quote  到期 \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d  面板 1$`));
    assert.match((await gallery(["host", "grants", "乙"], { GALLERY_LANGUAGE: "en" })).stdout, /host "乙"  workspace ws-1 .* ends \d{4}-.* panels 1/);

    // revoke: one grant, one workspace, every one: the host's own alone, its panels closed.
    const unnamed = await gallery(["host", "revoke", "甲"]);
    assert.equal(unnamed.code, 2, "what to revoke is said");
    const other = await gallery(["host", "revoke", "甲", "--grant", b1.id, "--json"]);
    assert.deepEqual([other.code, asJson(other).reason], [1, "missing"], "another host's grant is none to it: " + other.stdout + other.stderr);
    assert.equal(await open(pb1), 200, "and is as it was");
    // A grant's id is base64url: one may start with a dash and a letter, which is no option of the command's.
    const dashed = await gallery(["host", "revoke", "甲", "--grant", "-Abcdefghijklmnopqrstuvw", "--json"]);
    assert.deepEqual([dashed.code, asJson(dashed).reason], [1, "missing"], "a grant's id starting with a dash is read as an id: " + dashed.stdout + dashed.stderr);
    const one = asJson(await gallery(["host", "revoke", "甲", "--grant", a1.id, "--json"]));
    assert.deepEqual([one.ok, one.server, one.grants, one.closed.length], [true, true, [a1.id], 1]);
    assert.equal(await open(pa1), 404, "its panel answers nothing");
    assert.equal(await open(pa2), 200, "another grant's does");
    assert.match((await gallery(["host", "revoke", "甲", "--grant", a1.id])).stderr, /^问题：没有这个授权/, "a grant already gone");
    const workspace = asJson(await gallery(["host", "revoke", "甲", "--workspace", "ws-1", "--json"]));
    assert.deepEqual([workspace.grants, workspace.closed.length], [[a2.id], 1]);
    assert.equal(await open(pa2), 404);
    const nothing = asJson(await gallery(["host", "revoke", "甲", "--workspace", "no-such-workspace", "--json"]));
    assert.deepEqual([nothing.ok, nothing.grants, nothing.closed], [true, [], []], "a workspace with none: nothing revoked, not a failure");
    const kept = asJson(await gallery(["host", "grants", "--json"])).grants.map((each) => each.id).sort();
    assert.deepEqual(kept, [a3.id, b1.id].sort(), "the other workspace's, and the other host's");
    const everything = asJson(await gallery(["host", "revoke", idA, "--all", "--json"]));
    assert.deepEqual(everything.grants, [a3.id]);
    assert.equal(await open(pb1), 200, "the other host's never");
    assert.match((await gallery(["host", "revoke", "甲", "--all"])).stdout, /^撤回了 0 个授权，关了它们的 0 个面板。/);

    // remove: its key opens nothing, its grants and panels go, what only it handed in is deleted; another's stays.
    const gone = await gallery(["host", "remove", "乙", "--json"]);
    assert.equal(gone.code, 0, gone.stderr);
    assert.deepEqual([asJson(gone).grants, asJson(gone).closed.length, asJson(gone).snapshots, asJson(gone).server], [[b1.id], 1, 1, true]);
    assert.equal(await open(pb1), 404);
    assert.equal((await v2("snapshot", keyB, sent)).status, 401, "its key opens nothing");
    assert.equal((await v2("supports", keyA, { name: "a.md", size: 1 })).status, 200, "the other's still does");
    assert.deepEqual(asJson(await gallery(["host", "list", "--json"])).hosts.map((host) => host.name), ["local", "甲"]);
    assert.equal((await gallery(["host", "remove", "乙"])).code, 1);
    // The management key opens the hosts' route alone: a host's own does not.
    assert.equal((await asked("/__gallery/host/v2/hosts", { key: keyA, body: { action: "list" } })).status, 401);
    assert.equal((await asked("/__gallery/host/v2/hosts", { key: management, body: { action: "list" } })).status, 200);

    // A server that answers none of this route's (the port of another program) is said, never taken for no host: nothing is done there.
    const stopped = await gallery(["stop"]);
    assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
    started.clear();
    await sleep(300);
    assert.equal(asJson(await gallery(["host", "list", "--json"])).server, false, "once it is stopped, the file again");
    assert.deepEqual((await registry.list()).map((host) => host.name), ["甲"], "what the server's commands did is in the file");
    // With none, a remove lets what the host handed in go with it (its claim and the objects only it held), not left for a server's first hand-in.
    const claimFile = path.join(data, "snapshots", "claims", `${idA}.json`);
    const objectsFolder = path.join(data, "snapshots", "objects");
    assert.equal(await exists(claimFile), true, "the claim of what it handed in is in the data folder");
    assert.ok((await fs.readdir(objectsFolder)).length > 0, "and its object");
    const last = asJson(await gallery(["host", "remove", "甲", "--json"]));
    assert.deepEqual([last.ok, last.server, last.snapshots], [true, false, 1]);
    assert.equal(await exists(claimFile), false, "its claim went with it");
    assert.deepEqual(await fs.readdir(objectsFolder), [], "and the object only it held");
  }

  console.log("Checked gallery host (src/cli/host.mjs): add giving a key once, on the output or only in a key file made new (never over a file there, the key nowhere else, --json included; no host for a key with nowhere to go), list, remove (its key opening nothing from then, an id never given again), grants and revoke (none with no server; with one the server's own, a host's alone, its panels closed) and supports (the table a server answers from, with the file's size, a picture's pixels, a text's encoding and a Gallery document's head), with no server (the registry's file under its lock, one that is none said and never written over) and with the server the commands start (by the management key), in either language, --json's shapes, and a mistake of the command line exit 2 with nothing done.");
} finally {
  for (const pid of started) {
    try {
      process.kill(pid);
    } catch {}
  }
  await sleep(300);
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}
