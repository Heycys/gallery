import fs from "node:fs/promises";
import path from "node:path";
import { pageLink } from "../../../src/shared/page-links.mjs";
import { addByCommand } from "./folder-sidebar.mjs";
import { moreState, pageUnderBar, toastsSeen, watchToasts } from "./doc-notices.mjs";

// A3 of the workbench plan (docs/folders.md "Opened by path"), in the real browser. folderOpenPassed: a folder's scan exclusions
// say what its column lists, never what opens by its path. logs/run.md (.gitignore's), .claude/plan.md (a dot folder),
// node_modules/pkg/README.md (a dependency) and .git/config (a version store's: read only) each opened by its address, its page
// drawn, the workbench saying why the column does not list it (since 0.5.2, docs/workbench.md "A document's notices": once at the
// bottom and at the foot of the top bar's ···, no line over the page), no row of it nor of its folder in the sidebar;
// an Agent's edit of logs/run.md on its page; each kept through 刷新 (the whole folder read again: the same file id); .claude's
// plan renamed while its page is open: the same file id at its new name; a junction to a folder outside refused (404 "passed");
// a kind the folder's settings hide made from the ＋'s menu all the same, opened at once, said where it can be seen (文件夹设置…
// in its ···).
// GALLERY_A3_SHOTS=<folder> takes the pictures of the change (light and dark).

const SHOTS = process.env.GALLERY_A3_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(500);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-light.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(600);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-dark.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
};

const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const exists = (file) => fs.stat(file).then(() => true, () => false);
const post = (t, folder, route, body) => t.page.evaluate(async ({ folder, route, body }) => {
  const { token } = await (await fetch("/__gallery/workspace/info")).json();
  const response = await fetch(`/~${folder}${route}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}, { folder, route, body });
const docOf = (t, folder, id) => t.page.evaluate(async ({ folder, id }) => (await (await fetch(`/~${folder}/__gallery/folder/doc?id=${encodeURIComponent(id)}`)).json()).doc ?? null, { folder, id });
// The frame of document `id` once `ready` is in it, or null.
const frameOf = async (t, waitFor, id, ready, timeout = 15000) => {
  let found = null;
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/generated/${id}.html`) || frame.isDetached()) continue;
      if (await frame.evaluate((selector) => Boolean(document.querySelector(selector)), ready).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return found;
};
// How many toasts said words holding `part`.
const saidTimes = async (t, part) => (await toastsSeen(t)).filter((one) => one.text.includes(part)).length;
// Said of the open document (`part` of its words): once at the bottom, at the foot of its ··· (and `items` there), no line over its
// page; { ok, said } for the check.
const saidOf = async (t, waitFor, part, items = []) => {
  const once = await waitFor(t, async () => (await saidTimes(t, part)) === 1, 10000);
  const more = await moreState(t);
  const under = await pageUnderBar(t);
  const ok = once && Boolean(more?.state?.includes(part)) && items.every((label) => more.items.some((item) => item.label === label)) && under;
  return { ok, said: JSON.stringify({ toasts: await toastsSeen(t), more, under }) };
};

export async function folderOpenPassed(t, context) {
  const { waitFor } = context;
  const root = path.join(t.root, "open-passed");
  await write(path.join(root, ".gitignore"), "logs/\n");
  await write(path.join(root, "README.md"), "# 说明\n\n列出的一篇。\n");
  await write(path.join(root, "logs", "run.md"), "# 运行记录\n\n第一次运行。\n");
  await write(path.join(root, ".claude", "plan.md"), "# 计划\n\n- 第一步\n");
  await write(path.join(root, "node_modules", "pkg", "README.md"), "# pkg\n\nA package's readme.\n");
  await write(path.join(root, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n");
  const folder = { root, id: null };
  await context.openHome(t);
  await watchToasts(t);
  t.check((await addByCommand(t, context.workbenchPost, folder)).status === 200, "a folder");
  const head = `.sec-head[data-folder="${folder.id}"]`;
  await t.page.waitForSelector(head, { timeout: 10000 });
  const rowOf = (relative) => t.page.evaluate(({ folder, relative }) => Boolean(document.querySelector(`.section[data-folder="${folder}"] .row[data-path="${relative}"]`)), { folder: folder.id, relative });
  t.check(await waitFor(t, () => rowOf("README.md"), 10000), "the listed one in the sidebar");

  // Each opened by its path (as gallery open asks): its facts say why the column does not list it.
  const ids = {};
  for (const [relative, why] of [["logs/run.md", "gitignore"], [".claude/plan.md", "dot"], ["node_modules/pkg/README.md", "dependency"], [".git/config", "vcs"]]) {
    const found = await post(t, folder.id, "/__gallery/folder/locate", { path: relative });
    t.check(found.status === 200 && found.body.doc?.unlisted === why, `${relative}: opened by its path, unlisted ${why}`, JSON.stringify(found));
    ids[relative] = found.body.doc?.id;
  }
  const open = async (relative, title) => {
    await t.page.goto(`${t.home()}#~${folder.id}/${pageLink({ slug: ids[relative], title })}`, { waitUntil: "load" });
  };

  // logs/run.md: its page (Markdown edits), why said, no row of it or of logs/ in the sidebar.
  await open("logs/run.md", "run");
  let frame = await frameOf(t, waitFor, ids["logs/run.md"], "html[data-ge-editing]", 20000);
  t.check(Boolean(frame), "logs/run.md: its page, editing");
  const gitignore = await saidOf(t, waitFor, ".gitignore 写了 logs，侧栏不列这个文件夹里的文件。");
  t.check(gitignore.ok, "said: .gitignore, naming logs", gitignore.said);
  t.check(!(await rowOf("logs/run.md")) && !(await rowOf("logs")), "no row of it, nor of its folder");
  await shot(t, "gitignore");
  // An Agent's edit: on its page.
  await t.sleep(300);
  await fs.writeFile(path.join(root, "logs", "run.md"), "# 运行记录\n\n第一次运行。\n\n第二次运行（Agent 写的）。\n");
  t.check(await waitFor(t, async () => (await frame?.evaluate(() => document.body.textContent.includes("第二次运行（Agent 写的）")).catch(() => false)) || false, 15000), "an Agent's edit on its page");

  // .git/config: read only, the text page saying so, why it is not listed said too.
  await open(".git/config", "config");
  frame = await frameOf(t, waitFor, ids[".git/config"], ".cm-content", 20000);
  t.check(Boolean(frame), ".git/config: its text page");
  const gitPage = await frame?.evaluate(() => {
    const content = document.querySelector(".cm-content");
    return content?.getAttribute("aria-readonly") === "true" || content?.getAttribute("contenteditable") === "false";
  }).catch(() => null);
  t.check(gitPage === true, "its text read only");
  // The page's reason in the top bar's 只读 (its tip: the text page's whySaid, "vcs").
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector(".tb-readonly")?.getAttribute("data-tip")?.includes("版本库") ?? false), 8000), "只读 in the top bar, its tip saying why", await t.page.evaluate(() => document.querySelector(".tb-readonly")?.getAttribute("data-tip") ?? "none"));
  const vcs = await saidOf(t, waitFor, ".git 是版本库自己的文件夹");
  t.check(vcs.ok, "said: a version store's", vcs.said);
  await shot(t, "vcs");

  // .claude/plan.md and node_modules/pkg/README.md: opened, why said. 减少通知 on for the second: nothing said at the bottom (a
  // routine notice), its ··· saying why all the same.
  const quiet = (on) => t.page.evaluate((on) => {
    const key = "gallery:preferences";
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), quietNotices: on }));
  }, on);
  await quiet(true);
  await open("node_modules/pkg/README.md", "README");
  t.check(Boolean(await frameOf(t, waitFor, ids["node_modules/pkg/README.md"], "html[data-ge-editing]", 20000)), "node_modules/pkg/README.md: its page");
  await t.sleep(1000);
  const dependency = await moreState(t);
  t.check((await saidTimes(t, "node_modules 是依赖")) === 0 && Boolean(dependency?.state?.includes("node_modules 是依赖、构建输出一类的文件夹")) && (await pageUnderBar(t)), "减少通知: a dependency's folder not said at the bottom, its ··· saying why", JSON.stringify({ toasts: await toastsSeen(t), dependency }));
  await quiet(false);
  await open(".claude/plan.md", "plan");
  frame = await frameOf(t, waitFor, ids[".claude/plan.md"], "html[data-ge-editing]", 20000);
  t.check(Boolean(frame), ".claude/plan.md: its page");
  const dot = await saidOf(t, waitFor, ".claude 是以点开头的文件夹");
  t.check(dot.ok, "said: a dot folder", dot.said);
  await shot(t, "dot");

  // 刷新 (the folder read again): each kept, the same file id, unlisted still.
  t.check((await post(t, folder.id, "/__gallery/folder/refresh", {})).status === 200, "the folder read again");
  for (const relative of Object.keys(ids)) {
    const again = await post(t, folder.id, "/__gallery/folder/locate", { path: relative });
    t.check(again.body.doc?.id === ids[relative] && Boolean(again.body.doc?.unlisted), `${relative}: kept through 刷新`, JSON.stringify(again.body));
  }

  // .claude/plan.md renamed while its page is open: the same file id at its new name.
  await t.sleep(500);
  await fs.rename(path.join(root, ".claude", "plan.md"), path.join(root, ".claude", "plan-2.md"));
  t.check(await waitFor(t, async () => (await docOf(t, folder.id, ids[".claude/plan.md"]))?.path === ".claude/plan-2.md", 15000), "renamed: the same file id at its new name", JSON.stringify(await docOf(t, folder.id, ids[".claude/plan.md"])));

  // A junction to a folder outside: refused, the one "passed" left.
  const outside = path.join(t.root, "open-passed-outside");
  await write(path.join(outside, "secret.md"), "# 外面的\n");
  await fs.symlink(outside, path.join(root, "linked"), "junction");
  const out = await post(t, folder.id, "/__gallery/folder/locate", { path: "linked/secret.md" });
  t.check(out.status === 404 && out.body.reason === "passed", "a junction out of the folder: refused", JSON.stringify(out));

  // A kind the settings hide, made from the ＋'s menu: made, opened at once, the line saying where it shows.
  t.check((await post(t, folder.id, "/__gallery/folder/settings", { hidden: ["csv"] })).status === 200, "csv hidden");
  const plus = `${head} .row-act[aria-label="在这个文件夹里新建文档"]`;
  await waitFor(t, async () => {
    if (await exists(path.join(root, "未命名.csv"))) return true;
    await t.page.evaluate((selector) => document.querySelector(selector)?.click(), plus);
    await t.page.waitForSelector(".menu-item", { timeout: 5000 }).catch(() => {});
    await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "新建其他…")?.click());
    await t.page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 }).catch(() => {});
    await t.page.evaluate(() => [...document.querySelectorAll(".menu-sub .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "表格（CSV）")?.click());
    return waitFor(t, () => exists(path.join(root, "未命名.csv")), 6000);
  }, 25000);
  t.check(await exists(path.join(root, "未命名.csv")), "a hidden kind: made");
  const hidden = await saidOf(t, waitFor, "文件夹设置的「显示的格式」里没有这种文件", ["文件夹设置…"]);
  t.check(hidden.ok, "opened at once, said: hidden by the settings, 文件夹设置… in its ···", hidden.said);
  t.check(!(await rowOf("未命名.csv")), "no row of it in the sidebar");
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".row-rename")))), "no rename box (no row)");
  await shot(t, "hidden");
}
