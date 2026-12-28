import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { projectRoot } from "../../src/shared/paths.mjs";
import { portIsFree, processRuns } from "../../src/shared/preview-server.mjs";

// The shared server as the gallery commands run it, for real (src/cli/server-process.mjs): the app host (src/server/app-routes.mjs;
// the commands name files, no --workspace), each in a data folder of its own. gallery new starts one (detached, its log in
// <data>/logs/server.log, announced in <data>/server.json as kind "cli" with
// Gallery's version) and prints its address; gallery open uses the one running; the workbench's event stream hears the commands that
// change its sidebar; gallery stop stops it (POST /__gallery/workspace/stop: the saves done, the pages' event streams ended, the
// process gone, the announcement taken away, the port kept in <data>/last-port for the next start) within seconds, an open event stream
// notwithstanding; an older Gallery's server is stopped and replaced by the next command that needs one; gallery serve runs one in the
// foreground, which gallery stop stops too. Ports from GALLERY_TEST_PORTS (else 4200-4260), never npm run dev's 4173; every server
// started here is stopped by its process in the end.

const run = promisify(execFile);
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-cli-server-")));
const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4200, 4260]).slice(1).map(Number);
// A free port of the range, from its top (the browser harness takes them from the bottom).
async function freePort(after = high + 1) {
  for (let port = after - 1; port >= low; port--) if (await portIsFree(port)) return port;
  throw new Error(`No free port in ${low}-${high}`);
}
const started = new Set(); // the processes of servers started here, stopped in the end
const linesOf = (text) => text.trimEnd().split(/\r?\n/);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function goneWithin(pid, ms) {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(100)) if (!processRuns(pid)) return true;
  return false;
}

try {
  // ---------- the app host the commands start (5a-F3) ----------
  // A Gallery document is a file in a folder (我的文档, here the test's own), named by its path; there is one server of the data folder,
  // its announcement <data>/server.json (kind "cli", Gallery's version, its home the app root <data>/workspace, a path never made:
  // G9), no --workspace and no outline file: gallery new
  // <file.html> starting it, open using it, the port it moved from, a custom page (the asset folder's pages/), the 批注 of an Agent's write
  // that took their words away (documents/<file id>/annotations.json), the workbench's stream told "workspace <stamp>" of a favorite and
  // a page, a document's stream told none of it, a stop without the token refused, gallery stop within seconds with a stream open,
  // simultaneous commands from two folders making one server, an older Gallery's server replaced, and gallery serve in the foreground.
  {
    const mine = path.join(root, "我的文档");
    const data = path.join(root, "udata");
    const assets = path.join(root, "uassets");
    const layout = { server: path.join(data, "server.json"), lastPort: path.join(data, "last-port"), log: path.join(data, "logs", "server.log") };
    const childEnv = (extra = {}) => {
      const env = { ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_ASSETS_DIR: assets, GALLERY_SYSTEM_TRASH: path.join(root, "utrash"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PREVIEW: "", GALLERY_NO_UPDATE_CHECK: "1", ...extra };
      delete env.GALLERY_UNIFIED;
      delete env.GALLERY_WORKSPACE;
      return env;
    };
    const gallery = async (args, env = {}, cwd = root) => {
      try {
        const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd, env: childEnv(env), timeout: 120_000 });
        return { code: 0, stdout, stderr };
      } catch (error) {
        if (typeof error.code !== "number") throw error;
        return { code: error.code, stdout: error.stdout, stderr: error.stderr };
      }
    };
    const announced = async () => JSON.parse(await fs.readFile(layout.server, "utf8").catch(() => "null"));
    const exists = (file) => fs.access(file).then(() => true, () => false);
    const version = JSON.parse(await fs.readFile(path.join(projectRoot, "package.json"), "utf8")).version;
    const appRoot = path.join(data, "workspace");
    const port = await freePort();
    const env = { GALLERY_PORT: String(port) };
    const live = path.join(mine, "live.html");
    // gallery new <file.html>: a server started, on the first port (GALLERY_PORT), the document's addresses said last.
    const made = await gallery(["new", live, "实时文档"], env);
    assert.equal(made.code, 0, made.stdout + made.stderr);
    const server = await announced();
    started.add(server.pid);
    assert.deepEqual([server.port, server.kind, server.version, path.resolve(server.home)], [port, "cli", version, appRoot]);
    assert.equal(await exists(appRoot), false, "the app root is a path never made (G9)");
    const madeLines = linesOf(made.stdout);
    assert.equal(madeLines.length, 5, made.stdout);
    assert.equal(madeLines[0], `新建了 Gallery 文档：${live}（本地文件夹 ${mine}）`);
    assert.equal(madeLines[1], `提示：Gallery's shared server is on port ${port} (pid ${server.pid}, started now; its log: ${layout.log}). This command is done; the server runs on in the background (nothing to wait for or keep running).`);
    const hand = new RegExp(`^http://127\\.0\\.0\\.1:${port}/#~(fp-[a-z2-7]{26})/live-[a-z0-9]+$`);
    const userLine = madeLines[4].replace(/^交给用户（现在就把这个地址给用户；用 Chrome、Edge 或桌面版 Safari 打开）：/, "");
    assert.match(userLine, hand, madeLines[4]);
    const folderId = hand.exec(userLine)[1];
    const base = `/~${folderId}`;
    const agentLine = new RegExp(`^Agent 自用（只有文档页，不交给用户）：http://127\\.0\\.0\\.1:${port}${base}/generated/([a-z2-7]{26})\\.html\\?agent$`).exec(madeLines[3]);
    assert.ok(agentLine, madeLines[3]);
    const docId = agentLine[1];
    assert.equal(madeLines[2], `下一步：先把这个地址发给用户：${userLine}；然后照 Gallery skill 写 ${live}（<head> 的几个 meta 和 <body> 开头那行提示照原样留着），写完运行 gallery check ${live}。`);
    assert.equal((await fs.readFile(layout.lastPort, "utf8")).trim(), String(port), "its port kept for the next start");
    const info = await (await fetch(`http://127.0.0.1:${port}/__gallery/workspace/info`)).json();
    assert.deepEqual([info.gallery, info.server.kind, info.server.pid], [server.version, "cli", server.pid]);
    // gallery open: the one running, used, and no line of the server's (said only when one starts); 我的文档 named, the workbench's address.
    const opened = await gallery(["open", "--no-browser"]);
    assert.deepEqual(linesOf(opened.stdout), [
      `我的文档：${mine}`,
      `交给用户（现在就把这个地址给用户；用 Chrome、Edge 或桌面版 Safari 打开）：http://127.0.0.1:${port}/`,
      "Not opened in a browser (--no-browser).",
    ], opened.stdout + opened.stderr);
    // gallery open of the file: the whole address while the server runs, to give with the handoff, and the Agent's own.
    const openedFile = await gallery(["open", live, "--no-browser"]);
    assert.ok(linesOf(openedFile.stdout).some((line) => line.endsWith(`：${userLine}`)), openedFile.stdout);
    assert.ok(openedFile.stdout.includes(`http://127.0.0.1:${port}${base}/generated/${docId}.html?agent`), openedFile.stdout);
    // The server on another port than the last command found it on: said, with what that does to the addresses given before; then not again.
    await fs.writeFile(layout.lastPort, `${port + 1}\n`);
    const moved = await gallery(["open", "--no-browser"]);
    assert.equal(linesOf(moved.stdout)[1], `提示：Gallery's shared server is on port ${port} (pid ${server.pid}). It was on port ${port + 1} before: an address with that port no longer works; use the ones below. This command is done; the server runs on in the background (nothing to wait for or keep running).`, moved.stdout);
    assert.equal((await fs.readFile(layout.lastPort, "utf8")).trim(), String(port), "the port it is on now kept");
    assert.ok(!(await gallery(["open", "--no-browser"])).stdout.includes("提示："), "said once");
    // A custom page with the server running (the asset folder's pages/): gallery page new ends with the 交给用户 line gallery open has,
    // and gallery page list gives each page's whole address, the one to hand over.
    {
      const made = await gallery(["page", "new", "reading", "读书"], env);
      assert.equal(made.code, 0, made.stderr);
      const address = `http://127.0.0.1:${port}/#@reading`;
      assert.equal(linesOf(made.stdout).at(-1), `交给用户（现在就把这个地址给用户；用 Chrome、Edge 或桌面版 Safari 打开）：${address}`);
      assert.match(linesOf(made.stdout).at(-2), /^下一步：send the user the address on the last line now, in a message of its own \(the page is theirs to watch as its cards arrive\); write page\.html: a board of cards .*; at the end tell them where it is in the sidebar \(under 新建 and 搜索, its title\)\.$/);
      const listed = await gallery(["page", "list"], env);
      assert.ok(linesOf(listed.stdout).some((line) => line.startsWith(`  地址：${address}   `)), listed.stdout);
      assert.ok(!listed.stdout.includes("地址：/#@"), "the whole address in each line of the list");
      await fs.rm(path.join(assets, "pages"), { recursive: true });
    }
    // A 批注 whose words an Agent's write takes away (the document's page opened, so that its folder's runtime watches the file): the
    // export run right after the write says it no longer finds where it was, kept (W7), and so does a check run right after one, and
    // the next one while it stays so. The 批注 are the folder's runtime's: in the data folder, documents/<file id>/annotations.json,
    // the file named by its path.
    {
      const fileId = docId; // the document id the Agent's address names is the file's id in the folder's registry
      const notes = path.join(data, "documents", fileId, "annotations.json");
      const starter = await fs.readFile(live, "utf8");
      assert.equal((await fetch(`http://127.0.0.1:${port}${base}/generated/${docId}.html`)).status, 200, "the document opened: its folder's runtime watches it");
      const words = (said) => starter.replace("<p></p>", `<p data-block-id="b2para01">开头概括：${said}在第一节之前。</p>`);
      assert.notEqual(words("紧跟页头，"), starter, "the starter's empty paragraph replaced");
      const note = (id) => ({ v: 1, items: [{ id, created: "2026-10-29T00:00:00.000Z", updated: "2026-10-29T00:00:00.000Z", text: "这里写清楚", anchor: { kind: "text", blocks: ["b2para01"], quote: "紧跟页头", prefix: "开头概括：", suffix: "，在第一节之前" } }] });
      const deletion = (stdout, id) => new RegExp(`^annotations ${path.resolve(notes).replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}: 1 批注 \\(annotation\\) no longer finds where it was \\(its words rewritten or deleted\\): Gallery keeps it, for the reader to place again or delete in Gallery:\\n {2}${id} "这里写清楚" on "紧跟页头"$`, "m").test(stdout.replace(/\r\n/g, "\n"));
      for (const [command, id] of [["export", "b2note01"], ["check", "b2note02"]]) {
        await fs.writeFile(live, words("紧跟页头，"));
        await sleep(2500); // the server took it and checked the 批注 there (none yet)
        await fs.mkdir(path.dirname(notes), { recursive: true });
        await fs.writeFile(notes, `${JSON.stringify(note(id), null, 2)}\n`);
        await fs.writeFile(live, words("")); // the Agent's write: the words quoted gone
        // Right after the write (5a-Z): the command asks the server to settle the file's 批注 first (POST <its folder's base>/__gallery/
        // edit/settle, src/cli/natural.mjs filesSettled), not waiting for its own check some 1.9 s after the write (5a-F3 had to).
        const ran = await gallery([command, live]);
        assert.equal(ran.code, 0, ran.stdout + ran.stderr);
        assert.ok(deletion(ran.stdout, id), `gallery ${command} right after the write says the 批注 that lost its place:\n${ran.stdout}`);
        assert.deepEqual(JSON.parse(await fs.readFile(notes, "utf8")).items.map((item) => item.id), [id], "annotations.json keeps it");
        assert.ok(deletion((await gallery(["check", live])).stdout, id), "said again while it stays so");
        await fs.rm(notes); // the next round's own
      }
    }
    // The sidebar's lists while the server runs: the workbench's stream (?workspace) is told "workspace <stamp>" of what changes them
    // (gallery favorite and gallery page new go through the server: src/server/app-routes.mjs tellWorkspace), and a document's stream
    // (under its folder's base) hears none of it. gallery move is a file's now (0.5.5), no place in the sidebar's order: --top is no option of its.
    {
      const listen = async (address) => {
        const controller = new AbortController();
        const reader = (await fetch(`http://127.0.0.1:${port}${address}`, { signal: controller.signal })).body.getReader();
        const state = { heard: "" };
        (async () => {
          for (;;) {
            const { value, done } = await reader.read().catch(() => ({ done: true }));
            if (done) return;
            state.heard += new TextDecoder().decode(value);
          }
        })();
        return { state, stop: () => controller.abort() };
      };
      const until = async (test, what) => {
        for (const end = Date.now() + 8000; Date.now() < end; await sleep(50)) if (test()) return;
        assert.fail(what);
      };
      const workbench = await listen("/__gallery/events?workspace");
      const page = await listen(`${base}/__gallery/events?slug=${docId}`);
      const told = () => (workbench.state.heard.match(/^data: workspace \d+$/gm) ?? []).length;
      await until(() => workbench.state.heard.includes("retry:") && page.state.heard.includes("retry:"), "the streams opened");
      const starred = await gallery(["favorite", live]);
      assert.ok(starred.code === 0 && starred.stdout.includes("放进了侧栏的收藏"), starred.stdout + starred.stderr);
      await until(() => told() >= 1, "gallery favorite told the workbench");
      await sleep(400); // the burst of it told once
      const before = told();
      const shelf = await gallery(["page", "new", "shelf", "书架"], env);
      assert.equal(shelf.code, 0, shelf.stdout + shelf.stderr);
      await until(() => told() > before, "gallery page new told the workbench");
      const moved = await gallery(["move", live, "--top"]);
      assert.equal(moved.code, 2, moved.stdout + moved.stderr);
      assert.ok(moved.stderr.includes("Usage: gallery move <file|folder>"), moved.stderr);
      assert.ok(!page.state.heard.includes("workspace"), "a document's page hears no workspace message");
      assert.equal(await exists(path.join(mine, ".gallery")), false, "no outline file in the folder");
      await fs.rm(path.join(assets, "pages"), { recursive: true });
      workbench.stop();
      page.stop();
    }
    // A token-less stop is refused (a page of another site cannot stop it).
    const refused = await fetch(`http://127.0.0.1:${port}/__gallery/workspace/stop`, { method: "POST", headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${port}` }, body: "{}" });
    assert.equal(refused.status, 403);
    // gallery stop, while a page's event stream is open: done in seconds, the process gone, the announcement too.
    const events = new AbortController();
    const stream = await fetch(`http://127.0.0.1:${port}${base}/__gallery/events?slug=${docId}`, { signal: events.signal });
    assert.equal(stream.status, 200);
    const before = performance.now();
    const stopped = await gallery(["stop"]);
    const took = performance.now() - before;
    events.abort();
    assert.deepEqual([stopped.code, stopped.stdout.trim()], [0, `Stopped the server on port ${port} (pid ${server.pid}).`], stopped.stderr);
    assert.ok(took < 8000, `stopped in ${Math.round(took)} ms`);
    assert.ok(await goneWithin(server.pid, 2000), "its process gone");
    started.delete(server.pid);
    assert.equal(await announced(), null, "its announcement taken away");
    assert.equal((await gallery(["stop"])).stdout.trim(), "No Gallery server runs.");
    assert.equal(await exists(appRoot), false, "the app root made by nothing, the server's stop included (G9)");

    // Simultaneous commands from different folders still create one server, even with different preferred ports: a file of a folder
    // nobody added is opened by itself (its folder no workspace: nothing written there but the file).
    const project = path.join(root, "second-project");
    await fs.mkdir(project);
    const anotherPort = await freePort(port);
    const simultaneous = await Promise.all([
      gallery(["open", "--no-browser"], { GALLERY_PORT: String(port) }),
      gallery(["new", path.join(project, "parallel.html"), "Concurrent project", "--no-browser"], { GALLERY_PORT: String(anotherPort) }, project),
    ]);
    for (const answer of simultaneous) assert.equal(answer.code, 0, answer.stdout + answer.stderr);
    const only = await announced();
    started.add(only.pid);
    for (const answer of simultaneous) assert.ok(answer.stdout.includes(`http://127.0.0.1:${only.port}/`), answer.stdout);
    assert.match(simultaneous[1].stdout, /#~fp-[a-z2-7]{26}\//);
    assert.equal(await exists(path.join(project, "parallel.html")), true);
    assert.deepEqual((await fs.readdir(project)).sort(), ["parallel.html"], "nothing but the file in the folder: no .gallery, no announcement");
    assert.ok(await portIsFree(only.port === port ? anotherPort : port), "the losing starter leaves no second listener");
    assert.equal((await gallery(["stop"], {}, project)).code, 0);
    assert.ok(await goneWithin(only.pid, 3000));
    started.delete(only.pid);

    // An older Gallery's server (a command's): stopped and replaced by the next command that needs one.
    // Here a small server of the test's own in a process of its own, announced as Gallery 0.0.1's.
    const oldPort = await freePort(port);
    const token = "a".repeat(32);
    const old = spawn(process.execPath, ["-e", `
      const http = require("node:http");
      http.createServer((request, response) => {
        if (request.url === "/__gallery/workspace/info") return response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, token: ${JSON.stringify(token)}, server: { pid: process.pid, home: ${JSON.stringify(appRoot)}, data: ${JSON.stringify(data)}, kind: "cli" } }));
        if (request.method === "POST" && request.url === "/__gallery/workspace/stop" && request.headers["x-gallery-token"] === ${JSON.stringify(token)}) {
          response.on("finish", () => process.exit(0));
          return response.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}');
        }
        response.writeHead(404).end();
      }).listen(${oldPort}, "127.0.0.1", () => console.log("listening"));
    `], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
    started.add(old.pid);
    await new Promise((resolve) => old.stdout.once("data", resolve));
    await fs.writeFile(layout.server, `${JSON.stringify({ port: oldPort, pid: old.pid, home: appRoot, token, nonce: "old", kind: "cli", version: "0.0.1", started: new Date().toISOString() })}\n`);
    const replaced = await gallery(["open", "--no-browser"], env);
    assert.equal(replaced.code, 0, replaced.stdout + replaced.stderr);
    const replacement = await announced();
    started.add(replacement.pid);
    assert.ok(await goneWithin(old.pid, 2000), "the older one stopped");
    started.delete(old.pid);
    assert.equal(linesOf(replaced.stdout)[1], `提示：Gallery's shared server is on port ${port} (pid ${replacement.pid}, started now, it replaced Gallery 0.0.1's server, pid ${old.pid}; its log: ${layout.log}). This command is done; the server runs on in the background (nothing to wait for or keep running).`, replaced.stdout);
    assert.equal((await gallery(["stop"])).code, 0);
    assert.ok(await goneWithin(replacement.pid, 3000));
    started.delete(replacement.pid);

    // gallery serve: in the foreground, its address said once it answers; gallery stop stops it too.
    const servePort = await freePort(port);
    const serving = spawn(process.execPath, [bin, "serve", "--port", String(servePort)], { cwd: root, env: childEnv(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    started.add(serving.pid);
    let said = "";
    serving.stdout.on("data", (chunk) => (said += chunk));
    serving.stderr.on("data", (chunk) => (said += chunk));
    const exited = new Promise((resolve) => serving.once("exit", (code) => resolve(code)));
    for (const until = Date.now() + 60_000; !said.includes("Ctrl+C stops it.") && Date.now() < until;) await sleep(200);
    assert.ok(said.includes(`Gallery serves 我的文档 and the folders in the sidebar at http://127.0.0.1:${servePort}/. Ctrl+C stops it.`), said);
    const twice = await gallery(["serve"]);
    assert.equal(twice.code, 1);
    assert.match(twice.stderr, new RegExp(`^The shared Gallery server runs already: http://127\\.0\\.0\\.1:${servePort}/ \\(pid \\d+\\)\\. gallery stop stops it; one server serves a Gallery data directory\\.`), "one server per data directory");
    const viteServer = (await announced()).pid;
    started.add(viteServer);
    assert.equal((await gallery(["stop"])).code, 0);
    assert.equal(await Promise.race([exited, sleep(10_000).then(() => "still running")]), 0, "serve ends with its server");
    started.delete(serving.pid);
    started.delete(viteServer);
    assert.equal(await exists(appRoot), false, "no <data>/workspace made by any of it (G9)");
  }
} finally {
  for (const pid of started) {
    try {
      process.kill(pid);
    } catch {}
  }
  await sleep(300);
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
}

console.log("Checked the shared server as the commands run it (the app host: gallery new <file.html> starting one announced as a command's, of this Gallery's version, its home the app root never made, its port kept; gallery open using it with its notes, once; a custom page's address; the 批注 an Agent's write took the words of, deleted by the server and said by export and check once; the workbench's stream told of a favorite and a page, a document's stream told none; a stop without the token refused; gallery stop within seconds with an event stream open; simultaneous commands from two folders making one server; an older Gallery's server replaced; gallery serve in the foreground).");
