import fs from "node:fs/promises";
import path from "node:path";
import { pageLink } from "../../../src/shared/page-links.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// C1 of the workbench plan (docs/folders.md "Scanning"), in the real browser. folderEarlyOpen: a folder's first full read held back
// (the server started again with GALLERY_TEST_SCAN_HOLD, a file renamed and another written while it was stopped): its column
// lists what the registry has at once, a last line 还有文件待发现… under it (not 这里没有…), a document the registry knows opens by its
// address before the read is done, the renamed file located by its new path keeps its file id, 搜索文档 says 结果不完整 (the folder by its
// name: “early-open” 还在读取，结果可能不全, 2.1 of the 0.5.2 file tree); once the read
// is done the line goes, the file written meanwhile is listed, the search says nothing more. The renamed file's address opened in a
// second tab before anything located it (a tab restored) shows its words once the read is done, never the 404 of the path its record
// said (C1's review). ③ (the discovery): the hold is of the background's reads below the root (a level asked for read at once); the
// folder written while stopped, found by the root's read and not read yet, a row of its own (.row.folder-unknown, its "?") once it
// waits UNKNOWN_AFTER, never a folder row (.folder-dir) yet; opened, its level read for the reader at once: its document listed before
// the read is done. The server started again as it was at the end. GALLERY_C1_SHOTS=<folder> takes the pictures of the change (light and dark).

const HOLD = 12000; // (6000 before C1's review: its second tab takes a second or two of the hold; 8000 before ③: its unknown row waits 2 s)
const SHOTS = process.env.GALLERY_C1_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
};
const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const post = (t, folder, route, body) => t.page.evaluate(async ({ folder, route, body }) => {
  const { token } = await (await fetch("/__gallery/workspace/info")).json();
  const response = await fetch(`/~${folder}${route}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}, { folder, route, body });
// The frame of document `id` once its words `words` are in it, or null.
const frameWith = async (t, waitFor, id, words, timeout) => {
  let found = null;
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/generated/${id}.html`) || frame.isDetached()) continue;
      if (await frame.evaluate((words) => document.body?.textContent.includes(words) ?? false, words).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return found;
};

export async function folderEarlyOpen(t, context) {
  const { waitFor, openHome, workbenchPost } = context;
  const root = path.join(t.root, "early-open");
  await write(path.join(root, "README.md"), "# 说明\n\n开头的话。\n");
  await write(path.join(root, "docs", "guide.md"), "# 指南\n\n找得到的词：蓝莓果酱。\n");
  await write(path.join(root, "docs", "old-name.md"), "# 改名\n\n改名前的字。\n");
  for (let at = 0; at < 30; at++) await write(path.join(root, "src", `mod-${at}`, `note-${at}.md`), `# 笔记 ${at}\n\n第 ${at} 篇。\n`);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  const section = `.section[data-folder="${folder.id}"]`;
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  t.check(await waitFor(t, () => has(`${section} .row.folder-doc[data-path="README.md"]`), 15000), "the folder's rows");
  const guide = await post(t, folder.id, "/__gallery/folder/locate", { path: "docs/guide.md" });
  const old = await post(t, folder.id, "/__gallery/folder/locate", { path: "docs/old-name.md" });
  t.check(guide.status === 200 && old.status === 200, "its files registered", JSON.stringify([guide, old]));

  try {
    // The server started again, its folders' first reads held HOLD ms; meanwhile a file renamed and another written.
    await t.restart({ env: { GALLERY_TEST_SCAN_HOLD: String(HOLD) }, between: async () => {
      await fs.rename(path.join(root, "docs", "old-name.md"), path.join(root, "docs", "new-name.md"));
      await write(path.join(root, "later", "fresh.md"), "# 新的\n\n停着时写的。\n");
    } });
    const started = Date.now();
    await t.page.goto(`${t.home()}#~${folder.id}/${pageLink({ slug: guide.body.doc.id, title: "指南" })}`, { waitUntil: "load" });
    // The known document's page before the read is done.
    const frame = await frameWith(t, waitFor, guide.body.doc.id, "蓝莓果酱", HOLD);
    t.check(Boolean(frame) && Date.now() - started < HOLD, `a known document opened before the folder is read whole (${Date.now() - started} ms)`);
    // The column: the registry's rows at once, the last line 还有文件待发现…, never 这里没有….
    const pendingLine = () => t.page.evaluate((section) => document.querySelector(`${section} .folder-pending`)?.textContent ?? null, section);
    t.check(await waitFor(t, async () => (await pendingLine()) === "还有文件待发现…", HOLD), "the column says more files are still to find", String(await pendingLine()));
    t.check(await has(`${section} .row.folder-doc[data-path="README.md"]`) && await has(`${section} .row.folder-dir[data-path="docs"]`), "the registry's rows listed meanwhile");
    t.check(!(await t.page.evaluate((section) => document.querySelector(section)?.textContent.includes("这里没有 Gallery 能打开的文件") ?? false, section)), "not said empty");
    t.check(!(await has(`${section} .row.folder-dir[data-path="later"]`)), "the folder written while stopped not listed yet");
    // ③: that folder a row not read yet ("?"), opened: its level read at once, its document listed, before the read is done.
    t.check(await waitFor(t, () => has(`${section} .row.folder-unknown[data-path="later"]`), 6000), "the folder not read yet a row of its own");
    t.check(await t.page.evaluate((section) => document.querySelector(`${section} .row.folder-unknown[data-path="later"] .row-unknown-mark`)?.textContent === "?" && !document.querySelector(`${section} .row.folder-unknown[data-path="later"]`).hasAttribute("data-pick"), section), "its ? and no choosing");
    await t.page.click(`${section} .row.folder-unknown[data-path="later"]`);
    const laterNode = () => t.page.evaluate((section) => (document.querySelector(`${section} .row[data-path="later"]`)?.closest(".node")?.outerHTML ?? "none").replace(/<svg[\s\S]*?<\/svg>/g, "").slice(0, 900), section);
    t.check(await waitFor(t, () => has(`${section} .row.folder-doc[data-path="later/fresh.md"]`), 4000), "opened: its document listed", await laterNode());
    t.check(await waitFor(t, () => has(`${section} .row.folder-dir[data-path="later"]`), 3000), "a folder row once read");
    t.check(Date.now() - started < HOLD, `all this before the read is done (${Date.now() - started} ms)`);
    await shot(t, "c1-column-pending");
    // The renamed file's address in a second tab, before anything located it: its page waits for the read (C1's review).
    const second = await t.page.browserContext().newPage();
    const asked = second.waitForRequest((request) => request.url().includes(`/generated/${old.body.doc.id}.html`), { timeout: HOLD }).catch(() => null);
    const secondGoing = second.goto(`${t.home()}#~${folder.id}/${pageLink({ slug: old.body.doc.id, title: "改名" })}`, { waitUntil: "load" }).catch((error) => error);
    const secondFrame = async () => {
      const texts = [];
      for (const each of second.frames()) {
        if (!each.url().includes(`/generated/${old.body.doc.id}.html`) || each.isDetached()) continue;
        texts.push(await each.evaluate(() => document.body?.textContent ?? "").catch(() => ""));
      }
      return texts.join(" | ");
    };
    t.check(Boolean(await asked) && Date.now() - started < HOLD, `the renamed file's page asked before anything located it, before the read is done (${Date.now() - started} ms)`);
    // The renamed file located by its new path: the same file id, before the read.
    const renamed = await post(t, folder.id, "/__gallery/folder/locate", { path: "docs/new-name.md" });
    t.check(renamed.status === 200 && renamed.body.doc?.id === old.body.doc.id, "renamed while stopped: its file id kept", JSON.stringify(renamed));
    // 搜索文档: 结果不完整 (2.1 of the 0.5.2 file tree: the folder still read by its name, “文件夹” 还在读取，结果可能不全, once its names answer says so).
    await t.page.evaluate(() => document.querySelector(".sb-search").click());
    await t.page.waitForSelector(".search-bar input", { timeout: 5000 });
    await t.page.type(".search-bar input", "蓝莓");
    const waitWords = () => t.page.evaluate(() => [...document.querySelectorAll(".search-bar .search-wait")].map((node) => node.textContent).join(" "));
    const stillReading = (words) => words.includes("结果不完整，正在读取本地文件夹…") || words.includes("还在读取，结果可能不全");
    t.check(await waitFor(t, async () => stillReading(await waitWords()), HOLD), "the search says its results are not complete", await waitWords());
    t.check(await waitFor(t, async () => /“[^”]+” 还在读取，结果可能不全/.test(await waitWords()), HOLD), "…naming a folder still read (its names answer's roots: early-open and the studio's are both held)", await waitWords());
    t.check(Date.now() - started < HOLD + 1000, `said before the read is done (${Date.now() - started} ms)`);
    await shot(t, "c1-search-incomplete");
    // The read done: the line gone, the file written meanwhile listed, the search no longer saying it.
    t.check(await waitFor(t, async () => !stillReading(await waitWords()), HOLD + 15000), "the search says nothing more once the read is done", await waitWords());
    await t.press("Escape");
    t.check(await waitFor(t, async () => (await pendingLine()) === null, 15000), "the line gone once the read is done");
    t.check(await waitFor(t, () => has(`${section} .row.folder-dir[data-path="later"]`), 10000), "the folder written while stopped listed");
    const now = await post(t, folder.id, "/__gallery/folder/locate", { path: "docs/new-name.md" });
    t.check(now.body?.doc?.id === old.body.doc.id, "the renamed file's id the same after the read", JSON.stringify(now));
    await secondGoing;
    t.check(await waitFor(t, async () => (await secondFrame()).includes("改名前的字"), 15000), "the renamed file's tab opened before the read shows its words", await secondFrame());
    t.check(!(await secondFrame()).includes("\"reason\""), "never a 404's JSON in its frame", await secondFrame());
    await second.close();
    await shot(t, "c1-column-read");
  } finally {
    await t.restart({});
  }
}
