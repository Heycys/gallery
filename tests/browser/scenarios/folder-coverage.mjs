import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// ① of the file tree's plan (docs/folders.md "Scanning", What a read did not reach), in the real browser. folderCoverage: a folder of
// more than 20,000 folders (A of 20,500, a document in the last of them; Z/last.md), 20,000 all a read went through until 0.5.4: previewed
// in 添加文件夹…'s card (counted within its second, or not at all: no line of its own either way), added; once its read is done its column
// lists A and Z and says nothing under them, the last of A's folders opens on its document, 搜索文档 finds it, says nothing of folders not
// read and asks no more; 全部文件 lists Z. Where the rights can be set (win32): a subfolder it may not read, said (有 1 个文件夹没有权限读取,
// work/private in its tip), the folder above it no number (N+ before 0.5.2); read again once it may, the line gone; a root it may not
// read says 没有权限读取这个文件夹, not that it is empty.

const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const user = os.userInfo().username;
const deny = (target) => execFileSync("icacls", [target, "/deny", `${user}:(RD)`], { stdio: "ignore" });
const allow = (target) => execFileSync("icacls", [target, "/remove:d", user], { stdio: "ignore" });
const ask = (t, folder, route, method = "GET") => t.page.evaluate(async ({ folder, route, method }) => {
  const { token } = await (await fetch("/__gallery/workspace/info")).json();
  const response = await fetch(`/~${folder}${route}`, { method, headers: method === "POST" ? { "Content-Type": "application/json", "X-Gallery-Token": token } : {}, body: method === "POST" ? "{}" : undefined });
  return { status: response.status, body: await response.json().catch(() => null) };
}, { folder, route, method });
// What the column of folder `id` says at the end of its first level: the gaps' lines, the one of a level being read, the empty one.
const columnSays = (t, id) => t.page.evaluate((section) => {
  const node = document.querySelector(section);
  return {
    gaps: [...(node?.querySelectorAll(".folder-gaps") ?? [])].map((line) => ({ kind: line.dataset.kind, text: line.textContent, tip: line.dataset.tip ?? null, sub: line.dataset.sub ?? null, seen: Boolean(line.offsetParent) })),
    pending: node?.textContent.includes("正在读取文件夹…") ?? false,
    empty: node?.textContent.includes("这里没有 Gallery 能打开的文件") ?? false,
  };
}, `.section[data-folder="${id}"]`);

export async function folderCoverage(t, { openHome, waitFor, workbenchPost, sideColumnMenu }) {
  const many = path.join(t.root, "coverage-many");
  const seed = { root: path.join(t.root, "coverage-seed"), id: null };
  const denied = [];
  try {
    await write(path.join(seed.root, "seed.md"), "# 种子\n");
    await write(path.join(many, "A", "first.md"), "# first\n\n第一篇。\n");
    await write(path.join(many, "Z", "last.md"), "# last\n\n最后一篇。\n");
    const started = Date.now();
    const names = Array.from({ length: 20_500 }, (_, at) => `d${String(at).padStart(5, "0")}`);
    const deepest = names.at(-1);
    for (let at = 0; at < names.length; at += 500) await Promise.all(names.slice(at, at + 500).map((name) => fs.mkdir(path.join(many, "A", name))));
    await write(path.join(many, "A", deepest, "farthest.md"), "# farthest\n\n最远的一篇。\n");
    t.check(true, `${names.length} folders made in ${Date.now() - started} ms`);
    await openHome(t);
    t.check((await addByCommand(t, workbenchPost, seed)).status === 200, "a folder to open the card from");
    await t.page.waitForSelector(`.section[data-folder="${seed.id}"] .row.folder-doc[data-path="seed.md"]`, { timeout: 15000 });

    // 添加文件夹…'s card: no line under the count.
    await sideColumnMenu(t, seed.id, "添加文件夹…");
    const box = '.folder-form-one input[name="path"]';
    await t.page.waitForSelector(box, { timeout: 5000 });
    await t.page.evaluate((selector) => { const input = document.querySelector(selector); input.focus(); input.select(); }, box);
    const counted = t.page.waitForResponse((response) => response.url().includes("/__gallery/workspace/folder-preview"), { timeout: 30000 });
    await t.page.keyboard.type(many);
    const card = () => t.page.evaluate(() => {
      const node = document.querySelector(".folder-form-one");
      const cut = node?.querySelector(".folder-preview-note.folder-cut");
      return { count: node?.querySelector(".folder-preview")?.textContent ?? null, tip: node?.querySelector(".folder-preview")?.dataset.tip ?? null, cut: cut?.textContent ?? null, seen: Boolean(cut?.offsetParent) && (cut?.getBoundingClientRect().height ?? 0) > 0 };
    });
    // Counted within its second (a fast disk), or not: then the card says nothing of the folder.
    if ((await (await counted).json()).counted !== false) {
      t.check(await waitFor(t, async () => (await card()).count !== null, 10000), "counted within its second", JSON.stringify(await card()));
      t.check((await card()).cut === null, "nothing said missing", JSON.stringify(await card()));
    } else {
      await t.sleep(300);
      t.check(await t.page.evaluate(() => !document.querySelector(".folder-form-one .folder-preview-box, .folder-form-one .link-error")), "not counted within a second: the card says nothing", JSON.stringify(await card()));
    }
    await t.page.click(".folder-form-one .folder-confirm");
    t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".folder-form-one")), 10000), "added: the card closes");
    const registered = JSON.parse(await fs.readFile(path.join(t.root, "data", "folders.json"), "utf8"));
    const found = (registered.folders ?? []).find((entry) => path.resolve(entry.root ?? "").toLowerCase() === path.resolve(many).toLowerCase())?.id ?? null;
    const id = found ? `fp-${found}` : null;
    t.check(Boolean(id), "registered", JSON.stringify(registered).slice(0, 400));
    const section = `.section[data-folder="${id}"]`;

    // Its column: A and Z listed at once, and once every folder is read nothing under them, never 这里没有….
    const tree = async (dir = "") => (await ask(t, id, `/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).body;
    const row = (at, kind = "folder-dir") => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), `${section} .row.${kind}[data-path="${at}"]`);
    t.check(await waitFor(t, async () => (await row("A")) && (await row("Z")), 30000), "A and Z listed");
    t.check(await waitFor(t, async () => (await tree())?.coverage?.state === "complete", 90000), "every folder read", JSON.stringify((await tree())?.coverage));
    const level = await tree();
    t.check(Array.isArray(level.folders) && Array.isArray(level.documents) && !("pending" in level) && level.folders.every((folder) => !folder.partial), "the tree: its old fields, no folder of it partial", JSON.stringify(level).slice(0, 400));
    await t.sleep(500);
    const said = await columnSays(t, id);
    t.check(!said.gaps.length && !said.pending && !said.empty, "the column says nothing of folders not read, not pending, not said empty", JSON.stringify(said));
    const last = await tree(`A/${deepest}`);
    t.check(last.documents?.length === 1 && last.documents[0].name === "farthest.md", "the last of A's folders opens on its document", JSON.stringify(last).slice(0, 300));

    // 搜索文档: finds it, says nothing of folders not read, and asks no more.
    let searches = 0;
    const counting = (request) => { if (/\/__gallery\/workspace\/search\?/.test(request.url())) searches++; };
    await t.page.evaluate(() => document.querySelector(".sb-search").click());
    await t.page.waitForSelector(".search-bar input", { timeout: 5000 });
    await t.page.type(".search-bar input", "farthest");
    const hits = () => t.page.evaluate(() => [...document.querySelectorAll(".search-item")].map((item) => item.textContent));
    t.check(await waitFor(t, async () => (await hits()).some((text) => text.includes("farthest")), 30000), "the search finds the farthest document", JSON.stringify(await hits()));
    await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".search-bar .search-wait")), 60000);
    await t.sleep(1500);
    t.check((await t.page.evaluate(() => document.querySelector(".search-partial")?.textContent ?? null)) === null, "and says nothing of folders not read");
    t.page.on("request", counting);
    await t.sleep(3000);
    t.page.off("request", counting);
    t.check(searches === 0, `its asking ended (${searches} asked in 3 s)`);
    t.check(!(await t.page.evaluate(() => [...document.querySelectorAll(".search-bar .search-wait")].some((node) => node.textContent.includes("结果不完整") || node.textContent.includes("还在读取")))), "not said to be still reading");
    await t.press("Escape");

    // 全部文件: Z listed.
    await sideColumnMenu(t, id, "显示全部文件");
    const zRow = () => t.page.evaluate((section) => [...document.querySelectorAll(`${section} .row.entry-dir .row-title`)].some((title) => title.textContent === "Z"), section);
    t.check(await waitFor(t, zRow, 15000), "全部文件 lists Z");
    await t.page.evaluate((id) => document.querySelector(`.section[data-folder="${id}"] .sb-extras`)?.click(), id); // 隐藏文件: 文档 again

    if (process.platform === "win32") {
      // A subfolder it may not read: said by its path, the folder above it N+; read again once it may: the line gone.
      const shut = { root: path.join(t.root, "coverage-shut"), id: null };
      await write(path.join(shut.root, "a.md"), "# a\n");
      await write(path.join(shut.root, "work", "open.md"), "# open\n");
      await write(path.join(shut.root, "work", "private", "secret.md"), "# secret\n");
      t.check((await addByCommand(t, workbenchPost, shut)).status === 200, "a second folder");
      const shutSection = `.section[data-folder="${shut.id}"]`;
      t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), `${shutSection} .row.folder-dir[data-path="work"]`), 15000), "its rows");
      const target = path.join(shut.root, "work", "private");
      deny(target);
      denied.push(target);
      t.check((await ask(t, shut.id, "/__gallery/folder/refresh", "POST")).status === 200, "刷新");
      t.check(await waitFor(t, async () => (await columnSays(t, shut.id)).gaps.length > 0, 15000), "the folder it may not read said", JSON.stringify(await columnSays(t, shut.id)));
      const shutSaid = await columnSays(t, shut.id);
      t.check(shutSaid.gaps.length === 1 && shutSaid.gaps[0].kind === "denied" && shutSaid.gaps[0].text === "有 1 个文件夹没有权限读取" && shutSaid.gaps[0].tip === "work/private", "有 1 个文件夹没有权限读取, work/private in its tip", JSON.stringify(shutSaid));
      // (0.5.2: a folder row has no count, its 2+ and the tip 列出了 2 篇，下面还有没读到的文件夹 gone; the line above says it)
      const count = () => t.page.evaluate((selector) => document.querySelector(selector)?.textContent ?? null, `${shutSection} .row.folder-dir[data-path="work"] .row-count`);
      t.check((await count()) === null, "the folder above it: no number", String(await count()));
      allow(target);
      denied.pop();
      t.check((await ask(t, shut.id, "/__gallery/folder/refresh", "POST")).status === 200, "刷新 again");
      t.check(await waitFor(t, async () => (await columnSays(t, shut.id)).gaps.length === 0, 15000), "may read it again: the line gone", JSON.stringify(await columnSays(t, shut.id)));
      t.check((await count()) === null, "and none once it reads it again", String(await count()));

      // A root it may not read: refused as it is added; added, then denied and read again: said so, never empty.
      const locked = { root: path.join(t.root, "coverage-locked"), id: null };
      await write(path.join(locked.root, "a.md"), "# a\n");
      deny(locked.root);
      denied.push(locked.root);
      const refused = await addByCommand(t, workbenchPost, locked);
      t.check(refused.status !== 200 && refused.body?.message === "找不到这个文件夹，或者读不了它", "a folder it may not read: not added, said why", JSON.stringify(refused.body));
      allow(locked.root);
      denied.pop();
      t.check((await addByCommand(t, workbenchPost, locked)).status === 200, "added while it may be read");
      t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), `.section[data-folder="${locked.id}"] .row.folder-doc[data-path="a.md"]`), 15000), "its rows");
      deny(locked.root);
      denied.push(locked.root);
      t.check((await ask(t, locked.id, "/__gallery/folder/refresh", "POST")).status === 200, "刷新 once it may not");
      t.check(await waitFor(t, async () => (await columnSays(t, locked.id)).gaps.length > 0, 15000), "its column says it", JSON.stringify(await columnSays(t, locked.id)));
      const lockedSaid = await columnSays(t, locked.id);
      t.check(lockedSaid.gaps[0]?.kind === "root" && lockedSaid.gaps[0]?.text === "没有权限读取这个文件夹" && !lockedSaid.empty && !lockedSaid.pending, "没有权限读取这个文件夹, not 这里没有…", JSON.stringify(lockedSaid));
      allow(locked.root);
      denied.pop();
    }
  } finally {
    for (const target of denied) try { allow(target); } catch {}
    await fs.rm(many, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
