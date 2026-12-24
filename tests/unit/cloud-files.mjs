import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { projectRoot } from "../../src/shared/paths.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// A file only in the cloud (OneDrive, iCloud, Dropbox: a placeholder, its size there and none of it on the disk) is never read by
// anything that runs unasked: reading it downloads it (docs/folders.md "Search"). A server and the commands started with
// tests/fixtures/cloud-only.cjs, which shows them every file named "cloud…" so and notes each read of one: a folder of them previewed,
// added, listed, searched, its names looked for, files in it renamed, copied and come, read again, its links and its "@" asked, a page
// of it opened beside them, and gallery folder list, folder add and list of it: not one read. They are found by their names, the search
// saying how many it passed over; one whose words were read while it was here is still found by them once it is only in the cloud, a
// title its page block names changed or not.

const here = fileURLToPath(import.meta.url);
const SPY = path.join(projectRoot, "tests", "fixtures", "cloud-only.cjs");
const PORT = Number((process.env.GALLERY_TEST_PORTS ?? "4180-4180").split("-")[0]); // (another where it is taken: production.mjs looks on)
const LONG = "草莓在很远的地方。".repeat(200);
const page = (title, text, id = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d") => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="gallery:format" content="1"><meta name="gallery:id" content="${id}"><title>${title}</title></head><body><main class="doc-page"><header class="doc-header"><h1 class="doc-title">${title}</h1></header><p>${text}</p></main></body></html>`;
const chip = (href) => `<a class="doc-link-mention" href="${href}"><span class="doc-link-mention-icon"></span>文件里的词</a>`; // a page block: read by the title of the document it names
const project = process.env.CLOUD_PROJECT;
const at = (...parts) => path.join(project, ...parts);

// ---------- in a server's process ----------
if (process.argv[2]) {
  const { startProductionServer } = await import("../../src/server/production.mjs");
  const server = await startProductionServer({ port: PORT, host: "127.0.0.1" });
  const origin = `http://127.0.0.1:${server.port}`;
  const token = readFileSync(path.join(process.env.GALLERY_DATA_DIR, "token"), "utf8").trim();
  const headers = { "Content-Type": "application/json", Origin: origin, "X-Gallery-Token": token };
  const get = async (route) => {
    const response = await fetch(origin + route);
    assert.equal(response.status, 200, route);
    return /json/.test(response.headers.get("content-type")) ? response.json() : response.text();
  };
  const post = async (route, body) => {
    const response = await fetch(origin + route, { method: "POST", headers, body: JSON.stringify(body) });
    assert.equal(response.status, 200, `${route}: ${await response.clone().text()}`);
    return response.json();
  };
  const until = async (what, test, ms = 15_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
      const value = await test();
      if (value) return value;
    }
    throw new Error(`${what}: never`);
  };
  const read = () => (existsSync(process.env.CLOUD_ONLY_LOG) ? readFileSync(process.env.CLOUD_ONLY_LOG, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter(({ at: from }) => from) : []);
  const none = (step) => assert.deepEqual(read(), [], `${step}: no file only in the cloud read`);
  const search = (words) => until(`the search of ${words}`, async () => {
    const answer = await get(`/__gallery/workspace/search?q=${encodeURIComponent(words)}`);
    return answer.pending || answer.scanning ? null : answer;
  });
  const found = (answer) => answer.results.map(({ doc }) => doc.path).sort();
  const tree = async (id, dir = "") => (await get(`/~${id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).documents;
  if (process.argv[2] === "gone") {
    // Taken off the sidebar a while ago: what the search kept of it goes as Gallery starts.
    const kept = path.join(process.env.GALLERY_DATA_DIR, "cache", "search");
    await until("the search's words of a folder removed gone", async () => !(await fs.readdir(kept)).some((name) => name.startsWith(process.env.CLOUD_GONE)));
    await server.close();
    process.exit(0);
  }
  const preview = await post("/__gallery/workspace/folder-preview", { path: project });
  assert.equal(preview.ok, true);
  none("the card of what a folder holds");
  const { id } = await post("/__gallery/workspace/folder-add", { path: project, after: "docs" });
  const listed = async (name, dir) => until(`${name} listed`, async () => (await tree(id, dir)).find((doc) => doc.path === name));

  if (process.argv[2] === "away") {
    await listed("cloud.md");
    await tree(id, "sub");
    none("added and listed");
    const answer = await search("草莓");
    assert.deepEqual(found(answer), ["here.html", "here.md"], "those on this computer found by their words");
    assert.equal(answer.cloud, 10, "how many were passed over, said");
    assert.deepEqual(found(await search("cloud-in")), ["sub/cloud-in.md"], "found by its name");
    none("searched");
    const names = await get(`/__gallery/workspace/names?q=cloud&all=${id}&previews=1`);
    assert.ok(names.results.some(({ name }) => name === "cloud.png"), "its names, a picture's too");
    none("its names looked for");
    // A document of this computer opened, its Native ID known: once it is gone, the files come are what may be it.
    const gallery = await listed("here.html");
    await get(`/~${id}/generated/${gallery.id}.html`);
    await get(`/~${id}/generated/${(await listed("here.md")).id}.html`);
    await get(`/~${id}/__gallery/folder/backlinks?doc=${gallery.id}`);
    await get(`/~${id}/__gallery/folder/mentions?from=${gallery.id}`);
    none("pages beside them opened, their links and \"@\"");
    await fs.rename(at("cloud.md"), at("cloud-moved.md"));
    await fs.rename(at("sub", "cloud-in.md"), at("cloud-up.md"));
    await fs.copyFile(at("cloud.txt"), at("cloud-copied.txt"));
    await fs.rm(at("cloud.txt"));
    await fs.rm(at("here.html"));
    await fs.writeFile(at("cloud-there.html"), page("这里", LONG));
    for (const name of ["cloud-moved.md", "cloud-up.md", "cloud-copied.txt", "cloud-there.html"]) await listed(name);
    none("renamed, moved, copied, come");
    await post(`/~${id}/__gallery/folder/refresh`, {});
    await until("read again", async () => !(await get(`/~${id}/__gallery/folder/tree?dir=`)).refreshing);
    assert.equal((await search("草莓")).cloud, 11);
    none("read again whole");
  } else if (process.argv[2] === "here") {
    // On this computer: read as any file.
    assert.deepEqual(found(await search("草莓")), ["cloud-page.html", "cloud.csv", "cloud.json", "cloud.md", "here.md"]);
    const gallery = await listed("cloud-page.html");
    await get(`/~${id}/generated/${gallery.id}.html`);
    await until("a Gallery document by its opening", async () => (await listed("cloud-page.html")).format === "gallery-html");
  } else {
    // Then only in the cloud (the system took them off the disk, their size and time the same): nothing read, their words still found.
    const row = await listed("cloud-page.html");
    assert.equal(row.format, "gallery-html");
    const answer = await search("草莓");
    assert.deepEqual([found(answer), answer.cloud], [["cloud-page.html", "cloud.csv", "cloud.json", "cloud.md", "here.md"], undefined], "found by the words read while they were here");
    await get(`/~${id}/__gallery/folder/mentions?from=${row.id}`);
    none("taken off this computer after they were read");
    // The document its page block names gets another title: the page block is read again no more than the page can be.
    await fs.writeFile(at("here-named.html"), page("改过的题目", "这里", "3a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"));
    await until("the new title found", async () => found(await search("改过的题目")).includes("here-named.html"));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.ok(found(await search("草莓")).includes("cloud-page.html"), "its words as they were read");
    none("a title its page block names changed");
  }
  await server.close();
  process.exit(0);
}

// ---------- the test ----------
const temporary = removedAtExit(await fs.mkdtemp(path.join(process.env.GALLERY_DATA_DIR, "..", "gallery-cloud-files-")));
const write = async (root, files) => {
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
};
const run = (name, args) => new Promise((resolve, reject) => {
  const root = path.join(temporary, name);
  const env = {
    ...process.env, CLOUD_PROJECT: path.join(root, "project"), CLOUD_ONLY_LOG: path.join(root, "read.log"), GALLERY_DATA_DIR: path.join(root, "data"), GALLERY_ASSETS_DIR: path.join(root, "assets"),
    GALLERY_DEFAULT_WORKSPACE: path.join(root, "docs"), GALLERY_CACHE_DIR: path.join(root, "cache"), CLAUDE_CONFIG_DIR: path.join(root, "claude"), CODEX_HOME: path.join(root, "codex"), GALLERY_NO_UPDATE_CHECK: "1",
  };
  const child = spawn(process.execPath, ["--require", SPY, ...args], { env, cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (bytes) => {
    said += bytes;
  });
  child.once("exit", (code) => (code === 0 ? resolve(said) : reject(new Error(`${args.join(" ")}: exit ${code}\n${said}`))));
});
const reads = (name) => (existsSync(path.join(temporary, name, "read.log")) ? readFileSync(path.join(temporary, name, "read.log"), "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter(({ at: from }) => from) : []);

{
  await write(path.join(temporary, "away", "project"), {
    "cloud.md": `# 远处\n\n${LONG}`, "cloud.txt": LONG, "cloud.log": LONG, "cloud.json": JSON.stringify({ a: LONG }), "cloud.yaml": `a: ${LONG}\n`, "cloud.tex": LONG, "cloud.csv": `a,b\n${LONG},1\n`, "cloud.jsonl": `${JSON.stringify({ a: LONG })}\n`,
    "cloud.html": page("远处", LONG, "1a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"), "cloud.ts": LONG, "cloud.png": LONG, "cloud.pdf": LONG, "cloud.xlsx": LONG, "sub/cloud-in.md": LONG,
    "here.md": "# 这里\n\n草莓在这里 [远处](cloud.md)\n", "here.html": page("这里", `${chip("cloud.html")}${LONG}`),
  });
  await run("away", [here, "away"]);
  // The commands with no server: they read the folder themselves (scannedDocs), a document gone and files come beside it again.
  const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
  const root = path.join(temporary, "away", "project");
  await fs.copyFile(path.join(root, "cloud.log"), path.join(root, "cloud-copied.log"));
  await fs.rm(path.join(root, "cloud.log"));
  await run("away", [bin, "folder", "list"]);
  assert.match(await run("away", [bin, "list", root]), /cloud-copied\.log/);
  await run("away", [bin, "folder", "add", root]);
  assert.deepEqual(reads("away"), [], "the commands: no file only in the cloud read");
}
{
  await write(path.join(temporary, "freed", "project"), { "cloud.md": `# 远处\n\n${LONG}`, "cloud.json": JSON.stringify({ a: LONG }), "cloud.csv": `a,b\n${LONG},1\n`, "cloud-page.html": page("很远的一页", `${chip("here-named.html")}${LONG}`), "here-named.html": page("题目", "这里", "3a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d"), "here.md": "草莓\n" });
  const mark = path.join(temporary, "freed", "read.log.here");
  await fs.writeFile(mark, "");
  await run("freed", [here, "here"]);
  await fs.rm(mark);
  await run("freed", [here, "freed"]);
  // Taken off the sidebar: its words kept while that may be undone, then let go of.
  const data = path.join(temporary, "freed", "data");
  await run("freed", [path.join(projectRoot, "src", "cli", "bin.mjs"), "folder", "remove", path.join(temporary, "freed", "project")]);
  const registry = JSON.parse(await fs.readFile(path.join(data, "folders.json"), "utf8"));
  const [gone] = registry.forgotten;
  assert.ok((await fs.readdir(path.join(data, "cache", "search"))).includes(`${gone.id}.db`), "kept as it is removed");
  gone.forgotten = new Date(Date.now() - 3_600_000).toISOString();
  await fs.writeFile(path.join(data, "folders.json"), JSON.stringify(registry));
  process.env.CLOUD_GONE = gone.id;
  await run("freed", [here, "gone"]);
}

console.log("Checked files only in the cloud: a folder of them previewed, added, listed, searched, renamed in, read again, and the commands on it: none read, found by their names and said how many; read while they were here, still found by their words; a folder removed lets go of what the search kept of it.");
