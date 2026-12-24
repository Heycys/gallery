import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends)
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { recordsOnDisk } from "../registry-records.mjs";
import { promisify } from "node:util";
import { projectRoot } from "../../src/shared/paths.mjs";
import { portIsFree } from "../../src/shared/preview-server.mjs";

// A file opened by the server itself (POST /__gallery/workspace/open-file, src/server/open-file.mjs; the desktop app's: docs/desktop.md
// "Opening a file") answers as the command does (gallery open <file> --no-browser --json): a real server of this checkout's, each file
// asked of both and the two lines of JSON the same, a document of a registered folder, one opened by itself, a picture, a PDF, a file
// the column does not list, and each refusal. The route is as strict as POST workspace/loose: the same refusals of a request
// that is not the workbench's, route by route, and the two agree on what of Gallery's own is never opened.

const run = promisify(execFile);
const root = removedAtExit(await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-open-file-"))));
const write = async (file, content) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
  return file;
};
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 12580, 12619]).slice(1).map(Number);
let port = null;
for (let at = low; at <= high && port === null; at++) if (await portIsFree(at)) port = at;
assert.ok(port, `a free port in ${low}-${high}`);
const mine = path.join(root, "我的文档"), data = path.join(root, "data"), assets = path.join(root, "assets"), away = path.join(root, "别处");
const env = { ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_ASSETS_DIR: assets, GALLERY_SYSTEM_TRASH: path.join(root, "trash"), GALLERY_CACHE_DIR: path.join(root, "cache"),
  GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PREVIEW: "", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_PORT: String(port) };
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const gallery = async (...args) => {
  try {
    const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd: root, env, timeout: 180_000 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
};

let pid = null;
try {
  const opened = JSON.parse((await gallery("open", "--no-browser", "--json")).stdout);
  assert.equal(opened.ok, true);
  pid = opened.pid;
  assert.equal(opened.port, port);
  const origin = `http://127.0.0.1:${port}`;
  const { token } = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  // A request with its headers as given (fetch cannot set Host).
  const ask = (route, body, { method = "POST", headers = {} } = {}) => new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, path: route, method, agent: false, headers: { Host: `127.0.0.1:${port}`, Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": token, ...headers } }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => {
        let body = text; // (Vite's own refusal of a Host is a line of text)
        try { body = JSON.parse(text); } catch {}
        resolve({ status: response.statusCode, body });
      });
    });
    request.on("error", reject);
    request.end(method === "GET" ? undefined : typeof body === "string" ? body : JSON.stringify(body));
  });
  const OPEN = "/__gallery/workspace/open-file", LOOSE = "/__gallery/workspace/loose";
  const byRoute = (file) => ask(OPEN, { path: file });

  // ---------- the same line as the command's ----------
  const files = {
    "a Markdown file of a registered folder": await write(path.join(mine, "笔记", "一 篇.md"), "# 一\n\n一段。\n"),
    "a plain page of it": await write(path.join(mine, "网页.html"), "<!doctype html><title>页</title><p>字</p>"),
    "a CSV of it": await write(path.join(mine, "表.csv"), "a,b\n1,2\n"),
    "a file its column does not list": await write(path.join(mine, "node_modules", "x", "readme.md"), "# x\n"),
    "a picture of it": await write(path.join(mine, "图 1.png"), PNG),
    "a Markdown file of no folder": await write(path.join(away, "单独.md"), "# 单独\n"),
    "a text of no folder": await write(path.join(away, "log.txt"), "一行\n"),
    "a code file of no folder": await write(path.join(away, "a.py"), "print(1)\n"),
    "a PDF of no folder": await write(path.join(away, "a.pdf"), "%PDF-1.4\n%%EOF\n"),
  };
  const lines = {};
  for (const [what, file] of Object.entries(files)) {
    // The route first: it takes the file in by itself, nothing the command did before it.
    const answer = await byRoute(file);
    assert.equal(answer.status, 200, `${what}: ${JSON.stringify(answer.body)}`);
    const command = await gallery("open", file, "--no-browser", "--json");
    assert.equal(command.code, 0, `${what}: ${command.stdout}${command.stderr}`);
    const line = JSON.parse(command.stdout);
    assert.deepEqual(answer.body, line, `${what}: the route's answer is the command's line`);
    assert.deepEqual(Object.keys(answer.body), Object.keys(line), `${what}: in its order`);
    assert.ok(answer.body.address.startsWith(`${origin}/#~`), answer.body.address);
    lines[what] = answer.body;
  }
  assert.deepEqual([lines["a Markdown file of a registered folder"].format, lines["a Markdown file of a registered folder"].folder, lines["a Markdown file of a registered folder"].loose], ["markdown", mine, false]);
  assert.match(lines["a file its column does not list"].notes.join("\n"), /侧栏不列出这个文件/);
  assert.deepEqual([lines["a picture of it"].preview, lines["a picture of it"].loose, lines["a picture of it"].format], ["image", false, null]);
  assert.deepEqual([lines["a Markdown file of no folder"].loose, lines["a Markdown file of no folder"].folder], [true, null]);
  assert.match(lines["a PDF of no folder"].address, /#~pv-[a-z2-7]{26}$/);
  // Its versions are kept from now on, as after the command (the route does not wait for that).
  // Seen on the disk: the history's own list keeps what the file holds as it is asked.
  const historyOf = (id) => fs.readdir(path.join(data, "documents", id, "history")).then((names) => names.length, () => 0);
  const [project] = lines["a Markdown file of a registered folder"].address.split("#~")[1].split("/");
  const located = await ask(`/~${project}/__gallery/folder/locate`, { path: path.basename(await write(path.join(mine, "只登记.md"), "# 只登记\n")) });
  const alone = (await byRoute(await write(path.join(mine, "只由路由打开.md"), "# 只由路由\n\n原来的字。\n"))).body;
  let kept = 0;
  for (const end = Date.now() + 10_000; Date.now() < end && !kept; await new Promise((resolve) => setTimeout(resolve, 50))) kept = await historyOf(alone.fileId);
  assert.ok(kept > 0, "a file the route alone opened: its version kept");
  assert.equal(await historyOf(located.body.doc.id), 0, "a file only located: none");

  // ---------- its refusals the command's ----------
  await fs.mkdir(path.join(mine, "一个.md"), { recursive: true });
  const refusals = {
    "a file not there": path.join(mine, "没有.md"),
    "a folder not there": path.join(mine, "没有这里", "x.md"),
    "a folder of a file's name": path.join(mine, "一个.md"),
    "a file no format takes, in no folder": await write(path.join(away, "x.bin"), Buffer.from([0, 1, 2, 0, 255])),
    "bytes of a registered folder": await write(path.join(mine, "x.bin"), Buffer.from([0, 1, 2, 0, 255])),
    "a file of the data folder": await write(path.join(data, "自己的.md"), "# 不\n"),
    "a preference": await write(path.join(assets, "preferences", "写法.md"), "# 不\n"),
    "a picture of the data folder": await write(path.join(data, "自己的.png"), PNG),
  };
  for (const [what, file] of Object.entries(refusals)) {
    const answer = await byRoute(file);
    const command = await gallery("open", file, "--no-browser", "--json");
    assert.equal(command.code, 1, `${what}: ${command.stdout}`);
    assert.equal(answer.status, 409, `${what}: ${JSON.stringify(answer.body)}`);
    assert.deepEqual(answer.body, JSON.parse(command.stdout), `${what}: the command's refusal`);
  }
  // An old document's source: migrated first, in the command's words (which says them on stderr, exit 1).
  const old = path.join(mine, "旧文档");
  await write(path.join(old, "doc.json"), "{}");
  const oldSource = await write(path.join(old, "doc.html"), '<!doctype html><html><head><title>旧</title></head><body><main class="doc-page"><h1>旧</h1></main></body></html>');
  const oldAnswer = await byRoute(oldSource);
  const oldCommand = await gallery("open", oldSource, "--no-browser", "--json");
  assert.deepEqual([oldAnswer.status, oldAnswer.body.reason, `问题：${oldAnswer.body.message}`], [409, "old", oldCommand.stderr.trim()]);

  // ---------- as strict as workspace/loose ----------
  // A request that is not the workbench's own: each refused by both routes alike, nothing opened.
  const target = await write(path.join(away, "从未打开.md"), "# 从未\n");
  const requests = {
    "another Host": { headers: { Host: `attacker.example:${port}` } },
    "another Origin": { headers: { Origin: "http://attacker.example" } },
    "no Origin": { headers: { Origin: "" } },
    "an opaque Origin": { headers: { Origin: "null" } },
    "no token": { headers: { "X-Gallery-Token": "" } },
    "a wrong token": { headers: { "X-Gallery-Token": "wrong" } },
    "another site's frame": { headers: { "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "iframe" } },
    "a body not JSON": { headers: { "Content-Type": "text/plain" } },
    "a GET": { method: "GET" },
    "a PUT": { method: "PUT" },
  };
  for (const [what, options] of Object.entries(requests)) {
    const [here, there] = [await ask(OPEN, { path: target }, options), await ask(LOOSE, { path: target }, options)];
    assert.ok(here.status >= 400, `${what}: ${here.status}`);
    assert.deepEqual(here, there, `${what}: refused as workspace/loose refuses it`);
  }
  for (const body of ["{", JSON.stringify("x"), "null", "{}", JSON.stringify({ path: 7 }), JSON.stringify({ path: "" }), JSON.stringify({ path: "从未打开.md" }), JSON.stringify({ path: "../别处/从未打开.md" }), JSON.stringify({ path: `${target}\0.md` })]) {
    const answer = await ask(OPEN, body);
    assert.ok(answer.status >= 400 && answer.body.ok === false, `${body}: ${answer.status}`);
  }
  // Stricter than the command and than workspace/loose: a network path, a device's and a stream's are never asked of the disk.
  if (process.platform === "win32") for (const asked of ["\\\\127.0.0.1\\share\\x.md", "//127.0.0.1/share/x.md", "\\\\?\\C:\\x.md", "\\\\.\\C:\\x.md", `${target}:secret.md`]) {
    const before = Date.now();
    const answer = await byRoute(asked);
    assert.deepEqual([answer.status, answer.body.reason], [409, "path"], asked);
    assert.ok(Date.now() - before < 1000, `${asked}: refused by its text`);
  }
  const listed = recordsOnDisk(data);
  assert.ok(!JSON.stringify(listed).includes("从未打开"), "none of these registered the file");
  assert.equal((await byRoute(target)).body.loose, true, "and it opens when asked rightly");
} finally {
  await gallery("stop").catch(() => {});
  if (pid) {
    try {
      process.kill(pid);
    } catch {}
  }
}
console.log("Checked POST /__gallery/workspace/open-file: its answer the line of gallery open <file> --no-browser --json for documents, files opened by themselves and previews, its refusals the command's, its versions kept, a request not the workbench's refused as workspace/loose refuses it, and a network, device or stream path refused by its text.");
