import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { blankWorkbook } from "../../src/server/new-files.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { portIsFree, processRuns } from "../../src/shared/preview-server.mjs";

// gallery new <file.xlsx> (docs/folders.md "Editing a workbook", "A new workbook"), with no server and through a running one: the blank
// workbook byte for byte, its addresses and what an Agent does next; a title said to have no place; an .xlsm, a file there already, a
// folder not there refused with nothing written; in a page's folder as a subpage's file; a file opened by itself in no folder of the
// sidebar; gallery cells writes in it at once and names no copy of how it was (it was blank), gallery read reads it.

const run = promisify(execFile);
const root = await fs.mkdtemp(path.join(os.tmpdir(), "cli-sheet-new-"));
const data = path.join(root, "data");
const folder = path.join(root, "项目");
const loose = path.join(root, "loose");
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const env = {
  GALLERY_DATA_DIR: data, GALLERY_ASSETS_DIR: path.join(root, "assets-home"), GALLERY_DEFAULT_WORKSPACE: path.join(root, "home"), GALLERY_SYSTEM_TRASH: path.join(root, "bin"),
  GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_PACKS: "1", GALLERY_LANGUAGE: "zh",
};
const gallery = async (args, extra = {}) => {
  const all = { ...process.env, ...env, ...extra };
  delete all.GALLERY_WORKSPACE;
  try {
    const { stdout, stderr } = await run(process.execPath, ["--max-old-space-size=2048", bin, ...args], { cwd: folder, env: all, timeout: 240_000 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
};
const isBlank = async (file) => (await fs.readFile(file)).equals(blankWorkbook("zh"));
const started = new Set();

try {
  await fs.mkdir(folder, { recursive: true });
  await fs.mkdir(loose, { recursive: true });
  await fs.writeFile(path.join(folder, "方案.md"), "# 方案\n");
  let result = await gallery(["folder", "add", folder]);
  assert.equal(result.code, 0, result.stderr + result.stdout);

  for (const server of [false, true]) {
    const at = (name) => path.join(folder, server ? `有服务 ${name}` : name);
    const extra = server ? {} : { GALLERY_NO_PREVIEW: "1" };
    if (server) {
      const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4200, 4260]).slice(1).map(Number);
      let port = null;
      for (let candidate = high; candidate >= low && port === null; candidate--) if (await portIsFree(candidate)) port = candidate;
      env.GALLERY_PORT = String(port);
      result = await gallery(["open", path.join(folder, "方案.md")]);
      assert.equal(result.code, 0, result.stdout + result.stderr);
      started.add(JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8")).pid);
    }
    result = await gallery(["new", at("预算 2026.xlsx")], extra);
    assert.equal(result.code, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /新建了 Excel 工作簿：.*预算 2026\.xlsx/);
    assert.ok(await isBlank(at("预算 2026.xlsx")), "the blank one");
    if (server) assert.ok(/下一步：.*gallery cells ".*预算 2026\.xlsx" --set "A1=项目"/.test(result.stdout) && /交给用户（/.test(result.stdout) && !/gallery check|Markdown/.test(result.stdout), result.stdout);
    else assert.match(result.stdout, /提示：没有起 Gallery 的服务/);
    assert.ok(!/标题/.test(result.stdout));
    result = await gallery(["new", at("带标题.xlsx"), "二季度"], extra);
    assert.equal(result.code, 0, result.stderr);
    assert.ok(/提示：工作簿没有标题，「二季度」没有写进去/.test(result.stdout) && (await isBlank(at("带标题.xlsx"))), result.stdout);
    // Written in at once; no copy of how it was named: it was blank.
    result = await gallery(["cells", at("预算 2026.xlsx"), "--set", "A1=项目", "--set", "B1=12.5%"], extra);
    assert.equal(result.code, 0, result.stderr + result.stdout);
    assert.ok(/A1 = /.test(result.stdout) && !/原样留在/.test(result.stdout), result.stdout);
    result = await gallery(["cells", at("预算 2026.xlsx"), "--set", "A2=房租", "--json"], extra);
    assert.ok(result.code === 0 && !("original" in JSON.parse(result.stdout)), result.stdout);
    result = await gallery(["read", at("预算 2026.xlsx")], extra);
    assert.ok(result.code === 0 && /房租/.test(result.stdout) && /Sheet1/.test(result.stdout), result.stdout);
    // Refused, nothing written.
    const names = async () => (await fs.readdir(folder)).sort().join("|");
    const before = [await names(), await fs.readFile(at("预算 2026.xlsx"), "base64")];
    for (const [name, said] of [["预算 2026.xlsx", /已经有了/], ["宏.xlsm", /带宏的 \.xlsm 不能新建.*宏\.xlsx/], ["旧.xls", /^Took "[^"\n]*旧\.xls" for the file, which does not end in \.html, \.md or \.xlsx \(a path with spaces goes in quotes\)\. Name the new document's file: /], [path.join("没有", "a.xlsx"), /没有这个文件夹/], ["CON.xlsx", server ? /保留/ : /./]]) {
      if (name === "CON.xlsx" && !server) continue; // (with no server the system itself says of it)
      result = await gallery(["new", name === "CON.xlsx" ? path.join(folder, name) : name.includes(path.sep) ? path.join(folder, name) : at(name)], extra);
      assert.equal(result.code, 1, `${name}: ${result.stdout}`);
      assert.match(result.stderr, said, name);
    }
    assert.deepEqual([await names(), await fs.readFile(at("预算 2026.xlsx"), "base64")], before);
    // Beside a page, in its subpages' folder: made with it.
    result = await gallery(["new", path.join(folder, "方案", server ? "乙.xlsx" : "甲.xlsx")], extra);
    assert.equal(result.code, 0, result.stderr);
    assert.ok(/「方案\.md」的子页面/.test(result.stdout) && (await isBlank(path.join(folder, "方案", server ? "乙.xlsx" : "甲.xlsx"))), result.stdout);
    // In no folder of the sidebar: that one file.
    const alone = path.join(loose, server ? "单独.xlsx" : "单独的.xlsx");
    result = await gallery(["new", alone], extra);
    assert.equal(result.code, 0, result.stderr);
    assert.ok(/提示：.*不在已经添加的文件夹里/.test(result.stdout) && (await isBlank(alone)), result.stdout);
    if (server) assert.match(result.stdout, /交给用户（/);
  }
  console.log("cli-sheet-new: ok");
} finally {
  for (const pid of started) {
    try {
      process.kill(pid);
    } catch {}
    for (const until = Date.now() + 10_000; processRuns(pid) && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
