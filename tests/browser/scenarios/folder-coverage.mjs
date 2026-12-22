import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// ① of the file tree's plan (docs/folders.md "Scanning", What a read did not reach), in the real browser. folderCoverage: the plan's
// minimal case (A of 19,998 empty folders and A/first.md, Z/last.md, a folder past the read's limit) previewed in 添加文件夹…'s card, its
// line under the count said in sight (not in the count's tip alone), added; ③ (the discovery: the root, then A and Z in turn, each
// breadth first) its column lists A (no number since 0.5.2; 1+ before) and Z, and says in a last pale line that the last of A's folders was not read (文件夹太多，有 1 个
// 文件夹没有读到：A/d19997; before ③ it was Z), never 这里没有…, nothing pending; 全部文件 lists Z; 搜索文档 says some folders were not read
// whole and asks no more (its asking ended); the tree's answer keeps its old fields beside `coverage`. Where the rights can be set
// (win32): a subfolder it may not read, said (有 1 个文件夹没有权限读取：work/private), the folder above it no number (N+ before 0.5.2); read
// again once it may, the line gone; a root it may not read says 没有权限读取这个文件夹, not that it is empty.

const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const user = os.userInfo().username;
const deny = (target) => execFileSync("icacls", [target, "/deny", `${user}:(RD)`], { stdio: "ignore" });
const allow = (target) => execFileSync("icacls", [target, "/remove:d", user], { stdio: "ignore" });
const ask = (t, folder, route, method = "GET") => t.page.evaluate(async ({ folder, route, method }) => {
  const { token } = await (await fetch("/__gallery/workspace/info")).json();
  const response = await fetch(`/~${folder}${route}`, { method, headers: method === "POST" ? { "Content-Type": "application/json", "X-Gallery-Token": token } : {}, body: method === "POST" ? "{}" : undefined });
  return { status: response.status, body: await response.json().catch(() => null) };
}, { folder, route, method });
// What the column of folder `id` says at the end of its first level: the gaps' lines, the pending one, the empty one.
const columnSays = (t, id) => t.page.evaluate((section) => {
  const node = document.querySelector(section);
  return {
    gaps: [...(node?.querySelectorAll(".folder-gaps") ?? [])].map((line) => ({ kind: line.dataset.kind, text: line.textContent, tip: line.dataset.tip ?? null, sub: line.dataset.sub ?? null, seen: Boolean(line.offsetParent) })),
    pending: Boolean(node?.querySelector(".folder-pending")),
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
    const names = Array.from({ length: 19_998 }, (_, at) => `d${String(at).padStart(5, "0")}`);
    for (let at = 0; at < names.length; at += 500) await Promise.all(names.slice(at, at + 500).map((name) => fs.mkdir(path.join(many, "A", name))));
    t.check(true, `19,998 empty folders made in ${Date.now() - started} ms`);
    await openHome(t);
    t.check((await addByCommand(t, workbenchPost, seed)).status === 200, "a folder to open the card from");
    await t.page.waitForSelector(`.section[data-folder="${seed.id}"] .row.folder-doc[data-path="seed.md"]`, { timeout: 15000 });

    // 添加文件夹…'s card: the preview's line under its count, in sight.
    await sideColumnMenu(t, seed.id, "添加文件夹…");
    const box = '.folder-form-one input[name="path"]';
    await t.page.waitForSelector(box, { timeout: 5000 });
    await t.page.evaluate((selector) => { const input = document.querySelector(selector); input.focus(); input.select(); }, box);
    await t.page.keyboard.type(many);
    const card = () => t.page.evaluate(() => {
      const node = document.querySelector(".folder-form-one");
      const cut = node?.querySelector(".folder-preview-note.folder-cut");
      return { count: node?.querySelector(".folder-preview")?.textContent ?? null, tip: node?.querySelector(".folder-preview")?.dataset.tip ?? null, cut: cut?.textContent ?? null, seen: Boolean(cut?.offsetParent) && (cut?.getBoundingClientRect().height ?? 0) > 0 };
    });
    t.check(await waitFor(t, async () => (await card()).cut !== null, 30000), "the preview of a folder past the limit says it under its count", JSON.stringify(await card()));
    const previewed = await card();
    t.check(previewed.seen && previewed.cut === "文件夹太多，只数了一部分，添加后侧栏里的文档也会不全", "in sight, in the user's words (not in the count's tip alone)", JSON.stringify(previewed));
    t.check(!(previewed.tip ?? "").includes("文件夹太多"), "no longer hidden in the count's tip", JSON.stringify(previewed));
    await t.page.click(".folder-form-one .folder-confirm");
    t.check(await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".folder-form-one")), 10000), "added: the card closes");
    const registered = JSON.parse(await fs.readFile(path.join(t.root, "data", "folders.json"), "utf8"));
    const found = (registered.folders ?? []).find((entry) => path.resolve(entry.root ?? "").toLowerCase() === path.resolve(many).toLowerCase())?.id ?? null;
    const id = found ? `fp-${found}` : null;
    t.check(Boolean(id), "registered", JSON.stringify(registered).slice(0, 400));
    const section = `.section[data-folder="${id}"]`;

    // Its column: A and Z listed, a last line naming the folder of A's not read, never 这里没有…, nothing pending once the read is done.
    // A may be read whole since, all the same: another program reading it (an antivirus; this Windows updates a folder's last access
    // time) is news of it to the watcher, and A read again reaches it. Then the column says nothing is missing: honest too, said so.
    const tree = async () => (await ask(t, id, "/__gallery/folder/tree?dir=")).body;
    const readSince = async () => (await tree())?.coverage?.state === "complete";
    t.check(await waitFor(t, async () => (await columnSays(t, id)).gaps.length > 0 || (await readSince()), 60000), "the column says what it did not read", JSON.stringify(await columnSays(t, id)));
    const said = await columnSays(t, id);
    const level = await tree();
    t.check(Array.isArray(level.folders) && Array.isArray(level.documents) && !("pending" in level) && ["partial", "complete"].includes(level.coverage?.state), "the tree: its old fields, `coverage` beside", JSON.stringify(level).slice(0, 400));
    t.check(!said.pending && !said.empty, "not pending, not said empty", JSON.stringify(said));
    if (said.gaps.length) {
      t.check(said.gaps.length === 1 && said.gaps[0].kind === "budget" && said.gaps[0].text === "文件夹太多，有 1 个文件夹没有读到：A/d19997" && said.gaps[0].seen, "文件夹太多，有 1 个文件夹没有读到：A/d19997", JSON.stringify(said));
      t.check(said.gaps[0].tip === "A/d19997" && (said.gaps[0].sub ?? "").includes("显示全部文件"), "its tip: the paths, and where to find them", JSON.stringify(said.gaps[0]));
      t.check(await t.page.evaluate((section) => Boolean(document.querySelector(`${section} .row.folder-dir[data-path="A"]`)), section), "A listed");
      t.check(await waitFor(t, () => t.page.evaluate((section) => Boolean(document.querySelector(`${section} .row.folder-dir[data-path="Z"]`)), section), 5000), "Z listed (③: read in the first round)");
      t.check(await t.page.evaluate((section) => !document.querySelector(`${section} .row.folder-dir[data-path="A"] .row-count`), section), "A: no number (0.5.2: a folder row has no count, its 1+ gone)");
      const look = await t.page.evaluate((section) => { const line = document.querySelector(`${section} .folder-gaps`); const style = getComputedStyle(line); return { size: style.fontSize, border: style.borderTopWidth, background: style.backgroundColor }; }, section);
      t.check(look.size === "12px" && look.border === "0px" && look.background === "rgba(0, 0, 0, 0)", "a pale line, no box", JSON.stringify(look));
      t.check(level.coverage.state !== "partial" || (level.coverage.cut === true && JSON.stringify(level.coverage.gaps) === JSON.stringify([{ path: "A/d19997", reason: "budget" }])), "the tree's coverage names A/d19997", JSON.stringify(level.coverage));
    } else {
      console.log("  (A was read whole since the folder's first read: news of it, another program's read; the column complete)");
      t.check(await waitFor(t, () => t.page.evaluate((section) => Boolean(document.querySelector(`${section} .row.folder-dir[data-path="Z"]`)), section), 10000), "read since: Z listed, nothing said missing");
    }

    // 搜索文档: says some folders were not read whole while it is so (nothing where Z was read since), and asks no more.
    let searches = 0;
    const counting = (request) => { if (/\/__gallery\/workspace\/search\?/.test(request.url())) searches++; };
    await t.page.evaluate(() => document.querySelector(".sb-search").click());
    await t.page.waitForSelector(".search-bar input", { timeout: 5000 });
    await t.page.type(".search-bar input", "first");
    const partialLine = () => t.page.evaluate(() => document.querySelector(".search-partial")?.textContent ?? null);
    const hits = () => t.page.evaluate(() => document.querySelectorAll(".search-item").length);
    t.check(await waitFor(t, async () => (await partialLine()) !== null || ((await hits()) > 0 && (await readSince())), 30000), "the search answered", JSON.stringify({ line: await partialLine(), hits: await hits() }));
    // (the words typed last asked and answered: the line can come of the first letters' answer)
    await waitFor(t, () => t.page.evaluate(() => document.querySelector(".search-bar input")?.value === "first"), 5000);
    await t.sleep(1500);
    // (said as its answer had it: Z read after it answered leaves the line until the words change)
    const line = await partialLine();
    t.check(line === "有的文件夹没有读全，那里的文件可能搜不到" || (line === null && (await readSince())), line ? "the search says some folders were not read whole, in the user's words" : "read since: the search says nothing is missing", String(line));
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
      t.check(shutSaid.gaps.length === 1 && shutSaid.gaps[0].kind === "denied" && shutSaid.gaps[0].text === "有 1 个文件夹没有权限读取：work/private", "有 1 个文件夹没有权限读取：work/private", JSON.stringify(shutSaid));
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
