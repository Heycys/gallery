import fs from "node:fs/promises";
import path from "node:path";
import { pageId } from "../../../src/shared/page-links.mjs";
import { addByCommand, makeLibrary } from "./folder-sidebar.mjs";
import { clickDocRow } from "./studio-places.mjs";

// A local folder's document opened (docs/folders.md, stage P1a): its page in the workbench's frame (the editor's from
// stage P2a-1), its address, the top bar (folderPage), and the file written outside taken in where the reader is
// (stage P2a-1: in place, as a workspace's document takes an Agent's write), and an address of it opened before its
// folder's level was read (folderExternal).

// The workbench's frame showing the folder's document `doc` (its address /~<id>/generated/<doc id>.html), once its page is drawn, or null.
async function folderFrame(t, waitFor, folder, doc, timeout = 15000) {
  let found = null;
  const came = await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/~${folder.id}/generated/${doc}.html`) || frame.isDetached()) continue;
      const element = await frame.frameElement().catch(() => null);
      const shown = element && (await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false));
      if (shown && (await frame.evaluate(() => Boolean(document.querySelector("[data-doc-ready]"))).catch(() => false))) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return came ? found : null;
}
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;
const docIdOf = (t, folder, name) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id.split("/")[1] ?? null, docRow(folder, name));

export async function folderPage(t, { openHome, waitFor, workbenchPost }) {
  const library = await makeLibrary(t);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, library)).status === 200, "registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(library, "2-plan.md"), { timeout: 10000 });
  const doc = await docIdOf(t, library, "2-plan.md");
  t.check(/^[a-z2-7]{26}$/.test(doc ?? ""), "its row names its document's id", String(doc));
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(library, "2-plan.md"));
  const frame = await folderFrame(t, waitFor, library, doc);
  t.check(Boolean(frame), "opened in the workbench's frame, under its folder's address");
  if (!frame) return;
  // (The view is there before its editor has started, and the bar and the tab say the file's name until the page has told its title: on a busy
  // machine a second or more)
  await waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector("html[data-ge-save]"))).catch(() => false), 20000);
  await waitFor(t, () => t.page.evaluate(() => document.title === "Plan · Gallery"), 10000);
  const page = await frame.evaluate(() => ({
    title: document.querySelector(".doc-title")?.textContent,
    text: document.querySelector("main")?.textContent ?? "",
    editable: document.querySelectorAll('[contenteditable="true"]').length,
    editor: Boolean(document.querySelector("html[data-ge-save]")),
  }));
  t.check(page.title === "Plan" && page.text.includes("The plan's first words."), "its big title its opening heading (the real view, stage P1b), its text below", JSON.stringify(page));
  t.check(page.editable > 0 && page.editor, "the editor's page (stage P2a-1)", JSON.stringify(page));
  const hash = await t.page.evaluate(() => decodeURIComponent(location.hash));
  t.check(hash === `#2-plan-${pageId(doc)}`, "the file name and an eight-character page id", hash);
  t.check(await t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("selected"), docRow(library, "2-plan.md")), "its row selected");
  const bar = await t.page.evaluate(() => ({
    crumb: document.querySelector('.topbar .crumb[data-current] .t')?.textContent,
    star: Boolean(document.querySelector('.topbar .icon-btn[aria-label="收藏"]')),
    more: Boolean(document.querySelector('.topbar .icon-btn[aria-label="操作"]')),
    tab: document.title,
  }));
  t.check(bar.crumb === "Plan" && bar.star && bar.more, "the top bar: its title, 收藏 (stage 3f: folderFavorites), a ··· menu: 历史版本 (stage P3b: folderHistory), then 字体与布局 (stage P2c: folderLook)", JSON.stringify(bar));
  t.check(bar.tab === "Plan · Gallery", "the browser tab says its title", bar.tab);
  // Another document of the folder, a level down.
  await t.page.evaluate((id) => document.querySelector(`.section[data-folder="${id}"] .row.folder-dir[data-path="projects"]`).click(), library.id);
  await t.page.waitForSelector(docRow(library, "projects/beta.md"), { timeout: 8000 });
  const beta = await docIdOf(t, library, "projects/beta.md");
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(library, "projects/beta.md"));
  const second = await folderFrame(t, waitFor, library, beta);
  t.check(Boolean(second) && (await second.evaluate(() => document.querySelector("main")?.textContent.includes("Beta."))), "a document a level down opens too");
  // Back to the workspace's own document (the folder studio's: its sample, a Gallery document of 我的文档): the editor is there as before.
  await clickDocRow(t);
  t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector("iframe.report-frame:not([data-pending])")?.contentDocument?.querySelector("html[data-ge-save]"))), 15000), "a workspace's document edits as before");
}

export async function folderExternal(t, { openHome, waitFor, workbenchPost }) {
  const library = await makeLibrary(t);
  const long = Array.from({ length: 80 }, (_, index) => `Paragraph ${index + 1} of the long note.`).join("\n\n");
  await fs.writeFile(path.join(library.root, "2-plan.md"), `# Plan\n\n${long}\n`);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, library)).status === 200, "registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(library, "2-plan.md"), { timeout: 10000 });
  const doc = await docIdOf(t, library, "2-plan.md");
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(library, "2-plan.md"));
  const frame = await folderFrame(t, waitFor, library, doc);
  t.check(Boolean(frame), "opened");
  if (!frame) return;
  await frame.evaluate(() => window.scrollTo(0, 900));
  await t.sleep(300);
  const scrolled = await frame.evaluate(() => Math.round(window.scrollY));
  // Written by someone else: the new words taken in (in place, the editor's pull: stage P2a-1), the reader where they were.
  await fs.writeFile(path.join(library.root, "2-plan.md"), `# Plan\n\nWritten outside, by another program.\n\n${long}\n`);
  let again = null;
  const shown = await waitFor(t, async () => {
    again = await folderFrame(t, waitFor, library, doc, 500);
    return Boolean(again) && (await again.evaluate(() => document.querySelector("main")?.textContent.includes("Written outside")).catch(() => false));
  }, 15000);
  t.check(shown, "written outside: the new words on the page");
  if (again) {
    const after = await again.evaluate(() => Math.round(window.scrollY));
    t.check(scrolled > 400 && Math.abs(after - scrolled) < 200, `the reader's place kept (${scrolled} → ${after})`);
  }
  t.check(await t.page.evaluate(() => decodeURIComponent(location.hash)) === `#2-plan-${pageId(doc)}`, "its address as it was");

  // Its address opened in a new workbench, before the folder's level that holds it was read: the document found, its folder opened.
  const beta = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=projects`)).json()).documents[0].id, library.id);
  await t.blank();
  await t.page.goto(`${t.home()}#旧名-${pageId(beta)}`, { waitUntil: "load" });
  t.check(Boolean(await folderFrame(t, waitFor, library, beta, 20000)), "a cold eight-character address finds an unopened subfolder");
  await t.blank();
  await t.page.goto(`${t.home()}#~${library.id}/beta-${pageId(beta)}`, { waitUntil: "load" });
  t.check(Boolean(await folderFrame(t, waitFor, library, beta, 20000)), "an address of a document a level down opens it");
  await t.blank();
  await t.page.goto(`${t.home()}#旧文件名-${library.id.slice(3, 11)}${pageId(beta)}`, { waitUntil: "load" });
  t.check(Boolean(await folderFrame(t, waitFor, library, beta, 20000)), "a previous sixteen-character address with a stale title still opens");
  const correct = "#beta-" + pageId(beta);
  t.check(await waitFor(t, () => t.page.evaluate((hash) => decodeURIComponent(location.hash) === hash, correct), 5000), "the address uses the present file name after reloading");
  t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("selected") ?? false, docRow(library, "projects/beta.md")), 8000), "its folder opened in the sidebar, its row selected");
}
