import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequestCheck } from "../../src/server/request-check.mjs";
import { addFolder } from "../../src/shared/folders.mjs";
import { told } from "../../src/shared/i18n/index.mjs";
import { folderToOpen, reveal, revealCommand } from "../../src/workbench/reveal.mjs";
import { createWorkspaceService } from "../../src/workbench/service.mjs";

// 在文件夹中显示 (src/workbench/reveal.mjs; docs/folders.md "Show in the file manager"; 0.5.1's 问题复现与排查记录 4.1): the reader's
// click opens the file manager whatever GALLERY_NO_BROWSER says (the desktop app starts its server with it, gallery open does not: the
// same answer from either), GALLERY_NO_SYSTEM_OPEN (the tests') opens none, and Linux with no display none; what would start, by
// platform (explorer.exe /select,"<path>" as its command line written, open -R, xdg-open of the folder), recorded by a starter of the
// test's, never a real file manager; open and xdg-open waited for (an exit code other than 0 is no opening), explorer not; every
// failure said in the reader's words (said(): the workbench shows told(), never `why`, which 0.5.1's sidebar showed as
// "GALLERY_NO_BROWSER is set"); and the service's POST reveal answering the same. 打开本地文件夹 (`inside`): the folder itself opened, by
// platform, its path ending in a separator; only a registered folder or one in it, never a file, a program named like it, nor by a link
// a folder outside.

const OFF = "这个 Gallery 服务设成了不打开系统里的程序（测试和没有界面的环境这样设）";
const base = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-reveal-")));

// ---------- what would start, by platform ----------
{
  const target = "D:\\笔记\\a b,c=d&e.md";
  const explorer = { command: path.join("C:\\Windows", "explorer.exe"), args: [`/select,"${target}"`], verbatim: true, watch: false };
  // GALLERY_NO_BROWSER, as the desktop app's server and the login item's have it, holds back nothing: a reveal is a click.
  for (const env of [{ SystemRoot: "C:\\Windows" }, { SystemRoot: "C:\\Windows", GALLERY_NO_BROWSER: "1" }]) {
    assert.deepEqual(revealCommand(target, { platform: "win32", env }), explorer, `Windows ${JSON.stringify(env)}: explorer.exe /select with the path in quotes whole`);
  }
  for (const env of [{}, { GALLERY_NO_BROWSER: "1" }]) {
    assert.deepEqual(revealCommand("/Users/me/a b.md", { platform: "darwin", env }), { command: "open", args: ["-R", "/Users/me/a b.md"], watch: true }, `macOS ${JSON.stringify(env)}: open -R, the path one argument`);
    assert.deepEqual(revealCommand("/home/me/notes/a.md", { platform: "linux", env: { ...env, DISPLAY: ":0" } }), { command: "xdg-open", args: ["/home/me/notes"], watch: true }, `Linux ${JSON.stringify(env)}: xdg-open of the folder it is in`);
  }
  assert.equal(revealCommand("/home/me/a.md", { platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" } }).command, "xdg-open", "Wayland is a display");
  assert.equal(revealCommand(target, { platform: "win32", env: { windir: "E:\\Win" } }).command, path.join("E:\\Win", "explorer.exe"), "the system's folder as the environment names it");
  // GALLERY_NO_SYSTEM_OPEN: nothing, on every platform, said in the reader's words; "" and "0" are not set.
  for (const platform of ["win32", "darwin", "linux"]) {
    const skipped = revealCommand("/x/a.md", { platform, env: { DISPLAY: ":0", GALLERY_NO_SYSTEM_OPEN: "1" } });
    assert.deepEqual(skipped, { skip: "GALLERY_NO_SYSTEM_OPEN is set", message: OFF, text: OFF, values: [] }, platform);
    for (const value of ["", "0"]) assert.ok(revealCommand("/x/a.md", { platform, env: { DISPLAY: ":0", GALLERY_NO_SYSTEM_OPEN: value } }).command, `${platform}: ${JSON.stringify(value)} is not set`);
  }
  const headless = revealCommand("/home/me/a.md", { platform: "linux", env: {} });
  assert.ok(headless.skip && !headless.command, "Linux with no display: nothing");
  assert.equal(told(headless), "这台电脑没有图形界面，打不开文件管理器");
}

// ---------- 打开本地文件夹: the folder opened itself ----------
{
  const win = { platform: "win32", env: { SystemRoot: "C:\\Windows" }, inside: true };
  // The path whole in quotes and a separator at its end: a folder alone answers to it, not the odd.exe beside a folder odd.
  for (const [target, said] of [["D:\\笔记", '"D:\\笔记\\"'], ["D:\\", '"D:\\"'], ["D:\\a b,c=d&e", '"D:\\a b,c=d&e\\"'], ["\\\\nas\\share\\x.exe", '"\\\\nas\\share\\x.exe\\"']]) {
    assert.deepEqual(revealCommand(target, win), { command: path.join("C:\\Windows", "explorer.exe"), args: [said], verbatim: true, watch: false }, `Windows: ${target}`);
  }
  const mac = (target) => revealCommand(target, { platform: "darwin", env: {}, inside: true }).args;
  assert.deepEqual(mac("/Users/me/a, \"b\""), ["-a", "Finder", "/Users/me/a, \"b\"/"], "macOS: the Finder at the folder, its path one argument");
  assert.deepEqual(mac("/Users/me/v1.2"), ["-a", "Finder", "/Users/me/v1.2/"], "a number after a dot is no extension");
  // What macOS may take for an app or a document (a folder with an extension) is shown where it is, never opened.
  for (const name of ["Tool.app", "Notes.rtfd", "Photos.photoslibrary", "X.App"]) assert.deepEqual(mac(`/Users/me/${name}`), ["-R", `/Users/me/${name}`], name);
  assert.deepEqual(revealCommand("/home/me/notes", { platform: "linux", env: { DISPLAY: ":0" }, inside: true }).args, ["/home/me/notes/"], "Linux: xdg-open of the folder itself");
  assert.deepEqual(revealCommand("/", { platform: "linux", env: { DISPLAY: ":0" }, inside: true }).args, ["/"]);
  for (const platform of ["win32", "darwin", "linux"]) assert.equal(revealCommand("/x", { platform, env: { DISPLAY: ":0", GALLERY_NO_SYSTEM_OPEN: "1" }, inside: true }).skip, "GALLERY_NO_SYSTEM_OPEN is set", `${platform}: nothing`);
  assert.ok(revealCommand("/x", { platform: "linux", env: {}, inside: true }).skip, "Linux with no display: nothing");

  // Which folder: the root and those in it, by odd names too; no file, nothing out of it by the path or a link.
  const root = path.join(base, "to-open");
  const away = path.join(base, "away");
  for (const each of ["深/a, b & c", "it's.app"]) await fs.mkdir(path.join(root, ...each.split("/")), { recursive: true });
  await fs.mkdir(away);
  await fs.writeFile(path.join(root, "run.cmd"), "exit\n");
  await fs.symlink(away, path.join(root, "out"), "junction");
  await fs.symlink(path.join(root, "深"), path.join(root, "in"), "junction");
  const real = process.platform === "win32" ? root : await fs.realpath(root);
  assert.equal(await folderToOpen(root), real, "the root");
  for (const each of ["深", "深/a, b & c", "it's.app"]) assert.equal(await folderToOpen(root, each), path.join(real, ...each.split("/")), each);
  assert.ok(await folderToOpen(root, "in"), "a link to a folder of it");
  for (const each of ["run.cmd", "out", "..", "../away", "深/../../away", "nope", "run.cmd/x"]) assert.equal(await folderToOpen(root, each), null, `not ${each}`);
  if (process.platform === "win32") for (const each of ["..\\away", "C:", "深:x"]) assert.equal(await folderToOpen(root, each), null, `not ${each}`);
  assert.equal(await folderToOpen(path.join(base, "gone")), null, "a root not there");
}

// ---------- what reveal starts and answers (a starter of the test's: no file manager opens) ----------
// A child as spawn gives one: "spawn" when it started, "error" when it did not, "exit" when it ended; `ends` its exit code (undefined: it stays).
const fake = (calls, { error = null, ends } = {}) => (command, args, options) => {
  const child = new EventEmitter();
  child.unref = () => { child.unrefed = true; };
  calls.push({ command, args, options, child });
  setImmediate(() => {
    if (error) return child.emit("error", Object.assign(new Error(error), { code: error }));
    child.emit("spawn");
    if (ends !== undefined) setTimeout(() => child.emit("exit", ends, null), 10);
  });
  return child;
};
{
  // Windows: explorer.exe given its command line as written (windowsVerbatimArguments), detached, not waited for (it ends at once
  // whatever it did, with 1 when it opened the window too).
  const calls = [];
  const target = "D:\\项目\\a b,c.md";
  const opened = await reveal(target, { platform: "win32", env: { SystemRoot: "C:\\Windows", GALLERY_NO_BROWSER: "1" }, start: fake(calls, { ends: 1 }) });
  assert.deepEqual(opened, { opened: true }, "explorer started: opened, its exit code not read");
  assert.equal(calls.length, 1, "one file manager");
  assert.deepEqual([calls[0].command, calls[0].args], [path.join("C:\\Windows", "explorer.exe"), [`/select,"${target}"`]]);
  assert.deepEqual({ ...calls[0].options }, { detached: true, stdio: "ignore", windowsHide: false, windowsVerbatimArguments: true });
  assert.ok(calls[0].child.unrefed, "let go of at once");

  // macOS: open -R, waited for: 0 is opened, another code is not (said), one still there after the wait is.
  const mac = [];
  assert.deepEqual(await reveal("/Users/me/a.md", { platform: "darwin", env: { GALLERY_NO_BROWSER: "1" }, start: fake(mac, { ends: 0 }) }), { opened: true });
  assert.deepEqual([mac[0].command, mac[0].args, mac[0].options.windowsVerbatimArguments], ["open", ["-R", "/Users/me/a.md"], false]);
  const refused = await reveal("/Users/me/a.md", { platform: "darwin", env: {}, start: fake([], { ends: 1 }) });
  assert.deepEqual({ opened: refused.opened, why: refused.why, text: refused.text, values: refused.values }, { opened: false, why: "exit 1", text: "文件管理器没能打开它（{0}）", values: [1] });
  assert.equal(told(refused), "文件管理器没能打开它（1）");
  const stays = [];
  assert.deepEqual(await reveal("/home/me/a.md", { platform: "linux", env: { DISPLAY: ":0" }, start: fake(stays), wait: 50 }), { opened: true }, "xdg-open still there after the wait: opened");
  assert.ok(stays[0].child.unrefed, "and let go of then");

  // Not started: ENOENT and another error, each said; spawn throwing too.
  const missing = await reveal("/Users/me/a.md", { platform: "darwin", env: {}, start: fake([], { error: "ENOENT" }) });
  assert.deepEqual({ opened: missing.opened, why: missing.why, message: missing.message }, { opened: false, why: "ENOENT", message: "找不到文件管理器：open" });
  const denied = await reveal("D:\\a.md", { platform: "win32", env: {}, start: fake([], { error: "EACCES" }) });
  assert.deepEqual({ opened: denied.opened, why: denied.why, message: denied.message }, { opened: false, why: "EACCES", message: "文件管理器没有启动（EACCES）" });
  const thrown = await reveal("D:\\a.md", { platform: "win32", env: {}, start: () => { throw Object.assign(new Error("bad"), { code: "EINVAL" }); } });
  assert.deepEqual([thrown.opened, thrown.why, thrown.message], [false, "EINVAL", "文件管理器没有启动（EINVAL）"]);

  // Skipped: nothing started, said.
  const none = [];
  const off = await reveal("D:\\a.md", { platform: "win32", env: { GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_BROWSER: "1" }, start: fake(none) });
  assert.deepEqual(off, { opened: false, why: "GALLERY_NO_SYSTEM_OPEN is set", message: OFF, text: OFF, values: [] });
  const dark = await reveal("/home/me/a.md", { platform: "linux", env: {}, start: fake(none) });
  assert.deepEqual([dark.opened, told(dark)], [false, "这台电脑没有图形界面，打不开文件管理器"]);
  assert.equal(none.length, 0, "nothing started when skipped");
}

// ---------- the service's POST reveal: the same answer whoever started the server ----------
{
  const root = path.join(base, "folder");
  await fs.mkdir(path.join(root, "sub"), { recursive: true });
  await fs.writeFile(path.join(root, "sub", "a.md"), "# a\n");
  const added = await addFolder(root);
  const token = "reveal-test-token";
  const service = createWorkspaceService({ edits: createRequestCheck({ token }), folders: { preview: async () => ({}), pick: async () => ({ ok: false }), defaultFolder: () => null } });
  const server = http.createServer((request, response) => service.handle(request, response, "reveal"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const ask = (body) => new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, path: "/__gallery/workspace/reveal", method: "POST", headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, "Content-Type": "application/json", "X-Gallery-Token": token } }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, body: text ? JSON.parse(text) : null }));
    });
    request.on("error", reject);
    request.end(JSON.stringify(body));
  });
  const kept = { system: process.env.GALLERY_NO_SYSTEM_OPEN, browser: process.env.GALLERY_NO_BROWSER };
  try {
    // The tests' switch: the request taken (ok, the path found), nothing started (opened false), why in the reader's words.
    process.env.GALLERY_NO_SYSTEM_OPEN = "1";
    for (const [body, where] of [[{ folder: added.id }, root], [{ folder: added.id, path: "sub" }, path.join(root, "sub")], [{ folder: added.id, path: "sub/a.md" }, path.join(root, "sub", "a.md")]]) {
      for (const browser of [undefined, "1"]) {
        if (browser === undefined) delete process.env.GALLERY_NO_BROWSER;
        else process.env.GALLERY_NO_BROWSER = browser;
        const answer = await ask(body);
        assert.deepEqual([answer.status, answer.body], [200, { ok: true, path: where, opened: false, why: "GALLERY_NO_SYSTEM_OPEN is set", message: OFF, text: OFF, values: [] }], `${JSON.stringify(body)}, GALLERY_NO_BROWSER ${browser ?? "unset"}: the same answer`);
      }
    }
    for (const [body, where] of [[{ folder: added.id, inside: true }, root], [{ folder: added.id, path: "sub", inside: true }, path.join(root, "sub")]]) {
      const answer = await ask(body);
      assert.deepEqual([answer.status, answer.body.path, answer.body.opened], [200, where, false], `打开本地文件夹 ${JSON.stringify(body)}`);
    }
    for (const body of [{ folder: added.id, path: "sub/a.md" }, { folder: "nope" }, { preview: root }, { path: root }]) assert.equal((await ask({ ...body, inside: true })).status, 404, `打开本地文件夹 of ${JSON.stringify(body)}: no folder of a registered one`);
    assert.equal((await ask({ folder: added.id, path: "sub/../../x" })).status, 404, "a path out of the folder: not there");
    assert.equal((await ask({ folder: added.id, path: "nope.md" })).status, 404, "a file that is not there");
    // Without it, GALLERY_NO_BROWSER set as the desktop app's server has it: the file manager is what the server would start (the command,
    // not started here: revealCommand with the process's own environment, as reveal() reads it).
    delete process.env.GALLERY_NO_SYSTEM_OPEN;
    process.env.GALLERY_NO_BROWSER = "1";
    const how = revealCommand(path.join(root, "sub", "a.md"), { platform: "win32" }); // (Windows': a Linux runner may have no display)
    assert.ok(how.command && !how.skip, `a server started with GALLERY_NO_BROWSER would start ${how.command ?? how.skip}`);
  } finally {
    for (const [name, value] of [["GALLERY_NO_SYSTEM_OPEN", kept.system], ["GALLERY_NO_BROWSER", kept.browser]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await new Promise((resolve) => server.close(resolve));
  }
}

console.log("Checked 在文件夹中显示: the command by platform (explorer.exe /select with the path in quotes whole and the command line as written, open -R, xdg-open of the folder), GALLERY_NO_BROWSER holding nothing back and GALLERY_NO_SYSTEM_OPEN starting nothing, Linux with no display, open and xdg-open waited for and explorer not, every failure said in the reader's words, 打开本地文件夹 opening a registered folder or one in it and nothing else, and POST reveal answering the same whoever started the server.");
