import { openSettingsSection } from "../settings-window.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { studioEnv } from "../harness.mjs";
import { asideStudio } from "./fresh-start.mjs";
import { moreState, toastGone, toastsSeen, watchToasts } from "./doc-notices.mjs";
import { planMigration } from "../../../src/migrations/plan.mjs";
import { claimRun, migrationsFolder, writeMigration } from "../../../src/migrations/store.mjs";
import { addFolder } from "../../../src/shared/folders.mjs";
import { oldWorkspaceId, registerOldWorkspaces, writeOldDocuments, writeOldWorkspace } from "../../fixtures/migration/old-workspace.mjs";

// Stage 4a-2 of the unified folders (docs/folders.md "The migration card", docs/workbench.md "The
// migration card"): the workbench's migration card, the studio's server started again with a default folder of the scenario's, the
// old content the scenario's, written as the old runtime left it (tests/fixtures/migration/old-workspace.mjs: an old workspace's
// files, its registration in the data folder's workspaces.json). The card reads the state files gallery migrate writes
// (<studio>/data/migrations), never writes them, runs nothing. The sidebar lists no old workspace's documents: each old workspace a
// section of its own (an old 我的文档 the first), holding the small card or, after 稍后 or with a migration, one line; an old
// document opened by its address (openOld).
// migrationCardStates: an old workspace registered beside the default folder: its section a small card (旧版工作区 · N 篇,
//   开始迁移, 稍后, 复制给 Agent 的话); 稍后 kept across a reload (one line, 旧版 at its head), 旧版 bringing the card back; then each state from a
//   state file written as the engine writes it: the plan pops up (its tabs, its rows, its sentence), put away not again; running
//   (the steps, 关掉窗口不影响迁移, collapsed to the chip, 迁移中 at the column's head: the run claimed as gallery migrate --run
//   claims it before it writes its owner, its run.lock touched as it holds it, which the server's card goes by: store.mjs runHeld,
//   another process's record with no claim a run that ended, 迁移中断了); paused and failed (said by the reason's code,
//   never the command's words); done (the result, 迁移报告 as one line of counts with the sentence handing gallery migrate --status to
//   the Agent, the backup by its name with 显示 and its --clear sentence; no path, no command in the card; the command's report).
// migrationCardRun: a real gallery migrate (the plan, then --run) of an old workspace registered beside the default folder: the
//   card pops up with the plan, follows the run to done (its 迁移报告 line; gallery migrate --status and --json); the column then a
//   local folder's, the old workspace's note gone.
// migrationCardStart: 开始迁移 on the small card: run at once, followed to done; the old workspace's documents never opened (5a-A,
//   5a-B), its old address the page that says so before, while and after it runs; the new file opened from its column, whole.
// migrationCardUnsaved: no page of an old workspace is served, so the protection of 4a-2's review (M1) is that of a page opened
//   before the upgrade: what it sends to its old address after is refused (410 old), never in the file nor the new one; the old
//   address the page that says so while the migration runs and after; the new file whole, opened in the workbench.
// migrationCardFolder: the default folder holding old documents (no workspace): 我的文档 a section of its own, first, with the small
//   card, and the same card at the top of the home page; 稍后 leaving one line (it brings the card back; 设置 › 功能 has no 迁移旧版内容…
//   since 0.5.0, the card and its line are the way in); a plan for it: the line opens the card; a local folder's old document: the read-only banner with 复制给 Agent 的话; the
//   default folder an old workspace: 我的文档 the same section, none of its documents listed; migrated with nothing to say, 没有要留意的.
// GALLERY_4A2_SHOTS=<folder> takes the pictures of the change (light, and a few dark).

const SHOTS = process.env.GALLERY_4A2_SHOTS ?? "";
async function shot(t, name, { dark = false } = {}) {
  if (!SHOTS) return;
  // The card faded in, a toast of before gone (the design draws neither).
  await t.page.waitForFunction(() => !document.querySelector(".toast.show"), { timeout: 6000 }).catch(() => {});
  await t.sleep(450);
  if (dark) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await t.sleep(400);
  }
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  if (dark) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await t.sleep(200);
  }
}
const exists = (file) => fs.stat(file).then(() => true, () => false);
const CARD = ".mig-card";

// The studio's server again, `mine` its default folder, `register` the old workspaces registered beside it (the data folder's
// workspaces.json, as the old runtime left it) until the end. Resolves to what puts it back.
// `fresh`: the studio's own registration put aside while the server is stopped (./fresh-start.mjs asideStudio), so that it starts
// with no folder registered (`mine` 我的文档 made as at a first start); put back at the end.
// `then`: what is done to the data folder while the server is stopped, after that (a folder registered: migrationCardFolder).
async function startUnified(t, mine, { env = {}, register = [], fresh = false, then = null } = {}) {
  const registry = path.join(t.root, "data", "workspaces.json");
  const before = await fs.readFile(registry, "utf8").catch(() => null);
  if (register.length) await registerOldWorkspaces(path.join(t.root, "data"), register);
  await t.page.goto("about:blank").catch(() => {});
  await t.page.setViewport({ width: 1360, height: 900 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  const studio = fresh ? asideStudio(t) : null;
  const between = studio || then ? async () => { await studio?.aside(); await then?.(); } : null;
  await t.restart({ env: { GALLERY_DEFAULT_WORKSPACE: mine, ...env }, between });
  return async () => {
    await t.page.goto("about:blank").catch(() => {});
    if (before !== null) await fs.writeFile(registry, before);
    else await fs.rm(registry, { force: true });
    for (const name of ["data/workspace", "data/settings.json", "data/made.json", "data/workbench.json", "data/workbench.lock", "data/hints.json", "data/blocks.json", "data/pages", "data/trash", "data/migrations", "data/backups", "data/collections.json", "assets"]) {
      await fs.rm(path.join(t.root, name), { recursive: true, force: true, maxRetries: 5 });
    }
    await t.restart({ between: studio?.back });
  };
}
async function openUnified(t) {
  await t.page.goto(t.home(), { waitUntil: "load" });
  await t.page.waitForSelector(".section[data-column], .sb-no-folders", { timeout: 20000 });
  await t.sleep(400);
}
// The page's clipboard: what 复制给 Agent 的话 copies, kept in window.__copied.
const stubClipboard = (t) => t.page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (text) => { window.__copied = text; }; });
const copied = async (t, waitFor) => {
  await waitFor(t, () => t.page.evaluate(() => window.__copied !== null), 3000);
  return t.page.evaluate(() => { const text = window.__copied ?? ""; window.__copied = null; return text; });
};
// The card as the page shows it: its status, title, its whole text, the sentence it copies.
const cardOf = (t) => t.page.evaluate((selector) => {
  const card = document.querySelector(selector);
  if (!card) return null;
  return { status: card.dataset.status, id: card.dataset.migration, title: card.querySelector(".mig-title")?.textContent ?? "", text: card.textContent ?? "", sentence: card.querySelector(".mig-copy")?.dataset.sentence ?? null };
}, CARD);
const cardFile = async (t) => JSON.parse((await fs.readFile(path.join(t.root, "data", "migrations", "card.json"), "utf8").catch(() => "null")) ?? "null");
const envOf = (t, mine) => ({ ...process.env, GALLERY_DATA_DIR: path.join(t.root, "data"), GALLERY_ASSETS_DIR: path.join(t.root, "assets"), GALLERY_DEFAULT_WORKSPACE: mine });
// A plan written as gallery migrate writes it (the engine's own: src/migrations/plan.mjs), `change` made of it after.
async function writePlan(t, mine, paths, change = null) {
  const record = await planMigration({ paths, data: path.join(t.root, "data"), assets: path.join(t.root, "assets"), env: envOf(t, mine) });
  return writeMigration(path.join(t.root, "data"), change ? change(record) : record);
}
const now = () => new Date().toISOString();
// An old workspace's document opened by its address (#~<its ws- id>/<slug>, as a bookmark or a page of before does): since 5a-B
// the sidebar lists none of its documents.
async function openOld(t, root, slug) {
  const ws = await t.page.evaluate(async (root) => {
    const facts = await (await fetch("/__gallery/workspace/migration")).json();
    return facts.found?.workspaces?.find((each) => each.root.toLowerCase() === root.toLowerCase())?.ws ?? null;
  }, root);
  t.check(Boolean(ws), "the old workspace found by the migration card's survey", root);
  await t.page.evaluate((hash) => { location.hash = hash; }, `#~${ws}/${slug}`);
}
const BIN = fileURLToPath(new URL("../../../src/cli/bin.mjs", import.meta.url));
// A gallery command run as the harness runs one (its environment), but in the background and at most `timeout` ms (killed then):
// resolves to { code, out, timedOut }, the page going on meanwhile.
function galleryLater(t, env, args, timeout) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      cwd: path.dirname(path.dirname(path.dirname(BIN))),
      env: { ...process.env, GALLERY_NO_PREVIEW: "1", GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_PACKS: "1", ...studioEnv(t.root), ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { out += chunk; });
    const timer = setTimeout(() => { child.kill(); resolve({ code: null, out, timedOut: true }); }, timeout);
    child.on("exit", (code) => { clearTimeout(timer); resolve({ code, out, timedOut: false }); });
  });
}

export async function migrationCardStates(t, { waitFor }) {
  const zone = path.join(t.root, "zone-4a2");
  const mine = path.join(zone, "我的文档");
  const old = path.join(zone, "报告");
  await writeOldWorkspace(old, { more: true });
  const end = await startUnified(t, mine, { register: [old] });
  try {
    await openUnified(t);
    // ---------- discovered: the column a small card ----------
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".mig-note[data-root]"))), 10000), "the old workspace found: its column a small card");
    const note = await t.page.evaluate(() => {
      const node = document.querySelector(".mig-note[data-root]");
      const section = node?.closest(".section");
      return { text: node?.textContent ?? "", root: node?.dataset.root ?? "", status: section?.dataset.migStatus ?? null, tag: section?.querySelector(".mig-old-tag")?.textContent ?? null, rows: section?.querySelectorAll(".row").length ?? -1 };
    });
    t.check(note.text.includes("旧版工作区 · 7 篇") && note.text.includes("迁移后才能编辑，迁移前先备份。"), "旧版工作区 · 7 篇, 迁移后才能编辑", note.text);
    const noteButtons = await t.page.evaluate(() => [...document.querySelectorAll(".mig-note[data-root] button")].map((button) => ({ text: button.textContent.trim(), primary: button.classList.contains("primary"), start: button.classList.contains("mig-start"), copy: button.classList.contains("mig-copy") })));
    t.check(noteButtons.length === 3 && noteButtons[0].start && noteButtons[0].primary && noteButtons[0].text === "开始迁移" && noteButtons[1].text === "稍后" && !noteButtons[1].primary && noteButtons[2].copy && !noteButtons[2].primary, "开始迁移 (the light blue one), 稍后, and the copy icon", JSON.stringify(noteButtons));
    t.check(note.status === "note" && note.tag === "旧版" && note.rows === 0, "旧版 at the column's head, no rows in place of the card", JSON.stringify(note));
    await t.page.mouse.move(700, 600);
    await t.page.hover(".mig-note .mig-copy");
    t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".tip")].some((tip) => tip.textContent.includes("复制给 Agent 的话") && tip.textContent.includes("用 gallery migrate"))), 4000), "its tip shows the sentence it copies");
    await t.page.mouse.move(700, 600);
    await shot(t, "discover-light");
    await stubClipboard(t);
    await t.page.click(".mig-note .mig-copy");
    const said = await copied(t, waitFor);
    t.check(said.startsWith("用 gallery migrate 把旧版工作区「报告」") && said.includes(old) && said.includes("先给我看计划"), "复制给 Agent 的话: the workspace, its path, the plan first", said);
    t.check(await waitFor(t, () => t.page.evaluate(() => document.body.textContent.includes("已复制，交给 Agent 就行")), 3000), "said copied");
    // ---------- 稍后: kept, the documents dimmed, 旧版 brings the card back ----------
    await t.page.mouse.move(700, 600);
    await t.page.click(".mig-note .mig-later");
    t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".mig-note") && document.querySelector(".section.mig-old .mig-line")?.dataset.migStatus === "later"), 5000), "稍后: the card gone, one line in its place");
    t.check(await waitFor(t, async () => ((await cardFile(t))?.later?.roots ?? []).some((root) => root.toLowerCase() === old.toLowerCase()), 15000), "稍后 kept in the data folder", JSON.stringify(await cardFile(t)));
    await openUnified(t);
    const later = await t.page.evaluate(() => ({ note: Boolean(document.querySelector(".mig-note")), rows: document.querySelectorAll(".section.mig-old .row").length, line: document.querySelector(".section.mig-old .mig-line")?.textContent ?? "", status: document.querySelector(".section.mig-old")?.dataset.migStatus }));
    t.check(!later.note && later.rows === 0 && later.line === "7 篇旧版文档，迁移后才能打开" && later.status === "old", "after a reload: no card again, one line, none of its documents listed", JSON.stringify(later));
    await shot(t, "later-light");
    await t.page.click(".section.mig-old .mig-old-tag");
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".mig-note[data-root]"))), 5000), "旧版 clicked: the small card again");
    t.check(await waitFor(t, async () => (await cardFile(t))?.later === null, 5000), "and kept so");

    // ---------- the plan: popped up by itself ----------
    const plan = await writePlan(t, mine, [old]);
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "planned", 10000), "Agent's plan written: the card pops up with it");
    let card = await cardOf(t);
    t.check(card.id === plan.id && card.title.includes("迁移计划") && card.title.includes("报告"), "the plan's card: its migration, its title", JSON.stringify({ id: card.id, title: card.title }));
    t.check(card.sentence?.includes(`gallery migrate --run ${plan.id}`) && card.text.includes("7"), "复制给 Agent 的话: run this plan; 7 documents", card.sentence ?? "");
    const foot = await t.page.evaluate(() => [...document.querySelectorAll(".mig-card .mig-foot button")].map((button) => ({ text: button.textContent.trim(), primary: button.classList.contains("primary") })));
    t.check(JSON.stringify(foot) === JSON.stringify([{ text: "收起", primary: false }, { text: "复制给 Agent 的话", primary: false }, { text: "开始迁移", primary: true }]), "收起, 复制给 Agent 的话 (no ground), 开始迁移 (the light blue one)", JSON.stringify(foot));
    await t.page.mouse.move(4, 896);
    const opened = await t.page.evaluate(() => ({ focus: document.activeElement?.className ?? "", grounds: [...document.querySelectorAll(".mig-card .mig-foot button:not(.primary)")].map((button) => getComputedStyle(button).backgroundColor) }));
    t.check(opened.focus.includes("mig-card") && opened.grounds.every((ground) => ground === "rgba(0, 0, 0, 0)"), "opened: the card itself focused, the plain buttons with no ground", JSON.stringify(opened));
    const rows = await t.page.evaluate(() => [...document.querySelectorAll(".mig-card .mig-kv")].map((row) => ({ label: row.querySelector(".mig-k")?.textContent ?? "", small: row.querySelector("small")?.textContent ?? "" })));
    // 不带过来: the old workspace is not the default one, so its block pack (components/mine) stays in the backup (folders.md "The
    // settings a workspace gives"; its preferences.md, with no 写作偏好 page naming it, is a file of its own, never read as one), one
    // line saying what kind and how many, why in its tip; its gallery.json's settings are left too but go with nothing the user
    // made, so the card does not name them (the user's of 2026-12-10: gallery migrate --status does)
    const nesting = await t.page.evaluate(() => document.querySelectorAll(".mig-card .mig-kv")[2]?.textContent ?? "");
    t.check(rows.map((row) => row.label).join() === "新文件,备份,页面层级,不带过来" && nesting.includes("有嵌套，子页面放进和父页面同名的文件夹") && rows[2].small === "1 篇子页面 · 迁完后是侧栏里的一栏文件夹", "新文件, 备份, then 页面层级 (the nesting kept as subpages, the folder a column), then 不带过来", JSON.stringify({ rows, nesting }));
    const notTaken = await t.page.evaluate(() => { const row = document.querySelector('.mig-card .mig-kv[data-row="not-taken"]'); return { text: row?.textContent ?? "", tip: row?.querySelector("[data-tip]")?.dataset.tip ?? "", small: Boolean(row?.querySelector("small")) }; });
    t.check(notTaken.text === "不带过来自定义块，留在备份里" && notTaken.tip.includes("不是默认工作区") && !notTaken.small, "不带过来: one line, its kind, why in its tip; no settings, no path", JSON.stringify(notTaken));
    t.check(card.text.includes("用 gallery migrate 生成"), "an Agent's plan says so", card.text);
    const tabs = async () => t.page.evaluate(() => [...document.querySelectorAll(".mig-row[data-state]")].map((row) => row.dataset.state));
    const all = await tabs();
    t.check(all.length === 7 && all.slice(0, 4).every((state) => state === "warn") && all.slice(4).every((state) => state === "ok"), "every document listed, those that need a word first", JSON.stringify(all));
    await t.page.click('.mig-tab[data-tab="warn"]');
    t.check(await waitFor(t, async () => (await tabs()).join() === "warn,warn,warn,warn", 3000), "要留意: those alone", JSON.stringify(await tabs()));
    await t.page.click('.mig-tab[data-tab="all"]');
    const rowText = await t.page.evaluate(() => [...document.querySelectorAll(".mig-row[data-state]")].map((row) => row.textContent).join("|"));
    t.check(rowText.includes("客户 A 访谈.html") && rowText.includes("roadmap 2.html"), "the new names", rowText);
    t.check(rowText.includes("季度经营报告/三季度数据附录.html"), "a subpage's new file with the folder it goes into", rowText);
    await shot(t, "plan-light");
    await shot(t, "plan-dark", { dark: true });
    await t.page.click(`${CARD} .mig-close`);
    t.check(await waitFor(t, async () => (await cardOf(t)) === null, 3000), "收起: put away");
    t.check(await waitFor(t, async () => (await cardFile(t))?.seen?.[plan.id] === "planned", 5000), "put away at that status, kept");
    await openUnified(t);
    await t.sleep(1200);
    t.check((await cardOf(t)) === null, "a reload: the plan put away does not pop up again");
    const head = await t.page.evaluate(() => ({ tag: document.querySelector(".section.mig-old .mig-old-tag")?.dataset.migStatus, note: Boolean(document.querySelector(".mig-note")) }));
    t.check(head.tag === "planned" && !head.note, "the column's head says a plan is there; no small card", JSON.stringify(head));
    t.check(await t.page.evaluate(() => document.querySelector(".section.mig-old .mig-line")?.dataset.migStatus === "planned"), "its line says so too");
    await t.page.click(".section.mig-old .mig-old-tag");
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "planned", 3000), "its tag opens the card");
    await t.page.keyboard.press("Escape");
    t.check(await waitFor(t, async () => (await cardOf(t)) === null, 3000), "Esc puts it away");

    // ---------- running: the steps, collapsed to the chip ----------
    const record = JSON.parse(await fs.readFile(path.join(migrationsFolder(path.join(t.root, "data")), `${plan.id}.json`), "utf8"));
    const write = (change) => writeMigration(path.join(t.root, "data"), { ...record, updated: now(), ...change });
    // As gallery migrate --run (another process than the server: this one) does: its claim first, beating while it runs.
    const release = await claimRun(path.join(t.root, "data"), plan.id, "scenario-run");
    await write({ status: "running", step: "stage", owner: { via: "command", pid: process.pid, started: now() }, progress: { step: "stage", done: 3, count: 7, doc: "周会纪要" } });
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "running", 10000), "running: the card pops up");
    const steps = await t.page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".mig-step")].map((step) => [step.dataset.step, step.dataset.state])));
    t.check(JSON.stringify(steps) === JSON.stringify({ found: "done", plan: "done", backup: "done", stage: "cur", verify: "todo", commit: "todo", keep: "todo" }), "the steps: done to the backup, generating now", JSON.stringify(steps));
    card = await cardOf(t);
    t.check(card.text.includes("关掉窗口不影响迁移。「报告」迁完前打不开，别的文档照常编辑。") && card.text.includes("3 / 7") && card.sentence === null, "关掉窗口不影响迁移 in one line, 3 / 7, nothing to copy", card.text);
    t.check(card.text.includes("gallery migrate 正在执行"), "run by gallery migrate: said so", card.text);
    await t.page.mouse.move(4, 896);
    const collapse = await t.page.evaluate(() => ({ focus: document.activeElement?.className ?? "", ground: getComputedStyle(document.querySelector(".mig-card .mig-collapse")).backgroundColor }));
    t.check(collapse.focus.includes("mig-card") && collapse.ground === "rgba(0, 0, 0, 0)", "收起 with no ground when the card opens (the card focused, not it)", JSON.stringify(collapse));
    await write({ status: "running", step: "stage", owner: { via: "command", pid: process.pid, started: now() }, progress: { step: "stage", done: 5, count: 7, doc: "三季度数据附录" } });
    t.check(await waitFor(t, async () => (await cardOf(t))?.text.includes("5 / 7"), 10000), "the progress followed as the engine writes it");
    await shot(t, "progress-light");
    await shot(t, "progress-dark", { dark: true });
    await t.page.click(`${CARD} .mig-close`);
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".mig-chip[data-migration]"))), 3000), "收起: the chip at the corner");
    const lock = await t.page.evaluate(() => ({ status: document.querySelector(".section.mig-old")?.dataset.migStatus, tag: document.querySelector(".section.mig-old .mig-old-tag")?.textContent }));
    t.check(lock.status === "running" && lock.tag === "迁移中", "迁移中 at the column's head", JSON.stringify(lock));
    await t.sleep(700);
    await shot(t, "collapsed-light");
    await t.page.click(".mig-chip");
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "running", 3000), "the chip opens the card again");
    await t.page.click(`${CARD} .mig-close`);

    // ---------- paused: said by its code, never the command's words ----------
    const changed = path.join(old, "report", "doc.html");
    await write({ status: "paused", step: "stage", owner: null, progress: null, reason: { code: "changed", message: "命令行里的原话XYZ", files: [changed] } });
    await release(); // as a run lets its claim go: once it wrote its last state
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "paused", 10000), "paused: the card pops up");
    card = await cardOf(t);
    t.check(card.title === "迁移暂停了：有文件在外面被改过" && !card.text.includes("命令行里的原话XYZ"), "its title by the reason's code; the command's words not shown", card.text);
    t.check(card.text.includes("旧文件没有动过") && card.text.includes("doc.html") && card.text.includes("在「report」里") && !card.text.includes(old), "what is safe, and which file (its name and its folder's, no path)", card.text);
    t.check(card.sentence?.includes(`gallery migrate --status ${plan.id}`) && card.sentence.includes("重新验证计划"), "复制给 Agent 的话: verify the plan again", card.sentence ?? "");
    const pausedStart = await t.page.evaluate(() => document.querySelector(".mig-card .mig-start")?.textContent ?? null);
    t.check(pausedStart === "重新迁移", "a plan to make again: 重新迁移", String(pausedStart));
    await shot(t, "paused-light");
    await t.page.click(`${CARD} .mig-close`);

    // ---------- failed ----------
    await write({ status: "failed", step: "stage", owner: null, reason: { code: "error", message: "内部错误ZZZ", files: [] } });
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "failed", 10000), "failed: the card pops up");
    card = await cardOf(t);
    t.check(!card.text.includes("内部错误ZZZ") && card.sentence?.includes(`gallery migrate --status ${plan.id}`), "said in the card's words, the sentence to look", card.text);
    const failedStart = await t.page.evaluate(() => document.querySelector(".mig-card .mig-start")?.textContent ?? null);
    t.check(failedStart === "再试一次", "failed: 再试一次", String(failedStart));
    await shot(t, "failed-light");
    await t.page.click(`${CARD} .mig-close`);

    // ---------- done: the result, the report, the backup ----------
    const source = record.sources[0];
    const doneRecord = {
      status: "done", step: "keep", owner: null, reason: null,
      result: {
        documents: 7, folders: [{ root: old, id: source.folder?.id ?? null, register: "add" }], subpages: [{ root: old, count: source.tree?.nested ?? 0, order: true }],
        globals: [{ what: "component", from: "components/mine", to: null, action: "left", why: "not-default" }, { what: "settings", from: "gallery.json", to: null, action: "left", why: "not-default" }],
        changed: [], left: [{ root: old, gallery: [] }], backup: record.backup.root, places: { assets: path.join(t.root, "assets"), data: path.join(t.root, "data") },
        map: [{ old: path.join(old, "report", "doc.html"), path: path.join(old, "季度经营报告.html") }],
        // What the backup alone holds: the workspace's own pack (said: 有 1 样没带过来), its settings and Gallery's own pack (never said on the card).
        backupOnly: [
          { what: "component", path: path.join(record.backup.root, "files", "0", "components", "mine"), why: "not-default", docs: [], install: { command: `gallery block pack install "${path.join(record.backup.root, "files", "0", "components", "mine")}"` } },
          { what: "settings", path: path.join(record.backup.root, "files", "0", "gallery.json"), why: "not-default", left: ["components"] },
          { what: "component", path: path.join(record.backup.root, "files", "0", "components", "gallery"), why: "not-default", shipped: true },
        ],
      },
    };
    await write(doneRecord);
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "done", 10000), "done: the card pops up");
    card = await cardOf(t);
    const backupName = path.basename(record.backup.root);
    t.check(card.text.includes("已登记成本地文件夹 · 1 篇子页面") && !card.text.includes("合集") && card.text.includes("迁移报告") && !card.text.includes(backupName) && !card.text.includes(record.backup.root) && !card.text.includes(old), "the subpages, no collection, the report; no path written, and the backup's machine id (its folder's name) not either", card.text);
    t.check(await t.page.evaluate(() => [...document.querySelectorAll(".mig-card .mig-foot button")].map((button) => `${button.textContent.trim()}${button.classList.contains("primary") ? "*" : ""}`).join()) === "完成,在侧栏里显示*", "its foot: 完成 and 在侧栏里显示 (the main one)", await t.page.evaluate(() => document.querySelector(".mig-card .mig-foot")?.textContent ?? ""));
    // 迁移报告: one line of counts (the user's of 2026-12-10: the report opened in the card was 密密麻麻的大段文字), its sentence
    // handing gallery migrate --status to the Agent; the backup's line with what only it keeps, the settings and Gallery's own pack not counted.
    const done = await t.page.evaluate(() => ({
      summary: document.querySelector(".mig-card .mig-summary small")?.textContent ?? "",
      sentence: document.querySelector(".mig-card .mig-summary .mig-copy")?.dataset.sentence ?? "",
      toggle: Boolean(document.querySelector(".mig-card .mig-report-toggle, .mig-card .mig-report")),
      folder: document.querySelector(".mig-card .mig-folder-name")?.textContent ?? "", folderTip: document.querySelector(".mig-card .mig-folder-name")?.dataset.tip ?? "",
      backupTitle: document.querySelector(".mig-card .mig-box.backup .mig-box-t")?.textContent ?? "", backupTip: document.querySelector(".mig-card .mig-box.backup .mig-box-t")?.dataset.tip ?? "", backupSmall: document.querySelector(".mig-card .mig-box.backup .mig-box-s")?.textContent ?? "",
      reveal: document.querySelector(".mig-card .mig-reveal-backup")?.textContent ?? null,
      copies: [...document.querySelectorAll(".mig-card .mig-copy")].map((button) => button.textContent.trim()),
    }));
    t.check(done.summary === "改名 3 篇 · 留在原处的文件 1 个 · 有 1 样没带过来" && !done.toggle, "迁移报告: the counts alone, no report to open", JSON.stringify(done));
    t.check(done.sentence === `「报告」迁移完了。请用 gallery migrate --status ${plan.id} 看完整的迁移报告，告诉我有什么要留意的；有 1 样没带过来，问我要不要装。`, "its sentence: read the report with gallery migrate --status, ask me whether to install what was not brought over", done.sentence);
    t.check(done.folder === "报告" && done.folderTip.toLowerCase() === old.toLowerCase() && done.backupTip === record.backup.root && done.reveal === "显示", "the folder by name, the backup's whole path its tip; 显示 beside the backup", JSON.stringify(done));
    // The backup at its default place (<data>/backups/<id>) is titled by its size (the id is a machine's name); the two sentences' buttons are told apart.
    t.check(/^已备份( [\d.]+ (KB|MB|GB))?$/.test(done.backupTitle) && !/^[\d.]+ (KB|MB|GB)。/.test(done.backupSmall), "the backup: 已备份 and its size, which the line below no longer opens with", JSON.stringify(done));
    t.check(JSON.stringify(done.copies) === JSON.stringify(["复制给 Agent 的话", "复制清理的话"]), "two copy buttons, each its own words: the report's and the clean-up's", JSON.stringify(done.copies));
    t.check(done.backupSmall.includes("用一段时间确认没问题，再让 Agent 清理。有 1 项只在备份里，清理后就没有了。") && !done.backupSmall.includes("（"), "the backup: 有 1 项只在备份里 (the settings and Gallery's own pack not counted), no brackets", done.backupSmall);
    t.check(card.sentence?.includes(`gallery migrate`) && await t.page.evaluate(() => [...document.querySelectorAll(".mig-card .mig-copy")].some((button) => button.dataset.sentence.includes("--clear"))), "复制给 Agent 的话 of the backup: clear it once sure", card.sentence ?? "");
    await stubClipboard(t);
    await t.page.click(`${CARD} .mig-summary .mig-copy`);
    t.check((await copied(t, waitFor)) === done.sentence, "the report's sentence copied");
    // The report itself: the command's, for the Agent (what the card no longer opens is all there).
    const status = t.galleryWith({ GALLERY_DEFAULT_WORKSPACE: mine }, "migrate", "--status", plan.id);
    for (const head of ["改了名的文档（3 篇）：", "留在原处的文件（1 个", "备份：", "没带过来的（1 项；问用户要不要装", "不用告诉用户的（2 项", "新的位置：", "旧文件到新文件的对照（1 篇", "下一步："]) t.check(status.includes(`\n${head}`), `gallery migrate --status: ${head}`, status);
    t.check(/客户 A: 访谈：interview\/doc\.html → 客户 A 访谈\.html/.test(status) && status.includes("report/notes.txt") && status.includes("gallery block pack install"), "the renames, the file left, how to install the pack", status);
    await t.page.mouse.move(4, 896);
    await shot(t, "done-light");
    await shot(t, "done-dark", { dark: true });
    // A backup put where the user chose (--backup): named by its folder, its size on the line below.
    await write({ ...doneRecord, backup: { ...record.backup, chosen: true, bytes: 5 * 1024 * 1024 } }); // write() puts a change on the plan: the done state again, with the backup changed
    t.check(await waitFor(t, () => t.page.evaluate(() => (document.querySelector(".mig-card .mig-box.backup .mig-box-t")?.textContent ?? "").startsWith("备份在 ")), 6000), "a chosen backup: 备份在 and its folder's name");
    const chosen = await t.page.evaluate(() => ({ title: document.querySelector(".mig-card .mig-box.backup .mig-box-t").textContent, small: document.querySelector(".mig-card .mig-box.backup .mig-box-s").textContent }));
    t.check(chosen.title === `备份在 ${backupName}` && chosen.small.startsWith("5.0 MB。用一段时间确认没问题"), "a chosen backup: its folder's name in the title, its size below", JSON.stringify(chosen));
    await t.page.click(`${CARD} .mig-collapse`);
    t.check(await waitFor(t, async () => (await cardOf(t)) === null, 3000), "完成 puts it away");
  } finally {
    await end();
    await fs.rm(zone, { recursive: true, force: true, maxRetries: 5 });
  }
}

export async function migrationCardRun(t, { waitFor }) {
  const zone = path.join(t.root, "zone-4a2-run");
  const mine = path.join(zone, "我的文档");
  const old = path.join(zone, "旧工作区");
  await writeOldWorkspace(old);
  const end = await startUnified(t, mine, { register: [old] });
  try {
    await openUnified(t);
    t.check(await waitFor(t, () => t.page.evaluate((root) => [...document.querySelectorAll(".mig-note[data-root]")].some((node) => node.dataset.root.toLowerCase() === root.toLowerCase()), old), 10000), "the registered old workspace: its column a small card");
    // Every status the card shows, as it shows it.
    await t.page.evaluate(() => {
      window.__statuses = [];
      new MutationObserver(() => {
        const status = document.querySelector(".mig-card")?.dataset.status ?? null;
        if (status && window.__statuses.at(-1) !== status) window.__statuses.push(status);
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-status"] });
    });
    const env = { GALLERY_DEFAULT_WORKSPACE: mine };
    const planned = t.galleryWith(env, "migrate", old);
    const id = planned.match(/m-\d{8}t\d{6}z-[0-9a-f]{4}/)?.[0];
    t.check(Boolean(id), "gallery migrate <old workspace>: a plan", planned);
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "planned", 10000), "the card pops up with the Agent's plan");
    const card = await cardOf(t);
    t.check(card?.id === id && card.text.includes("旧工作区"), "that plan", JSON.stringify(card?.id));
    // With the server running, --run is the server's (the command follows it): at most a minute.
    const running = galleryLater(t, env, ["migrate", "--run", id], 60000);
    // The card as the run goes (the run may be over before it is seen running).
    if (await waitFor(t, async () => ["running", "done"].includes((await cardOf(t))?.status), 20000)) await shot(t, "run-progress-light");
    const ran = await running;
    t.check(ran.code === 0, "gallery migrate --run: done within a minute", `${ran.timedOut ? "timed out" : `exit ${ran.code}`}: ${ran.out}`);
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "done", 10000), "the card follows the run to done", JSON.stringify(await t.page.evaluate(() => window.__statuses)));
    const statuses = await t.page.evaluate(() => window.__statuses);
    t.check(statuses[0] === "planned" && statuses.at(-1) === "done" && !statuses.includes("failed") && !statuses.includes("paused"), "planned, then done (running between when seen)", JSON.stringify(statuses));
    const done = await cardOf(t);
    t.check(done.text.includes("3") && await t.page.evaluate((clear) => [...document.querySelectorAll(".mig-card .mig-copy")].some((button) => button.dataset.sentence.includes(clear)), `--clear ${id}`), "the result: three documents; the backup's sentence", done.text);
    t.check(await exists(path.join(old, "季度经营报告.html")) && await exists(path.join(old, "季度经营报告", "三季度数据附录.html")) && !(await exists(path.join(old, "gallery.json"))), "migrated on disk, the nested one a subpage in its page's folder");
    // A real run's 迁移报告 line (the user's file left in report/, the workspace's own pack not brought over: it is not the default
    // one) and the report the Agent reads instead of the card (the user's of 2026-12-10).
    const summary = await t.page.evaluate(() => document.querySelector(".mig-card .mig-summary small")?.textContent ?? "");
    t.check(summary === "留在原处的文件 1 个 · 有 1 样没带过来", "迁移报告: its counts", summary);
    const status = t.galleryWith(env, "migrate", "--status", id);
    t.check(status.startsWith(`迁移完成 ${id}：3 篇文档`) && /\n留在原处的文件（1 个[^\n]*\n  report\/notes\.txt\n/.test(status) && /\n没带过来的（1 项；[^\n]*\n  没收的自定义块包 mine[^\n]*gallery block pack install "/.test(status) && !/\n全局的东西去了哪：/.test(status), "gallery migrate --status: the whole report in sections (nothing global taken of another workspace)", status);
    const json = JSON.parse(t.galleryWith(env, "migrate", "--status", id, "--json"));
    t.check(json.id === id && json.result.map.length === 3 && json.result.backupOnly.some((each) => each.what === "component" && each.why === "not-default" && each.install?.command), "--json: the record, its map and what the backup alone holds", JSON.stringify(json.result?.backupOnly));
    // Its nesting kept as subpages (docs/folders.md "Migration": the sidebar), its folder a column of its own (no collection).
    t.check(await waitFor(t, async () => { const text = (await cardOf(t))?.text ?? ""; return text.includes("已登记成本地文件夹 · 1 篇子页面"); }, 10000), "the folder: registered as a column, the nesting as subpages", (await cardOf(t))?.text);
    await t.page.mouse.move(4, 896);
    await shot(t, "run-done-light");
    await t.page.click(`${CARD} .mig-open-main`);
    t.check(await waitFor(t, () => t.page.evaluate((root) => ![...document.querySelectorAll(".mig-note[data-root]")].some((node) => node.dataset.root.toLowerCase() === root.toLowerCase()), old), 10000), "the old workspace's small card gone");
    t.check(await waitFor(t, async () => (await labelsOf(t)).includes("旧工作区"), 15000), "在侧栏里显示: its column", JSON.stringify(await labelsOf(t)));
    t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".row.folder-doc")].some((row) => row.dataset.path === "季度经营报告.html")), 10000), "its page in its column", await t.page.evaluate(() => [...document.querySelectorAll(".row.folder-doc")].map((row) => row.dataset.path).join()));
    t.check(await t.page.evaluate(() => !document.querySelector('.row[data-kind="coll"]')), "no collection");
    await t.sleep(800);
    await shot(t, "after-light");
  } finally {
    await end();
    await fs.rm(zone, { recursive: true, force: true, maxRetries: 5 });
  }
}

// The frame of a document whose address holds `part` and whose title is `title` (its page drawn), else null.
async function docFrame(t, waitFor, part, title, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (frame.isDetached() || !frame.url().includes(part)) continue;
      if (await frame.evaluate((title) => document.querySelector(".doc-title")?.textContent?.trim() === title, title).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const labelsOf = (t) => t.page.evaluate(() => [...document.querySelectorAll(".section[data-column] > .sec-head .sec-label")].map((label) => label.textContent));

// What an old workspace's address answers now (5a-A: projects.mjs, app-routes.mjs oldAddressPage), asked of the server at `origin`
// as a browser's tab opening it does (from here, not a page: a 410 a page fetched would be a console error of its own): its
// status, whether it is the page that says it is an old workspace's address, whether any of the document's words or an editor
// came with it.
async function oldAnswer(origin, address) {
  const response = await fetch(`${origin}${address}`, { cache: "no-store" });
  const text = await response.text();
  return { address, status: response.status, type: response.headers.get("content-type") ?? "", said: text.includes("这是旧版工作区的地址"), words: text.includes("三季度收入"), editable: /contenteditable/i.test(text), text: text.slice(0, 160) };
}
// The page that says so (the old address's, 410), none of the document's words: what a reader who opens it meets.
const saysOld = (answer) => answer?.status === 410 && /text\/html/.test(answer.type) && answer.said && !answer.words && !answer.editable;

// 开始迁移 (the user's of 2026-12-08: 卡片上也直接给个开始迁移按钮，用户点一下就能直接跑): an old workspace registered beside the default
// folder. Since 5a-A and 5a-B none of its documents opens: its address in the workbench (#~<ws>/<slug>, as a bookmark has it) opens
// nothing, the address of its page the page that says it is an old workspace's (410). 开始迁移 on its small card: the server plans
// and runs at once (no plan card), the card follows it (正在迁移, not gallery migrate's words) to done; the old address the same
// page while it runs and after; the sidebar after: the folder's own column (its nesting subpages beside their pages, no collection:
// docs/folders.md "Migration"); the document opened from its row, editable and whole.
export async function migrationCardStart(t, { waitFor }) {
  const zone = path.join(t.root, "zone-4a2-start");
  const mine = path.join(zone, "我的文档");
  const old = path.join(zone, "季度");
  await writeOldWorkspace(old);
  const end = await startUnified(t, mine, { register: [old], fresh: true });
  try {
    await openUnified(t);
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".mig-note[data-root] .mig-start"))), 10000), "the small card: 开始迁移");
    await t.page.click(".mig-note .mig-later");
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".section.mig-old .mig-line"))), 5000), "稍后: one line");
    // One of its documents by its address (the sidebar lists none): nothing of it opens (5a-B); its page's address answers the
    // page that says it is an old workspace's (5a-A).
    await openOld(t, old, "report");
    await t.sleep(1500);
    t.check(!(await docFrame(t, waitFor, "/~ws-", "季度经营报告", 1500)), "its old address in the workbench opens nothing of it");
    const ws = oldWorkspaceId(old);
    const page = `/~${ws}/generated/report.html`;
    const origin = new URL(t.page.url()).origin;
    const before = await oldAnswer(origin, page);
    t.check(saysOld(before), "its page's address: the page that says it is an old workspace's (410), none of its words", JSON.stringify(before));
    await t.page.click(".section.mig-old .mig-old-tag");
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".mig-note[data-root] .mig-start"))), 5000), "旧版: the small card again");
    await t.page.evaluate(() => {
      window.__statuses = [];
      new MutationObserver(() => {
        const status = document.querySelector(".mig-card")?.dataset.status ?? null;
        if (status && window.__statuses.at(-1) !== status) window.__statuses.push(status);
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-status"] });
    });
    await t.sleep(500);
    await t.page.evaluate(() => document.querySelector(".mig-note .mig-start").click());
    t.check(await waitFor(t, async () => ["running", "done"].includes((await cardOf(t))?.status), 20000), "开始迁移: the card follows the run at once", JSON.stringify(await cardOf(t)));
    let card = await cardOf(t);
    if (card.status === "running") {
      t.check(card.text.includes("正在迁移 ·") && !card.text.includes("gallery migrate 正在执行"), "started here: 正在迁移", card.text);
      // While it runs, its old address the same page (seen only when the run is slower than this look).
      const during = await oldAnswer(origin, page);
      if ((await cardOf(t))?.status === "running") t.check(saysOld(during), "while it runs, the old address: the page that says so", JSON.stringify(during));
      await t.page.mouse.move(4, 896);
      await shot(t, "start-progress-light");
    }
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "done", 60000), "done", JSON.stringify(await t.page.evaluate(() => window.__statuses)));
    const statuses = await t.page.evaluate(() => window.__statuses);
    t.check(["running", "done"].includes(statuses[0]) && statuses.at(-1) === "done" && !statuses.some((status) => ["planned", "paused", "failed"].includes(status)), "no plan to confirm: running, then done", JSON.stringify(statuses));
    card = await cardOf(t);
    const record = JSON.parse(await fs.readFile(path.join(migrationsFolder(path.join(t.root, "data")), `${card.id}.json`), "utf8"));
    t.check(record.by === "workbench" && record.status === "done", "the plan the card's (by workbench), done", JSON.stringify({ by: record.by, status: record.status }));
    t.check(await exists(path.join(old, "季度经营报告.html")) && await exists(path.join(old, "季度经营报告", "三季度数据附录.html")) && !(await exists(path.join(old, "gallery.json"))), "migrated on disk, the nested one a subpage");
    t.check(await waitFor(t, async () => (await cardOf(t))?.text.includes("已登记成本地文件夹"), 10000), "the folder: registered as a column", (await cardOf(t))?.text);
    await t.page.mouse.move(4, 896);
    await shot(t, "start-done-light");
    await t.page.click(`${CARD} .mig-collapse`);
    t.check(await waitFor(t, async () => (await cardOf(t)) === null, 3000), "完成 puts it away");
    // The old address after: the same page (the reader's bookmark of before).
    const after = await oldAnswer(origin, page);
    t.check(saysOld(after), "after, the old address: the page that says so", JSON.stringify(after));
    // The sidebar after: the folder's column, no collection; the document opened from its row, editable, whole. (The small card of
    // the old workspace gone: `[data-root]`; the column's own card of what the migration left, report/notes.txt, is migrationLeftovers'.)
    t.check(await waitFor(t, async () => (await labelsOf(t)).includes("季度") && (await t.page.evaluate(() => !document.querySelector(".mig-note[data-root]") && !document.querySelector('.row[data-kind="coll"]'))), 10000), "its column, no collection, the small card gone", JSON.stringify(await labelsOf(t)));
    t.check(await waitFor(t, () => t.page.evaluate(() => { const row = [...document.querySelectorAll(".row.folder-doc")].find((each) => each.dataset.path === "季度经营报告.html"); row?.click(); return Boolean(row); }), 10000), "its row in its column");
    const opened = await docFrame(t, waitFor, "/~fp-", "季度经营报告");
    t.check(Boolean(opened), "the new file opens from it");
    const whole = opened ? await waitFor(t, () => opened.evaluate(() => Boolean(document.querySelector("main p")?.isContentEditable) && document.body.textContent.includes("三季度收入 1,086 万") && Boolean(document.querySelector('main img[src*="chart"]'))).catch(() => false), 10000) : false;
    t.check(whole, "editable, whole (its words, its picture)", opened ? await opened.evaluate(() => document.querySelector("main")?.innerHTML.slice(0, 300) ?? "").catch(() => "") : "");
    await t.sleep(600);
    await shot(t, "start-after-light");
  } finally {
    await end();
    await fs.rm(zone, { recursive: true, force: true, maxRetries: 5 });
  }
}

// The protection of 4a-2's security review (M1: never a change silently lost to a migration) as it stands: no page of an old
// workspace is served (its address the page that says so), so what is left is a page opened before the upgrade and still open
// across it, which runs 0.4's own script and sends what is typed on it to its workspace's address. The old workspace registered,
// its document holding words saved before the upgrade (written into its doc.html, as 0.4 saved them). A save sent to its old
// address as that page sends one (its commit, the token with it): refused (410 old), the file as it was. Its address opened anew:
// the page that says it is an old workspace's. 开始迁移 (as the workbench's card asks the server: POST /__gallery/migrate): its old
// address the same page while it runs and after it is done; the new file whole (the words saved before the upgrade, its picture),
// never the refused ones; opened in the workbench, editable.
export async function migrationCardUnsaved(t, { waitFor }) {
  const zone = path.join(t.root, "zone-4a2-unsaved");
  const mine = path.join(zone, "我的文档");
  const old = path.join(zone, "季度");
  await writeOldWorkspace(old);
  const file = path.join(old, "report", "doc.html");
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("</a>。</p>", "</a>。升级前写的</p>"));
  const ws = oldWorkspaceId(old);
  const address = `/~${ws}/generated/report.html`;
  const end = await startUnified(t, mine, { register: [old] });
  try {
    await openUnified(t);
    const origin = new URL(t.page.url()).origin;
    // ---------- a page of before the upgrade saves to its old address ----------
    const before = await fs.readFile(file, "utf8");
    t.check(before.includes("升级前写的"), "the words saved before the upgrade in its doc.html");
    const token = await t.page.evaluate(async () => (await (await fetch("/__gallery/workspace/info")).json()).token ?? "");
    const sent = await fetch(`${origin}/~${ws}/__gallery/edit/commit`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug: "report", html: before.replace("升级前写的", "升级前写的升级后写的") }) });
    const refused = { status: sent.status, body: await sent.json().catch(() => null) };
    t.check(refused.status === 410 && refused.body?.ok === false && refused.body?.reason === "old", "a save sent to its old address after the upgrade: refused (410 old)", JSON.stringify(refused));
    t.check((await fs.readFile(file, "utf8")) === before, "the file as it was, not the refused words");
    const now = await oldAnswer(origin, address);
    t.check(saysOld(now), "its address opened anew: the page that says it is an old workspace's (410), none of its words", JSON.stringify(now));

    // ---------- 开始迁移, as the workbench's card asks the server ----------
    const asked = await t.page.evaluate(async (ws) => {
      const { token } = await (await fetch("/__gallery/workspace/info")).json();
      const response = await fetch("/__gallery/migrate", { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ source: ws }) });
      return { status: response.status, body: await response.json() };
    }, ws);
    t.check(asked.status === 202 && /^m-/.test(asked.body?.id ?? ""), "开始迁移: taken (202)", JSON.stringify(asked));
    const record = async () => JSON.parse(await fs.readFile(path.join(migrationsFolder(path.join(t.root, "data")), `${asked.body?.id}.json`), "utf8").catch(() => "null"));
    const during = await oldAnswer(origin, address);
    if ((await record())?.status === "running") t.check(saysOld(during), "while it runs, the old address: the page that says so", JSON.stringify(during));
    t.check(await waitFor(t, async () => (await record())?.status === "done", 60000), "the migration done", JSON.stringify(await record().then((each) => each && { status: each.status, step: each.step, reason: each.reason?.code })));
    const after = await oldAnswer(origin, address);
    t.check(saysOld(after), "after it, the old address: the page that says so", JSON.stringify(after));
    // The new file: whole, never the refused words.
    const moved = path.join(old, "季度经营报告.html");
    const text = await fs.readFile(moved, "utf8").catch(() => "");
    t.check(text.includes("升级前写的") && text.includes("三季度收入 1,086 万") && /<img\b[^>]*src="assets\//.test(text) && !text.includes("升级后写的"), "the new file whole (the words saved before the upgrade, its picture), not the refused words", text.slice(0, 400));
    // Opened in the workbench (by its address, as the result's map names it): editable, its words.
    const entry = ((await record())?.result?.map ?? []).find((each) => each.slug === "report");
    await t.page.goto(`${origin}/#${encodeURI(`~${entry?.folder}/${entry?.fileId}`)}`, { waitUntil: "load" });
    let opened = null;
    await waitFor(t, async () => {
      for (const each of t.page.frames()) {
        if (each.isDetached() || !each.url().includes("/~fp-")) continue;
        if (await each.evaluate(() => document.querySelector(".doc-title")?.textContent?.trim() === "季度经营报告" && Boolean(document.querySelector("main p")?.isContentEditable)).catch(() => false)) opened = each;
      }
      return Boolean(opened);
    }, 20000);
    t.check(Boolean(opened) && (await opened.evaluate(() => document.body.textContent.includes("升级前写的") && !document.body.textContent.includes("升级后写的")).catch(() => false)), "the new file opens in the workbench, editable, the words saved before the upgrade in it", JSON.stringify(entry ?? null));
  } finally {
    await end();
    await fs.rm(zone, { recursive: true, force: true, maxRetries: 5 });
  }
}

// 开始迁移 on a workspace with a document that will not migrate: planned, not run (the plan card with why: the documents named,
// no 开始迁移, 复制给 Agent 的话 the main button), nothing moved; 添加文件夹… with its path: the old-format line's button is
// 查看迁移 (a plan of it there), opening the card.
export async function migrationCardBlocked(t, { waitFor, sideColumnMenu }) {
  const zone = path.join(t.root, "zone-4a2-blocked");
  const mine = path.join(zone, "我的文档");
  const old = path.join(zone, "有坏的");
  await writeOldWorkspace(old);
  await fs.mkdir(path.join(old, "bad"), { recursive: true });
  await fs.writeFile(path.join(old, "bad", "doc.html"), "<html><body><p>没有 head</p></body></html>\n");
  await fs.writeFile(path.join(old, "bad", "doc.json"), `${JSON.stringify({ title: "坏的一篇", type: "report" })}\n`);
  const end = await startUnified(t, mine, { register: [old], fresh: true });
  try {
    await openUnified(t);
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".mig-note[data-root] .mig-start"))), 10000), "the small card: 开始迁移");
    await t.sleep(500);
    await t.page.evaluate(() => document.querySelector(".mig-note .mig-start").click());
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "planned", 20000), "blocked: the plan's card, not run", JSON.stringify(await cardOf(t)));
    const card = await cardOf(t);
    const look = await t.page.evaluate(() => ({ blocker: document.querySelector('.mig-card .mig-blocker[data-code="problems"]')?.textContent ?? null, first: document.querySelector('.mig-card .mig-row[data-state]')?.dataset.state ?? null, row: document.querySelector('.mig-card .mig-row[data-state="err"]')?.textContent ?? "", start: Boolean(document.querySelector(".mig-card .mig-start")), copy: document.querySelector(".mig-card .mig-foot .mig-copy")?.classList.contains("primary") ?? false }));
    // Why in one sentence (no path, no command: the user's of 2026-12-10); the document itself the first row, 迁不了 (not named twice).
    t.check(look.blocker?.includes("有 1 篇文档迁不了") && !look.blocker.includes("坏的一篇") && look.first === "err" && look.row.includes("坏的一篇") && !look.start && look.copy, "why in a sentence, the document the first row; no 开始迁移, 复制给 Agent 的话 the main one", JSON.stringify(look));
    t.check(card.sentence?.includes("迁不了") && card.sentence.includes(`--status ${card.id}`), "the sentence asks the Agent to look", card.sentence ?? "");
    const record = JSON.parse(await fs.readFile(path.join(migrationsFolder(path.join(t.root, "data")), `${card.id}.json`), "utf8"));
    t.check(record.status === "planned" && record.by === "workbench", "the state file: planned, the card's", JSON.stringify({ status: record.status, by: record.by }));
    t.check(await exists(path.join(old, "gallery.json")) && await exists(path.join(old, "report", "doc.html")), "nothing moved");
    await t.page.mouse.move(4, 896);
    await shot(t, "blocked-light");
    await t.page.click(`${CARD} .mig-close`);
    t.check(await waitFor(t, async () => (await cardOf(t)) === null, 3000), "put away");
    // 添加文件夹… with its path: 查看迁移 opens the card.
    const mineColumn = await t.page.evaluate(() => [...document.querySelectorAll(".section[data-column]")].find((section) => section.querySelector(".sec-label")?.textContent === "我的文档")?.dataset.column);
    await sideColumnMenu(t, mineColumn, "添加文件夹…");
    await t.page.waitForSelector('.folder-form-one input[name="path"]', { timeout: 5000 });
    await t.page.evaluate(() => { const input = document.querySelector('.folder-form-one input[name="path"]'); input.focus(); input.select(); });
    await t.page.keyboard.type(old);
    t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".folder-form-one .folder-copy-ask")?.textContent === "查看迁移"), 8000), "the old-format line: 查看迁移", await t.page.evaluate(() => document.querySelector(".folder-form-one")?.textContent ?? ""));
    await shot(t, "add-form-view-light");
    await t.page.click(".folder-form-one .folder-copy-ask");
    t.check(await waitFor(t, async () => (await cardOf(t))?.id === card.id, 5000), "查看迁移 opens its card");
    t.check(await t.page.evaluate(() => !document.querySelector(".folder-form-one")), "the form closed");
  } finally {
    await end();
    await fs.rm(zone, { recursive: true, force: true, maxRetries: 5 });
  }
}

export async function migrationCardFolder(t, { waitFor }) {
  const zone = path.join(t.root, "zone-4a2-folder");
  const mine = path.join(zone, "我的文档");
  await writeOldDocuments(mine, [["周报", "第 48 周周报"], ["计划", "2026 年度计划"]]);
  const library = path.join(zone, "增长项目");
  await writeOldDocuments(library, [["竞品分析", "竞品分析"]]);
  await fs.writeFile(path.join(library, "README.md"), "# 增长项目\n\n说明。\n");
  // A home page (GALLERY_NO_DEFAULT_HOME off: a new user's, in the asset folder), the small card at its top too. The library
  // registered while the server is stopped, after the studio's own registration is put aside.
  const end = await startUnified(t, mine, { env: { GALLERY_NO_DEFAULT_HOME: "" }, fresh: true, then: () => addFolder(library, { file: path.join(t.root, "data", "folders.json") }) });
  try {
    await openUnified(t);
    // ---------- the default folder's old documents: 我的文档 a section of its own, first, the small card in it; the home page's top ----------
    const MINE = ".section.mig-mine .mig-note.mine";
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), MINE), 10000), "the default folder's old documents: 我的文档 a section with the small card");
    const first = await t.page.evaluate((selector) => {
      const section = document.querySelector(".section.mig-mine");
      const sections = [...document.querySelectorAll(".sb-scroll .section")];
      return { text: document.querySelector(selector)?.textContent ?? "", root: document.querySelector(selector)?.dataset.root ?? "", label: section?.querySelector(".sec-label")?.textContent ?? "", tag: section?.querySelector(".mig-old-tag")?.textContent ?? "", before: sections.indexOf(section) < sections.findIndex((each) => each.dataset.folder), start: Boolean(document.querySelector(`${selector} .mig-start`)), home: document.querySelector(".home-mig .mig-note.wide")?.textContent ?? "" };
    }, MINE);
    t.check(first.text.includes("旧版文档 · 2 篇") && first.root.toLowerCase() === mine.toLowerCase() && first.label === "我的文档" && first.tag === "旧版" && first.before && first.start, "旧版文档 · 2 篇, 开始迁移; 我的文档 with 旧版, before the folders' columns", JSON.stringify(first));
    t.check(first.home.includes("旧版文档 · 2 篇"), "the same small card at the top of the home page", JSON.stringify(first));
    await shot(t, "mine-light");
    await stubClipboard(t);
    await t.page.click(`${MINE} .mig-copy`);
    const said = await copied(t, waitFor);
    t.check(said.includes(mine) && said.includes("gallery migrate"), "its sentence", said);
    await t.page.click(`${MINE} .mig-later`);
    t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".mig-note") && document.querySelector(".section.mig-mine .mig-line")?.dataset.migStatus === "later" && !document.querySelector(".home-mig")), 5000), "稍后: one line, nothing at the top of the home page");
    // ---------- 设置 › 功能: no 迁移旧版内容… (the card, and the line it leaves, are the way in) ----------
    await openSettingsSection(t, "general");
    const labels = await t.page.evaluate(() => [...document.querySelectorAll(".settings-tabs button, .setting-label > span:first-child")].map(label => label.textContent));
    t.check(labels.includes("组件列表") && labels.includes("开机自启动") && !labels.includes("迁移旧版内容…"), "no migration command in Settings, though old content waits", JSON.stringify(labels));
    await shot(t, "settings-menu-light");
    await shot(t, "settings-menu-dark", { dark: true });
    await t.press("Escape");
    await t.page.click(".section.mig-mine .mig-line");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), MINE), 5000), "the line brings the small card back");
    // ---------- a plan for it: the line opens the card ----------
    const plan = await writePlan(t, mine, [mine]);
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "planned", 10000), "the plan pops up");
    await t.page.click(`${CARD} .mig-close`);
    t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".section.mig-mine .mig-line")?.dataset.migStatus === "planned" && document.querySelector(".home-mig .mig-line")?.dataset.migStatus === "planned"), 5000), "its line says a plan is there (and the home page's)");
    await t.page.click(".section.mig-mine .mig-line");
    t.check(await waitFor(t, async () => (await cardOf(t))?.id === plan.id, 3000), "and opens its card");
    await t.page.keyboard.press("Escape");
    // ---------- a local folder's old document: read only, the banner ----------
    const row = await t.page.waitForSelector('.section[data-folder] .row.folder-doc[data-path*="竞品分析"]', { timeout: 10000 }).catch(() => null);
    t.check(Boolean(row), "the local folder's old document listed");
    if (row) {
      await row.click();
      let banner = null;
      await waitFor(t, async () => {
        for (const frame of t.page.frames()) {
          // The home page's frame let go of as the document opens (a home page here since 5a-B) throws, not rejects.
          if (frame.isDetached()) continue;
          const found = await Promise.resolve().then(() => frame.evaluate(() => document.body?.textContent?.includes("旧版 Gallery 文档") ?? false)).catch(() => false);
          if (found) banner = frame;
        }
        return Boolean(banner);
      }, 15000);
      t.check(Boolean(banner), "its page says it is an old document, read only");
      await t.sleep(600);
      await shot(t, "single-light");
      await shot(t, "single-dark", { dark: true });
    }
    // ---------- the default folder an old workspace: 我的文档 the same section, none of its documents listed ----------
    const oldDefault = path.join(zone, "旧默认");
    await writeOldWorkspace(oldDefault);
    await t.page.goto("about:blank").catch(() => {});
    await t.restart({ env: { GALLERY_DEFAULT_WORKSPACE: oldDefault, GALLERY_NO_DEFAULT_HOME: "" } });
    await openUnified(t);
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), MINE), 10000), "the default folder an old workspace: 我的文档 a section with the small card");
    const home = await t.page.evaluate((selector) => {
      const section = document.querySelector(".section.mig-mine");
      return { note: document.querySelector(selector)?.textContent ?? "", root: document.querySelector(selector)?.dataset.root ?? "", label: section?.querySelector(".sec-label")?.textContent ?? "", tag: section?.querySelector(".mig-old-tag")?.textContent ?? null, rows: document.querySelectorAll('.row[data-scope="tree"]').length, docs: Boolean(document.querySelector('.section[data-column="docs"]')), top: document.querySelector(".home-mig .mig-note")?.textContent ?? "" };
    }, MINE);
    t.check(home.note.includes("旧版工作区 · 3 篇") && home.root.toLowerCase() === oldDefault.toLowerCase() && home.top.includes("旧版工作区 · 3 篇"), "旧版工作区 · 3 篇, its path; the same at the top of the home page", JSON.stringify(home));
    t.check(home.label === "我的文档" && home.tag === "旧版" && home.rows === 0 && !home.docs, "我的文档 with 旧版 at its head; no 默认文档 column, none of its documents listed", JSON.stringify(home));
    await stubClipboard(t);
    await t.page.click(`${MINE} .mig-copy`);
    t.check((await copied(t, waitFor)).startsWith("用 gallery migrate 把旧版工作区「旧默认」"), "its sentence names the workspace");
    await shot(t, "home-light");
    // ---------- the default workspace migrated with nothing to say: 没有要留意的 ----------
    // Its user's own file taken away first (the one thing that would need a word): its pack, its 写作偏好 and its settings are the
    // default workspace's, taken; no name changed.
    await fs.rm(path.join(oldDefault, "report", "notes.txt"));
    await t.page.click(`${MINE} .mig-start`);
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "done", 60000), "开始迁移 on 我的文档: done", JSON.stringify(await cardOf(t)));
    const quiet = await t.page.evaluate(() => ({ summary: document.querySelector(".mig-card .mig-summary small")?.textContent ?? "", sentence: document.querySelector(".mig-card .mig-summary .mig-copy")?.dataset.sentence ?? "", backup: document.querySelector(".mig-card .mig-box.backup .mig-box-s")?.textContent ?? "" }));
    t.check(quiet.summary === "没有要留意的" && !quiet.sentence.includes("没带过来") && !quiet.backup.includes("只在备份里"), "迁移报告: 没有要留意的, nothing to install, nothing only in the backup", JSON.stringify(quiet));
    await t.page.mouse.move(4, 896);
    await shot(t, "done-default-light");
  } finally {
    await end();
    await fs.rm(zone, { recursive: true, force: true, maxRetries: 5 });
  }
}

// migrationLeftovers (0.5.2, docs/folders.md "What the migration left"): 我的文档 an old workspace whose exports/, tools/ and a
// document's materials/ stayed beside the documents (排查记录 3.1), migrated with 开始迁移. Its column (文档) then a card at its top,
// once: 迁移留下的旧资料 · 6 个文件 naming where; 收起来 takes those rows away (the documents and the user's README stay), the toast's
// 撤销 brings them and the card back; folded again, a file new to exports/ is listed all the same (exports/ again, holding it
// alone); a folded file opened by its address: its page, why the column leaves it out said once at the bottom and kept at the foot
// of the top bar's ··· beside 文件夹设置… (docs/workbench.md "A document's notices");
// the folder settings' switch 收起迁移留下的旧资料 on, turned off: the rows back, no card again (said once).
export async function migrationLeftovers(t, { waitFor, sideColumnMenu }) {
  const zone = path.join(t.root, "zone-leftovers");
  const mine = path.join(zone, "我的文档");
  await writeOldWorkspace(mine);
  const put = async (relative, text) => {
    const file = path.join(mine, ...relative.split("/"));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  };
  await put("exports/季度经营报告.html", "<!doctype html><title>导出</title><p>旧导出</p>\n");
  await put("exports/周会纪要.md", "# 周会纪要（导出）\n\n旧的导出件。\n");
  await put("tools/readme.md", "# 工具\n");
  await put("tools/config.json", "{}\n");
  await put("weekly/materials/source.json", "[1, 2]\n");
  await put("README.md", "# 我自己的说明\n");
  // No folder registered (the studio's own put aside): 我的文档 the default folder, an old workspace, at its first start.
  const end = await startUnified(t, mine, { fresh: true });
  try {
    await openUnified(t);
    const MINE = ".section.mig-mine .mig-note.mine";
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), MINE), 10000), "我的文档 an old workspace: the small card");
    await t.page.click(`${MINE} .mig-start`);
    t.check(await waitFor(t, async () => (await cardOf(t))?.status === "done", 60000), "开始迁移: done", JSON.stringify(await cardOf(t)));
    await t.page.keyboard.press("Escape");
    // ---------- the column's card, once ----------
    const NOTE = ".mig-note.leftovers-note";
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), NOTE), 20000), "the column's card: what the migration left");
    const folder = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.folder ?? null, NOTE);
    const COLUMN = `.section[data-folder="${folder}"]`;
    const said = await t.page.evaluate((selector) => ({ text: document.querySelector(selector)?.textContent ?? "", first: document.querySelector(selector)?.parentElement?.firstElementChild === document.querySelector(selector), fold: document.querySelector(`${selector} .leftovers-fold`)?.textContent, keep: document.querySelector(`${selector} .leftovers-keep`)?.textContent }), NOTE);
    t.check(said.text.includes("迁移留下的旧资料 · 6 个文件") && said.text.includes("exports/") && said.text.includes("tools/") && said.fold === "收起来" && said.keep === "不用", "迁移留下的旧资料 · 6 个文件, where, 收起来 and 不用", JSON.stringify(said));
    t.check(await t.page.evaluate(({ column, note }) => Boolean(document.querySelector(`${column} ${note}`)), { column: COLUMN, note: NOTE }), "in 我的文档's column, at its top", JSON.stringify(said));
    const rows = () => t.page.evaluate((column) => [...document.querySelectorAll(`${column} .row[data-path]`)].map((row) => row.dataset.path), COLUMN);
    const LEFT = ["exports", "tools", "report", "weekly"];
    const FORMAL = ["季度经营报告.html", "周会纪要.html", "README.md"];
    t.check(await waitFor(t, async () => { const now = await rows(); return [...LEFT, ...FORMAL].every((each) => now.includes(each)); }, 10000), "before: the old folders among the documents", JSON.stringify(await rows()));
    await shot(t, "leftovers-card-light");
    // ---------- 收起来, then 撤销 ----------
    await t.page.click(`${NOTE} .leftovers-fold`);
    const toastSays = () => t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");
    t.check(await waitFor(t, async () => (await toastSays()).includes("已收起 6 个迁移留下的文件"), 8000), "已收起 6 个迁移留下的文件, with 撤销", await toastSays());
    t.check(await waitFor(t, async () => { const now = await rows(); return LEFT.every((each) => !now.includes(each)) && FORMAL.every((each) => now.includes(each)); }, 10000), "收起来: the old folders gone, the documents and the README there", JSON.stringify(await rows()));
    t.check(await t.page.evaluate((selector) => !document.querySelector(selector), NOTE), "the card gone");
    await shot(t, "leftovers-folded-light");
    await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((button) => button.textContent === "撤销")?.click());
    t.check(await waitFor(t, async () => { const now = await rows(); return LEFT.every((each) => now.includes(each)); }, 10000), "撤销: listed again", JSON.stringify(await rows()));
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), NOTE), 10000), "and the card offered again");
    // ---------- folded again: a file new to exports/ listed all the same ----------
    await t.page.click(`${NOTE} .leftovers-fold`);
    t.check(await waitFor(t, async () => !(await rows()).includes("exports"), 10000), "folded again");
    await put("exports/新导出.md", "# 迁移以后才有的导出\n");
    t.check(await waitFor(t, async () => (await rows()).includes("exports"), 15000), "a file new to exports/: exports/ listed again", JSON.stringify(await rows()));
    await t.page.click(`${COLUMN} .row.folder-dir[data-path="exports"]`);
    t.check(await waitFor(t, async () => (await rows()).includes("exports/新导出.md"), 8000), "holding the new file", JSON.stringify(await rows()));
    t.check(!(await rows()).some((each) => each === "exports/周会纪要.md" || each === "exports/季度经营报告.html"), "and not the old ones", JSON.stringify(await rows()));
    // ---------- a folded file opened by its address: its page, the line saying why ----------
    const located = await t.page.evaluate(async ({ folder }) => {
      const { token } = await (await fetch("/__gallery/workspace/info")).json();
      const response = await fetch(`/~${folder}/__gallery/folder/locate`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ path: "exports/周会纪要.md" }) });
      return { status: response.status, body: await response.json() };
    }, { folder });
    t.check(located.status === 200 && located.body.doc?.unlisted === "leftover", "exports/周会纪要.md: its record kept, unlisted leftover", JSON.stringify(located));
    const hiddenId = located.body.doc?.id;
    await toastGone(t, waitFor);
    await watchToasts(t);
    await t.page.evaluate(({ folder, id }) => { location.hash = `#~${folder}/${id}`; }, { folder, id: hiddenId });
    let page = null;
    await waitFor(t, async () => {
      for (const frame of t.page.frames()) {
        if (frame.isDetached() || !frame.url().includes(`/generated/${hiddenId}.html`)) continue;
        if (await frame.evaluate(() => document.body?.textContent?.includes("旧的导出件") ?? false).catch(() => false)) page = frame;
      }
      return Boolean(page);
    }, 20000);
    t.check(Boolean(page), "its page opens, its words there");
    const WHY = "这是迁移时留在原处的旧资料，已经收起来了，侧栏不列它。";
    t.check(await waitFor(t, async () => (await toastsSeen(t)).some((one) => one.text === WHY), 8000), "said once at the bottom: left by the migration, folded away", JSON.stringify(await toastsSeen(t)));
    const more = await moreState(t);
    t.check(Boolean(more?.state?.includes(WHY)) && more.items.some((item) => item.label === "文件夹设置…"), "kept at the foot of the top bar's ···, 文件夹设置… there", JSON.stringify(more));
    await shot(t, "leftovers-opened-light");
    // ---------- the folder settings' switch: on; off lists them again, no card ----------
    await sideColumnMenu(t, await t.page.evaluate((column) => document.querySelector(`${column} > .sec-head`)?.dataset.column, COLUMN), "文件夹设置…");
    const SWITCH = '.folder-settings .comp-opt[data-key="leftovers"]';
    await t.page.waitForSelector(SWITCH, { timeout: 8000 });
    const look = await t.page.evaluate((selector) => { const node = document.querySelector(selector); return { on: node.getAttribute("aria-checked"), name: node.textContent, tip: node.dataset.tip ?? "" }; }, SWITCH);
    t.check(look.on === "true" && look.name.includes("收起迁移留下的旧资料") && look.tip.includes("链接和历史照常"), "收起迁移留下的旧资料: on, its tip", JSON.stringify(look));
    await shot(t, "leftovers-settings-light");
    await t.page.click(SWITCH);
    t.check(await waitFor(t, async () => { const now = await rows(); return ["tools", "report", "weekly"].every((each) => now.includes(each)); }, 10000), "off: listed again", JSON.stringify(await rows()));
    await t.press("Escape");
    await t.sleep(600);
    t.check(await t.page.evaluate((selector) => !document.querySelector(selector), NOTE), "no card again: said once");
    t.check(t.takeErrors().length === 0, "no page error");
  } finally {
    await end();
    await fs.rm(zone, { recursive: true, force: true, maxRetries: 5 });
  }
}
