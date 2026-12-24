import { removedAtExit } from "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { globalPlaces } from "../../src/shared/gallery-paths.mjs";
import { SETTINGS_MARK, WORKSPACE_MARK, forgetScratch, layoutOf, scratchWorkspace, settingsMark, settingsTextOf } from "../../src/shared/places.mjs";
import { readKeys, writeKey } from "../../src/shared/net-keys.mjs";
import { componentSettings, writeComponentSettings } from "../../src/shared/component-catalog.mjs";
import { listPages, markHomeMade, pageFiles, pageTrashEntries, pagesSettings, hintOf } from "../../src/shared/pages.mjs";
import { readStoredHead, withOutlineLock, writeHead } from "../../src/shared/outline.mjs";
import { changePreferenceDocuments, listPreferenceDocuments } from "../../src/shared/preference-documents.mjs";
import { extensionDirectory, listCapabilities, setExtensionEnabled, settingsFile } from "../../src/shared/extension-manifest.mjs";
import { makeDefaultHome } from "../../src/editor/home-page.mjs";
import { readOwnPage, reallyIn, trustedPageFolders } from "../../src/server/trusted-page.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { folderRefusal } from "../../src/shared/folders.mjs";
import { ownerOnlyFolder } from "../../src/shared/files.mjs";
import { announcePreviewServer } from "../../src/shared/preview-server.mjs";
import { createRequestCheck } from "../../src/server/request-check.mjs";
import { createWorkspaceService } from "../../src/workbench/service.mjs";
import { SYSTEM_TEMP } from "../sweep-temp.mjs";

// The global things' places (stage 3a; docs/internals.md "Where Gallery keeps
// what"): the asset folder's (~/.gallery: GALLERY_ASSETS_DIR) and the data folder's (GALLERY_DATA_DIR), whatever root a module
// names, a scratch folder aside (scratchWorkspace); keys.json the owner's alone; the settings of the blocks, the custom pages, 写作偏好
// and the extensions in settings.json; a first start a new user's (the home page made though an old gallery.json says it was);
// nothing of an old workspace's places read as the running Gallery's or written; a custom page's own scripts trusted only where its
// file really is in the asset folder's pages/ (or try/): a junction, a link, a short name, another case all told by its real path.

// (In the system's temporary folder, whose rights are the user's own as the data folder's are: another folder may give every user its files.)
const base = removedAtExit(await fsp.mkdtemp(path.join(SYSTEM_TEMP, "gallery-unified-")));
const ws = path.join(base, "ws");
const data = path.join(base, "data");
const assets = path.join(base, "assets");
// (Put back at the end: kit:check runs every unit file in one process.)
const kept = Object.fromEntries(["GALLERY_DEFAULT_WORKSPACE", "GALLERY_DATA_DIR", "GALLERY_ASSETS_DIR"].map((name) => [name, process.env[name]]));
process.env.GALLERY_DEFAULT_WORKSPACE = ws;
process.env.GALLERY_DATA_DIR = data;
process.env.GALLERY_ASSETS_DIR = assets;
const exists = (file) => fs.existsSync(file);
// Every file under `folder` with its bytes, for what must stay as it was.
const snapshot = (folder) => {
  const found = new Map();
  const walk = (at) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.set(path.relative(folder, full), fs.readFileSync(full).toString("base64"));
    }
  };
  if (fs.existsSync(folder)) walk(folder);
  return found;
};

try {
  // ---------- where each thing is ----------
  {
    const now = layoutOf(ws);
    const global = globalPlaces();
    assert.equal(global.assets, assets);
    assert.equal(global.data, data);
    const wanted = {
      components: path.join(assets, "components"), customPages: path.join(assets, "pages"), extensions: path.join(assets, "extensions"),
      preferences: path.join(assets, "preferences.md"), preferencesRoot: assets, preferencesPage: path.join(assets, "preferences", ".pages"),
      emojiLibrary: path.join(assets, "emoji-library"), keys: path.join(data, "keys.json"), blocks: path.join(data, "blocks.json"),
      extensionData: path.join(data, "extensions"), hints: path.join(data, "hints.json"), netCache: path.join(data, "cache", "net"),
      settings: path.join(data, "settings.json"), pageScratch: path.join(assets, "try"), pageState: data, pageQa: path.join(data, "pages"),
      pageTrash: path.join(data, "trash"),
    };
    for (const [key, value] of Object.entries(wanted)) assert.equal(now[key], value, `${key} the asset or data folder's`);
    assert.equal(now.root, path.resolve(ws), "the root named is kept");
    const other = path.join(base, "another");
    assert.deepEqual({ ...layoutOf(other), root: now.root }, now, "the same for any root: no folder has places of its own");

    // A scratch folder (a block's check, its pictures): its own places and gallery.json.
    const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), "gallery-unified-scratch-"));
    scratchWorkspace(scratch);
    const own = layoutOf(scratch);
    const gallery = path.join(path.resolve(scratch), ".gallery");
    assert.deepEqual(
      [own.components, own.customPages, own.settings, own.keys, own.pageTrash, own.pageScratch, own.preferences],
      [path.join(path.resolve(scratch), "components"), path.join(path.resolve(scratch), "pages"), path.join(path.resolve(scratch), "gallery.json"), path.join(gallery, "keys.json"), path.join(gallery, "trash"), path.join(gallery, "try"), path.join(path.resolve(scratch), "preferences.md")],
      "a scratch folder: its own places",
    );
    assert.deepEqual(settingsMark(scratch), WORKSPACE_MARK, "its settings gallery.json's, its mark the workspace's");
    assert.equal(settingsTextOf('{"a":1}', scratch).ours, false, "its gallery.json read as one: no mark, not Gallery's");
    assert.equal(settingsTextOf('{"gallery":"workspace","version":1}', scratch).ours, true);
    forgetScratch(scratch);
    assert.equal(layoutOf(scratch).components, wanted.components, "forgotten: as any");
    await fsp.rm(scratch, { recursive: true, force: true });

    // The settings' file read: Gallery's by where it is (any JSON object).
    assert.deepEqual(settingsMark(ws), SETTINGS_MARK);
    assert.equal(settingsTextOf('{"a":1}', ws).ours, true, "an object is the settings'");
    assert.equal(settingsTextOf("[]", ws).ours, false, "no object, none");
    assert.equal(settingsTextOf("{", ws).reads, false);
    assert.equal(settingsTextOf('{"a":1}', ws).reads, true);
  }

  // ---------- an old workspace at the default folder, and what a first start does ----------
  // What an old user has there: a home page made, its gallery.json saying so, a block's switch, 写作偏好's order, a key, hints,
  // an extension, a custom emoji, a page in the trash, the sidebar's file.
  const oldConfig = { gallery: "workspace", version: 1, components: { packs: { "gallery-soft": { enabled: true } }, disabled: ["gallery/weather"] }, pages: { homeMade: true }, preferences: { initialized: true, order: ["preferences/旧的.md"], off: [] }, extensions: { old: { enabled: true } } };
  const oldGallery = path.join(ws, ".gallery");
  fs.mkdirSync(oldGallery, { recursive: true });
  fs.writeFileSync(path.join(ws, "gallery.json"), `${JSON.stringify(oldConfig, null, 2)}\n`);
  fs.mkdirSync(path.join(ws, "pages", "home"), { recursive: true });
  fs.writeFileSync(path.join(ws, "pages", "home", "page.html"), "<!doctype html><title>旧首页</title><main class=\"gallery-page\" data-page-id=\"home\"></main>");
  fs.writeFileSync(path.join(ws, "pages", "home", "page.json"), JSON.stringify({ title: "旧首页" }));
  fs.mkdirSync(path.join(ws, "preferences"), { recursive: true });
  fs.writeFileSync(path.join(ws, "preferences", "旧的.md"), "# 旧的\n");
  fs.writeFileSync(path.join(ws, "preferences.md"), "# 更旧的\n");
  fs.mkdirSync(path.join(oldGallery, "pages", "writing-preferences"), { recursive: true });
  fs.writeFileSync(path.join(oldGallery, "pages", "writing-preferences", "doc.json"), JSON.stringify({ instructions: true, preference: "preferences/旧的.md" }));
  fs.writeFileSync(path.join(oldGallery, "pages", "writing-preferences", "doc.html"), "<p>旧的偏好页</p>");
  fs.writeFileSync(path.join(oldGallery, "keys.json"), `${JSON.stringify({ "old.example.com": "OLDKEY" })}\n`);
  fs.writeFileSync(path.join(oldGallery, "hints.json"), `${JSON.stringify({ pages: { home: "2026-01-01T00:00:00.000Z" } })}\n`);
  fs.mkdirSync(path.join(ws, "extensions", "old"), { recursive: true });
  fs.writeFileSync(path.join(ws, "extensions", "old", "extension.json"), "{}");
  fs.mkdirSync(path.join(oldGallery, "emoji-library"), { recursive: true });
  fs.writeFileSync(path.join(oldGallery, "emoji-library", "library.json"), "[]\n");
  fs.mkdirSync(path.join(oldGallery, "trash", "abc-123456", "page"), { recursive: true });
  fs.writeFileSync(path.join(oldGallery, "trash", "abc-123456", "entry.json"), JSON.stringify({ id: "abc-123456", kind: "page", slug: "gone", title: "旧页", at: 1 }));
  fs.mkdirSync(path.join(oldGallery, "trash", "abd-123456", "report"), { recursive: true });
  fs.writeFileSync(path.join(oldGallery, "trash", "abd-123456", "entry.json"), JSON.stringify({ id: "abd-123456", kind: "document", slug: "old-doc", title: "旧文档", at: 2 }));
  fs.writeFileSync(path.join(oldGallery, "outline.json"), JSON.stringify({ version: 2, children: { "": [] }, head: ["search", "new", "@home"] }));
  assert.ok(exists(path.join(oldGallery, "keys.json")) && !exists(path.join(data, "keys.json")));
  const before = snapshot(ws);

  // Nothing of the old places is read as the running Gallery's.
  assert.deepEqual(readKeys(ws), {}, "no key of before");
  assert.deepEqual(componentSettings(ws).packs, {}, "no switch of before");
  assert.deepEqual(componentSettings(ws).disabled, []);
  assert.equal(pagesSettings(ws).homeMade, false, "no home page said made");
  assert.equal(hintOf(ws, "pages"), undefined, "no hint of before");
  assert.deepEqual(await listPages(ws), [], "no custom page of before");
  assert.equal(await readStoredHead(), null, "no head of before");
  assert.deepEqual(await pageTrashEntries(ws), [], "no page of before in the trash");
  assert.deepEqual((await listCapabilities()).map(({ id }) => id), [], "no extension of before");
  assert.equal(extensionDirectory("old"), path.join(assets, "extensions", "old"));

  // The key: keys.json of the data folder, the owner's alone.
  await writeKey(ws, "api.example.com", "NEWKEY");
  const keys = path.join(data, "keys.json");
  assert.deepEqual(JSON.parse(fs.readFileSync(keys, "utf8")), { "api.example.com": "NEWKEY" });
  assert.deepEqual(readKeys(ws), { "api.example.com": "NEWKEY" });
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(keys).mode & 0o777, 0o600, "keys.json the owner's alone");
    assert.equal(fs.statSync(data).mode & 0o077, 0, "the data folder made the owner's alone");
  } else {
    // On Windows the data folder is the user's (%LOCALAPPDATA%\gallery, here the user's temporary folder): its rights the user's,
    // the system's and the administrators', none of everyone's or of the machine's users.
    const rights = spawnSync("icacls", [keys], { encoding: "utf8" });
    if (rights.status === 0) assert.doesNotMatch(rights.stdout, /\b(Everyone|BUILTIN\\Users|Authenticated Users|NT AUTHORITY\\Authenticated)/i, `keys.json's rights: ${rights.stdout}`);
  }

  // The blocks' settings, the custom pages', the extensions': settings.json of the data folder, made by its first write.
  await writeComponentSettings(ws, { pack: "gallery-soft", enabled: false });
  const settings = JSON.parse(fs.readFileSync(path.join(data, "settings.json"), "utf8"));
  assert.equal(settings.gallery, "settings", "made with its mark");
  assert.equal(settings.components.packs["gallery-soft"].enabled, false);
  assert.equal(componentSettings(ws).packs["gallery-soft"], false);
  fs.mkdirSync(path.join(assets, "extensions", "fresh"), { recursive: true });
  fs.writeFileSync(path.join(assets, "extensions", "fresh", "extension.json"), "{}");
  assert.deepEqual(await setExtensionEnabled({ id: "fresh", enabled: true }), { changed: true });
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, "settings.json"), "utf8")).extensions.fresh.enabled, true, "an extension's switch in settings.json");
  assert.equal(settingsFile("fresh"), path.join(data, "extensions", "fresh", "settings.json"), "its backend's values in the data folder's extensions/<id>/");
  assert.deepEqual((await listCapabilities()).map(({ id, enabled }) => [id, enabled]), [["fresh", true]]);

  // The default home page: made as a new user's (the old gallery.json says it was, the old pages/home is there), in the asset
  // folder, the page service's backups and its notes in the data folder.
  const home = await makeDefaultHome(ws, { env: {} });
  assert.equal(home.did, "made", `the home page made for a new user (${JSON.stringify(home)})`);
  assert.equal(home.file, path.join(assets, "pages", "home", "page.html"));
  assert.ok(home.cards.length >= 8, "with its default cards");
  assert.equal(pageFiles("home", ws).html, home.file);
  assert.ok(exists(path.join(data, "pages", "home", "writes.jsonl")), "the page service's record of its writes in the data folder's pages/home/");
  assert.ok(fs.readdirSync(path.join(assets, "components", "gallery")).length > 3, "Gallery's own blocks of the cards put in the asset folder's components/");
  assert.ok(Object.keys(JSON.parse(fs.readFileSync(path.join(data, "blocks.json"), "utf8"))).some((id) => id.startsWith("gallery/")), "their record blocks.json of the data folder");
  assert.equal(pagesSettings(ws).homeMade, true, "said made in settings.json");
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, "hints.json"), "utf8")).homeAdopted, true, "its hints in the data folder");
  assert.deepEqual(await makeDefaultHome(ws, { env: {} }), { did: "done" }, "made once");
  assert.equal(await markHomeMade(ws), true);
  const head = await readStoredHead();
  assert.ok(head?.includes("@home"), "its row in the head, workbench.json's");
  assert.ok(exists(path.join(data, "workbench.json")));
  await withOutlineLock(() => writeHead(["new", "@home", "search"]));
  assert.deepEqual(await readStoredHead(), ["new", "@home", "search"]);
  assert.equal(await withOutlineLock(async () => (exists(path.join(data, "workbench.lock")) ? "data" : "elsewhere")), "data", "the sidebar's lock beside workbench.json");

  // 写作偏好: the asset folder's preferences/, its order and switches in settings.json; the old preferences.md not taken.
  const items = await listPreferenceDocuments();
  assert.deepEqual(items.map(({ id }) => id), ["preferences/通用写作.md"], "a new user's default preference");
  assert.equal(items[0].file, path.join(assets, "preferences", "通用写作.md"));
  const made = await changePreferenceDocuments({ action: "create", name: "新的" });
  assert.equal(made.selected, "preferences/新的.md");
  assert.ok(exists(path.join(assets, "preferences", "新的.md")));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, "settings.json"), "utf8")).preferences.order, ["preferences/通用写作.md", "preferences/新的.md"]);

  // A custom emoji: the asset folder's emoji-library/ (gallery emoji add, as the workbench's picker adds one).
  const png = path.join(base, "face.png");
  fs.writeFileSync(png, Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc0f01f0005000201c8a3f0ad0000000049454e44ae426082", "hex"));
  const env = { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1" };
  execFileSync(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), "emoji", "add", "u3a-face", png], { env, stdio: "pipe" });
  assert.equal(JSON.parse(fs.readFileSync(path.join(assets, "emoji-library", "library.json"), "utf8"))[0].name, "u3a-face", "gallery emoji add: the asset folder's library");

  // A custom page thrown away and back: the data folder's trash/, never the old workspace's. (gallery trash went in 0.5.0, 5a-C:
  // one line and exit 1; the workbench's 移到回收站 and 还原 are the workspace service's trash and restore.)
  const retired = spawnSync(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), "trash", "home"], { env, encoding: "utf8" });
  assert.ok(retired.status === 1 && retired.stderr.includes("gallery trash 在 0.5.0 去掉了"), retired.stderr);
  const service = createWorkspaceService({ edits: createRequestCheck({ token: "unified-assets-test-token" }), folders: { preview: async () => ({}), pick: async () => ({ ok: false }), defaultFolder: () => null } });
  const [trashStatus, trashed] = await service.run("trash", { slug: "home", kind: "page" });
  assert.ok(trashStatus === 200 && trashed?.ok && trashed.entry?.kind === "page", JSON.stringify(trashed));
  assert.ok(!exists(path.join(assets, "pages", "home")), "the page's folder gone from pages/");
  assert.equal(fs.readdirSync(path.join(data, "trash")).length, 1, "into the data folder's trash/");
  assert.deepEqual((await pageTrashEntries(ws)).map(({ slug, kind }) => `${kind}:${slug}`), ["page:home"], "the old workspace's own trash not listed");
  const [restoreStatus, restored] = await service.run("restore", { id: trashed.entry.id });
  assert.ok(restoreStatus === 200 && restored?.ok, JSON.stringify(restored));
  assert.ok(exists(path.join(assets, "pages", "home", "page.html")), "restored into the asset folder's pages/");
  assert.equal(fs.readdirSync(path.join(data, "trash")).length, 0);

  // Cross-volume fallback: a failed source cleanup must not discard the only intact copy.
  {
    const home = path.join(assets, "pages", "home");
    const beforeCopy = snapshot(home);
    const { rename, rm, unlink, cp } = fsp;
    try {
      fsp.rename = async (from, to) => {
        if (from === home) throw Object.assign(new Error("different volumes"), { code: "EXDEV" });
        return rename(from, to);
      };
      fsp.cp = async (from, to, options) => {
        await cp(from, to, options);
        if (from === home) await fsp.writeFile(path.join(home, "draft.txt"), "added by another writer");
      };
      const [refused, changed] = await service.run("trash", { slug: "home", kind: "page" });
      assert.equal(refused, 409);
      assert.equal(changed.reason, "changed");
      assert.equal(await fsp.readFile(path.join(home, "draft.txt"), "utf8"), "added by another writer");
      assert.equal((await pageTrashEntries(ws)).length, 0);
      await unlink(path.join(home, "draft.txt"));
      fsp.cp = cp;
      fsp.unlink = async (file) => {
        if (file !== path.join(home, "page.json")) return unlink(file);
        throw Object.assign(new Error("another file held"), { code: "EBUSY" });
      };
      const [status] = await service.run("trash", { slug: "home", kind: "page" });
      assert.equal(status, 409);
      assert.equal(exists(path.join(home, "page.html")), false);
      assert.equal(exists(path.join(home, "page.json")), true);
    } finally {
      Object.assign(fsp, { rename, unlink, cp });
    }
    const [kept] = await pageTrashEntries(ws);
    assert.equal(kept.slug, "home");
    assert.deepEqual(snapshot(path.join(data, "trash", kept.id, "page")), beforeCopy);
    await rm(home, { recursive: true, force: true });
    const stored = path.join(data, "trash", kept.id, "page");
    try {
      fsp.rename = async (from, to) => {
        if (from === stored) throw Object.assign(new Error("different volumes"), { code: "EXDEV" });
        await rename(from, to);
        if (to === home) await fsp.writeFile(path.join(stored, "late.txt"), "late addition");
      };
      assert.equal((await service.run("restore", { id: kept.id }))[0], 200);
    } finally {
      fsp.rename = rename;
    }
    assert.deepEqual(snapshot(home), beforeCopy);
    assert.equal(await fsp.readFile(path.join(stored, "late.txt"), "utf8"), "late addition");
    assert.equal((await pageTrashEntries(ws)).length, 0);
    assert.equal((await service.run("restore", { id: kept.id }))[0], 404);
  }

  // Nothing of the old workspace written, every byte of it as it was.
  const after = snapshot(ws);
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name));
  assert.deepEqual(changed, [], `the old workspace's files as they were (${changed.join(", ")})`);

  // ---------- a custom page's trust (6.6; the 1e row of the plan's progress) ----------
  {
    const away = path.join(base, "away");
    fs.mkdirSync(path.join(away, "x"), { recursive: true });
    fs.writeFileSync(path.join(away, "x", "page.html"), "<p>away</p>");
    const page = (folder, slug, text) => {
      fs.mkdirSync(path.join(folder, slug), { recursive: true });
      fs.writeFileSync(path.join(folder, slug, "page.html"), text);
      return path.join(folder, slug, "page.html");
    };
    const folders = trustedPageFolders();
    assert.deepEqual(folders, [path.join(assets, "pages"), path.join(assets, "try")], "the asset folder's pages/ and try/");
    const own = page(path.join(assets, "pages"), "mine", "<p>mine</p>");
    const tried = page(path.join(assets, "try"), "try-0a1b2c3d", "<p>tried</p>");
    const old = page(path.join(ws, "pages"), "old", "<p>old</p>");
    const oldTry = page(path.join(ws, ".gallery", "try"), "try-0a1b2c3e", "<p>old try</p>");
    assert.deepEqual(readOwnPage(own, folders), { text: "<p>mine</p>", trusted: true }, "a page really in ~/.gallery/pages/");
    assert.equal(readOwnPage(tried, folders).trusted, true, "a scratch copy in ~/.gallery/try/");
    assert.equal(readOwnPage(old, folders).trusted, false, "an old workspace's pages/ a folder like any");
    assert.equal(readOwnPage(oldTry, folders).trusted, false, "an old workspace's .gallery/try/ too");
    // A junction out of pages/ (Windows: mklink /J; elsewhere a link of the folder).
    const linked = path.join(assets, "pages", "linked");
    fs.symlinkSync(path.join(away, "x"), linked, "junction");
    assert.ok(exists(path.join(linked, "page.html")), "the link reads");
    assert.equal(readOwnPage(path.join(linked, "page.html"), folders).trusted, false, "a page through a junction out: not trusted");
    assert.equal(reallyIn(path.join(linked, "page.html"), folders), false);
    // A link of the file itself (Windows asks a right for it: passed over where it is refused).
    try {
      fs.mkdirSync(path.join(assets, "pages", "filelink"));
      fs.symlinkSync(path.join(away, "x", "page.html"), path.join(assets, "pages", "filelink", "page.html"), "file");
      assert.equal(readOwnPage(path.join(assets, "pages", "filelink", "page.html"), folders).trusted, false, "a link of page.html out: not trusted");
    } catch (error) {
      if (!["EPERM", "EACCES"].includes(error.code)) throw error;
    }
    // Another case, and the short name of the folder (Windows): the same file, trusted; one out, not.
    if (process.platform === "win32") {
      assert.equal(readOwnPage(own.toUpperCase(), folders).trusted, true, "the page's path in another case");
      assert.equal(readOwnPage(own, folders.map((folder) => folder.toLowerCase())).trusted, true, "the folder's path in another case");
      const short = spawnSync(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"for %I in ("${base}") do @echo %~sI"`], { encoding: "utf8", windowsVerbatimArguments: true }).stdout.trim();
      if (short && short !== base && !short.includes("%")) {
        assert.equal(readOwnPage(path.join(short, "assets", "pages", "mine", "page.html"), folders).trusted, true, `the page by the folder's short name (${short})`);
        assert.equal(readOwnPage(own, folders.map((folder) => folder.replace(base, short))).trusted, true, "the folders by their short name");
        assert.equal(readOwnPage(path.join(short, "away", "x", "page.html"), folders).trusted, false, "one out by its short name: not trusted");
        assert.equal(readOwnPage(path.join(short, "ws", "pages", "old", "page.html"), folders).trusted, false, "the old pages/ by its short name: not trusted");
      }
    }
  }

  // ---------- the 3a security review (2026-12-08) ----------
  // The asset folder never a local folder (its blocks, extensions and pages run as Gallery's): refused as the data folder is, by
  // its own reason (`assets`, stage 3c: the card says which).
  {
    const none = { folders: [], legacy: [], forgotten: [] };
    fs.mkdirSync(path.join(assets, "pages"), { recursive: true });
    fs.mkdirSync(path.join(assets, "components"), { recursive: true });
    for (const folder of [assets, path.join(assets, "pages"), path.join(assets, "components")]) {
      assert.deepEqual(await folderRefusal(folder, { registry: none }), { reason: "assets" }, `${folder}, the asset folder or one in it, no local folder`);
    }
    const holder = path.join(base, "holder");
    fs.mkdirSync(path.join(holder, "inner"), { recursive: true });
    assert.deepEqual(await folderRefusal(holder, { registry: none, assets: path.join(holder, "inner", ".gallery") }), { reason: "assets" }, "a folder holding the asset folder, no local folder");
    assert.equal(await folderRefusal(holder, { registry: none }), null, "another folder added as before");
  }

  // The data folder the owner's alone on POSIX (what it keeps, made 0o700): ownerOnlyFolder made, a folder of this user's with
  // others' rights tightened, another user's left.
  {
    const calls = [];
    const fake = (mode, uid) => ({ mkdirSync: (...args) => calls.push(["mkdir", ...args]), statSync: () => ({ mode, uid }), chmodSync: (...args) => calls.push(["chmod", ...args]) });
    assert.deepEqual(ownerOnlyFolder("/d", { platform: "linux", fsys: fake(0o40755, 1000), uid: 1000 }), { tightened: true });
    assert.deepEqual(calls.slice(-2), [["mkdir", "/d", { recursive: true, mode: 0o700 }], ["chmod", "/d", 0o700]], "a 0o755 folder of the user's made 0o700");
    calls.length = 0;
    assert.deepEqual(ownerOnlyFolder("/d", { platform: "linux", fsys: fake(0o40700, 1000), uid: 1000 }), { tightened: false });
    assert.deepEqual(ownerOnlyFolder("/d", { platform: "darwin", fsys: fake(0o40775, 0), uid: 1000 }), { skipped: "owner" }, "another user's folder left as it is");
    assert.ok(!calls.some(([kind]) => kind === "chmod"));
    assert.deepEqual(ownerOnlyFolder("C:\\d", { platform: "win32", fsys: fake(0o40666, 0), uid: undefined }), { skipped: "windows" });
    assert.deepEqual(calls.at(-1), ["mkdir", "C:\\d", { recursive: true, mode: 0o700 }], "made on Windows too");
    assert.deepEqual(ownerOnlyFolder("/d", { platform: "linux", fsys: { mkdirSync: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } }, uid: 1 }), { skipped: "EACCES" }, "never throws");
    if (process.platform !== "win32") {
      // The real folder: what a server's server.json, a registry, made 0o755 before, a global setting's first write takes in.
      fs.chmodSync(data, 0o755);
      await writeComponentSettings(ws, { pack: "gallery-soft", enabled: true });
      assert.equal(fs.statSync(data).mode & 0o077, 0, "the data folder the owner's alone once a global setting is written");
    }
    // keys.json's temp file made new, none left (./files.mjs writeAtomic with a mode).
    await writeKey(ws, "api.example.com", "AGAIN");
    assert.deepEqual(fs.readdirSync(data).filter((name) => name.startsWith(".keys.json.")), [], "no temp file of keys.json left");
  }

  // A server's announcement (server.json) says nothing of a switch any more, and a command's key goes where the server reads it:
  // the data folder's keys.json, never a workspace's .gallery/keys.json.
  {
    const lease = path.join(base, "lease-data");
    process.env.GALLERY_DATA_DIR = lease;
    try {
      const close = await announcePreviewServer({ home: ws, port: 1, token: "0".repeat(32), every: 0 });
      const record = JSON.parse(fs.readFileSync(path.join(lease, "server.json"), "utf8"));
      assert.ok(!("unified" in record), `server.json names no switch: ${JSON.stringify(Object.keys(record))}`);
      await close();
    } finally {
      process.env.GALLERY_DATA_DIR = data;
    }
    const cliData = path.join(base, "cli-data");
    const cliWs = path.join(base, "cli-ws");
    const cliEnv = { ...process.env, GALLERY_DATA_DIR: cliData, GALLERY_DEFAULT_WORKSPACE: cliWs, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1" };
    execFileSync(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), "block", "key", "api.example.com", "CLI"], { env: cliEnv, stdio: "pipe" });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cliData, "keys.json"), "utf8")), { "api.example.com": "CLI" }, "gallery block key: the data folder's keys.json");
    assert.ok(!exists(path.join(cliWs, ".gallery", "keys.json")), "never the default folder's .gallery/keys.json");
  }

  console.log("unified assets: every global place the asset or data folder's (keys.json the owner's), a scratch folder's own aside, a new user's first start, nothing of an old workspace's places read or written; a page's trust by its real path in ~/.gallery/pages/ alone; the asset folder no local folder, the data folder the owner's, a server's announcement without a switch and a command's key in the data folder");
} finally {
  for (const [name, value] of Object.entries(kept)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  await fsp.rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
