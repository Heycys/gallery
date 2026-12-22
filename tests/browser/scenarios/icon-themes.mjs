import { readdirSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { createZip } from "../../../src/transfer/zip.mjs";
import { closeSettingsWindow, openSettingsSection } from "../settings-window.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// The file icon themes (设置 › 组件列表 › 文件图标, docs/workbench.md "File icon themes"), in the real browser, the acceptance examples of
// the user's spec one by one: the list opened first, Gallery 原生 first and in use (its switch held on); ⭐ set on one of two
// Markdown files; Material Icon Theme (the fixture's subset, tests/fixtures/icon-themes/material-subset, zipped into a .vsix here)
// uploaded with 选择 .vsix 文件… and turned on: the other Markdown file, a folder (closed and open) and a tab take its pictures
// (served by the app host, loaded), the ⭐ file keeps its star; the server started again: the theme still in use, Gallery 原生 still
// first; Gallery 原生 turned on again: only the files that follow the theme change back, ⭐ stays; gallery icon-theme use and off (an
// Agent's) while the settings are open: the switches and the sidebar follow; the star cleared: that file follows the theme. The theme
// turned off and removed at the end (the studio's data and asset folders are the next scenario's too).
// GALLERY_ICON_THEME_SHOTS=<folder> takes pictures of the settings and the sidebar (light and dark).

const SHOTS = process.env.GALLERY_ICON_THEME_SHOTS ?? "";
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

const FIXTURE = path.join(import.meta.dirname, "..", "..", "fixtures", "icon-themes", "material-subset");

// The fixture as a .vsix (its README, the fixture's own note, left out).
async function materialVsix(file) {
  const files = [];
  const walk = (directory, relative) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(directory, entry.name), name);
      else if (name !== "README.md") files.push({ name, data: readFileSync(path.join(directory, entry.name)) });
    }
  };
  walk(FIXTURE, "");
  await fs.writeFile(file, await createZip(files));
  return file;
}

export async function iconThemes(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "icon-themes");
  await fs.mkdir(path.join(root, "docs"), { recursive: true });
  await fs.writeFile(path.join(root, "starred.md"), "# 有星星的一篇\n");
  await fs.writeFile(path.join(root, "plain.md"), "# 跟随主题的一篇\n");
  await fs.writeFile(path.join(root, "docs", "guide.md"), "# 指南\n");
  const vsix = await materialVsix(path.join(t.root, "material-icon-theme.vsix"));
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder of two Markdown files and a docs folder");
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  const iconAt = (relative) => `${section} .row[data-path="${relative}"] .pg-icon`;
  // What a row's icon is: { theme: the theme picture's file (loaded: its natural width), page: a page icon's value, own: Gallery's svg }.
  const iconOf = (relative) => t.page.evaluate((selector) => {
    const box = document.querySelector(selector);
    if (!box) return null;
    const themed = box.querySelector("img.theme-icon");
    if (themed) return { theme: decodeURIComponent(new URL(themed.src).pathname.split("/").pop()), loaded: themed.complete && themed.naturalWidth > 0 };
    const page = box.querySelector("img.page-icon");
    if (page) return { page: new URL(page.src).searchParams.get("value") };
    return { own: Boolean(box.querySelector("svg")) };
  }, iconAt(relative));
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  t.check(await waitFor(t, () => has(`${section} .row[data-path="plain.md"]`), 10000), "the folder's rows");
  const settingsRows = () => t.page.evaluate(() => [...document.querySelectorAll(".comp-theme")].map((row) => {
    const toggle = row.querySelector(".comp-toggle");
    return { id: row.dataset.id, on: toggle.getAttribute("aria-checked") === "true", locked: toggle.getAttribute("aria-disabled") === "true" };
  }));
  const openIconSettings = async () => {
    await openSettingsSection(t, "components");
    await t.page.waitForSelector(".comp-theme", { visible: true, timeout: 10000 });
    await t.page.evaluate(() => document.querySelector('[data-setting="iconTheme"]').scrollIntoView({ block: "start" }));
  };
  const toggleOf = (id) => `.comp-theme[data-id="${id}"] .comp-toggle`;

  try {
    // 1. The list opened first: Gallery 原生 first and in use, its switch held on; the sidebar Gallery's own icons.
    await openIconSettings();
    let rows = await settingsRows();
    t.check(JSON.stringify(rows) === JSON.stringify([{ id: "gallery", on: true, locked: true }]), "first opened: Gallery 原生 alone, first, in use, its switch held", JSON.stringify(rows));
    const group = await t.page.evaluate(() => [...document.querySelectorAll(".comp-group")].map((node) => node.textContent));
    t.check(group.at(-1) === "文件图标", "文件图标 the last group of 组件列表", JSON.stringify(group));
    await t.page.click(toggleOf("gallery"));
    await t.sleep(300);
    t.check((await settingsRows())[0].on, "Gallery 原生's switch does not turn off by itself");
    await shot(t, "1-native");
    await closeSettingsWindow(t);
    t.check(JSON.stringify(await iconOf("plain.md")) === JSON.stringify({ own: true }), "Gallery's own icon on a Markdown file", JSON.stringify(await iconOf("plain.md")));

    // 2. ⭐ on one of the two Markdown files (an Agent's gallery set).
    t.gallery("set", path.join(root, "starred.md"), "--icon", "⭐");
    t.check(await waitFor(t, async () => (await iconOf("starred.md"))?.page === "⭐", 10000), "starred.md shows its ⭐", JSON.stringify(await iconOf("starred.md")));

    // 3. Material Icon Theme imported (选择 .vsix 文件…) and turned on.
    await openIconSettings();
    await t.page.click(".comp-theme-add");
    await t.page.waitForSelector(".comp-theme-import input[type=file]", { timeout: 5000 });
    const chooser = await t.page.$(".comp-theme-import input[type=file]");
    await chooser.uploadFile(vsix);
    t.check(await waitFor(t, () => has('.comp-theme[data-id="material-icon-theme"]'), 15000), "imported: its row in the list");
    rows = await settingsRows();
    t.check(JSON.stringify(rows) === JSON.stringify([{ id: "gallery", on: true, locked: true }, { id: "material-icon-theme", on: false, locked: false }]), "imported, the choice kept: Gallery 原生 still in use and first", JSON.stringify(rows));
    // Its row opened: where it came from, its samples, what is not covered.
    await t.page.click('.comp-theme[data-id="material-icon-theme"] .comp-head');
    await t.page.waitForSelector('.comp-theme[data-id="material-icon-theme"] .comp-theme-samples img.theme-icon', { timeout: 5000 });
    const detail = await t.page.$eval('.comp-theme[data-id="material-icon-theme"] .comp-detail', (node) => node.textContent);
    t.check(detail.includes("5.41.0") && detail.includes("字体图标") && detail.includes("不运行扩展的代码") && detail.includes("移除"), "its version, the font icon not covered, no extension code run, 移除", detail.slice(0, 300));
    await t.page.click(toggleOf("material-icon-theme"));
    t.check(await waitFor(t, async () => JSON.stringify(await settingsRows()) === JSON.stringify([{ id: "gallery", on: false, locked: false }, { id: "material-icon-theme", on: true, locked: false }]), 5000), "turned on: the one in use, Gallery 原生 off", JSON.stringify(await settingsRows()));
    await shot(t, "2-material");
    await closeSettingsWindow(t);
    const themed = async (relative, file) => {
      const icon = await iconOf(relative);
      return icon?.theme === file && icon.loaded;
    };
    t.check(await waitFor(t, () => themed("plain.md", "markdown.svg"), 10000), "plain.md takes the theme's Markdown picture, loaded", JSON.stringify(await iconOf("plain.md")));
    t.check((await iconOf("starred.md"))?.page === "⭐", "starred.md keeps its ⭐", JSON.stringify(await iconOf("starred.md")));
    t.check(await themed("docs", "folder-docs.svg"), "the docs folder takes the theme's folder", JSON.stringify(await iconOf("docs")));
    await t.page.click(`${section} .row[data-path="docs"]`);
    t.check(await waitFor(t, () => has(`${section} .row[data-path="docs/guide.md"]`), 5000), "docs opened");
    t.check(await themed("docs", "folder-docs.svg") && await themed("docs/guide.md", "markdown.svg"), "open, and its document themed");
    // The tabs (two, so that the strip shows): plain.md's the theme's, starred.md's its star.
    await t.page.click(`${section} .row[data-path="plain.md"] .row-title`);
    await t.page.keyboard.down("Control");
    await t.page.click(`${section} .row[data-path="starred.md"] .row-title`);
    await t.page.keyboard.up("Control");
    const tabIcons = () => t.page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".topbar .doc-tab")].map((tab) => {
      const img = tab.querySelector(".pg-icon img");
      const src = img ? decodeURIComponent(img.src) : "";
      return [tab.querySelector(".doc-tab-name")?.firstChild?.textContent ?? "", img?.classList.contains("theme-icon") ? src.replace(/^.*\/([^/?]+)\?.*$/, "$1") : img ? new URL(img.src).searchParams.get("value") : "own"];
    })));
    t.check(await waitFor(t, async () => { const icons = await tabIcons(); return icons.plain === "markdown.svg" && icons.starred === "⭐"; }, 10000), "the tabs: plain.md's the theme's picture, starred.md's its ⭐", JSON.stringify(await tabIcons()));
    await shot(t, "3-sidebar");

    // 4. The server started again: the theme still in use, Gallery 原生 still first.
    await t.restart();
    await openHome(t);
    t.check(await waitFor(t, () => themed("plain.md", "markdown.svg"), 15000), "after a restart: plain.md still themed", JSON.stringify(await iconOf("plain.md")));
    await openIconSettings();
    rows = await settingsRows();
    t.check(JSON.stringify(rows) === JSON.stringify([{ id: "gallery", on: false, locked: false }, { id: "material-icon-theme", on: true, locked: false }]), "after a restart: Material still in use, Gallery 原生 still first", JSON.stringify(rows));

    // 5. Gallery 原生 turned on again: only the files following the theme change back; ⭐ stays.
    await t.page.click(toggleOf("gallery"));
    t.check(await waitFor(t, async () => JSON.stringify(await settingsRows()) === JSON.stringify([{ id: "gallery", on: true, locked: true }, { id: "material-icon-theme", on: false, locked: false }]), 5000), "Gallery 原生 back in use; Material listed still", JSON.stringify(await settingsRows()));
    await closeSettingsWindow(t);
    t.check(await waitFor(t, async () => (await iconOf("plain.md"))?.own === true, 5000), "plain.md back to Gallery's own icon", JSON.stringify(await iconOf("plain.md")));
    t.check((await iconOf("starred.md"))?.page === "⭐", "starred.md's ⭐ kept");

    // 6. An Agent switches (gallery icon-theme use, off) while the settings are open: the switches and the sidebar follow.
    await openIconSettings();
    const said = t.gallery("icon-theme", "use", "material-icon-theme");
    t.check(/Material Icon Theme is in use/.test(said), "gallery icon-theme use", said);
    t.check(await waitFor(t, async () => JSON.stringify(await settingsRows()) === JSON.stringify([{ id: "gallery", on: false, locked: false }, { id: "material-icon-theme", on: true, locked: false }]), 10000), "the open settings follow the Agent's switch", JSON.stringify(await settingsRows()));
    t.check(await waitFor(t, () => themed("plain.md", "markdown.svg"), 10000), "and the sidebar", JSON.stringify(await iconOf("plain.md")));
    t.gallery("icon-theme", "off");
    t.check(await waitFor(t, async () => (await settingsRows())[0]?.on === true, 10000), "gallery icon-theme off: Gallery 原生 in use in the open settings");
    t.check(await waitFor(t, async () => (await iconOf("plain.md"))?.own === true, 10000), "and the sidebar back to Gallery's own");
    t.gallery("icon-theme", "use", "material-icon-theme");
    await closeSettingsWindow(t);

    // 7. The star cleared: that file follows the theme.
    t.check(await waitFor(t, () => themed("plain.md", "markdown.svg"), 10000), "Material in use again");
    t.gallery("set", path.join(root, "starred.md"), "--icon", "none");
    t.check(await waitFor(t, () => themed("starred.md", "markdown.svg"), 10000), "the star cleared: starred.md follows the theme", JSON.stringify(await iconOf("starred.md")));
  } finally {
    // The studio's data and asset folders are the next scenario's: the theme turned off and taken away.
    try { t.gallery("icon-theme", "off"); } catch {}
    try { t.gallery("icon-theme", "remove", "material-icon-theme"); } catch {}
  }
}
