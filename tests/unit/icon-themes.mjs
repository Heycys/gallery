import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { globalPlaces } from "../../src/shared/gallery-paths.mjs";
import { iconThemeMatcher, languageOf } from "../../src/shared/icon-theme-match.mjs";
import { NATIVE_THEME, SHIPPED_FILE, chooseIconTheme, currentIconTheme, iconThemeList, pageTheme, readThemeRecord, removeIconTheme, themePicture } from "../../src/shared/icon-themes.mjs";
import { inLanguage, told } from "../../src/shared/i18n/index.mjs";
import { SHIPPED_ICON_THEMES, createIconThemes, importIconTheme, installShippedIconThemes, packagePath, readJsonc } from "../../src/server/icon-themes.mjs";
import { startProductionServer } from "../../src/server/production.mjs";
import { shippedIconThemesDirectory } from "../../src/shared/paths.mjs";
import { createRequestCheck } from "../../src/server/request-check.mjs";
import { createZip, openZip } from "../../src/transfer/zip.mjs";
import { createWorkspaceService } from "../../src/workbench/service.mjs";

// The file icon themes (设置 › 组件列表 › 文件图标, gallery icon-theme; docs/workbench.md "File icon themes"): which icon of a theme
// a file or a folder takes (shared/icon-theme-match.mjs: VS Code's order of its associations), the import of a VS Code extension's
// theme (src/server/icon-themes.mjs: its resources read, never its code; what is not covered counted; what is refused, why), the
// choice kept in settings.json (shared/icon-themes.mjs), the workbench service's commands and the gallery icon-theme command; the theme
// Gallery ships (Material Icon Theme: its zip, and its import once as a server starts).

const root = path.resolve(import.meta.dirname, "..", "..");
const fixture = path.join(root, "tests", "fixtures", "icon-themes", "material-subset");
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-icon-themes-")));
const places = globalPlaces();
const said = (error) => inLanguage("en", () => told(error));

// The fixture's files (README.md, the fixture's own note, left out) as a zip's entries, `change` changing them first.
async function packageFiles(change = (files) => files) {
  const files = [];
  const walk = (directory, relative) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(directory, entry.name), name);
      else if (name !== "README.md") files.push({ name, data: readFileSync(path.join(directory, entry.name)) });
    }
  };
  walk(fixture, "");
  return change(files);
}
async function vsix(name, change) {
  const file = path.join(temporary, name);
  await fs.writeFile(file, await createZip(await packageFiles(change)));
  return file;
}
const manifestOf = (files) => JSON.parse(files.find((file) => file.name === "extension/package.json").data.toString("utf8"));
const withManifest = (files, change) => files.map((file) => (file.name === "extension/package.json" ? { ...file, data: Buffer.from(JSON.stringify(change(manifestOf(files)))) } : file));

// ---------- the order of a theme's associations ----------
{
  const icons = Object.fromEntries(["file", "folder", "open", "md", "readme", "dts", "ts", "js", "src", "srcOpen", "docsFile", "light", "lightFolder", "late", "json"].map((id) => [id, `/${id}.svg`]));
  const theme = {
    icons,
    dark: {
      file: "file", folder: "folder", folderExpanded: "open",
      fileExtensions: { md: "md", "d.ts": "dts", ts: "ts", "docs/txt": "docsFile", toml: "md" },
      fileNames: { "readme.md": "readme" },
      languageIds: { javascript: "js", typescript: "late", json: "json", python: "font" },
      folderNames: { src: "src", "app/lib": "src" },
      folderNamesExpanded: { src: "srcOpen" },
    },
    light: { fileExtensions: { toml: "light" }, folder: "lightFolder" },
  };
  const iconOf = iconThemeMatcher(theme);
  assert.equal(iconOf({ name: "notes.md" }), "/md.svg", "an extension");
  assert.equal(iconOf({ name: "NOTES.MD" }), "/md.svg", "in any case");
  assert.equal(iconOf({ name: "README.md" }), "/readme.svg", "a whole name over an extension");
  assert.equal(iconOf({ name: "types.d.ts" }), "/dts.svg", "a longer extension over a shorter");
  assert.equal(iconOf({ name: "main.ts" }), "/ts.svg", "an extension over a language (typescript → late)");
  assert.equal(iconOf({ name: "main.mjs" }), "/js.svg", "a language by its extension");
  assert.equal(iconOf({ name: "tsconfig.json" }), "/json.svg", "jsonc falls back to json's icon");
  assert.equal(iconOf({ name: "a.py" }), "/file.svg", "an icon with no picture (a font's) passed over for the next");
  assert.equal(iconOf({ name: "unknown.zzz" }), "/file.svg", "the default file icon");
  assert.equal(iconOf({ name: "a.txt", parent: "docs" }), "/docsFile.svg", "a key of its parent folder");
  assert.equal(iconOf({ name: "a.txt", parent: "other" }), "/file.svg", "only in that folder");
  assert.equal(iconOf({ name: "src", folder: true }), "/src.svg", "a named folder");
  assert.equal(iconOf({ name: "src", folder: true, open: true }), "/srcOpen.svg", "a named folder open");
  assert.equal(iconOf({ name: "lib", folder: true, parent: "app" }), "/src.svg", "a named folder in its parent");
  assert.equal(iconOf({ name: "lib", folder: true }), "/folder.svg", "not elsewhere");
  assert.equal(iconOf({ name: "other", folder: true, open: true }), "/open.svg", "an open folder's generic icon");
  assert.equal(iconOf({ name: "Cargo.toml" }), "/md.svg", "the base section on a dark workbench");
  assert.equal(iconOf({ name: "Cargo.toml" }, { light: true }), "/light.svg", "the light section on a light one");
  assert.equal(iconOf({ name: "x", folder: true }, { light: true }), "/lightFolder.svg");
  assert.equal(iconThemeMatcher({ icons: {}, dark: {} })({ name: "a.md" }), null, "nothing: Gallery's own icon");
  assert.deepEqual([languageOf("Dockerfile"), languageOf("a.tsx"), languageOf("x.yml"), languageOf("Makefile"), languageOf("q.unknown")], ["dockerfile", "typescriptreact", "yaml", "makefile", null]);
}

// ---------- reading a package ----------
{
  assert.deepEqual(readJsonc('{\n  // a comment\n  "a": "x // not a comment, ", /* block */ "b": [1, 2,],\n}'), { a: "x // not a comment, ", b: [1, 2] });
  assert.equal(readJsonc('{"q": "a \\" , }"}').q, 'a " , }', "a comma in a string is the string's");
  assert.equal(packagePath("dist", "./../icons/a.svg"), "icons/a.svg");
  assert.equal(packagePath("dist", "../../outside.svg"), null, "out of the extension");
  assert.equal(packagePath("", "/etc/passwd"), "etc/passwd", "an absolute path is read inside the extension");
  assert.equal(packagePath("", "https://example.com/a.svg"), null, "no address");
  assert.equal(packagePath("icons", "a.svg:stream"), null, "no name a system writes no file by");
}

// ---------- the import ----------
{
  assert.deepEqual(iconThemeList(), { themes: [{ id: NATIVE_THEME, label: "Gallery 原生", builtin: true }], current: NATIVE_THEME, stamp: "" }, "Gallery 原生 alone, in use");
  const material = await vsix("material.vsix");
  const imported = await importIconTheme({ source: material });
  assert.equal(imported.themes.length, 1);
  const [theme] = imported.themes;
  assert.deepEqual([theme.id, theme.label, theme.did, theme.icons], ["material-icon-theme", "Material Icon Theme", "installed", 32]);
  assert.deepEqual(theme.uncovered, { fonts: 1, masks: 0, missing: 0, script: true }, "the font icon counted; the extension has a script of its own");
  assert.equal(currentIconTheme().id, NATIVE_THEME, "imported, not used");
  const folder = path.join(places.assets, "icon-themes", "material-icon-theme");
  assert.ok(existsSync(path.join(folder, "theme.json")) && existsSync(path.join(folder, "icons", "icons", "markdown.svg")));
  assert.ok(!existsSync(path.join(folder, "icons", "extension", "package.json")) && readdirSync(path.join(places.assets, "icon-themes")).every((name) => !name.startsWith(".")), "the pictures alone, no staging left");
  const listed = iconThemeList();
  assert.deepEqual(listed.themes.map((one) => one.id), [NATIVE_THEME, "material-icon-theme"], "Gallery 原生 first");
  assert.equal(listed.themes[1].extension.displayName, "Material Icon Theme");

  // What the workbench draws it with, its pictures served from its folder alone.
  const page = pageTheme("material-icon-theme");
  const iconOf = iconThemeMatcher(page);
  assert.match(iconOf({ name: "a.md" }), /^\/__gallery\/icon-themes\/material-icon-theme\/icons\/icons\/markdown\.svg\?v=[0-9a-f]{16}$/);
  assert.match(iconOf({ name: "Cargo.toml" }, { light: true }), /toml_light\.svg/);
  assert.match(iconOf({ name: "docs", folder: true, open: true }), /folder-docs\.svg/);
  assert.equal(pageTheme(NATIVE_THEME), null);
  assert.equal(themePicture("material-icon-theme", "icons/icons/markdown.svg"), path.join(folder, "icons", "icons", "markdown.svg"));
  for (const bad of ["theme.json", "icons/../theme.json", "icons/icons/../../theme.json", "icons/icons/markdown.svg/..", "icons\\icons\\markdown.svg", "icons/x.json"]) assert.equal(themePicture("material-icon-theme", bad), null, bad);
  assert.equal(themePicture("../material-icon-theme", "icons/icons/markdown.svg"), null);

  // Imported again: replaced, its id and the choice kept.
  await chooseIconTheme("material-icon-theme");
  const again = await importIconTheme({ source: material });
  assert.deepEqual([again.themes[0].id, again.themes[0].did, currentIconTheme().id], ["material-icon-theme", "updated", "material-icon-theme"]);
  assert.equal(JSON.parse(readFileSync(places.settings, "utf8")).iconTheme, "material-icon-theme");

  // Another extension's theme of the same id: its publisher's id before it.
  const other = await vsix("other.vsix", (files) => withManifest(files, (manifest) => ({ ...manifest, publisher: "someone", name: "lookalike" })));
  assert.equal((await importIconTheme({ source: other })).themes[0].id, "someone.material-icon-theme");
  // Never Gallery 原生's id.
  const named = await vsix("named.vsix", (files) => withManifest(files, (manifest) => ({ ...manifest, publisher: "pub", contributes: { iconThemes: [{ ...manifest.contributes.iconThemes[0], id: "gallery" }] } })));
  assert.equal((await importIconTheme({ source: named })).themes[0].id, "pub.gallery");

  // An extension's folder (as VS Code installed it), and a zip of it with its package.json at the root.
  const extension = path.join(fixture, "extension");
  const fromFolder = await importIconTheme({ source: extension });
  assert.deepEqual([fromFolder.themes[0].id, fromFolder.themes[0].icons], ["material-icon-theme", 32]);
  const rooted = await vsix("rooted.zip", (files) => files.filter((file) => file.name.startsWith("extension/")).map((file) => ({ ...file, name: file.name.slice("extension/".length) })));
  assert.equal((await importIconTheme({ source: rooted })).themes[0].icons, 32);

  // Refused, said why.
  const refused = async (source, pattern, code) => {
    const error = await importIconTheme({ source }).then(() => null, (problem) => problem);
    assert.ok(error, `${source} refused`);
    assert.equal(error.code, code, `${path.basename(source)}: ${error.message}`);
    assert.match(said(error), pattern);
  };
  await refused(await vsix("bare.vsix", (files) => files.filter((file) => !file.name.endsWith("package.json"))), /no extension\/package\.json/, "package");
  await refused(await vsix("none.vsix", (files) => withManifest(files, (manifest) => ({ ...manifest, contributes: {} }))), /no file icon theme/, "none");
  await refused(await vsix("generated.vsix", (files) => files.filter((file) => !file.name.endsWith("material-icons.json"))), /generates it when it runs/, "none");
  await refused(await vsix("fonts.vsix", (files) => files.map((file) => (file.name.endsWith("material-icons.json") ? { ...file, data: Buffer.from('{"iconDefinitions": {"a": {"fontCharacter": "\\\\E001"}}, "file": "a"}') } : file))), /no image icons/, "none");
  await refused(path.join(temporary, "nothing.vsix"), /File not found/, "missing");
  const notZip = path.join(temporary, "not.vsix");
  await fs.writeFile(notZip, "not a zip");
  await refused(notZip, /isn't a \.vsix or \.zip/, "package");
  // A picture named out of the extension: not read, counted missing.
  const outside = await vsix("outside.vsix", (files) => files.map((file) => (file.name.endsWith("material-icons.json") ? { ...file, data: Buffer.from(JSON.stringify({ iconDefinitions: { a: { iconPath: "../../../../secret.svg" }, b: { iconPath: "./../icons/markdown.svg" } }, file: "b" })) } : file)));
  const read = await importIconTheme({ source: outside });
  assert.deepEqual([read.themes[0].icons, read.themes[0].uncovered.missing], [1, 1]);
  // The workbench's 选择 .vsix 文件…: its bytes.
  const uploaded = await importIconTheme({ bytes: readFileSync(material), name: "material.vsix" });
  assert.equal(uploaded.themes[0].id, "material-icon-theme");
  assert.ok(readdirSync(path.join(places.assets, "icon-themes")).every((name) => !name.startsWith(".")), "the upload's file taken away");
}

// ---------- the choice ----------
{
  await assert.rejects(chooseIconTheme("bogus"), (error) => error.code === "missing" && /No such file icon theme: bogus/.test(said(error)));
  await assert.rejects(removeIconTheme(NATIVE_THEME), (error) => error.code === "native");
  // A settings.json that does not read: left as it is.
  const kept = readFileSync(places.settings, "utf8");
  await fs.writeFile(places.settings, "{ not json");
  await assert.rejects(chooseIconTheme(NATIVE_THEME), (error) => error.code === "settings");
  assert.equal(readFileSync(places.settings, "utf8"), "{ not json");
  assert.equal(currentIconTheme().id, NATIVE_THEME, "Gallery 原生 shown meanwhile");
  await fs.writeFile(places.settings, kept);
  // The rest of the settings kept.
  const { iconTheme: _, ...settings } = JSON.parse(kept);
  await fs.writeFile(places.settings, JSON.stringify({ ...settings, iconTheme: "material-icon-theme", components: { hidden: ["x"] } }));
  await chooseIconTheme(NATIVE_THEME);
  assert.deepEqual(JSON.parse(readFileSync(places.settings, "utf8")), { ...settings, components: { hidden: ["x"] } }, "the setting taken away, the rest as it was");
  await chooseIconTheme("material-icon-theme");
  // Its folder gone (taken away by hand): Gallery 原生, the setting said.
  await fs.rename(path.join(places.assets, "icon-themes", "material-icon-theme"), path.join(temporary, "away"));
  assert.deepEqual(currentIconTheme(), { id: NATIVE_THEME, stamp: "", missing: "material-icon-theme" });
  assert.equal(iconThemeList().missing, "material-icon-theme");
  await fs.rename(path.join(temporary, "away"), path.join(places.assets, "icon-themes", "material-icon-theme"));
  // Removed while in use: Gallery 原生.
  assert.equal(await removeIconTheme("material-icon-theme"), true);
  assert.equal(currentIconTheme().id, NATIVE_THEME);
  assert.equal(JSON.parse(readFileSync(places.settings, "utf8")).iconTheme, undefined);
  assert.equal(await removeIconTheme("material-icon-theme"), false);
}

// ---------- the workbench service ----------
{
  const token = "icon-themes-test-token";
  const changes = [];
  const service = createWorkspaceService({ edits: createRequestCheck({ token }), iconThemes: createIconThemes(), changed: () => changes.push(1) });
  const server = http.createServer((request, response) => service.handle(request, response, request.url.split("?")[0].split("/").pop()));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const ask = async (method, name, body) => {
    const response = await fetch(`http://127.0.0.1:${port}/__gallery/workspace/${name}`, {
      method, headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${port}`, "X-Gallery-Token": token }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return [response.status, await response.json()];
  };
  try {
    const material = path.join(temporary, "material.vsix");
    let [status, answer] = await ask("POST", "icon-theme-install", { zip: readFileSync(material).toString("base64"), name: "material.vsix" });
    assert.equal(status, 200, JSON.stringify(answer));
    assert.deepEqual([answer.imported.themes[0].id, answer.current], ["material-icon-theme", NATIVE_THEME]);
    [status, answer] = await ask("POST", "icon-themes", { use: "material-icon-theme" });
    assert.deepEqual([status, answer.current], [200, "material-icon-theme"]);
    [, answer] = await ask("GET", "icon-themes");
    assert.deepEqual([answer.themes[0].id, answer.current], [NATIVE_THEME, "material-icon-theme"]);
    [, answer] = await ask("GET", "icon-theme?id=material-icon-theme");
    assert.match(answer.theme.icons.markdown, /\/__gallery\/icon-themes\/material-icon-theme\//);
    [, answer] = await ask("GET", "outline");
    assert.deepEqual(answer.iconTheme, { id: "material-icon-theme", stamp: currentIconTheme().stamp }, "the sidebar's outline says the theme in use");
    [status, answer] = await ask("POST", "icon-themes", { use: "bogus" });
    assert.deepEqual([status, answer.reason], [409, "missing"]);
    [status, answer] = await ask("POST", "icon-theme-install", { path: path.join(temporary, "nothing.vsix") });
    assert.deepEqual([status, answer.reason], [409, "missing"]);
    [status, answer] = await ask("POST", "icon-themes", { use: NATIVE_THEME });
    assert.deepEqual([status, answer.current], [200, NATIVE_THEME]);
    [status, answer] = await ask("POST", "icon-themes", { remove: "material-icon-theme" });
    assert.deepEqual([status, answer.themes.map((one) => one.id).includes("material-icon-theme")], [200, false]);
    assert.ok(changes.length >= 4, "each change told the workbench");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

// ---------- gallery icon-theme ----------
{
  const env = { ...process.env, GALLERY_NO_BROWSER: "1" };
  const gallery = (...args) => spawnSync(process.execPath, [path.join(root, "src", "cli", "bin.mjs"), "icon-theme", ...args], { cwd: temporary, env, encoding: "utf8", timeout: 120_000 });
  let ran = gallery("list");
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /gallery {2}Gallery 原生 {2}Gallery's own icons {2}\(in use\)/);
  ran = gallery("import", path.join(temporary, "material.vsix"), "--use");
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /Imported the file icon theme Material Icon Theme \(material-icon-theme\): 32 icons\.\nNot shown: 1 icon drawn with a font character[^\n]*never run[^\n]*\nIn use: Material Icon Theme\./);
  ran = gallery("list", "--json");
  const listed = JSON.parse(ran.stdout);
  assert.deepEqual([listed.current, listed.themes.map((one) => one.id)], ["material-icon-theme", [NATIVE_THEME, "someone.material-icon-theme", "pub.gallery", "material-icon-theme"]], "the first imported first (material-icon-theme removed and imported again since)");
  ran = gallery("use", "GALLERY 原生");
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(currentIconTheme().id, NATIVE_THEME);
  ran = gallery("use", "material icon theme");
  assert.match(ran.stdout, /Material Icon Theme is in use/);
  ran = gallery("off");
  assert.equal(currentIconTheme().id, NATIVE_THEME);
  ran = gallery("use", "bogus");
  assert.deepEqual([ran.status, ran.stderr.trim()], [1, "No file icon theme bogus: gallery icon-theme list says each."]);
  ran = gallery("import", path.join(temporary, "none.vsix"));
  assert.equal(ran.status, 1);
  assert.match(ran.stderr, /Not imported: This extension has no file icon theme/);
  ran = gallery("remove", "pub.gallery");
  assert.equal(ran.status, 0, ran.stderr);
  ran = gallery("bogus");
  assert.equal(ran.status, 2);
}

// ---------- the theme Gallery ships ----------
{
  // Its zip: the extension's resources alone (no code), the theme SHIPPED_ICON_THEMES names, its licence beside it and inside.
  assert.equal(SHIPPED_ICON_THEMES.length, 1);
  const [material] = SHIPPED_ICON_THEMES;
  const zipFile = path.join(shippedIconThemesDirectory, material.file);
  assert.ok(existsSync(path.join(shippedIconThemesDirectory, "LICENSE-material-icon-theme.txt")), "its licence beside it");
  const zip = openZip(zipFile);
  try {
    const names = zip.entries.map((entry) => entry.name);
    const pictures = names.filter((name) => name.startsWith("extension/icons/"));
    assert.deepEqual(names.filter((name) => !name.startsWith("extension/icons/")).sort(), ["extension/LICENSE.txt", "extension/dist/material-icons.json", "extension/package.json"], "package.json, the theme, the icons and the licence: no code");
    assert.ok(pictures.length === 1261 && pictures.every((name) => name.endsWith(".svg")), "the 1,261 pictures the theme names");
    const manifest = readJsonc(zip.read(zip.entries.find((entry) => entry.name === "extension/package.json")).toString("utf8"));
    assert.deepEqual([`${manifest.publisher}.${manifest.name}`, manifest.version, manifest.license, manifest.contributes.iconThemes.map((theme) => theme.id)], [material.extension, "5.41.0", "MIT", [material.theme]]);
    assert.ok(material.file.includes(manifest.version), "the zip named by its version");
    assert.match(zip.read(zip.entries.find((entry) => entry.name === "extension/LICENSE.txt")).toString("utf8"), /MIT License[\s\S]*Material Extensions/);
  } finally {
    zip.close();
  }

  // Places of their own (a new user's asset and data folders), the environment given (NO_PACKS is the tests' everywhere else).
  let fresh = 0;
  const newPlaces = () => {
    fresh += 1;
    return globalPlaces({ env: { GALLERY_ASSETS_DIR: path.join(temporary, `shipped-${fresh}`, "assets"), GALLERY_DATA_DIR: path.join(temporary, `shipped-${fresh}`, "data") } });
  };
  const ids = (where) => iconThemeList(where).themes.map((one) => one.id);
  const recordOf = (where) => JSON.parse(readFileSync(path.join(where.assets, "icon-themes", SHIPPED_FILE), "utf8"));
  const lines = [];
  const start = (where, env = {}) => installShippedIconThemes({ places: where, env, log: (line) => lines.push(line) });

  // GALLERY_NO_PACKS: none, nothing written.
  const off = newPlaces();
  assert.deepEqual(await start(off, { GALLERY_NO_PACKS: "1" }), { did: "off", themes: [] });
  assert.ok(!existsSync(path.join(off.assets, "icon-themes")), "nothing written");

  // The first start: imported, as the .vsix's own import gives it (its stamp the .vsix's), not used.
  const first = newPlaces();
  assert.deepEqual(await start(first), { did: "done", themes: [{ theme: "material-icon-theme", did: "imported", id: "material-icon-theme" }] });
  assert.deepEqual(ids(first), [NATIVE_THEME, "material-icon-theme"], "listed after Gallery 原生");
  const listed = iconThemeList(first).themes[1];
  assert.deepEqual([listed.label, listed.version, listed.icons, listed.extension.id, listed.uncovered], ["Material Icon Theme", "5.41.0", 1261, "PKief.material-icon-theme", { fonts: 0, masks: 0, missing: 0, script: true }]);
  assert.equal(readThemeRecord("material-icon-theme", first).stamp, "183c5693ff4d6757", "the pictures and the theme the .vsix gives");
  assert.match(iconThemeMatcher(pageTheme("material-icon-theme", first))({ name: "README.md" }), /\/icons\/icons\/readme\.svg\?v=/);
  assert.equal(currentIconTheme(first).id, NATIVE_THEME, "imported, not used");
  assert.ok(!existsSync(first.settings), "the settings not written");
  assert.deepEqual(Object.keys(recordOf(first).themes), ["material-icon-theme"]);
  assert.deepEqual([recordOf(first).themes["material-icon-theme"].did, recordOf(first).themes["material-icon-theme"].version], ["imported", "5.41.0"]);
  assert.ok(lines.some((line) => /Material Icon Theme 5\.41\.0 imported/.test(line)), lines.join("\n"));
  assert.ok(readdirSync(path.join(first.assets, "icon-themes")).every((name) => name === SHIPPED_FILE || !name.startsWith(".")), "no staging left");

  // The next start: nothing imported again; the theme the user turned on stays in use.
  const imported = readThemeRecord("material-icon-theme", first).imported;
  await chooseIconTheme("material-icon-theme", first);
  assert.deepEqual((await start(first)).themes, [{ theme: "material-icon-theme", did: "recorded", id: "material-icon-theme" }]);
  assert.equal(readThemeRecord("material-icon-theme", first).imported, imported, "not imported again");
  assert.equal(currentIconTheme(first).id, "material-icon-theme", "the choice as it was");
  // Removed by the user (移除): never put back.
  assert.equal(await removeIconTheme("material-icon-theme", first), true);
  assert.deepEqual((await start(first)).themes[0].did, "recorded");
  assert.deepEqual(ids(first), [NATIVE_THEME], "removed, it stays away");
  assert.equal(currentIconTheme(first).id, NATIVE_THEME);

  // The user's own import of the same theme there already (another version: the fixture's subset): kept, never a second copy;
  // removed, never put back either.
  const own = newPlaces();
  await importIconTheme({ source: path.join(temporary, "material.vsix") }, own);
  await chooseIconTheme("material-icon-theme", own);
  assert.deepEqual((await start(own)).themes, [{ theme: "material-icon-theme", did: "there", id: "material-icon-theme" }]);
  assert.deepEqual([ids(own), iconThemeList(own).themes[1].icons, currentIconTheme(own).id], [[NATIVE_THEME, "material-icon-theme"], 32, "material-icon-theme"], "the user's own kept, in use");
  assert.equal(recordOf(own).themes["material-icon-theme"].did, "there");
  await removeIconTheme("material-icon-theme", own);
  await start(own);
  assert.deepEqual(ids(own), [NATIVE_THEME]);
  // Another extension's theme of the same id is not the same theme: Gallery's is imported beside it (its publisher's id).
  const lookalike = newPlaces();
  await importIconTheme({ source: path.join(temporary, "other.vsix") }, lookalike);
  assert.deepEqual((await start(lookalike)).themes, [{ theme: "material-icon-theme", did: "imported", id: "pkief.material-icon-theme" }]);

  // A record that does not read: left as it is, nothing imported.
  const unread = newPlaces();
  await fs.mkdir(path.join(unread.assets, "icon-themes"), { recursive: true });
  await fs.writeFile(path.join(unread.assets, "icon-themes", SHIPPED_FILE), "{ not json");
  assert.deepEqual(await start(unread), { did: "unread", themes: [] });
  assert.equal(readFileSync(path.join(unread.assets, "icon-themes", SHIPPED_FILE), "utf8"), "{ not json");
  assert.deepEqual(ids(unread), [NATIVE_THEME]);
  // Its zip not there (a package cut short): said, not recorded, tried again at the next start.
  const missing = newPlaces();
  const failed = await installShippedIconThemes({ places: missing, env: {}, directory: path.join(temporary, "nowhere"), log: (line) => lines.push(line) });
  assert.ok(failed.themes[0].failed, JSON.stringify(failed));
  assert.ok(!existsSync(path.join(missing.assets, "icon-themes", SHIPPED_FILE)), "not recorded");
  assert.deepEqual((await start(missing)).themes[0].did, "imported", "the next start imports it");

  // A server's start (production.mjs, the npm package's and the desktop app's) imports it, beside Gallery's block packs.
  const before = { data: process.env.GALLERY_DATA_DIR, assets: process.env.GALLERY_ASSETS_DIR, home: process.env.GALLERY_DEFAULT_WORKSPACE, packs: process.env.GALLERY_NO_PACKS };
  const server = path.join(temporary, "server");
  Object.assign(process.env, { GALLERY_DATA_DIR: path.join(server, "data"), GALLERY_ASSETS_DIR: path.join(server, "assets"), GALLERY_DEFAULT_WORKSPACE: path.join(server, "home"), GALLERY_NO_PACKS: "" });
  let running = null;
  try {
    await fs.mkdir(path.join(server, "home"), { recursive: true });
    running = await startProductionServer({ port: 0, web: null, watch: false, signals: false, log: { log() {}, warn() {}, error: console.error } });
    assert.deepEqual(ids(globalPlaces()), [NATIVE_THEME, "material-icon-theme"], "the server's start imported it");
    assert.equal(currentIconTheme(globalPlaces()).id, NATIVE_THEME);
  } finally {
    await running?.close();
    for (const [key, name] of [["data", "GALLERY_DATA_DIR"], ["assets", "GALLERY_ASSETS_DIR"], ["home", "GALLERY_DEFAULT_WORKSPACE"], ["packs", "GALLERY_NO_PACKS"]]) {
      if (before[key] === undefined) delete process.env[name];
      else process.env[name] = before[key];
    }
  }
  // The dev server's (src/server/index.mjs prepareHost) starts it the same way.
  assert.match(readFileSync(path.join(root, "src", "server", "index.mjs"), "utf8"), /await installOfficialPacks\([^\n]*\n[^\n]*\n\s*await installShippedIconThemes\(/);
}

console.log("Checked the file icon themes: VS Code's order of a theme's associations (names, extensions, languages, parent folders, open folders, the light section, icons with no picture passed over), a .vsix, a zip and an extension's folder imported (its resources alone, what is not covered counted, refusals said), the choice in settings.json and its fallbacks, the workbench service's commands and the outline's theme, gallery icon-theme, and the theme Gallery ships (its zip the extension's resources alone, imported once as a server starts, not used, never put back once removed, none under GALLERY_NO_PACKS, the user's own import kept).");
