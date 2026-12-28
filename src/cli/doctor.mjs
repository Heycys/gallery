import { existsSync, readFileSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { compareVersions } from "../shared/versions.mjs";
import { markerOf } from "../shared/places.mjs";
import { legacyWorkspaceSaid, legacyWorkspaceVariable } from "../migrations/legacy-env.mjs";
import { commandArguments } from "./arguments.mjs";
import { versionOf } from "./gallery.mjs";
import { copyBehind } from "./update-target.mjs";
import { canLevel, copiesNext, copiesSaid, desktopStatus, desktopUpgrade, distributionHere, galleryRun, installCommand, npmStatus, skillStates, upgradeRun, viaNpx } from "./updates.mjs";

// gallery doctor [--json] (./usage.mjs): is this machine ready for Gallery, in one command and one next
// step. Looked at, one line each: the Node it runs on (package.json's engines), this Gallery and what
// npm has newer (the update cache only: a stale one starts the background check gallery --version
// starts, and nothing here waits for it), the desktop app and npm's gallery when both are here at two
// versions (./update-target.mjs copyBehind), the Gallery skills installed where gallery skill install
// would write them or wrote them (./updates.mjs skillFolders: older or newer than this gallery; gallery
// --version brings the older ones that are no project's to its version by itself), whether Gallery's
// data folder can be written (or, when it is not made yet, the folder it would be made in), 我的文档 as it
// stands, the variable that named 0.4's workspace when it is set (read by no command now: ../migrations/legacy-env.mjs), and a Chrome
// or Edge for the pages that are looked at (GALLERY_BROWSER or the usual places). Each check is "好",
// "问题" (something to do) or "提示" (worth saying, nothing to do); the last line is the one thing to do first (下一步：) by the
// order of the list below, or 一切正常. Exit 0 when nothing is a 问题, 1 else. It reads and makes
// nothing but a file it writes into the data folder and takes away at once, to know that it can
// write there (gallery.mjs MAKES_NOTHING).
// The first thing to do, by priority: Node, the data folder, 我的文档 (an old workspace to migrate), the skill (older than this
// gallery: install it; newer: this gallery is the one to update), a newer Gallery on npm or the two copies' versions, the browser.
// --json: one object { ok, version, data, checks: [{ id, status ("ok", "problem" or "note"), text,
// ...the check's own fields }], next } (usage.mjs says the fields).
// The desktop app's own gallery (`desktop`: ./updates.mjs distributionHere) is updated by the user in the app (设置 › 检查更新…:
// ./updates.mjs desktopUpgrade), never by npm i -g beside it: its two lines that would name npm say that instead.

const REQUIRED = "22.13.0";
const NEW_SESSION = "然后开一个新的会话";

const unique = (list) => [...new Set(list)];

/** The checks of this machine as { id, status, text, … }, in the order they are said, and the one thing to do first (null when nothing is a problem). */
export async function examine({ version = versionOf(), env = process.env, cwd = process.cwd(), node = process.versions.node, npx = viaNpx(), desktop = distributionHere() === "desktop", browser = null, behind = npx ? null : copyBehind({ version, env }) } = {}) {
  const checks = [];
  const todo = []; // [priority, what to do] of each problem
  const make = (status, { id, text, ...own }) => ({ id, status, text, ...own });
  const problem = (check, priority, next) => {
    checks.push(make("problem", check));
    todo.push([priority, next]);
  };
  const fine = (check) => checks.push(make("ok", check));
  const note = (check) => checks.push(make("note", check));

  // Node.
  if (compareVersions(node, REQUIRED) < 0) {
    problem({ id: "node", version: node, required: `>=${REQUIRED}`, text: `Node ${node} is older than the ${REQUIRED} Gallery needs` }, 0, "装 Node 22.13 或更新的版本（https://nodejs.org 的 LTS），然后再运行这条命令");
  } else {
    fine({ id: "node", version: node, required: `>=${REQUIRED}`, text: `Node ${node}（要 ${REQUIRED} 以上）` });
  }

  // Gallery and npm's newer one.
  const npm = desktop ? desktopStatus(version, env) : npmStatus(version, { env, refresh: true });
  if (npm.newer) {
    const upgrade = desktop ? desktopUpgrade() : `问过用户后运行 ${upgradeRun(npm.latest, npx)}，${NEW_SESSION}`;
    problem({ id: "gallery", version, latest: npm.latest, text: `Gallery ${version}，${desktop ? "桌面版" : "npm 上"}有新版 ${npm.latest}` }, 3, upgrade);
  } else if (desktop) {
    note({ id: "gallery", version, latest: npm.latest ?? null, text: `Gallery ${version}（桌面版，运行 gallery update --check 检查更新）` });
  } else if (npm.off) {
    note({ id: "gallery", version, latest: null, text: `Gallery ${version}（没有查 npm：GALLERY_NO_UPDATE_CHECK、CI 或 NO_UPDATE_NOTIFIER 设了）` });
  } else if (npm.latest) {
    fine({ id: "gallery", version, latest: npm.latest, text: `Gallery ${version}（npm 上最新的是 ${npm.latest}，没有更新的）` });
  } else {
    note({ id: "gallery", version, latest: null, text: `Gallery ${version}（还不知道 npm 上有没有新版：后台正在查，下次 gallery doctor 就有答案）` });
  }

  // The desktop app and npm's gallery at two versions: said only then, and a problem only where something can be done about it.
  if (behind) {
    const copies = { id: "copies", desktop: behind.copy === "desktop" ? behind.version : behind.to, npm: behind.copy === "npm" ? behind.version : behind.to, text: copiesSaid(behind) };
    if (canLevel(behind, env)) problem(copies, 3, copiesNext(behind));
    else note({ ...copies, text: `${copies.text}（桌面版有这一版的安装包以后，它自己会提示更新）` });
  }

  // The skills.
  const skills = skillStates(version, { env, cwd });
  if (skills.length === 0) {
    note({ id: "skill", installed: [], text: "没有找到装好的 Gallery 技能（gallery skill install 装一份；技能在别处加载的，不用管这一条）" });
  } else {
    const rows = skills.map(({ folder, project, made, older }) => ({ folder, project, version: made, older: older && (!made || compareVersions(made, version) < 0), newer: Boolean(made) && compareVersions(made, version) > 0 }));
    const old = rows.filter((row) => row.older);
    const ahead = rows.filter((row) => row.newer);
    const said = (row) => `${row.folder} 是${row.version ? ` Gallery ${row.version} ` : "旧版 Gallery（没写版本）"}的`;
    const text = rows.map((row) => `${said(row)}${row.older ? `，比这个 gallery ${version} 旧` : row.newer ? `，比这个 gallery ${version} 新` : "，和这个 gallery 一样新"}`).join("；");
    if (old.length) {
      const commands = unique(skills.filter((state, index) => rows[index].older).map((state) => installCommand(state, version, npx)));
      problem({ id: "skill", installed: rows.map(({ newer, ...row }) => row), text: `技能 ${text}` }, 2, `运行 ${commands.join("，再运行 ")}，${NEW_SESSION}`);
    } else if (ahead.length) {
      const newest = ahead.map((row) => row.version).sort((a, b) => compareVersions(b, a))[0];
      problem({ id: "skill", installed: rows.map(({ newer, ...row }) => row), text: `技能 ${text}` }, 2, desktop ? `告诉用户在 Gallery 的「设置 › 关于 Gallery」里点「检查更新」，把 Gallery 桌面版升到技能的版本（${newest} 或更新的；不要用 npm 另装一套 Gallery），${NEW_SESSION}` : `问过用户后运行 ${npx ? galleryRun("skill install", newest, true) : "gallery update"}，把 gallery 升到技能的版本，${NEW_SESSION}`);
    } else {
      fine({ id: "skill", installed: rows.map(({ newer, ...row }) => row), text: `技能 ${text}` });
    }
  }

  await folderChecks({ env, problem, fine, note });

  // A Chrome or Edge: gallery check pictures the cards and whole blocks with it.
  const found = browser === null ? await findBrowserHere(env) : browser;
  if (found.path) {
    fine({ id: "browser", path: found.path, text: `浏览器 ${found.path}` });
  } else {
    problem({ id: "browser", path: null, text: `浏览器：${found.why}` }, 4, "装 Chrome 或 Edge，或用 GALLERY_BROWSER=<浏览器的可执行文件> 指一个；装不了的话，gallery check 会说一次 UNVERIFIED，交付时告诉用户卡片和整体块的排版没有看过");
  }

  const first = todo.sort((a, b) => a[0] - b[0])[0]?.[1] ?? null;
  return { checks, next: first, ok: todo.length === 0 };
}

// 5a (no workspace): Gallery's data folder can be written (what every command and the server keep there),
// 我的文档 as it stands (./own-workspace.mjs myDocumentsState: registered, not made yet, an old workspace to migrate, removed by the
// user, refused at the first start, or never registered at this path), and
// the variable that named 0.4's workspace when it is set, which no command reads any more (../migrations/legacy-env.mjs).
async function folderChecks({ env, problem, fine, note }) {
  const { dataDirectory } = await import("../shared/gallery-paths.mjs");
  const data = dataDirectory({ env });
  const spot = await writable(data);
  if (!spot.writable) problem({ id: "data", path: data, exists: spot.exists, writable: false, text: `Gallery 的数据文件夹 ${data} 写不进去${spot.code ? `（${spot.code}）` : ""}` }, 1, "让 Gallery 能写它的数据文件夹（Agent 的沙盒常挡住：请用户放行），或用 GALLERY_DATA_DIR 指一个能写的文件夹");
  else fine({ id: "data", path: data, exists: spot.exists, writable: true, text: `Gallery 的数据文件夹 ${data} ${spot.exists ? "可以写" : "还没建，写得进去"}` });
  const { myDocumentsState, notListedSaid } = await import("./own-workspace.mjs");
  const facts = myDocumentsState({ env });
  const { root, state } = facts;
  if (state === "registered") fine({ id: "documents", path: root, state, text: `我的文档：${root}` });
  else if (state === "coming") fine({ id: "documents", path: root, state, text: `我的文档：${root}（还没建，Gallery 第一次启动时建好）` });
  else if (state === "old") problem({ id: "documents", path: root, state, text: `我的文档 ${root} 还是旧版 Gallery 的工作区（0.4 的格式）` }, 1.5, `运行 gallery migrate "${root}" 看迁移计划，问过用户后照它说的迁移（迁成单个 .html 的文档）`);
  else note({ id: "documents", path: root, state, ...(facts.reason ? { reason: facts.reason } : {}), text: `我的文档：${notListedSaid(facts)}；gallery folder list 列出别的文件夹，新文档放进其中一个` });
  // The variable as the user set it (no command sets it any more: 5a-G).
  const variable = legacyWorkspaceVariable(env);
  if (variable) note({ id: "workspace-variable", value: variable, text: legacyWorkspaceSaid(variable) });
}

/** A Chrome or Edge: { path } or { path: null, why }. */
async function findBrowserHere(env) {
  const { findBrowser } = await import("../transfer/browser.mjs");
  const found = findBrowser();
  if (!found) return { path: null, why: "找不到 Chrome 或 Edge（gallery check 给卡片和整体块拍图要用）" };
  if (env.GALLERY_BROWSER && !existsSync(found)) return { path: null, why: `GALLERY_BROWSER 指的 ${found} 不存在` };
  return { path: found };
}

/**
 * Whether the folder `root` (Gallery's data folder) can be written: { exists, writable, code, foreign }. A folder is tried by
 * a file made in it and taken away; one not made yet by the same in the nearest folder above that is
 * there (where the first command makes it). `foreign`: its gallery.json is another program's ("ours") or
 * no JSON ("json"), which every command refuses.
 */
export async function writable(root) {
  const exists = existsSync(root);
  let folder = path.resolve(root);
  while (!existsSync(folder) && path.dirname(folder) !== folder) folder = path.dirname(folder);
  try {
    if (!statSync(folder).isDirectory()) return { exists, writable: false, code: "ENOTDIR" };
    const probe = path.join(folder, `.gallery-doctor-${process.pid}.tmp`);
    await fs.writeFile(probe, "", { flag: "wx" });
    await fs.rm(probe, { force: true });
  } catch (error) {
    return { exists, writable: false, code: error.code ?? error.message };
  }
  if (!exists) return { exists, writable: true };
  let text = null;
  try {
    text = readFileSync(path.join(root, "gallery.json"), "utf8");
  } catch {}
  if (text !== null) {
    const marker = markerOf(text);
    if (!marker.reads) return { exists, writable: true, foreign: "json" };
    if (!marker.ours) return { exists, writable: true, foreign: "ours" };
  }
  return { exists, writable: true };
}

export async function run(argv, context = {}) {
  const { options } = commandArguments({ options: ["--json"], argv });
  const version = context.version ?? versionOf();
  const { checks, next, ok } = await examine({ version });
  if (options.has("--json")) {
    const { dataDirectory } = await import("../shared/gallery-paths.mjs");
    console.log(JSON.stringify({ ok, version, data: dataDirectory(), checks, next }, null, 2));
  } else {
    for (const check of checks) console.log(`${{ ok: "好    ", problem: "问题  ", note: "提示  " }[check.status]}${check.text}`);
    console.log(next ? `下一步：${next}` : "一切正常。");
  }
  if (!ok) process.exitCode = 1;
}
