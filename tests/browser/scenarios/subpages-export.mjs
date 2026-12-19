import fs from "node:fs/promises";
import path from "node:path";
import { galleryStarter } from "../../../src/server/gallery-starter.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// Subpages' S7 in the workbench (docs/folders.md "Subpages", "Exported with them"; TransferDialogs.tsx): the 导出 dialog of a page with
// subpages has 包含子页面 (a switch, off at first, not remembered) between its formats' rows and 保存到; on, the export downloaded is one
// zip named as the page, laid out as the disk has them (方案.html, 方案/调研.md, 方案/预算.html), its links to its subpages their paths in
// it; off, the page alone as before. A page with none there has no such row (its dialog as before). GALLERY_SHOTS: the dialog of a page
// with none (as it was) and of one with subpages, off and on, light and dark.

const SHOTS = process.env.GALLERY_SHOTS ?? "";
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
// A Gallery document titled `title`, `body` after its header.
const galleryText = async (title, body) => (await galleryStarter({ title, lang: "zh-CN", language: "zh" })).replace("</header>", `</header>\n${body}`);
const docRow = (folder, relative) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${relative}"]`;
const dialogOf = (t) => t.page.evaluate(() => {
  const box = document.querySelector(".xf-export");
  if (!box) return null;
  const toggle = box.querySelector('[role="switch"]');
  return {
    rows: [...box.querySelectorAll(".xf-label")].map((node) => node.textContent),
    values: [...box.querySelectorAll(".xf-select > span:first-child")].map((node) => node.textContent),
    toggle: toggle && { checked: toggle.getAttribute("aria-checked"), on: toggle.classList.contains("on"), label: document.getElementById(toggle.getAttribute("aria-labelledby") ?? "")?.textContent ?? "", border: getComputedStyle(toggle).borderTopWidth },
  };
});
const pickFormat = async (t, label) => {
  await t.page.evaluate(() => [...document.querySelectorAll(".xf-export .xf-row")].find((each) => each.querySelector(".xf-label").textContent === "导出格式").querySelector(".xf-select").click());
  await t.page.waitForSelector(".menu-select .menu-item", { timeout: 5000 });
  await t.sleep(200);
  await t.page.evaluate((label) => [...document.querySelectorAll(".menu-select .menu-item")].find((item) => item.textContent === label).click(), label);
  await t.sleep(200);
};
async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(350);
    const box = await t.page.evaluate(() => { const r = document.querySelector(".xf-export").getBoundingClientRect(); return { x: r.left - 40, y: r.top - 40, width: r.width + 80, height: r.height + 80 }; });
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), clip: box });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}

export async function subpagesExportDialog(t, { openHome, waitFor, workbenchPost, topbarMenu }) {
  const { readZip } = await import("../../../src/transfer/zip.mjs");
  const root = path.join(t.root, "subpages-export");
  await fs.rm(root, { recursive: true, force: true });
  await write(path.join(root, "方案.html"), await galleryText("方案", `<p>看 <a href="方案/调研.md">调研</a> 和 <a href="方案/预算.html">预算</a>。</p>`));
  await write(path.join(root, "方案", "预算.html"), await galleryText("预算", `<p><a href="../方案.html">回到方案</a></p>`));
  await write(path.join(root, "方案", "调研.md"), "# 调研\n\n回 [方案](../方案.html)\n");
  await write(path.join(root, "单页.html"), await galleryText("单页", "<p>一页</p>"));
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  const open = async (relative) => {
    await t.page.waitForSelector(docRow(folder, relative), { timeout: 10000 });
    const doc = await t.page.evaluate(async ({ id, relative }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents?.find((each) => each.path === relative)?.id ?? null, { id: folder.id, relative });
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, relative));
    const opened = await waitFor(t, async () => {
      for (const frame of t.page.frames()) if (frame.url().includes(`/~${folder.id}/generated/${doc}.html`) && (await frame.evaluate(() => Boolean(document.querySelector("html[data-ge-editing]"))).catch(() => false))) return true;
      return false;
    }, 20000);
    t.check(opened, `${relative} opened`);
    return opened;
  };

  // A page with none there: the dialog as it was.
  if (!(await open("单页.html"))) return;
  await topbarMenu(t, "导出");
  await t.page.waitForSelector(".xf-export", { timeout: 5000 });
  await pickFormat(t, "HTML");
  let state = await dialogOf(t);
  t.check(state.rows.join() === "导出格式,页面内容,保存到" && !state.toggle, "a page with no subpages: no 包含子页面", JSON.stringify(state));
  await shoot(t, "export-no-subpages");
  await t.page.keyboard.press("Escape");
  await t.sleep(300);

  // A page with subpages: the row, off at first.
  if (!(await open("方案.html"))) return;
  await topbarMenu(t, "导出");
  await t.page.waitForSelector(".xf-export", { timeout: 5000 });
  await pickFormat(t, "HTML");
  state = await dialogOf(t);
  t.check(state.rows.join() === "导出格式,页面内容,包含子页面,保存到", "包含子页面 between the formats' rows and 保存到", JSON.stringify(state));
  t.check(state.toggle?.checked === "false" && !state.toggle.on && state.toggle.label === "包含子页面" && state.toggle.border === "0px", "a switch, off at first, named by its row, no border", JSON.stringify(state?.toggle));
  await shoot(t, "export-subpages-off");
  await t.page.evaluate(() => document.querySelector('.xf-export [role="switch"]').click());
  await t.sleep(300);
  state = await dialogOf(t);
  t.check(state.toggle?.checked === "true" && state.toggle.on, "clicked: on", JSON.stringify(state?.toggle));
  await shoot(t, "export-subpages-on");
  // Its keyboard: Space turns it off and on again.
  await t.page.evaluate(() => document.querySelector('.xf-export [role="switch"]').focus());
  await t.page.keyboard.press("Space");
  t.check((await dialogOf(t)).toggle.checked === "false", "Space: off");
  await t.page.keyboard.press("Space");
  t.check((await dialogOf(t)).toggle.checked === "true", "Space: on again");

  const downloaded = await t.downloads(0);
  await t.page.evaluate(() => document.querySelector(".xf-export .xf-btn.blue").click());
  let names = [];
  await waitFor(t, async () => (names = (await t.downloads(0)).filter((name) => !downloaded.includes(name) && !name.endsWith(".crdownload"))).length > 0, 120000);
  const name = names[0] ?? "";
  t.check(name === "方案.zip", "one zip named as the page", JSON.stringify(names));
  const zip = name ? readZip(await fs.readFile(path.join(t.root, "downloads", name))) : [];
  const listed = zip.map((part) => part.name).sort();
  t.check(listed.join() === ["方案.html", "方案/调研.md", "方案/预算.html"].sort().join(), "the disk's layout", JSON.stringify(listed));
  const top = zip.find((part) => part.name === "方案.html")?.data.toString("utf8") ?? "";
  const hrefs = [...top.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((found) => decodeURIComponent(found[1])).filter((href) => href.startsWith("方案/"));
  t.check(hrefs.join() === "方案/调研.md,方案/预算.html", "its links to its subpages their paths in the zip", JSON.stringify(hrefs));
  t.check(zip.find((part) => part.name === "方案/调研.md")?.data.toString("utf8") === "# 调研\n\n回 [方案](../方案.html)\n", "a Markdown subpage as it is");

  // Opened again: off (not remembered); exported off, the page alone.
  await topbarMenu(t, "导出");
  await t.page.waitForSelector(".xf-export", { timeout: 5000 });
  state = await dialogOf(t);
  t.check(state.toggle?.checked === "false", "包含子页面 not remembered", JSON.stringify(state?.toggle));
  await pickFormat(t, "HTML");
  const before = await t.downloads(0);
  await t.page.evaluate(() => document.querySelector(".xf-export .xf-btn.blue").click());
  await waitFor(t, async () => (names = (await t.downloads(0)).filter((name) => !before.includes(name) && !name.endsWith(".crdownload"))).length > 0, 120000);
  t.check(names[0] === "方案.html", "off: the page alone, as before", JSON.stringify(names));
}
