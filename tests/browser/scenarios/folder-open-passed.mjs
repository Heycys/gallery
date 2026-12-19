import fs from "node:fs/promises";
import path from "node:path";
import { pageLink } from "../../../src/shared/page-links.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// A3 of the workbench plan (docs/folders.md "Opened by path"), in the real browser. folderOpenPassed: a folder's scan exclusions
// say what its column lists, never what opens by its path. logs/run.md (.gitignore's), .claude/plan.md (a dot folder),
// node_modules/pkg/README.md (a dependency) and .git/config (a version store's: read only) each opened by its address, its page
// drawn, the workbench's line on top of it saying why the column does not list it, no row of it nor of its folder in the sidebar;
// an Agent's edit of logs/run.md on its page; each kept through 刷新 (the whole folder read again: the same file id); .claude's
// plan renamed while its page is open: the same file id at its new name; a junction to a folder outside refused (404 "passed");
// a kind the folder's settings hide made from the ＋'s menu all the same, opened at once, the line saying where it can be seen
// (文件夹设置…).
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
// The workbench's line on top of the open document: { why, words, action } or null.
const noteShown = (t) => t.page.evaluate(() => {
  const note = document.querySelector(".main .unlisted-note");
  return note ? { why: note.getAttribute("data-unlisted"), words: note.querySelector(".unlisted-words")?.textContent ?? "", action: note.querySelector(".unlisted-action")?.textContent ?? null } : null;
});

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

  // logs/run.md: its page (Markdown edits), the line on top, no row of it or of logs/ in the sidebar.
  await open("logs/run.md", "run");
  let frame = await frameOf(t, waitFor, ids["logs/run.md"], "html[data-ge-editing]", 20000);
  t.check(Boolean(frame), "logs/run.md: its page, editing");
  t.check(await waitFor(t, async () => (await noteShown(t))?.why === "gitignore", 8000), "the line on top: .gitignore", JSON.stringify(await noteShown(t)));
  t.check((await noteShown(t))?.words.includes(".gitignore 写了 logs"), "its words name logs", JSON.stringify(await noteShown(t)));
  t.check(!(await rowOf("logs/run.md")) && !(await rowOf("logs")), "no row of it, nor of its folder");
  await shot(t, "gitignore");
  // An Agent's edit: on its page.
  await t.sleep(300);
  await fs.writeFile(path.join(root, "logs", "run.md"), "# 运行记录\n\n第一次运行。\n\n第二次运行（Agent 写的）。\n");
  t.check(await waitFor(t, async () => (await frame?.evaluate(() => document.body.textContent.includes("第二次运行（Agent 写的）")).catch(() => false)) || false, 15000), "an Agent's edit on its page");

  // .git/config: read only, the text page saying so, the line on top too.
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
  t.check(await waitFor(t, async () => (await noteShown(t))?.why === "vcs", 8000), "the line on top: a version store's", JSON.stringify(await noteShown(t)));
  await shot(t, "vcs");

  // .claude/plan.md and node_modules/pkg/README.md: opened, the line on top.
  await open("node_modules/pkg/README.md", "README");
  t.check(Boolean(await frameOf(t, waitFor, ids["node_modules/pkg/README.md"], "html[data-ge-editing]", 20000)), "node_modules/pkg/README.md: its page");
  t.check(await waitFor(t, async () => (await noteShown(t))?.why === "dependency", 8000), "the line on top: a dependency's folder", JSON.stringify(await noteShown(t)));
  await open(".claude/plan.md", "plan");
  frame = await frameOf(t, waitFor, ids[".claude/plan.md"], "html[data-ge-editing]", 20000);
  t.check(Boolean(frame), ".claude/plan.md: its page");
  t.check(await waitFor(t, async () => (await noteShown(t))?.why === "dot", 8000), "the line on top: a dot folder", JSON.stringify(await noteShown(t)));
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
  t.check(await waitFor(t, async () => (await noteShown(t))?.why === "hidden", 10000), "opened at once, the line on top: hidden by the settings", JSON.stringify(await noteShown(t)));
  t.check((await noteShown(t))?.action === "文件夹设置…", "its 文件夹设置… beside it");
  t.check(!(await rowOf("未命名.csv")), "no row of it in the sidebar");
  t.check(!(await t.page.evaluate(() => Boolean(document.querySelector(".row-rename")))), "no rename box (no row)");
  await shot(t, "hidden");
}
