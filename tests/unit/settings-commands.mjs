import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away as the process ends)
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listOf, onOff, settingPairs, UsageError } from "../../src/cli/arguments.mjs";
import { FORMAT_WORDS, formatRows, settingsAsked } from "../../src/cli/folder-settings.mjs";
import { ELSEWHERE, IN_BROWSER, SETTINGS } from "../../src/cli/settings.mjs";
import { USAGE } from "../../src/cli/usage.mjs";
import { startProductionServer } from "../../src/server/production.mjs";
import { settingsChange, settingsText } from "../../src/shared/folder-settings.mjs";
import { HIDEABLE_FORMATS, addFolder, folderSettings, folderStateDirectory } from "../../src/shared/folders.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { SERVER_KNOWS, findPreviewServer } from "../../src/shared/preview-server.mjs";
import { WINDOW_SETTINGS, windowSet, windowTaken, windowTakes, windowValues } from "../../src/shared/window-settings.mjs";
import { jsonLook, textLook, workspaceLook } from "../../src/shared/workspace-look.mjs";

// gallery settings and gallery folder settings (0.5.5; docs/workbench.md "Settings for an Agent", docs/folders.md "The settings"): the
// words <key>=<value> read; the interface's settings kept on this computer listed and set where the interface keeps them, every control
// of 设置 either set by a command or named with its place; a folder's settings changed by the card's own rules, with no server and through
// a running one; 允许联网 refused by both. What a browser keeps for itself (theme, density, language…) asked of the windows open through
// the server, a window here stood for by its event stream and its answer (the browser's own part: the scenario settingsByCommand).

// ---------- the words ----------
const usage = (run) => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof UsageError, error.stack);
    return error.message;
  }
  return null;
};
assert.deepEqual(settingPairs(["Web-Pictures=off", "exclude+=归档/", "exclude-=a=b", "format:C++=.cpp", "formats="], ""), [
  { key: "web-pictures", op: "", value: "off" }, { key: "exclude", op: "+", value: "归档/" }, { key: "exclude", op: "-", value: "a=b" }, { key: "format:C++", op: "", value: ".cpp" }, { key: "formats", op: "", value: "" },
]);
assert.match(usage(() => settingPairs(["pdf"], "formats")), /Not <key>=<value>: pdf \(the keys: formats\)/);
assert.deepEqual([onOff("x", "ON"), onOff("x", "false")], [true, false]);
assert.match(usage(() => onOff("full", "yes")), /full is on or off, not "yes"/);
assert.deepEqual(listOf("a, b，c\n"), ["a", "b", "c"]);

// ---------- a folder's settings: what is asked, by the card's rules ----------
assert.deepEqual(FORMAT_WORDS.flatMap(([, ids]) => ids).sort(), [...HIDEABLE_FORMATS].sort(), "every format the card may hide has its word");
const plain = { exclude: ["旧/"], gitignore: true, remoteImages: true, trust: "restricted", formats: [], hidden: ["pdf"], subpages: true };
const asked = (...words) => settingsAsked(settingPairs(words, ""), plain);
assert.deepEqual([asked("formats=-pdf,-image"), asked("formats=+pdf")], [asked("formats-=pdf,image"), asked("formats+=pdf")], "a list of formats each signed: taken out of what shows, or put to it");
assert.deepEqual(asked("web-pictures=off", "gitignore=off", "subpages=off"), { remoteImages: false, gitignore: false, subpages: false });
assert.deepEqual(asked("formats-=图片,media", "formats+=PDF"), { hidden: ["image", "audio", "video"] }, "by key or by the card's word, one put back");
assert.deepEqual(asked("formats=markdown").hidden, HIDEABLE_FORMATS.filter((id) => id !== "markdown"), "the whole list");
assert.deepEqual(asked("formats=all"), { hidden: [] });
assert.deepEqual([asked("exclude=a/,*.b").exclude, asked("exclude+=a/").exclude, asked("exclude-=旧/").exclude, asked("exclude=").exclude, asked("exclude+=C:/Program Files/Git/归档/").exclude], [["a/", "*.b"], ["旧/", "a/"], [], [], ["旧/", "/归档/"]], "Git Bash's path of a word that starts with / read as typed");
{
  const { formats } = asked("format:代码=.py ts");
  assert.deepEqual(formats.map(({ name, extensions }) => ({ name, extensions })), [{ name: "代码", extensions: [".py", ".ts"] }]);
  const own = { ...plain, formats, hidden: [formats[0].id] };
  assert.deepEqual(settingsAsked(settingPairs(["format:代码=.go"], ""), own).formats, [{ ...formats[0], extensions: [".go"] }], "changed in place, its id kept");
  assert.deepEqual(settingsAsked(settingPairs(["format:代码="], ""), own), { formats: [] });
  assert.deepEqual(formatRows(own).at(-1), { key: "代码", ids: [formats[0].id], label: ".py .ts", own: true, shown: false });
}
assert.match(usage(() => asked("trust=on")), /允许联网\) is the user's own to set/);
for (const [word, said] of [["formats=word", /No format "word"/], ["color=red", /No folder setting "color"/], ["gitignore+=on", /gitignore takes =/], ["format:没有=", /no format of its own called 没有/]]) assert.match(usage(() => asked(word)), said);
assert.deepEqual(USAGE.folder.match(/(?<!")\bformats[-+]?=\w+,[\w,]+/g), null, "an example with a comma stands in quotes: PowerShell makes two words of it");
assert.deepEqual(settingsChange({ hidden: ["gallery-html"] }, plain), { refused: ["hidden", "要隐藏的格式不对"] });
assert.deepEqual(JSON.parse(settingsText({ dialect: { obsidian: true }, subpages: false, newFormat: "csv" }, { subpages: true })), { version: 1, exclude: [], gitignore: true, dialect: { obsidian: true } }, "what the card does not name is kept");

// ---------- every control of 设置 is set by a command or named with its place ----------
{
  const pages = readFileSync(path.join(projectRoot, "src/workbench/app/features/preferences/SettingsPages.tsx"), "utf8");
  const controls = [...pages.matchAll(/<(?:Row|Switch)\s+field="(?!shortcut-)[^"]+"\s+label=\{t\('([^']+)'\)/g)].map(([, label]) => label);
  const known = new Set([...SETTINGS.map((each) => each.label), ...Object.values(WINDOW_SETTINGS).map(({ label }) => label), ...IN_BROWSER.flatMap(([, names]) => Object.values(names)), ...ELSEWHERE.map(([what]) => what)]);
  assert.ok(controls.length > 12, controls.join("、"));
  assert.deepEqual(controls.filter((label) => !known.has(label)), [], "a control of 设置 gallery settings says nothing of");
  for (const key of [...SETTINGS.map((each) => each.key), ...Object.keys(WINDOW_SETTINGS)]) assert.ok(new RegExp(`(?:^|[ ,])${key}(?:[ ,]|$)`, "m").test(USAGE.settings), `gallery help settings names ${key}`);
}

// ---------- what a window keeps for itself: its words ----------
assert.deepEqual([windowTaken("theme", "dark"), windowTaken("theme", "blue"), windowTaken("sidebar-width", "300"), windowTaken("sidebar-width", "300.5"), windowTaken("outline-width", "400"), windowTaken("toString", "x"), windowTaken("theme", null)], [true, false, true, false, false, false, false]);
assert.deepEqual([windowSet({}), windowSet({ theme: "dark" }), windowSet({ theme: "dark", x: "1" }), windowSet([]), windowSet(null)], [{}, { theme: "dark" }, null, null, null]);
assert.deepEqual(windowValues({ theme: "dark", density: "huge", x: "1" }), { theme: "dark" });
assert.deepEqual([windowTakes("theme"), windowTakes("trash-limit"), windowTakes("sidebar-width")], ["system, light, dark", "100, 10, 0 (MB)", "216 to 480 (px)"]);

// ---------- the commands, with no server ----------
// In roots of its own: another test of the same process (kit:check) has kept a look or a folder in the shared one.
const root = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "settings-commands-")));
const ROOTS = { GALLERY_DATA_DIR: "data", GALLERY_ASSETS_DIR: "assets", GALLERY_DEFAULT_WORKSPACE: "home" };
const before = Object.fromEntries(Object.keys(ROOTS).map((name) => [name, process.env[name]]));
for (const [name, folder] of Object.entries(ROOTS)) process.env[name] = path.join(root, folder);
await fs.mkdir(process.env.GALLERY_DEFAULT_WORKSPACE, { recursive: true });
const gallery = (...argv) => new Promise((resolve) => execFile(process.execPath, [path.join(projectRoot, "src", "cli", "bin.mjs"), ...argv], { cwd: root, env: { ...process.env, GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_AUTOSTART: "1", GALLERY_NO_UPDATE_CHECK: "1" }, windowsHide: true }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));
const valueOf = (settings, key) => settings.find((each) => each.key === key)?.value;
{
  const listed = JSON.parse((await gallery("settings", "--json")).stdout);
  assert.deepEqual(listed.settings.map((each) => each.key), [...SETTINGS.map((each) => each.key), ...Object.keys(WINDOW_SETTINGS)]);
  assert.deepEqual([listed.windows, valueOf(listed.settings, "theme")], [[], null], "no window open: what they keep is not known");
  assert.deepEqual(["font", "size", "full", "text-size", "json-level", "recent", "recent-limit", "file-icons"].map((key) => valueOf(listed.settings, key)), ["sans", "default", "off", "default", "1", "on", "10", "gallery"]);
  assert.ok(listed.browserOnly.some(({ names }) => names.includes("新建块的默认样式")) && listed.elsewhere.some(({ command }) => command.startsWith("gallery folder settings")));
  const done = await gallery("settings", "font=serif", "size=17", "wide-tables=on", "text-size=15.5", "json-level=all", "recent=off", "recent-limit=5");
  assert.equal(done.code, 0, done.stderr);
  assert.match(done.stdout, /^改好了：font=serif（字体）\n改好了：size=17/);
  assert.deepEqual(workspaceLook(), { font: "serif", size: "17", tables: "wide" }, "the default look, where the interface keeps it");
  assert.deepEqual([textLook().size, textLook().basis, jsonLook().level], [0, "sans", "all"]);
  assert.equal((await gallery("settings", "size=default", "text-size=default", "recent-limit=6")).code, 0);
  assert.deepEqual([workspaceLook(), textLook().basis, jsonLook().level], [{ font: "serif", tables: "wide" }, undefined, "all"], "the others kept");
  const now = JSON.parse((await gallery("settings", "--json")).stdout).settings;
  assert.deepEqual([valueOf(now, "recent"), valueOf(now, "recent-limit"), valueOf(now, "text-size")], ["off", "6", "default"]);
  // The browser's own with no window open: its place said, nothing written, whatever else was asked. The user's alone: likewise.
  const browser = await gallery("settings", "theme=dark", "font=mixed");
  assert.equal(browser.code, 1);
  assert.match(browser.stderr, /没有改：设置 › 外观 › 主题存在用户的浏览器或桌面版窗口里，现在没有开着的 Gallery 窗口/);
  assert.match(browser.stderr, /\n下一步：先运行 gallery open，[^\n]*等几秒[^\n]*再运行一次这条命令。[^\n]*用的是桌面版，就请他打开桌面版[^\n]*还是没有窗口，才请用户/, "the Agent opens one itself, and waits for it; the desktop app's own is the user's to open");
  assert.match((await gallery("settings", "new-blocks=x", "font=mixed")).stderr, /要用户自己改：设置 › 组件列表/);
  assert.equal(workspaceLook().font, "serif");
  for (const words of [["font=comic"], ["recent-limit=0"], ["recent-limit=51"], ["json-level=x"], ["text-size=9"], ["color=red"], ["font+=serif"], ["font"], ["theme=blue"], ["density+=compact"], ["sidebar-width=100"], ["trash-limit=5"]]) assert.equal((await gallery("settings", ...words)).code, 2, words.join(" "));
  const startup = await gallery("settings", "startup=on");
  assert.equal(startup.code, 1, "a Gallery run from its source starts at no login");
  assert.match(startup.stderr, /问题：/);
}
// 写作偏好's order (gallery preferences order): those named first, the others as they stood.
{
  const folder = path.join(process.env.GALLERY_ASSETS_DIR, "preferences");
  await fs.mkdir(folder, { recursive: true });
  for (const name of ["甲", "乙", "丙"]) await fs.writeFile(path.join(folder, `${name}.md`), `# ${name}\n`);
  const names = async () => JSON.parse((await gallery("preferences", "list", "--json", "--all")).stdout).map((item) => item.name);
  const before = await names();
  assert.equal((await gallery("preferences", "order", before[2], before[1])).code, 0);
  assert.deepEqual(await names(), [before[2], before[1], ...before.filter((name, at) => at !== 1 && at !== 2)]);
  assert.equal((await gallery("preferences", "off", "甲")).code, 0);
  for (const words of [["order"], ["order", "没有"], ["on", "甲", "乙"]]) assert.equal((await gallery("preferences", ...words)).code, 2, words.join(" "));
}
const notes = path.join(root, "笔记");
await fs.mkdir(notes);
await fs.writeFile(path.join(notes, "a.md"), "# a\n");
const { id } = await addFolder(notes);
{
  const said = await gallery("folder", "settings", notes);
  assert.equal(said.code, 0, said.stderr);
  assert.match(said.stdout, /formats=markdown,html,.*media\n/);
  assert.match(said.stdout, /允许联网：关（只有用户自己能改/);
  const done = await gallery("folder", "settings", "笔记", "formats-=pdf,image", "web-pictures=off", "exclude=归档/,*.tmp", "--json");
  assert.equal(done.code, 0, done.stderr);
  const answer = JSON.parse(done.stdout);
  assert.deepEqual([answer.folder.id, valueOf(answer.settings, "web-pictures"), valueOf(answer.settings, "exclude"), answer.userOnly], [id, false, ["归档/", "*.tmp"], { allowNetwork: false }], "named by the name its column shows");
  assert.deepEqual([folderSettings(id).hidden, folderSettings(id).remoteImages], [["image", "pdf"].sort((a, b) => HIDEABLE_FORMATS.indexOf(a) - HIDEABLE_FORMATS.indexOf(b)), false]);
  assert.match((await gallery("folder", "settings", id, "online=on")).stderr, /the user's own to set/, "允许联网 by another word: whose it is");
  const refused = await gallery("folder", "settings", id, "trust=trusted");
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /the user's own to set[^\n]*\nUsage: gallery folder settings/);
  assert.equal(folderSettings(id).trust, "restricted");
  const taken = await gallery("folder", "settings", id, "format:笔记=.md");
  assert.equal(taken.code, 1);
  assert.match(taken.stderr, /\.md 已经是「Markdown」的后缀/);
  assert.equal((await gallery("folder", "settings", path.join(root, "没有"))).code, 1);
  assert.equal((await gallery("folder", "settings")).code, 2);
}

// ---------- through a running server: the card's own route, its sidebar's list and its pages told ----------
const running = await startProductionServer({ port: 0, web: null, watch: true, signals: false, log: { log() {}, warn() {}, error: console.error } });
try {
  assert.ok(await findPreviewServer(), "the server announced");
  const at = `http://127.0.0.1:${running.port}`;
  const settings = () => fetch(`${at}/~${id}/__gallery/folder/settings`).then((response) => response.json());
  assert.equal((await settings()).settings.remoteImages, false);
  const done = await gallery("folder", "settings", notes, "web-pictures=on", "formats=all", "subpages=off");
  assert.equal(done.code, 0, done.stderr);
  const now = (await settings()).settings;
  assert.deepEqual([now.remoteImages, now.hidden, now.subpages, now.exclude], [true, [], false, ["归档/", "*.tmp"]], "the running folder has them at once");
  assert.equal((await gallery("settings", "recent=on", "font=sans")).code, 0);
  const outline = await fetch(`${at}/__gallery/workspace/outline`).then((response) => response.json());
  assert.deepEqual([outline.folders.recent.hidden, outline.folders.recent.limit], [false, 6]);

  // Windows open (their streams, each answering as windowSettings.ts does): told what to set, each asked once, its values said; one that
  // never answers is not waited for past the others.
  const { token } = await findPreviewServer();
  const post = (body, headers = { "X-Gallery-Token": token }) => fetch(`${at}/__gallery/workspace/window-settings`, { method: "POST", headers: { "Content-Type": "application/json", Origin: at, ...headers }, body: JSON.stringify(body) });
  const windows = [];
  const open = async (app, kept, answers = true) => {
    const stop = new AbortController();
    const response = await fetch(`${at}/__gallery/events?workspace`, { signal: stop.signal });
    const window = { heard: [], stop: () => stop.abort() };
    windows.push(window);
    (async () => {
      let text = "";
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        text += chunk;
        for (let end; (end = text.indexOf("\n\n")) !== -1; text = text.slice(end + 2)) {
          const [, id, set] = /^data: window-settings (\S+) (\S+)$/m.exec(text.slice(0, end)) ?? [];
          if (!id) continue;
          window.heard.push(JSON.parse(decodeURIComponent(set)));
          Object.assign(kept, window.heard.at(-1));
          if (answers) await post({ answer: id, app, values: { ...kept, own: "x" } });
        }
      }
    })().catch(() => {});
    return window;
  };
  const browser = await open("browser", { theme: "system", density: "regular" });
  // A server of 0.5.4 (it says nothing of what it knows): stopped at before anything is asked of it, in the one sentence; never "no window is
  // open", nor a format that is not one.
  {
    const record = path.join(process.env.GALLERY_DATA_DIR, "server.json");
    const text = await fs.readFile(record, "utf8");
    const { knows, ...older } = JSON.parse(text);
    assert.deepEqual(knows, [...SERVER_KNOWS]);
    await fs.writeFile(record, JSON.stringify(older));
    try {
      const sentence = `端口 ${running.port} 上的 Gallery 服务是旧版本，做不了这件事：先运行 gallery stop，再运行这条命令`;
      const theme = await gallery("settings", "theme=dark", "font=mixed");
      assert.deepEqual([theme.code, theme.stderr], [1, `问题：没有改：${sentence}。\n`]);
      assert.notEqual(workspaceLook().font, "mixed", "nothing else of the line set either");
      assert.ok((await gallery("settings")).stdout.includes(sentence), "the list says why the windows' own are not known");
      const formats = await gallery("folder", "settings", notes, "formats-=pdf");
      assert.deepEqual([formats.code, formats.stderr.includes(sentence)], [1, true], formats.stderr);
      const known = await gallery("folder", "settings", notes, "formats-=yaml");
      assert.equal(known.code, 0, `what it does know is asked of it: ${known.stderr}`);
      assert.equal((await gallery("folder", "settings", notes, "formats=all")).code, 0);
    } finally {
      await fs.writeFile(record, text);
    }
    assert.deepEqual(browser.heard, [], "no window was told anything");
  }
  const dark = await gallery("settings", "theme=dark", "font=serif", "density=compact");
  assert.equal(dark.code, 0, dark.stderr);
  assert.match(dark.stdout, /改好了：theme=dark（主题，在浏览器里）/);
  assert.match(dark.stdout, /改好了：font=serif（字体）/);
  assert.deepEqual(browser.heard, [{ theme: "dark", density: "compact" }], "asked once, of its own settings alone");
  await open("desktop", { theme: "light", density: "compact" });
  const both = JSON.parse((await gallery("settings", "--json")).stdout);
  assert.deepEqual([both.windows.sort(), valueOf(both.settings, "density")], [["browser", "desktop"], "compact"]);
  assert.match(valueOf(both.settings, "theme"), /^(?:dark（浏览器）、light（桌面版）|light（桌面版）、dark（浏览器）)$/, "each window's where they differ");
  await open("browser", {}, false);
  assert.equal((await gallery("settings", "theme=light")).code, 0, "one that gives no answer holds nothing up");
  assert.equal((await post({ set: { theme: "blue" } })).status, 400);
  assert.equal((await post({ set: {} }, { "X-Gallery-Token": "x" })).status, 403);
  assert.deepEqual(await (await post({ answer: "none", values: {} })).json(), { ok: true, heard: false });
  for (const window of windows) window.stop();
} finally {
  await running.close();
}
assert.ok(existsSync(path.join(folderStateDirectory(id), "settings.json")));
for (const [name, value] of Object.entries(before)) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

console.log("Checked gallery settings and gallery folder settings: the words read, every control of 设置 set or named with its place, the look, the text's size, a JSON's level and 临时文件 written where the interface keeps them, a folder's formats, pictures and paths by the card's rules with no server and through a running one, 允许联网 refused.");
