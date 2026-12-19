import { openSettingsSection } from "../settings-window.mjs";
import fs from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { installerName } from "../../../src/cli/updates.mjs";

// 设置 › 安装 Skill… and 检查更新… (the desktop plan's 1.3, 1.4, D4; docs/workbench.md "Install Skill and Check for updates").
// No test asks npm or GitHub: a server of the scenario's own (`feed`, GALLERY_UPDATE_FEED) stands in for npm's registry and
// GitHub's API, and GALLERY_TEST_DISTRIBUTION makes the studio's server (a checkout's: "dev") answer as npm's, npx's or the desktop
// app's (GET /__gallery/about, GET /__gallery/updates). The update cache is the studio's (GALLERY_CACHE_DIR), never the user's.
// skillInstallCard checks the localized message, the command from /__gallery/about and the copied text.
// It also checks the copy confirmation, Escape and the inline update results in About.
// Save light and dark pictures with GALLERY_D4_SHOTS=<folder>.
// fileAssocCard: 设置 › 默认打开方式… (FA5 of the file-association plan; docs/workbench.md "Install Skill and Check for updates"): a
//   browser has no such row; a desktop window (a page window.galleryDesktop whose fileTypes and openDefaultApps are
//   desktop/main/assoc.cjs's createAssoc itself, run here against a reg.exe and a settings shell of the scenario's own, never the
//   system's: nothing real is read or opened) has it last in 设置, and its card says each case: Windows registered (the formats, the
//   pale-blue button that hands the system's default-apps page of Gallery's to the shell, and nothing else is asked of the registry
//   but the one query), not registered (no button), the registry not readable (the button anyway), macOS installed (Finder's
//   steps, no button), macOS from source, another system. Light and dark pictures with GALLERY_ASSOC_SHOTS=<folder>.
// updateCheck: each case of the plan's 1.4 table: a checkout (开发版本…), npm (newer: the command in a copy box, the dot on 设置
//   and 有新版本 in its menu; latest; offline, 重试), npx, the desktop app's server in a browser (newer with this platform's
//   installer: 下载 opens it, 查看更新说明; no installer: 查看发布页; GitHub refusing: 403; offline), and a desktop window (a
//   window.galleryDesktop stand-in whose checkUpdates is desktop/main/updates.cjs itself, run here against the feed: the shell's
//   version and platform compared, openExternal given the download). Pictures of each with GALLERY_D4_SHOTS.

const require = createRequire(import.meta.url);
const desktopUpdates = require("../../../desktop/main/updates.cjs");
const desktopAssoc = require("../../../desktop/main/assoc.cjs");
const SHOTS = process.env.GALLERY_D4_SHOTS ?? "";
const ASSOC_SHOTS = process.env.GALLERY_ASSOC_SHOTS ?? "";

/** The scenario's stand-in for npm's registry and GitHub's API: `mode.npm` and `mode.github` say what each answers. */
async function startFeed() {
  const mode = { npm: { status: 200, version: "99.0.0" }, github: { status: 200, release: null } };
  const asked = { npm: 0, github: 0 };
  const server = http.createServer((request, response) => {
    const url = decodeURIComponent(request.url ?? "");
    const send = (status, body) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (url.includes("@heycys/gallery/latest")) {
      asked.npm++;
      return mode.npm.status === 200 ? send(200, { name: "@heycys/gallery", version: mode.npm.version }) : send(mode.npm.status, { error: "feed" });
    }
    if (url.includes("repos/Heycys/gallery/releases/latest")) {
      asked.github++;
      return mode.github.status === 200 ? send(200, mode.github.release) : send(mode.github.status, { message: "API rate limit exceeded" });
    }
    send(404, { error: "not found" });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const release = (tag, assets) => ({ tag_name: `v${tag}`, html_url: `${url}release/v${tag}`, assets: assets.map((name) => ({ name, size: 157_677_528, browser_download_url: `${url}download/${name}` })) });
  return { url, mode, asked, release, close: () => new Promise((resolve) => server.close(resolve)) };
}

const waitUntil = async (t, test, timeout = 10000) => {
  const until = Date.now() + timeout;
  for (;;) {
    try {
      if (await test()) return true;
    } catch {}
    if (Date.now() > until) return false;
    await t.sleep(100);
  }
};

async function openWorkbench(t) {
  await t.blank();
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.page.goto(t.home(), { waitUntil: "load" });
  await t.page.waitForSelector(".sb-foot .ws-btn", { timeout: 20000 });
  await waitUntil(t, () => t.page.evaluate(() => !document.querySelector(".ws-dot.loading, .ws-dot.offline")), 10000);
}

async function choose(t, label) {
  if (label === "安装 Skill…") return openSettingsSection(t, "skill");
  if (label === "检查更新…") {
    await openSettingsSection(t, "about");
    const check = '[data-setting="updates"] .setting-action';
    await t.page.waitForSelector(check, { visible: true, timeout: 5000 });
    await t.page.click(check);
  } else if (label === "默认打开方式…") {
    await openSettingsSection(t, "general");
    await t.page.click('[data-setting="association"] button');
  } else throw new Error("Unknown setting: " + label);
}

/** The card shown now: which, its state, its words, its buttons, the copy box's text; null when none. */
const cardNow = (t) => t.page.evaluate(() => {
  const card = document.querySelector(".about-card, [data-card=skill], .settings-update");
  if (!card) return null;
  const buttons = [...card.querySelectorAll("button")].filter((button) => !button.classList.contains("about-close"));
  const flat = buttons.every((button) => {
    const style = getComputedStyle(button);
    return parseFloat(style.borderTopWidth) === 0 && !/inset/.test(style.boxShadow);
  });
  const rect = card.getBoundingClientRect();
  return {
    card: card.dataset.card,
    inline: !!card.closest(".settings-page") && !document.querySelector(".about-card"),
    state: card.dataset.state,
    check: !!document.querySelector('.about-check .setting-action'),
    notes: card.querySelector('.about-text a.about-notes')?.href ?? null,
    status: card.getAttribute("role"),
    text: [...card.querySelectorAll(".about-text")].map((node) => node.textContent).join(" "),
    detail: card.querySelector(".about-text + .about-detail")?.textContent ?? card.querySelector(".about-detail")?.textContent ?? "",
    foot: card.querySelector(".about-foot")?.textContent ?? "",
    buttons: buttons.map((button) => button.textContent.trim()),
    primary: buttons.filter((button) => button.classList.contains("primary")).map((button) => button.textContent.trim()),
    copy: card.querySelector(".about-say")?.dataset.copy ?? null,
    badge: card.querySelector(".about-badge")?.dataset.tone ?? "",
    flat,
    inView: rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth,
  };
});

async function shoot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.sleep(250);
  const clip = await t.page.evaluate(() => {
    const target = document.querySelector(".dialog, .about-card, .settings-shell") ?? document.querySelector(".sb-foot");
    const r = target.getBoundingClientRect();
    const x = Math.max(0, r.left - 40), y = Math.max(0, r.top - 40);
    return { x, y, width: Math.min(innerWidth - x, r.width + 80), height: Math.min(innerHeight - y, r.height + 80) };
  });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`), clip, captureBeyondViewport: false });
}

const closeCard = async (t) => {
  await t.page.keyboard.press("Escape");
  await waitUntil(t, () => t.page.evaluate(() => !document.querySelector(".about-card, [data-card=skill], .settings-update")), 3000);
};

/** The skill prompt as the card writes it in Chinese (SkillInstall.tsx skillPrompt), for `command`. */
const promptOf = (command) => `请用本机已有的 Gallery 为我安装 Skill，装好后告诉我版本号。\n\`${command} skill install\``;
// Windows clipboard text may use CRLF. Compare the exact two lines on every platform.
const copiedPrompt = page => page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, "\n"));

const about = (t) => t.page.evaluate(() => fetch("/__gallery/about").then((response) => response.json()));

export async function skillInstallCard(t) {
  const { page } = t;
  await openWorkbench(t);
  await page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
  const facts = await about(t);
  await openSettingsSection(t, 'about');
  const rows = await page.$$eval('.settings-tabs button', buttons => buttons.map(el => el.dataset.settingsTab));
  t.check(rows.includes("agent") && rows.at(-2) === "skill" && rows.at(-1) === "about", "writing tools and About in the settings rail", JSON.stringify(rows));
  t.check(await page.$eval('.settings-brand small', el => el.textContent) === "v" + facts.version, "About shows the installed version");
  await shoot(t, "settings-menu-light");
  await choose(t, "安装 Skill…");
  t.check(await waitUntil(t, async () => (await cardNow(t))?.state === "ready", 5000), "安装 Skill… opens its card", JSON.stringify(await cardNow(t)));
  let card = await cardNow(t);
  t.check(card.card === "skill" && card.copy === promptOf(facts.command), "a checkout's card: the prompt names the command /__gallery/about says", JSON.stringify({ copy: card.copy, command: facts.command }));
  t.check(facts.distribution === "dev" && /^node \S*src[\\/]cli[\\/]bin\.mjs"?$|^node ".*src[\\/]cli[\\/]bin\.mjs"$/.test(facts.command), "a checkout's command is node <checkout>/src/cli/bin.mjs", facts.command);
  t.check(card.copy.includes("skill install") && !/--agent|--dir/.test(card.copy), "a single installation request without per-agent instructions");
  t.check(card.text === "复制给 Agent 时会包含本机的完整命令。" && !card.foot, "one short line above the prompt");
  t.check(card.flat && card.inView, "flat buttons (no border line), the card in view", JSON.stringify(card));
  // The install panel has a neutral navigation icon and a plain outlined prompt.
  const skillLook = {};
  for (const scheme of ["light", "dark"]) {
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(150);
    skillLook[scheme] = await page.evaluate(() => {
      const icon = document.querySelector('[data-settings-tab="skill"] .settings-icon');
      const box = document.querySelector('[data-card="skill"] .about-say');
      return { color: getComputedStyle(icon).color, fill: getComputedStyle(icon).backgroundColor,
        prompt: getComputedStyle(box).backgroundColor };
    });
  }
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  t.check(Object.values(skillLook).every(look => look.fill === "rgba(0, 0, 0, 0)" && look.prompt === look.fill)
    && !/35, 131, 226|67, 155, 255/.test(JSON.stringify(skillLook)), "neutral icon and unfilled prompt in both themes", JSON.stringify(skillLook));
  await shoot(t, "skill-card-light");
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await shoot(t, "skill-card-dark");
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await page.evaluate(() => document.querySelector(".about-copy").click());
  t.check(await waitUntil(t, async () => (await copiedPrompt(page)) === card.copy, 3000), "复制 includes the complete local command", await copiedPrompt(page).catch((error) => error.message));
  t.check(await waitUntil(t, () => page.evaluate(() => document.querySelector(".about-copy")?.textContent === "已复制" && (document.querySelector(".toast")?.textContent ?? "").includes("已复制，交给 Agent 就行")), 3000), "the button says 已复制 and the workbench says so", await page.evaluate(() => [document.querySelector(".about-copy")?.textContent, document.querySelector(".toast")?.textContent]));
  await closeCard(t);
  t.check(!(await cardNow(t)), "Esc closes it", "");
  // Updates stay in the About panel in both themes.
  await choose(t, "检查更新…");
  t.check(await waitUntil(t, async () => (await cardNow(t))?.state === "dev", 8000), "检查更新… of a checkout: 开发版本", JSON.stringify(await cardNow(t)));
  const updatesLook = {};
  for (const scheme of ["light", "dark"]) {
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(150);
    updatesLook[scheme] = await cardNow(t);
  }
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  t.check(Object.values(updatesLook).every(look => look.inline && look.inView && !look.badge), "update results stay in About in both themes", JSON.stringify(updatesLook));
  await closeCard(t);
  // npm's: the command is gallery.
  try {
    await t.restart({ env: { GALLERY_TEST_DISTRIBUTION: "npm", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_CACHE_DIR: path.join(t.env.TEMP, "d4-cache") } });
    await openWorkbench(t);
    await choose(t, "安装 Skill…");
    await waitUntil(t, async () => (await cardNow(t))?.state === "ready", 5000);
    card = await cardNow(t);
    t.check(card.copy === promptOf("gallery"), "npm install prompt uses the gallery command", card.copy);
    await closeCard(t);
    const local = "/Applications/Gallery.app/Contents/Resources/bin/gallery";
    await page.evaluate(path => { window.galleryDesktop = { apiVersion: 2, skillCommand: async () => path }; }, local);
    await choose(t, "安装 Skill…");
    t.check(await waitUntil(t, async () => (await cardNow(t))?.copy === promptOf(local), 5000), "a desktop window uses its own CLI even on an npm server");
    const saved = await page.evaluate(() => {
      const before = localStorage.getItem("gallery:preferences");
      localStorage.setItem("gallery:preferences", JSON.stringify({ ...JSON.parse(before || "{}"), quietNotices: true }));
      return before;
    });
    try {
      await page.click(".about-copy");
      t.check(await waitUntil(t, async () => (await copiedPrompt(page)) === promptOf(local), 3000), "desktop copy includes the app path");
      t.check(await waitUntil(t, () => page.evaluate(() => document.querySelector(".about-copy")?.textContent === "已复制"), 3000), "the button itself confirms the copy");
      t.check(await page.evaluate(() => !document.querySelector(".toast")?.textContent.includes("已复制")), "减少通知 leaves out the duplicate copy notice");
    } finally {
      await page.evaluate(value => value === null ? localStorage.removeItem("gallery:preferences") : localStorage.setItem("gallery:preferences", value), saved);
    }
    await closeCard(t);
    await page.evaluate(() => { window.galleryDesktop = { apiVersion: 1 }; });
    await choose(t, "安装 Skill…");
    t.check(await waitUntil(t, async () => (await cardNow(t))?.copy === promptOf("gallery"), 5000), "a legacy shell can still use the service command");
    await closeCard(t);
    await page.evaluate(() => { delete window.galleryDesktop; });
  } finally {
    await t.restart({});
  }
}

/** The card now, as cardNow gives it, and the two grey lines of formats. */
const assocNow = async (t) => {
  const card = await cardNow(t);
  if (!card) return null;
  return { ...card, ...(await t.page.evaluate(() => ({ names: document.querySelector(".about-card .about-detail:not(.about-exts)")?.textContent ?? "", exts: document.querySelector(".about-card .about-exts")?.textContent ?? "" }))) };
};

async function shootAssoc(t, name) {
  if (!ASSOC_SHOTS) return;
  await fs.mkdir(ASSOC_SHOTS, { recursive: true });
  await t.sleep(250);
  const clip = await t.page.evaluate(() => {
    const target = document.querySelector(".about-card") ?? document.querySelector(".settings-shell");
    const r = target.getBoundingClientRect();
    const x = Math.max(0, r.left - 40), y = Math.max(0, r.top - 40);
    return { x, y, width: Math.min(innerWidth - x, r.width + 80), height: Math.min(innerHeight - y, r.height + 80) };
  });
  await t.page.screenshot({ path: path.join(ASSOC_SHOTS, `${name}.png`), clip, captureBeyondViewport: false });
}

export async function fileAssocCard(t) {
  const { page } = t;
  // A browser: no function, so no row: 设置 ends as it did.
  await openWorkbench(t);
  await openSettingsSection(t, "general");
  t.check(!await page.$('[data-setting="association"]') && !!await page.$('[data-setting="startup"]'), "browser: no default file association control in the system section");
  await shootAssoc(t, "settings-menu-browser-light");
  await page.keyboard.press("Escape");

  // A desktop window: createAssoc is the shell's own code, the registry and the settings shell are the scenario's.
  const typesFile = path.join(path.dirname(require.resolve("../../../desktop/main/assoc.cjs")), "file-types.json");
  const registry = []; // each reg.exe call as it was made: [file, args]
  const settings = []; // each address the shell was given
  const facts = { platform: "win32", packaged: true, reg: "registered" };
  const execFile = (file, args, options, done) => {
    registry.push([file, args]);
    if (facts.reg === "registered") return done(null, `\r\nHKEY_CURRENT_USER\\Software\\RegisteredApplications\r\n    HeycysGallery    REG_SZ    Software\\HeycysGallery\\Capabilities\r\n\r\n`);
    if (facts.reg === "missing") return done(Object.assign(new Error("not found"), { code: 1 }), "");
    return done(Object.assign(new Error("no reg.exe"), { code: "ENOENT" }), "");
  };
  const assoc = () => desktopAssoc.createAssoc({ platform: facts.platform, packaged: facts.packaged, typesFile, execFile, shell: { openExternal: async (uri) => { settings.push(uri); } }, log: () => {} });
  const asked = [];
  await page.exposeFunction("__assocTypes", (language) => { asked.push(language); return assoc().fileTypes(language); });
  await page.exposeFunction("__assocSettings", () => assoc().openDefaultApps());
  await page.evaluateOnNewDocument(() => {
    window.galleryDesktop = { apiVersion: 1, version: "0.0.1", platform: "win32", arch: "x64", fileTypes: (language) => window.__assocTypes(language), openDefaultApps: () => window.__assocSettings() };
  });
  await openWorkbench(t);
  await openSettingsSection(t, "general");
  t.check(await page.$eval('[data-setting="association"]', el => el.textContent.includes("默认打开方式") && !!el.closest('.setting-group').querySelector('[data-setting="startup"]')), "desktop: file associations next to startup");
  await shootAssoc(t, "settings-menu-desktop-light");
  await page.keyboard.press("Escape");
  const open = async (state) => {
    await choose(t, "默认打开方式…");
    await waitUntil(t, async () => (await cardNow(t))?.state === state, 8000);
    return assocNow(t);
  };
  const flatShot = async (name) => {
    await shootAssoc(t, `${name}-light`);
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await shootAssoc(t, `${name}-dark`);
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  };

  // Windows, registered by the installer: the formats, the button; the person makes the default in the system's own page.
  let card = await open("registered");
  t.check(card.card === "assoc" && card.text.startsWith("Gallery 已经出现在系统「打开方式」的候选里，没有改动这些文件现在的默认程序。") && card.text.includes("想双击就用 Gallery 打开，在系统设置里把 Gallery 设为这些文件的默认应用。"), "Windows, registered: Gallery is among the candidates, no default changed, and where to make it one", JSON.stringify(card));
  t.check(card.names === "Markdown 文档、HTML 文档、CSV 表格、TSV 表格、JSON Lines 数据、文本文档、日志文件、JSON 文件、YAML 文件" && card.exts === ".md  .markdown  .html  .htm  .csv  .tsv  .jsonl  .ndjson  .txt  .log  .json  .yaml  .yml", "the formats the list holds, each type once by name and the thirteen extensions", JSON.stringify({ names: card.names, exts: card.exts }));
  t.check(JSON.stringify(card.buttons) === JSON.stringify(["打开系统的默认应用设置"]) && JSON.stringify(card.primary) === JSON.stringify(["打开系统的默认应用设置"]) && card.flat && card.inView && !card.inline, "one pale-blue flat button, 打开系统的默认应用设置, the card in view (a card of its own over 设置 › 通用, FileAssoc.tsx)", JSON.stringify(card));
  t.check(asked.at(-1) === "zh" && registry.length >= 1 && registry.every(([file, args]) => /[\\/]System32[\\/]reg\.exe$/i.test(file) && JSON.stringify(args) === JSON.stringify(["query", "HKCU\\Software\\RegisteredApplications", "/v", "HeycysGallery"])), "the card asks the page's language and the registry one thing only: reg.exe query RegisteredApplications /v HeycysGallery (nothing is written)", JSON.stringify({ asked, registry }));
  await flatShot("assoc-windows-registered");
  await page.evaluate(() => document.querySelector(".about-defaults").click());
  t.check(await waitUntil(t, async () => settings.length === 1, 3000) && settings[0] === desktopAssoc.SETTINGS_URI && settings[0] === "ms-settings:defaultapps?registeredAppUser=HeycysGallery", "the button gives the system's default-apps page of Gallery's to the shell, and nothing else", JSON.stringify(settings));
  t.check((await cardNow(t))?.state === "registered", "the card stays", JSON.stringify(await cardNow(t)));
  await closeCard(t);

  // Windows, not registered (run from source, or the install skipped it): said, no button.
  facts.reg = "missing";
  card = await open("unregistered");
  t.check(card.text === "这一份 Gallery 没有登记到系统的「打开方式」里（从源码运行，或者安装时跳过了）。重新安装就会登记。" && card.buttons.length === 0 && card.names === "", "Windows, not registered: said so and to install again, no button, no list", JSON.stringify(card));
  await flatShot("assoc-windows-unregistered");
  await closeCard(t);
  facts.packaged = false;
  facts.reg = "registered";
  card = await open("unregistered");
  t.check(card.buttons.length === 0, "an app run from source is not registered, whatever an install elsewhere says (no button)", JSON.stringify(card));
  await closeCard(t);
  facts.packaged = true;

  // Windows, the registry not readable: said, the button all the same.
  facts.reg = "unreadable";
  card = await open("unknown");
  t.check(card.text.startsWith("没能读到 Gallery 有没有出现在系统「打开方式」的候选里。") && JSON.stringify(card.buttons) === JSON.stringify(["打开系统的默认应用设置"]), "Windows, the registry not readable: said, and the button is still there", JSON.stringify(card));
  await closeCard(t);

  // macOS, installed: Finder's steps, no button. Run from source, and another system.
  facts.platform = "darwin";
  card = await open("mac");
  t.check(card.text.includes("Gallery 已经出现在系统「打开方式」的候选里") && card.text.includes("在访达里选中一个这种文件 › 显示简介 › 打开方式 选 Gallery › 全部更改…") && card.buttons.length === 0 && card.names.startsWith("Markdown 文档"), "macOS, installed: the same first sentence and the formats, then Finder's steps, no button", JSON.stringify(card));
  await flatShot("assoc-mac");
  await closeCard(t);
  facts.packaged = false;
  card = await open("macSource");
  t.check(card.text === "这一份 Gallery 是从源码运行的，没有登记到系统的「打开方式」里。装上桌面版的安装包就会登记。" && card.buttons.length === 0, "macOS, from source: said, no button", JSON.stringify(card));
  await closeCard(t);
  facts.platform = "linux";
  card = await open("other");
  t.check(card.text === "这个系统上，Gallery 还没有登记到「打开方式」里。" && card.buttons.length === 0, "another system: said, no button", JSON.stringify(card));
  await closeCard(t);
  t.check(settings.length === 1, "the shell was given the settings page once in all (the one click)", JSON.stringify(settings));
}

// Stand in for the shared native installer. No network, system quit or installer here.
export async function updateReady(t) {
  const { page } = t;
  await page.evaluateOnNewDocument(() => {
    window.__calls = [];
    window.__install = { phase: "idle" };
    window.galleryDesktop = {
      apiVersion: 1, version: "0.5.0", platform: "win32", arch: "x64",
      checkUpdates: async ({ now }) => {
        window.__calls.push(now ? "manual" : "background");
        window.__install = { phase: "downloading", latest: "1.0.0", percent: 42 };
        return { ok: true, state: "newer", latest: "1.0.0", source: "github", distribution: "desktop" };
      },
      installUpdate: async (action, latest) => {
        if (action !== "status") {
          window.__calls.push(action + " " + latest);
          window.__install = { phase: "restarting", latest };
        }
        return { ...window.__install };
      },
    };
  });
  await openWorkbench(t);
  const button = ".sb-foot .ws-update-ready";
  const actions = () => page.evaluate(() => window.__calls.join(","));
  await page.waitForFunction(() => window.__install.phase === "downloading");
  t.check(!await page.$(".ws-update, .ws-update-ready, .dialog, .settings-shell"), "download is quiet");
  await openSettingsSection(t, "about");
  await page.waitForSelector('.about-check [data-state="downloading"]');
  t.check((await cardNow(t)).text.includes("42%"), "About sees the same background progress");
  await closeCard(t);
  await page.evaluate(() => { window.__install.phase = "ready"; });
  await page.waitForSelector(button, { visible: true, timeout: 5000 });
  const geometry = await page.$eval(button, el => {
    const box = el.getBoundingClientRect(), right = el.nextElementSibling;
    return el.getAttribute("aria-label").includes("1.0.0") && right.matches(".icon-btn") &&
      el.querySelector("svg") && box.width === box.height && getComputedStyle(el).borderRadius === "50%" &&
      right.getBoundingClientRect().left - box.right <= 10 && !document.querySelector(".ws-update");
  });
  t.check(geometry, "one round download control immediately before the theme button");
  await shoot(t, "update-ready-light");
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await shoot(t, "update-ready-dark");
  await page.click(button);
  await page.waitForSelector('.dialog [data-choice="install"]');
  t.check(await page.evaluate(() => {
    const el = document.querySelector(".dialog[role=alertdialog]"), box = el.getBoundingClientRect();
    return Math.abs(box.left + box.width / 2 - innerWidth / 2) <= 1 &&
      Math.abs(box.top + box.height / 2 - innerHeight / 2) <= 1 &&
      el.textContent.includes("Gallery 1.0.0 已下载") && el.querySelector(".dialog-btn.primary").textContent === "重启并更新" &&
      !document.querySelector(".settings-shell");
  }), "the standard centered dialog identifies the download without opening Settings");
  await shoot(t, "update-confirm-dark");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => document.activeElement.matches(".ws-update-ready"));
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await page.click(button);
  await shoot(t, "update-confirm-light");
  await page.click('.dialog [data-choice="later"]');
  t.check(await actions() === "background" && !!await page.$(button), "Escape and Later keep it ready, no recheck or installation", await actions());
  await page.click(button);
  await page.click('.dialog [data-choice="install"]');
  await page.waitForSelector(button, { hidden: true });
  t.check(await actions() === "background,install 1.0.0", "one explicit install for the exact version, no extra download", await actions());
  // Normal close protection can veto a restart. The shell then becomes ready again.
  await page.evaluate(() => { window.__install.phase = "ready"; });
  await page.waitForSelector(button, { visible: true, timeout: 5000 });
  await page.evaluate(() => {
    window.__install = { phase: "error", latest: "1.0.0", reason: "integrity" };
    window.dispatchEvent(new Event("focus"));
  });
  await page.waitForSelector(".ws-update");
  t.check(!await page.$(button) && await actions() === "background,install 1.0.0", "a failed verification cannot offer a restart");
  await page.click(".ws-update");
  await page.waitForSelector(".about-download");
  t.check((await cardNow(t)).detail.includes("校验失败"), "manual recovery stays available in About");
  await closeCard(t);

  // No visit to Settings on this load. Check the narrower sidebar and Mac's
  // "next launch" wording with the English strings too.
  await page.evaluate(() => {
    localStorage.setItem("gallery:language", "en");
    localStorage.setItem("gallery/workbench:sidebar", JSON.stringify({ expanded: true, width: 216 }));
  });
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.__install.phase === "downloading");
  await page.evaluate(() => {
    window.galleryDesktop.platform = "darwin";
    window.__install.phase = "ready";
  });
  await page.waitForSelector(button, { visible: true, timeout: 5000 });
  t.check(await page.$eval(".sb-foot", el => {
    const label = el.querySelector(".ws-name");
    return el.offsetWidth === 216 && el.scrollWidth <= el.clientWidth &&
      label.textContent === "Settings" && label.scrollWidth <= label.clientWidth;
  }), "the English label and both icons fit at minimum width");
  await shoot(t, "update-ready-narrow-en");
  await page.click(button);
  await page.waitForSelector(".dialog");
  t.check(await page.$eval(".dialog", el => el.textContent.includes("next time you open Gallery") &&
    el.querySelector(".dialog-btn.primary").textContent === "Restart and update"), "English Mac dialog explains deferred installation");
  await shoot(t, "update-confirm-mac-en");
  await page.mouse.click(8, 8);
  await page.waitForSelector(".dialog", { hidden: true });
  t.check(await actions() === "background" && !!await page.$(button), "clicking outside keeps the staged update");
  await page.evaluate(() => {
    localStorage.removeItem("gallery:language");
    localStorage.removeItem("gallery/workbench:sidebar");
  });
}

export async function updateCheck(t) {
  const { page } = t;
  const feed = await startFeed();
  const opened = () => page.evaluate(() => window.__opened ?? []);
  const summary = "有新版本 99.0.0，查看更新说明";
  const check = async (name, state, nativeMenu = false) => {
    if (nativeMenu) await page.evaluate(() => window.__checkForUpdates());
    else await choose(t, "检查更新…");
    await waitUntil(t, async () => (await cardNow(t))?.state === state, 15000);
    const card = await cardNow(t);
    await shoot(t, `updates-${name}`);
    return card;
  };
  try {
    await page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
    // A checkout: 开发版本, nothing asked.
    await openWorkbench(t);
    const facts = await about(t);
    const version = facts.version;
    let card = await check("dev", "dev");
    t.check(card.text === `开发版本 ${version}（从源码运行），不检查更新。` && card.buttons.length === 0, "a checkout: 开发版本 …（从源码运行）, no button", JSON.stringify(card));
    t.check(card.inline && await page.evaluate(() => document.activeElement.matches('[data-setting="updates"] button')),
      "checking for updates leaves focus in About");
    await closeCard(t);
    t.check(!await page.$('.settings-shell'), "one Escape closes settings after an update check");

    // A desktop window: window.galleryDesktop's checkUpdates is desktop/main/updates.cjs, run here against the feed for a shell of
    // 0.0.1 on macOS on Apple silicon (another version than the server's, another platform than this machine's).
    const shell = desktopUpdates.createUpdates({ version: "0.0.1", platform: "darwin", arch: "arm64", env: { GALLERY_UPDATE_FEED: feed.url }, fetchImpl: fetch });
    const shellAsked = [];
    await page.exposeFunction("__galleryShellCheck", (options) => {
      shellAsked.push(options);
      return shell.check(options ?? {});
    });
    await page.evaluateOnNewDocument(() => {
      window.galleryDesktop = { apiVersion: 1, version: "0.0.1", platform: "darwin", arch: "arm64",
        onCommand: (name, handler) => { if (name === "check-updates") window.__checkForUpdates = handler; return () => {}; },
        checkUpdates: (options) => window.__galleryShellCheck(options ?? {}),
        openExternal: (url) => { (window.__opened ??= []).push(url); return Promise.resolve(true); } };
    });
    feed.mode.github = { status: 200, release: feed.release("99.0.0", ["Gallery-99.0.0-arm64.dmg", "Gallery-99.0.0-x64.dmg", "Gallery-Setup-99.0.0-x64.exe"]) };
    await openWorkbench(t);
    t.check(await waitUntil(t, () => page.evaluate(() => document.querySelector(".sb-foot .ws-update")?.textContent === "有新版本"), 8000), "the shell's background result offers an update beside Settings", JSON.stringify(shellAsked));
    const backgroundCount = shellAsked.length;
    await page.click(".sb-foot .ws-update");
    t.check(await waitUntil(t, () => page.evaluate(() => Boolean(document.querySelector('.settings-about [data-state="newer"] .about-download'))), 4000),
      "the shortcut opens About with the existing download action");
    card = await cardNow(t);
    t.check(card.text === summary && !card.check && shellAsked.length === backgroundCount && !(await opened()).length,
      "the shortcut neither requests the feed again nor starts a download", JSON.stringify(shellAsked));
    t.check(await page.$eval(".settings-brand small", el => el.textContent === "v0.0.1") &&
      await page.$eval(".about-check", (el, summary) => el.textContent === summary + "下载", summary),
      "the installed version appears only under Gallery, with no service version, filename or size below");
    await closeCard(t);
    await openSettingsSection(t, "about");
    t.check(await page.$eval('[data-setting="updates"]', el => el.textContent.includes("有新版本")) && !!await page.$('[data-settings-tab="about"] .ws-dot.update'), "About shows the update indicator and text");
    await shoot(t, "settings-menu-newer");
    await page.keyboard.press("Escape");
    card = await check("desktop-newer", "newer", true);
    t.check(card.text === summary && card.notes === `${feed.url}release/v99.0.0` && !card.detail && !card.check && card.status === "status",
      "the version and release notes share one status line", JSON.stringify(card));
    t.check(JSON.stringify(card.buttons) === JSON.stringify(["下载"]) && JSON.stringify(card.primary) === JSON.stringify(["下载"]) && card.inline && card.flat, "one pale-blue download action", JSON.stringify(card));
    t.check(shellAsked.some((options) => options.now === true), "检查更新… asked the shell at once (now)", JSON.stringify(shellAsked));
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await shoot(t, "updates-desktop-newer-dark");
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await page.evaluate(() => document.querySelector(".about-download").click());
    await page.focus(".about-notes");
    await page.keyboard.press("Enter");
    t.check(JSON.stringify(await opened()) === JSON.stringify([`${feed.url}download/Gallery-99.0.0-arm64.dmg`, `${feed.url}release/v99.0.0`]), "下载 and 查看更新说明 go to the shell's openExternal: the installer's address, the release's page", JSON.stringify(await opened()));
    await closeCard(t);
    await page.evaluate(() => {
      window.__manualActions = [];
      window.galleryDesktop.installUpdate = async action => { window.__manualActions.push(action); return { phase: "manual" }; };
    });
    await page.click(".sb-foot .ws-update");
    await page.waitForFunction(() => document.querySelector(".about-download")?.textContent === "手动下载");
    card = await cardNow(t);
    t.check(card.text === summary && !card.check && !card.detail && card.buttons.join("") === "手动下载",
      "manual install offers the same compact status with a single manual download", JSON.stringify(card));
    await shoot(t, "updates-desktop-manual");
    await page.click(".about-download");
    t.check((await opened()).at(-1) === `${feed.url}download/Gallery-99.0.0-arm64.dmg` &&
      await page.evaluate(() => window.__manualActions.every(action => action === "status")), "manual download opens the installer externally");
    await closeCard(t);
    // A newer shell owns the download. Closing settings must not abort or restart it.
    await page.evaluate(() => {
      window.galleryDesktop.installUpdate = async () => ({ phase: "error", reason: "changed", latest: "99.0.0" });
    });
    await page.click(".sb-foot .ws-update");
    await page.waitForFunction(() => document.querySelector(".about-download")?.textContent === "重试");
    card = await cardNow(t);
    t.check(!card.check && card.detail.includes("发布版本已变化") && card.buttons.join("") === "重试", "a failed install has one retry", JSON.stringify(card));
    feed.mode.github = { status: 403 };
    await page.click(".about-download");
    await page.waitForSelector('.settings-update[data-state="refused"] .about-retry');
    t.check(!await page.$(".sb-foot .ws-update"), "a changed release can be rechecked and its retry stays in About after the shortcut disappears");
    await closeCard(t);
    feed.mode.github = { status: 200, release: feed.release("99.0.0", ["Gallery-99.0.0-arm64.dmg", "Gallery-99.0.0-x64.dmg", "Gallery-Setup-99.0.0-x64.exe"]) };
    await page.evaluate(() => {
      window.__installs = [];
      window.__phase = "idle";
      window.galleryDesktop.installUpdate = async (action, latest) => {
        if (action !== "status") {
          window.__installs.push([action, latest]);
          window.__phase = action === "download" ? "downloading" : "restarting";
        }
        return { phase: window.__phase, latest: "99.0.0", percent: 47 };
      };
    });
    await check("desktop-install", "newer");
    t.check(await page.evaluate(() => document.activeElement.matches(".about-download")), "manual check transfers keyboard focus to Download");
    const positions = () => page.evaluate(() => [".settings-brand", ".about-text", ".settings-service"].map(selector =>
      document.querySelector(".settings-about " + selector).offsetTop));
    const beforeDownload = await positions();
    const steady = async phase => {
      const current = await positions();
      t.check(current.every((top, i) => Math.abs(top - beforeDownload[i]) < 1),
        `${phase} keeps the logo, status and connection in place`, JSON.stringify({ beforeDownload, current }));
    };
    await page.click(".about-download");
    await page.waitForSelector('.settings-update[data-state="downloading"]');
    card = await cardNow(t);
    t.check(card.text === "正在下载 99.0.0… 47%" && !card.check && !card.buttons.length && card.status === "status", "only download progress while downloading", JSON.stringify(card));
    await steady("downloading");
    await shoot(t, "updates-desktop-downloading");
    await closeCard(t);
    await page.evaluate(() => { window.__phase = "ready"; });
    const checksBeforeReady = shellAsked.length;
    await openSettingsSection(t, "about");
    await page.waitForSelector(".about-install");
    card = await cardNow(t);
    t.check(card.text === "99.0.0 已下载" && !card.check && card.buttons.join("") === "重启并更新" && shellAsked.length === checksBeforeReady,
      "reopening the downloaded version offers restart without a new release check", JSON.stringify(card));
    await steady("ready");
    await shoot(t, "updates-desktop-ready");
    await page.click(".about-install");
    await page.waitForSelector('.settings-update[data-state="restarting"]');
    t.check(!await page.$(".about-check button"), "the restart has no competing action");
    await steady("restarting");
    t.check(JSON.stringify(await page.evaluate(() => window.__installs)) === JSON.stringify([["download","99.0.0"], ["install","99.0.0"]]), "one download and an explicit install");
    await closeCard(t);
    await page.evaluate(() => { delete window.galleryDesktop.installUpdate; });
    feed.mode.github = { status: 200, release: feed.release("0.0.1", []) };
    card = await check("desktop-latest", "latest", true);
    t.check(card.text === "已是最新版本 0.0.1。" && card.buttons.length === 0 && card.inline, "the shell's own version is the latest: 已是最新版本 0.0.1, no button", JSON.stringify(card));
    await closeCard(t);
    // Another window may have finished downloading while this one had no update indicator.
    await page.evaluate(() => {
      window.galleryDesktop.installUpdate = async () => ({ phase: "ready", latest: "99.0.0" });
    });
    const beforeStatus = shellAsked.length;
    await openSettingsSection(t, "about");
    await page.waitForSelector(".about-install", { timeout: 5000 });
    t.check(!(await cardNow(t)).check && shellAsked.length === beforeStatus, "the shell's ready installer survives a missing update indicator");
    await closeCard(t);

    // The desktop app's server, in a browser (no window.galleryDesktop): the server asks GitHub (the feed) for this machine's installer.
    await page.evaluateOnNewDocument(() => { delete window.galleryDesktop; });
    await t.restart({ env: { GALLERY_TEST_DISTRIBUTION: "desktop", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_UPDATE_FEED: feed.url, GALLERY_CACHE_DIR: path.join(t.env.TEMP, "d4-cache") } });
    const here = installerName("99.0.0", facts.platform, facts.arch);
    feed.mode.github = { status: 200, release: feed.release("99.0.0", here ? [here] : []) };
    await openWorkbench(t);
    t.check(await page.evaluate(() => !window.galleryDesktop), "a browser: no desktop interface", "");
    if (here) {
      await page.evaluate(() => { window.open = (url) => { (window.__opened ??= []).push(url); return null; }; });
      card = await check("browser-desktop-newer", "newer");
      t.check(card.text === summary && !card.check && !card.detail && card.buttons.join("") === "下载", "the browser offers one download beside the release information", JSON.stringify(card));
      await page.evaluate(() => document.querySelector(".about-download").click());
      t.check((await opened()).at(-1) === `${feed.url}download/${here}`, "下载 opens the installer's address in a new tab", JSON.stringify(await opened()));
      await closeCard(t);
      await openWorkbench(t); // A fresh workbench has its manual check button again.
    }
    feed.mode.github = { status: 200, release: feed.release("99.0.0", ["Gallery-99.0.0-none.zip"]) };
    card = await check("desktop-no-installer", "noInstaller");
    const platformName = facts.platform === "win32" ? "Windows" : facts.platform === "darwin" ? (facts.arch === "arm64" ? "macOS（Apple 芯片）" : "macOS（Intel）") : facts.platform === "linux" ? "Linux" : facts.platform;
    t.check(card.text === `99.0.0 已经发布，但还没有 ${platformName} 的安装包。` && !card.check && JSON.stringify(card.buttons) === JSON.stringify(["查看发布页"]), "no installer for this platform: said, 查看发布页", JSON.stringify(card));
    await closeCard(t);
    feed.mode.github = { status: 403, release: null };
    card = await check("github-refused", "refused");
    t.check(card.text === "GitHub 暂时不让查，过一会儿再试。" && JSON.stringify(card.buttons) === JSON.stringify(["重试"]) && card.inline, "GitHub's 403: 暂时不让查, 重试", JSON.stringify(card));
    feed.mode.github = { status: 429, release: null };
    const asked = feed.asked.github;
    await page.evaluate(() => document.querySelector(".about-retry").click());
    t.check(await waitUntil(t, async () => feed.asked.github > asked && (await cardNow(t))?.state === "refused", 10000), "429 too: 重试 asks again, the same words", JSON.stringify({ card: await cardNow(t), asked: feed.asked.github }));
    await closeCard(t);
    feed.mode.github = { status: 502, release: null };
    card = await check("github-offline", "offline");
    t.check(card.text === "没能连上 GitHub。检查网络或代理后再试。" && JSON.stringify(card.buttons) === JSON.stringify(["重试"]), "GitHub not answering: 没能连上 GitHub, 重试", JSON.stringify(card));
    await closeCard(t);

    // npm's: newer (the command, copied), latest, offline and 重试.
    feed.mode.npm = { status: 200, version: "99.0.0" };
    await t.restart({ env: { GALLERY_TEST_DISTRIBUTION: "npm", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_UPDATE_FEED: feed.url, GALLERY_CACHE_DIR: path.join(t.env.TEMP, "d4-cache") } });
    await openWorkbench(t);
    card = await check("npm-newer", "newer");
    t.check(card.text === summary && !card.check && card.notes && card.detail === "在终端运行以下命令更新。" && card.copy === "gallery update" && JSON.stringify(card.buttons) === JSON.stringify(["复制"]), "npm offers release notes and one copyable terminal command", JSON.stringify(card));
    await page.evaluate(() => document.querySelector(".about-copy").click());
    t.check(await waitUntil(t, async () => (await page.evaluate(() => navigator.clipboard.readText())) === "gallery update", 3000), "复制 puts the command on the clipboard", "");
    await closeCard(t);
    t.check(await page.evaluate(() => Boolean(document.querySelector(".sb-foot .ws-update"))), "manual check also offers the shortcut", "");
    feed.mode.npm = { status: 200, version };
    await openWorkbench(t);
    card = await check("npm-latest", "latest");
    t.check(card.text === `已是最新版本 ${version}。` && card.buttons.length === 0, "npm's latest is this one: 已是最新版本", JSON.stringify(card));
    await closeCard(t);
    t.check(await page.evaluate(() => !document.querySelector(".sb-foot .ws-update")), "and the shortcut is gone", "");
    feed.mode.npm = { status: 500, version: null };
    card = await check("npm-offline", "offline");
    t.check(card.text === "没能连上 npm。检查网络或代理后再试。" && JSON.stringify(card.primary) === JSON.stringify(["重试"]), "npm not answering: 没能连上 npm, 重试", JSON.stringify(card));
    feed.mode.npm = { status: 200, version: "99.0.0" };
    await page.evaluate(() => document.querySelector(".about-retry").click());
    t.check(await waitUntil(t, async () => (await cardNow(t))?.state === "newer", 15000), "重试 asks again: newer", JSON.stringify(await cardNow(t)));
    await closeCard(t);
    t.check(feed.asked.npm > 0 && feed.asked.github > 0, "npm's and GitHub's questions went to the feed", JSON.stringify(feed.asked));

    // npx's.
    await t.restart({ env: { GALLERY_TEST_DISTRIBUTION: "npx", GALLERY_UPDATE_FEED: feed.url, GALLERY_CACHE_DIR: path.join(t.env.TEMP, "d4-cache") } });
    await openWorkbench(t);
    card = await check("npx", "npx");
    t.check(card.text === "你是用 npx 运行的，下次运行时 npx 会自己取新版。" && card.buttons.length === 0, "npx: npx takes the newest itself, no button", JSON.stringify(card));
    await closeCard(t);
  } finally {
    await feed.close();
    await t.restart({});
  }
}
