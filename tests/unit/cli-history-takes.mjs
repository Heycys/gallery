import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { KINDS, keepVersionIn, listVersionsIn } from "../../src/editor/history.mjs";
import { galleryStarter } from "../../src/server/gallery-starter.mjs";

// 5a-I: the commands of a local folder's Gallery document with no
// server, as an Agent runs them (its own data folder, 我的文档, ~/.gallery and system trash, each in a
// temporary folder, as ./cli-unified.mjs sets them):
//   - gallery set --title and --description are the Agent's: gallery history says 外部 改了标题 and 外部 改了描述或版式 (they said
//     用户, and 外部改了文件 for the description), and the 编辑热力图's record (<data>/activity.json) counts them the Agent's;
//   - an Agent's write of the file while no server runs is a version of its own as gallery history lists the versions, at once
//     (外部 外部改了文件, the one it is now), never only at the next gallery set; it is no edit on the record (written while no
//     server ran: docs/workbench.md), the set after it counted alone;
//   - (the 5a-I review's R7) every kind of version has its words in the workbench's 历史版本 (HistoryDialog.tsx madeOf);
//   - (the 5a-I review's R2 and R8) versions kept of one document at once, as commands with no server keep them (each its own
//     process): each kept with who made it, none's .json swept by another as one whose version is gone, none two given one
//     time (src/editor/history.mjs keepVersionIn under the folder's cross-process lock); gallery set of two documents, then
//     gallery set and gallery history of one, run at once, three times each: every version with who made it, every set on the
//     record of edits (src/workbench/activity.mjs: written under its lock, what each process counted added to what the file
//     holds; whether two processes' writes meet is the machine's timing, which ./folder-activity.mjs's records at once do not
//     leave to it; src/server/folder-runtime.mjs ask: each request counting the text its own last write left, never the file
//     read again after it, so that the list counts nothing of a set's write landing while it runs: 5a-R, 12 of 11 now and
//     then before, which ./folder-activity.mjs 7 lands on purpose).

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const bin = path.join(repo, "src", "cli", "bin.mjs");
const base = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-cli-history-takes-"));
const data = path.join(base, "data");
const temp = path.join(base, "tmp");
const notes = path.join(base, "notes");
await fs.mkdir(temp, { recursive: true });
await fs.mkdir(notes, { recursive: true });
const [low] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4400]).slice(1).map(Number);
const env = {
  ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: path.join(base, "我的文档"), GALLERY_ASSETS_DIR: path.join(base, "assets"), GALLERY_SYSTEM_TRASH: path.join(base, "trash"),
  GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_LANGUAGE: "zh",
  GALLERY_PORT: String(low + 31), TMPDIR: temp, TEMP: temp, TMP: temp,
};
for (const name of ["GALLERY_SANDBOX", "GALLERY_NO_PREVIEW"]) delete env[name];
const gallery = (...args) => spawnSync(process.execPath, [bin, ...args], { cwd: base, env, encoding: "utf8", timeout: 180_000 });
const said = (result) => `exit ${result.status}\n${result.stdout}${result.stderr}`;
// gallery history's lines of versions, newest first: [who, what] (its time and id left out, and what it changed of the one
// before, "：改了 1 块", which tests/unit/history.mjs holds), "（现在的样子）" kept.
const versions = (result) => result.stdout.split(/\r?\n/).filter((line) => /^ {2}[0-9a-f]{8} {2}/.test(line)).map((line) => line.trim().split(/\s{2,}/).slice(2)).map(([who, what]) => [who, what.replace(/：.*?(?=（现在的样子）$|$)/, "")]);
const record = async () => JSON.parse(await fs.readFile(path.join(data, "activity.json"), "utf8").catch(() => "null"));
const agentEdits = (kept) => Object.values(kept?.days ?? {}).flatMap((day) => Object.values(day)).reduce((sum, doc) => sum + (doc.agent?.[0] ?? 0), 0);
const agentWords = (kept) => Object.values(kept?.days ?? {}).flatMap((day) => Object.values(day)).reduce((sum, doc) => sum + (doc.agent?.[1] ?? 0), 0);
const readerEdits = (kept) => Object.values(kept?.days ?? {}).flatMap((day) => Object.values(day)).reduce((sum, doc) => sum + (doc.reader?.[0] ?? 0), 0);

try {
  // Every kind a version is kept as has its words in the workbench's 历史版本 too (the 5a-I review's R7: info, look and tidy
  // said 修改 there).
  const dialog = await fs.readFile(path.join(repo, "src", "workbench", "app", "features", "history", "HistoryDialog.tsx"), "utf8");
  const madeOf = /function madeOf\([\s\S]*?\n}\n/.exec(dialog)?.[0] ?? "";
  const kinds = new Set([...madeOf.matchAll(/case '([\w-]+)'/g)].map(([, kind]) => kind));
  assert.deepEqual(KINDS.filter((kind) => !kinds.has(kind)), [], "HistoryDialog.tsx madeOf says every kind");

  // Versions of one document kept at once.
  const directory = path.join(base, "versions-at-once");
  await Promise.all(Array.from({ length: 8 }, (_, nth) => keepVersionIn(directory, `<p>第 ${nth} 版</p>`, { by: nth % 2 ? "reader" : "agent", kind: "commit" })));
  const atOnce = await listVersionsIn(directory);
  assert.equal(atOnce.length, 8, "each version kept");
  assert.ok(atOnce.every((version) => version.by !== null && version.kind === "commit"), `each with who made it, its .json swept by none: ${JSON.stringify(atOnce.map(({ by, kind }) => [by, kind]))}`);
  assert.equal(new Set(atOnce.map(({ time }) => time)).size, 8, "each its own time");

  const added = gallery("folder", "add", notes);
  assert.equal(added.status, 0, said(added));
  const file = path.join(notes, "计划.html");
  await fs.writeFile(file, (await galleryStarter({ title: "计划", language: "zh" })).replace("</header>", "</header>\n<p>第一段有好几个字。</p>"));

  const titled = gallery("set", file, "--title", "新计划");
  assert.equal(titled.status, 0, said(titled));
  let listed = gallery("history", file);
  assert.equal(listed.status, 0, said(listed));
  assert.deepEqual(versions(listed)[0], ["外部", "改了标题（现在的样子）"], `gallery set --title the Agent's\n${listed.stdout}`);
  assert.equal(agentEdits(await record()), 1, "the set on the record, the Agent's");
  assert.equal(readerEdits(await record()), 0, "none of the reader's");

  // The Agent writes the file itself, no server running: gallery history lists it as a version at once.
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("<p>第一段有好几个字。</p>", `<p>第一段有好几个字。</p>\n<p>${"写".repeat(120)}</p>`));
  listed = gallery("history", file);
  assert.equal(listed.status, 0, said(listed));
  assert.deepEqual(versions(listed).slice(0, 2), [["外部", "外部改了文件（现在的样子）"], ["外部", "改了标题"]], `the Agent's write a version as the list is asked\n${listed.stdout}`);

  const before = await record();
  const described = gallery("set", file, "--description", "一句描述");
  assert.equal(described.status, 0, said(described));
  listed = gallery("history", file);
  assert.deepEqual(versions(listed).slice(0, 3), [["外部", "改了描述或版式（现在的样子）"], ["外部", "外部改了文件"], ["外部", "改了标题"]], listed.stdout);
  const after = await record();
  assert.equal(agentEdits(after), agentEdits(before) + 1, "the set counted");
  assert.ok(Math.abs(agentWords(after) - agentWords(before)) < 10, `the set's words alone, never the 120 written while no server ran (${agentWords(after) - agentWords(before)})`);

  // gallery set of two documents and gallery history at once, no server: each its own process (the sets of one document wait
  // for each other at its file's lock; of two documents they do not, each writing the record of edits as it closes).
  const other = path.join(notes, "日志.html");
  await fs.writeFile(other, (await galleryStarter({ title: "日志", language: "zh" })).replace("</header>", "</header>\n<p>日志的字。</p>"));
  const run = (...args) => new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, ...args], { cwd: base, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { out += chunk; });
    child.on("close", (status) => resolve({ status, out }));
  });
  const edits = agentEdits(await record());
  for (const round of [1, 2, 3]) {
    const results = await Promise.all([run("set", file, "--title", `计划${round}`), run("set", other, "--title", `日志${round}`)]);
    for (const result of results) assert.equal(result.status, 0, result.out);
  }
  for (const round of [1, 2, 3]) {
    const results = await Promise.all([run("set", file, "--description", `描述${round}`), run("history", file)]);
    for (const result of results) assert.equal(result.status, 0, result.out);
  }
  const listing = gallery("history", file, "--json");
  assert.equal(listing.status, 0, said(listing));
  const kept = JSON.parse(listing.stdout).versions;
  assert.ok(kept.slice(0, -1).every((version) => version.by !== null && version.kind !== null), `every version with who made it: ${JSON.stringify(kept.map(({ by, kind }) => [by, kind]))}`);
  assert.equal(agentEdits(await record()), edits + 9, "every set on the record");
} finally {
  const stopped = gallery("stop");
  void stopped;
  await fs.rm(base, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
}
console.log("Checked a local folder's Gallery document's commands with no server: gallery set's writes the Agent's (gallery history's 外部 改了标题, 改了描述或版式; the record of edits), an Agent's write while none runs a version of its own as soon as the list is asked, the set after it counted alone; versions kept at once each with who made it, and sets and lists at once each set's version and edit kept.");
