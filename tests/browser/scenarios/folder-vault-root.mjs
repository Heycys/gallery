import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A folder of an Obsidian vault added alone (K2 of the Obsidian alignment, 2026-12-16; docs/folders.md "The dialect"):
// folderVaultRoot adds a folder two folders below a vault's .obsidian and opens a note of it. Its page is drawn as a vault's
// (a wikilink an atom, a callout, a soft line break shown as one, an embed's picture found in the folder), the settings
// card says the vault's place is this folder's root, and not one byte of the vault changes.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
// A one-pixel PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const docRow = (folder, rel) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${rel}"]`;
// Every file of a folder (its path from it -> sha256 of its bytes).
async function fingerprint(root) {
  const found = {};
  const walk = async (dir) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else found[path.relative(root, full)] = createHash("sha256").update(await fs.readFile(full)).digest("hex");
    }
  };
  await walk(root);
  return found;
}

export async function folderVaultRoot(t, { openHome, waitFor, workbenchPost, sideColumnMenu }) {
  const vault = path.join(t.root, "vault-above");
  const folder = { root: path.join(vault, "a", "b"), id: null };
  await write(path.join(vault, ".obsidian", "app.json"), JSON.stringify({ strictLineBreaks: false }));
  await write(path.join(vault, "根上的笔记.md"), "# 根上的笔记\n");
  await write(path.join(folder.root, "Inner.md"), ["Line one", "line two", "", "See [[根上的笔记]] and [[Deeper]].", "", "> [!tip] 提示", "> 一句。", "", "![[logo.png]]", ""].join("\n"));
  await write(path.join(folder.root, "sub", "Deeper.md"), "# Deeper\n");
  await write(path.join(folder.root, "logo.png"), PNG);
  const before = await fingerprint(vault);
  await openHome(t);
  const added = await addByCommand(t, workbenchPost, folder);
  t.check(added.status === 200, "a folder two folders below a vault added", JSON.stringify(added));
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "Inner.md"), { timeout: 10000 });
  const kept = JSON.parse(await fs.readFile(path.join(folder.state, "settings.json"), "utf8"));
  t.check(JSON.stringify(kept.dialect) === JSON.stringify({ obsidian: true, wikilinks: true, breaks: true, vault: "../..", detected: true }), "the vault's dialect, the way up to it kept on this machine", JSON.stringify(kept.dialect));
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "Inner.md")?.id ?? null, folder.id);
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "Inner.md"));
  let frame = null;
  await waitFor(t, async () => {
    frame = null;
    for (const each of t.page.frames()) {
      if (each.isDetached() || !each.url().includes(`/~${folder.id}/generated/${doc}.html`)) continue;
      if (await each.evaluate(() => document.documentElement.hasAttribute("data-doc-drawn")).catch(() => false)) frame = each;
    }
    return Boolean(frame);
  }, 15000);
  t.check(Boolean(frame), "its note opened");
  if (!frame) return;
  const page = await frame.evaluate(async () => {
    const pictures = [...document.querySelectorAll("main img")];
    await Promise.all(pictures.map((img) => (img.complete ? null : new Promise((resolve) => { img.onload = img.onerror = resolve; }))));
    return {
      wikilinks: [...document.querySelectorAll('.doc-md-atom[data-md-kind="wikilink"]')].map((node) => node.getAttribute("data-md-href")),
      callout: document.querySelector("main blockquote[data-md-callout]")?.getAttribute("data-md-callout") ?? null,
      breaks: Boolean(document.querySelector("main p br")),
      pictures: pictures.map((img) => img.naturalWidth > 0),
    };
  });
  t.check(JSON.stringify(page.wikilinks) === JSON.stringify(["根上的笔记", "Deeper"]) && page.callout === "tip" && page.breaks && page.pictures.length === 1 && page.pictures[0], "drawn as a vault's note: wikilinks, a callout, a soft line break shown as one, the embed's picture found in the folder", JSON.stringify(page));
  // [[根上的笔记]] is a note of the vault's root, outside the folder: not found (its links read in it alone); [[Deeper]] found.
  const resolved = await t.page.evaluate(async ({ id, doc }) => Promise.all(["根上的笔记", "Deeper"].map(async (wiki) => (await fetch(`/~${id}/__gallery/folder/resolve?${new URLSearchParams({ from: doc, wiki })}`)).status)), { id: folder.id, doc });
  t.check(JSON.stringify(resolved) === JSON.stringify([404, 200]), "the vault's root note not found, the folder's own found", JSON.stringify(resolved));
  // The settings card: the vault's place (its root, outside the folder) is this folder's root.
  await sideColumnMenu(t, folder.id, "文件夹设置…");
  await t.page.waitForSelector(".folder-settings .folder-attachments", { timeout: 8000 });
  const placeholder = await t.page.evaluate(() => document.querySelector(".folder-settings .folder-attachments").placeholder);
  t.check(placeholder === "照 Obsidian 的设置：这个文件夹的根目录", "the card: the place this folder's root", placeholder);
  await t.press("Escape");
  await t.sleep(300);
  t.check(JSON.stringify(await fingerprint(vault)) === JSON.stringify(before), "not one byte of the vault changed, no file put in it");
}
