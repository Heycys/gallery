import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { projectRoot } from "../../../src/shared/paths.mjs";
import { writeOldWorkspace } from "../../fixtures/migration/old-workspace.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// Stage A of the large folders plan (docs/folders.md "Adding a folder" and "What a read did not reach"), in the real browser.
// folderAddQuick: the studio's server started again with a slow disk under folders named zz-slow-* (tests/fixtures/slow-opendir.mjs:
// each opened 3 s late, so a count of a few of them takes well over its second). One press of 添加 adds: Enter before the preview was
// even asked; 添加 while the count runs, its request aborted; a count left alone answered { counted: false } after about a second, the
// card showing no preview and saying nothing. What cannot be added is said from that one press (an old workspace's grey line with
// 复制给 Agent 的话, a file, a folder added before going to its column). At the sidebar's narrowest, a column's notices are one line
// with no path in them however long the paths (win32: folders it may not read), and a folder of a 150-character name that went, too.

const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const user = os.userInfo().username;
const deny = (target) => execFileSync("icacls", [target, "/deny", `${user}:(RD)`], { stdio: "ignore" });
const allow = (target) => execFileSync("icacls", [target, "/remove:d", user], { stdio: "ignore" });
const BOX = '.folder-form-one input[name="path"]';
const registered = async (t) => (JSON.parse(await fs.readFile(path.join(t.root, "data", "folders.json"), "utf8")).folders ?? []);
const idOf = async (t, root) => {
  const found = (await registered(t)).find((entry) => path.resolve(entry.root ?? "").toLowerCase() === path.resolve(root).toLowerCase());
  return found ? `fp-${found.id}` : null;
};
const card = (t) => t.page.evaluate(() => {
  const node = document.querySelector(".folder-form-one");
  return {
    open: Boolean(node),
    preview: Boolean(node?.querySelector(".folder-preview-box")),
    old: node?.querySelector(".folder-old")?.textContent ?? null,
    copy: Boolean(node?.querySelector(".folder-copy-ask")),
    reason: node?.querySelector(".folder-old[data-reason]")?.dataset.reason ?? node?.querySelector(".link-error")?.dataset.reason ?? null,
    error: node?.querySelector(".link-error")?.textContent ?? null,
    add: node?.querySelector(".folder-confirm")?.disabled ?? null,
  };
});

export async function folderAddQuick(t, { openHome, waitFor, workbenchPost, sideColumnMenu }) {
  const seed = { root: path.join(t.root, "add-seed"), id: null };
  const small = path.join(t.root, "add-small");
  const slowOne = path.join(t.root, "add-slow-pressed");
  const slowTwo = path.join(t.root, "add-slow-left");
  const old = path.join(t.root, "add-old");
  const denied = [];
  const previews = [];
  const aborted = [];
  const watch = (request) => { if (request.url().includes("/__gallery/workspace/folder-preview")) previews.push(request); };
  const failed = (request) => { if (request.url().includes("/__gallery/workspace/folder-preview")) aborted.push(request.failure()?.errorText ?? ""); };
  try {
    await write(path.join(seed.root, "seed.md"), "# 种子\n");
    for (const root of [small, slowOne, slowTwo]) {
      await write(path.join(root, "top.md"), "# top\n");
      for (let at = 0; at < 6; at++) await write(path.join(root, root === small ? `part-${at}` : `zz-slow-${at}`, "a.md"), "# a\n");
    }
    await writeOldWorkspace(old);
    // (The page left first: it reloads itself once its server answers again, which would cut a step short.)
    await t.blank();
    await t.restart({ env: { NODE_OPTIONS: `--import=${pathToFileURL(path.join(projectRoot, "tests", "fixtures", "slow-opendir.mjs")).href}`, SLOW_OPENDIR_MARK: "zz-slow", SLOW_OPENDIR_MS: "3000" } });
    await openHome(t);
    t.check((await addByCommand(t, workbenchPost, seed)).status === 200, "a folder to open the card from");
    await t.page.waitForSelector(`.section[data-folder="${seed.id}"] .row.folder-doc[data-path="seed.md"]`, { timeout: 20000 });
    t.page.on("request", watch);
    t.page.on("requestfailed", failed);

    const open = async () => {
      await sideColumnMenu(t, seed.id, "添加文件夹…");
      await t.page.waitForSelector(BOX, { timeout: 5000 });
    };
    const type = async (value) => {
      await t.page.evaluate((selector) => { const input = document.querySelector(selector); input.focus(); input.select(); }, BOX);
      await t.page.keyboard.type(value);
    };
    const closed = (timeout = 10000) => waitFor(t, async () => !(await card(t)).open, timeout);
    const listed = async (root) => {
      const id = await idOf(t, root);
      return Boolean(id) && (await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), `.section[data-folder="${id}"]`), 10000));
    };

    // Enter at once, before the preview was asked: added.
    await open();
    await type(small);
    await t.press("Enter");
    t.check(await closed(), "one Enter before the preview: added, the card closed", JSON.stringify(await card(t)));
    t.check(await listed(small), "registered, its column in the sidebar");

    // 添加 while the count runs: added at once, the count's request aborted.
    await open();
    previews.length = 0;
    await type(slowOne);
    t.check(await waitFor(t, async () => previews.length > 0, 5000), "the preview asked");
    await t.sleep(200);
    const pressed = Date.now();
    await t.page.click(".folder-form-one .folder-confirm");
    t.check(await closed(), "添加 while counting: added", JSON.stringify(await card(t)));
    t.check(Date.now() - pressed < 2500, `at once, not after the count: ${Date.now() - pressed} ms`);
    t.check(await waitFor(t, async () => aborted.some((text) => text.includes("ERR_ABORTED")), 3000), "the preview's request aborted", JSON.stringify(aborted));
    t.check(await listed(slowOne), "registered");

    // A count left alone: a second, then nothing said.
    await open();
    // (The request of the whole path: a busy machine types slowly enough for a part of it to be asked about first.)
    const about = (request) => request.url().includes("/__gallery/workspace/folder-preview") && JSON.parse(request.postData() ?? "{}").path === slowTwo;
    let started = null;
    const sent = t.page.waitForRequest(about, { timeout: 30000 }).then(() => { started = Date.now(); });
    const answer = t.page.waitForResponse((response) => about(response.request()), { timeout: 45000 });
    await type(slowTwo);
    await sent;
    const body = await (await answer).json();
    const took = Date.now() - started;
    t.check(body.ok && body.counted === false && body.documents === undefined, "not counted within a second: { counted: false }", JSON.stringify(body));
    t.check(took < 2900, `answered in ${took} ms (a second of count; the first folder alone opens after 3000)`);
    await t.sleep(300);
    const quiet = await card(t);
    t.check(quiet.open && !quiet.preview && !quiet.error && quiet.add === false, "the card shows no count and says nothing; 添加 is there", JSON.stringify(quiet));
    await t.page.click(".folder-form-one .folder-confirm");
    t.check(await closed() && await listed(slowTwo), "and adds it");

    // What cannot be added, said from the one press.
    await open();
    await type(old);
    await t.press("Enter");
    t.check(await waitFor(t, async () => (await card(t)).reason === "legacy", 10000), "an old workspace: refused from the one press", JSON.stringify(await card(t)));
    const legacy = await card(t);
    t.check(legacy.open && legacy.copy && legacy.old.includes("旧版 Gallery 的文件夹") && !legacy.error && legacy.add === true, "the grey line with 复制给 Agent 的话, not an error", JSON.stringify(legacy));
    await type(path.join(seed.root, "seed.md"));
    await t.press("Enter");
    t.check(await waitFor(t, async () => (await card(t)).reason === "file", 10000) && (await card(t)).error === "这是一个文件，请填它所在的文件夹", "a file: said", JSON.stringify(await card(t)));
    const before = (await registered(t)).length;
    await type(small);
    await t.press("Enter");
    t.check(await closed(), "one added before: the card closes (its column gone to)", JSON.stringify(await card(t)));
    t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".toast")?.textContent?.includes("这个文件夹已经在侧边栏里了") ?? false), 5000) && (await registered(t)).length === before, "said, nothing registered again");
    t.page.off("request", watch);
    t.page.off("requestfailed", failed);

    // The column's notices at the sidebar's narrowest: one line each, no path in it.
    await t.page.evaluate(() => localStorage.setItem("gallery/workbench:sidebar", JSON.stringify({ expanded: true, width: 216, density: "regular" })));
    await t.blank();
    await t.restart();
    const deep = "a_folder_with_a_long_descriptive_name_for_the_second_round_of_the_work";
    const long = { root: path.join(t.root, "add-long"), id: null };
    const wide = { root: path.join(t.root, "很长的文件夹名字".repeat(19).slice(0, 143) + "_2026终版"), id: null };
    await write(path.join(long.root, "a.md"), "# a\n");
    const locked = ["private_material_that_nobody_may_open_in_this_round_1", "private_material_that_nobody_may_open_in_this_round_2"];
    for (const name of locked) await write(path.join(long.root, deep, name, "secret.md"), "# secret\n");
    await write(path.join(long.root, deep, "note.md"), "# note\n");
    await write(path.join(wide.root, "readme.md"), "# readme\n");
    await write(path.join(wide.root, "一个同样很长的子文件夹名字".repeat(5), "a.md"), "# a\n");
    await openHome(t);
    for (const folder of [long, wide]) t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "added");
    const oneLine = (selector) => t.page.evaluate((selector) => [...document.querySelectorAll(selector)].map((node) => ({ text: node.textContent, height: Math.round(node.getBoundingClientRect().height), wide: node.scrollWidth <= node.closest(".section").clientWidth, tip: node.dataset.tip ?? null })), selector);
    const shownTip = () => t.page.evaluate(() => document.querySelector(".tip.show")?.textContent ?? null);
    // The pointer rests on a line: scrolled to first, and its scroll told (hover scrolls by itself, and a scroll told after the
    // pointer came takes back a tip that is on its way).
    const rest = async (selector) => {
      await t.page.evaluate((selector) => new Promise((resolve) => {
        document.querySelector(selector).scrollIntoView({ block: "center" });
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 50)));
      }), selector);
      await t.page.hover(selector);
    };
    if (process.platform === "win32") {
      await t.page.waitForSelector(`.section[data-folder="${long.id}"] .row.folder-dir`, { timeout: 15000 });
      for (const name of locked) { deny(path.join(long.root, deep, name)); denied.push(path.join(long.root, deep, name)); }
      await t.page.evaluate(async (id) => {
        const { token } = await (await fetch("/__gallery/workspace/info")).json();
        await fetch(`/~${id}/__gallery/folder/refresh`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: "{}" });
      }, long.id);
      const gaps = `.section[data-folder="${long.id}"] .folder-gaps`;
      t.check(await waitFor(t, async () => (await oneLine(gaps))[0]?.text === "有 2 个文件夹没有权限读取", 20000), "有 2 个文件夹没有权限读取, no path in the column", JSON.stringify(await oneLine(gaps)));
      const [said] = await oneLine(gaps);
      t.check(said?.height <= 20 && said.wide, "one line", JSON.stringify(said));
      t.check((said?.tip ?? "").split("、").length === 2 && said.tip.includes("…") && !said.tip.includes(deep + "/") && said.tip.length < 110, "the paths in its tip, each cut in its middle", String(said?.tip));
      await rest(gaps);
      t.check(await waitFor(t, async () => (await shownTip()) === said.tip + "Gallery 没有权限读取这些文件夹，里面的文档没有列在这里", 5000), "and shown when the pointer rests on the line", String(await shownTip()));
    }
    // A folder of a 150-character name: its heading and its rows one line; then gone: 找不到这个文件夹 in one line.
    const heights = () => t.page.evaluate((id) => {
      const section = document.querySelector(`.section[data-folder="${id}"]`);
      return { head: Math.round(document.querySelector(`.sec-head[data-column="${id}"]`)?.getBoundingClientRect().height ?? 0), rows: [...section.querySelectorAll(".row")].map((row) => Math.round(row.getBoundingClientRect().height)) };
    }, wide.id);
    await t.page.waitForSelector(`.section[data-folder="${wide.id}"] .row.folder-doc`, { timeout: 15000 });
    const usual = await heights();
    const plain = await t.page.evaluate((id) => Math.round(document.querySelector(`.sec-head[data-column="${id}"]`).getBoundingClientRect().height), long.id);
    t.check(usual.head === plain && usual.rows.every((height) => height === usual.rows[0]), "a long name wraps nowhere", JSON.stringify({ ...usual, plain }));
    await fs.rename(wide.root, `${wide.root.slice(0, -6)}_moved`);
    await openHome(t);
    const gone = `.section[data-folder="${wide.id}"] .folder-note`;
    t.check(await waitFor(t, async () => (await oneLine(gone))[0]?.text === "找不到这个文件夹", 20000), "找不到这个文件夹, no path in the column", JSON.stringify(await oneLine(gone)));
    const [went] = await oneLine(gone);
    t.check(went?.height <= 26 && went.wide && path.resolve(went.tip ?? "") === path.resolve(wide.root), "one line, the path in its tip", JSON.stringify(went));
    await rest(gone);
    t.check(await waitFor(t, async () => (await shownTip()) === went.tip, 5000), "and shown when the pointer rests on the line", String(await shownTip()));
  } finally {
    t.page.off("request", watch);
    t.page.off("requestfailed", failed);
    for (const target of denied) try { allow(target); } catch {}
    await t.page.evaluate(() => localStorage.removeItem("gallery/workbench:sidebar")).catch(() => {});
    await t.restart();
  }
}
