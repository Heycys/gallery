import { openSettingsSection, pickLanguage } from "../settings-window.mjs";
import fs from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { installerName } from "../../../src/cli/updates.mjs";
import { galleryVersion } from "../../../src/shared/preview-server.mjs";
import { standInCopies } from "../../fixtures/copies-stand-in.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// 设置 › 安装 Skill… and 检查更新… (the desktop plan's 1.3, 1.4, D4; docs/workbench.md "Install Skill and Check for updates").
// No test asks npm or GitHub: a server of the scenario's own (`feed`, GALLERY_UPDATE_FEED) stands in for npm's registry and
// GitHub's API, and GALLERY_TEST_DISTRIBUTION makes the studio's server (a checkout's: "dev") answer as npm's, npx's or the desktop
// app's (GET /__gallery/about, GET /__gallery/updates). The update cache is the studio's (GALLERY_CACHE_DIR), never the user's.
// skillInstallCard checks the localized message, the command from /__gallery/about and the copied text.
// It also checks the copy confirmation, Escape and the inline update results in About.
// Save light and dark pictures with GALLERY_D4_SHOTS=<folder>.
// fileAssociations: 设置 › 文件关联 (0.5.2's 4.2; docs/workbench.md "Install Skill and Check for updates"): a browser has no such
//   section; a desktop window (a page window.galleryDesktop whose fileTypes and openDefaultApps are desktop/main/assoc.cjs's createAssoc
//   itself, run against a reg.exe, a Windows PowerShell and an osascript of the scenario's own, never the system's) has it after 常规:
//   each format's default app and Gallery's state on Windows and macOS, the 4.2 examples one by one (below), not registered, the
//   registry or the default apps unreadable, macOS from source, another system. Light and dark pictures with GALLERY_ASSOC_SHOTS=<folder>.
// updateCheck: each case of the plan's 1.4 table: a checkout (开发版本…), npm (newer: the command in a copy box, the dot on 设置
//   and 有新版本 in its menu; latest; offline, 重试), npx, the desktop app's server in a browser (newer with this platform's
//   installer: 下载 opens it, 查看更新说明; no installer: 查看发布页; GitHub refusing: 403; offline), and a desktop window (a
//   window.galleryDesktop stand-in whose checkUpdates is desktop/main/updates.cjs itself, run here against the feed: the shell's
//   version and platform compared, openExternal given the download). Pictures of each with GALLERY_D4_SHOTS.
// copiesInStep: the copies of one computer at different versions (**One version** there), on a computer made up in a temporary folder
//   with an npm of the test's own (tests/fixtures/copies-stand-in.mjs): nothing said while they agree, asked once and not by a small
//   window or a page in a frame; npm's older: the icon beside 设置, its words, About's row, not again for the same two versions; 一键同步
//   running (a second click, a page left and opened again), done, gone at the next opening; npm failing with the command, 重试; npm
//   cut half way: 没有装好, brought right by 重试; the server not answering while it runs; the skills alone behind; those left to the
//   user, with their commands, and the user's own files of one updated; npm's the newer, with an installer of the app or none yet; an update that is ready alone in the sidebar, one found by the releases' page (via) 手动下载.
//   Pictures with GALLERY_COPIES_SHOTS=<folder>.

const require = createRequire(import.meta.url);
const desktopUpdates = require("../../../desktop/main/updates.cjs");
const desktopAssoc = require("../../../desktop/main/assoc.cjs");
const SHOTS = process.env.GALLERY_D4_SHOTS ?? "";
const ASSOC_SHOTS = process.env.GALLERY_ASSOC_SHOTS ?? "";
const COPIES_SHOTS = process.env.GALLERY_COPIES_SHOTS ?? "";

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
  // 问题反馈: the Issues page of the public repository, in a tab of its own; a quiet button beside the welcome tour's.
  const feedback = await page.evaluate(() => {
    const button = document.querySelector('.settings-about [data-setting="feedback"]'), tour = document.querySelector(".settings-about .settings-welcome");
    if (!button) return null;
    const real = window.open, asked = [], style = getComputedStyle(button), one = button.getBoundingClientRect(), two = tour.getBoundingClientRect();
    window.open = (...said) => { asked.push(said); return null; };
    try { button.click(); } finally { window.open = real; }
    return { words: button.textContent.trim(), asked, quiet: style.borderTopWidth === "0px" && style.boxShadow === "none", row: one.top === two.top && one.right <= two.left };
  });
  t.check(feedback?.words === "问题反馈" && feedback.quiet && feedback.row && JSON.stringify(feedback.asked) === JSON.stringify([["https://github.com/Heycys/gallery/issues", "_blank", "noopener,noreferrer"]]),
    "问题反馈 opens the Issues page of the repository in a tab of its own", JSON.stringify(feedback));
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

/** The 文件关联 page now: its state, its words, each row of the table, the current file's line, its buttons; null when it is not shown. */
const assocNow = (t) => t.page.evaluate(() => {
  const root = document.querySelector('.settings-page [data-setting="association"]');
  if (!root) return null;
  const buttons = [...root.querySelectorAll("button")];
  return {
    state: root.dataset.state,
    busy: root.getAttribute("aria-busy") === "true",
    intro: [...root.querySelectorAll(".assoc-intro")].map((node) => node.textContent).join(" "),
    warn: [...root.querySelectorAll(".assoc-warn")].map((node) => node.textContent).join(" "),
    rows: [...root.querySelectorAll(".assoc-table tbody tr")].map((row) => ({
      exts: row.dataset.exts,
      name: row.querySelector(".assoc-type")?.textContent ?? "",
      shown: row.querySelector(".assoc-exts")?.textContent ?? "",
      scope: row.querySelector(".assoc-scope")?.textContent ?? "",
      app: row.querySelector(".assoc-app")?.textContent ?? "",
      lines: [...row.querySelectorAll(".assoc-app-line")].map((line) => line.textContent),
      gallery: row.querySelector(".assoc-gallery")?.dataset.gallery ?? "",
      galleryText: row.querySelector(".assoc-gallery")?.textContent ?? "",
    })),
    file: root.querySelector(".assoc-file") ? { own: root.querySelector(".assoc-file").dataset.own, text: root.querySelector(".assoc-file").textContent } : null,
    steps: [...root.querySelectorAll(".assoc-steps dt")].map((node) => node.textContent),
    stepsText: root.querySelector(".assoc-steps")?.textContent ?? "",
    buttons: buttons.map((button) => button.textContent.trim()),
    primary: buttons.filter((button) => button.classList.contains("primary")).map((button) => button.textContent.trim()),
    flat: buttons.every((button) => {
      const style = getComputedStyle(button);
      return parseFloat(style.borderTopWidth) === 0 && !/inset/.test(style.boxShadow);
    }),
    selects: root.querySelectorAll("select").length,
  };
});
const rowOf = (page, exts) => page?.rows.find((row) => row.exts === exts) ?? null;

async function shootAssoc(t, name) {
  if (!ASSOC_SHOTS) return;
  await fs.mkdir(ASSOC_SHOTS, { recursive: true });
  await t.page.evaluate(() => { for (let node = document.querySelector('[data-setting="association"]'); node; node = node.parentElement) node.scrollTop = 0; });
  await t.sleep(250);
  const clip = await t.page.evaluate(() => {
    const r = document.querySelector(".settings-shell").getBoundingClientRect();
    const x = Math.max(0, r.left - 24), y = Math.max(0, r.top - 24);
    return { x, y, width: Math.min(innerWidth - x, r.width + 48), height: Math.min(innerHeight - y, r.height + 48) };
  });
  await t.page.screenshot({ path: path.join(ASSOC_SHOTS, `${name}.png`), clip, captureBeyondViewport: false });
}

/**
 * A system of the scenario's own, for desktop/main/assoc.cjs's createAssoc: the programs it runs (reg.exe, Windows PowerShell, osascript)
 * answered from `system` as the real ones would answer, each call kept in `calls`. Nothing of this computer is read or opened.
 */
function systemStandIn() {
  const app = (name, extra = {}) => ({ name, ...extra });
  const gallery = { name: "Gallery", id: "com.heycys.gallery", path: "/Applications/Gallery.app" };
  const system = {
    platform: "win32", packaged: true, reg: "registered", query: "ok",
    // Windows: what AssocQueryString answers for each extension (none: no default app), and whether Gallery's identifier is offered.
    win: {
      ".md": { name: "记事本", id: "AppXkv2jqn1pq8ajm0p5dhgqde7aafykkrrn", exe: "C:\\Program Files\\WindowsApps\\Notepad\\Notepad.exe" },
      ".html": { name: "Microsoft Edge", id: "MSEdgeHTM", exe: "C:\\Edge\\msedge.exe" },
      ".htm": { name: "Microsoft Edge", id: "MSEdgeHTM", exe: "C:\\Edge\\msedge.exe" },
      ".csv": { name: "Excel", id: "Excel.CSV", exe: "C:\\Office\\EXCEL.EXE" },
      ".tsv": { name: "Gallery", id: "HeycysGallery.tsv", exe: "D:\\Program Files\\Gallery\\Gallery.exe" },
      ".jsonl": { name: "Gallery", id: "HeycysGallery.jsonl", exe: "D:\\Program Files\\Gallery\\Gallery.exe" },
      ".ndjson": { name: "Gallery", id: "HeycysGallery.ndjson", exe: "D:\\Program Files\\Gallery\\Gallery.exe" },
      ".txt": { name: "记事本", id: "AppX4ztfk9wxr86nxmzzq47px0nh0e58b8fw", exe: "C:\\Program Files\\WindowsApps\\Notepad\\Notepad.exe" },
      ".log": { name: "记事本", id: "AppX4ztfk9wxr86nxmzzq47px0nh0e58b8fw", exe: "C:\\Program Files\\WindowsApps\\Notepad\\Notepad.exe" },
      ".json": { name: "Cursor", id: "Cursor.json", exe: "D:\\Program Files\\cursor\\Cursor.exe" },
    },
    // macOS: the type each extension is filed under, each type's default app, a file's own choice (by its name).
    mac: {
      types: {
        ".md": "net.daringfireball.markdown", ".markdown": "net.daringfireball.markdown", ".html": "public.html", ".htm": "public.html",
        ".csv": "public.comma-separated-values-text", ".tsv": "public.tab-separated-values-text", ".jsonl": "dyn.ah62d4rv4ge81e5pe",
        ".ndjson": "dyn.ah62d4rv4ge81e3dtqz0hk", ".txt": "public.plain-text", ".log": "com.apple.log", ".json": "public.json",
        ".yaml": "public.yaml", ".yml": "public.yaml",
      },
      defaults: {
        "net.daringfireball.markdown": app("Zed", { id: "dev.zed.Zed", path: "/Applications/Zed.app" }),
        "public.html": app("Google Chrome", { id: "com.google.Chrome", path: "/Applications/Google Chrome.app" }),
        "public.comma-separated-values-text": app("Microsoft Excel", { id: "com.microsoft.Excel", path: "/Applications/Microsoft Excel.app" }),
        "public.tab-separated-values-text": gallery, "dyn.ah62d4rv4ge81e5pe": gallery, "dyn.ah62d4rv4ge81e3dtqz0hk": gallery, "public.yaml": gallery,
        "public.plain-text": app("文本编辑", { id: "com.apple.TextEdit", path: "/System/Applications/TextEdit.app" }),
        "com.apple.log": app("控制台", { id: "com.apple.Console", path: "/System/Applications/Utilities/Console.app" }),
        "public.json": app("Zed", { id: "dev.zed.Zed", path: "/Applications/Zed.app" }),
      },
      files: {},
      gallery,
    },
  };
  const calls = { reg: [], powershell: [], osascript: [] };
  const windowsAnswer = (asked) => JSON.stringify(asked.exts.map((ext) => ({ ext, name: system.win[ext]?.name ?? "", id: system.win[ext]?.id ?? "", exe: system.win[ext]?.exe ?? "", offered: true })));
  const macAnswer = (asked) => {
    const exts = asked.exts.map((ext) => {
      const type = system.mac.types[ext];
      return { ext, type, app: system.mac.defaults[type] ?? null, offered: true };
    });
    let file = null;
    if (asked.file) {
      const name = asked.file.split(/[\\/]/).pop();
      const ext = `.${name.split(".").pop().toLowerCase()}`;
      file = { app: system.mac.files[name] ?? system.mac.defaults[system.mac.types[ext]] ?? null };
    }
    return JSON.stringify({ exts, file });
  };
  const execFile = (file, args, options, done) => {
    const name = file.split(/[\\/]/).pop().toLowerCase();
    if (name === "reg.exe") {
      calls.reg.push([file, args]);
      if (system.reg === "registered") return done(null, `\r\nHKEY_CURRENT_USER\\Software\\RegisteredApplications\r\n    HeycysGallery    REG_SZ    Software\\HeycysGallery\\Capabilities\r\n\r\n`);
      if (system.reg === "missing") return done(Object.assign(new Error("not found"), { code: 1 }), "");
      return done(Object.assign(new Error("no reg.exe"), { code: "ENOENT" }), "");
    }
    if (name === "powershell.exe") {
      const asked = JSON.parse(options.env.GALLERY_ASSOC_QUERY);
      calls.powershell.push({ file, args, asked, script: Buffer.from(args[args.indexOf("-EncodedCommand") + 1] ?? "", "base64").toString("utf16le") });
      if (system.query !== "ok") return done(Object.assign(new Error("no powershell"), { code: "ENOENT" }), "");
      return setTimeout(() => done(null, windowsAnswer(asked)), 120);
    }
    if (name === "osascript") {
      const asked = JSON.parse(args.at(-1));
      calls.osascript.push({ file, args, asked });
      if (system.query !== "ok") return done(Object.assign(new Error("no osascript"), { code: "ENOENT" }), "");
      return setTimeout(() => done(null, macAnswer(asked)), 120);
    }
    return done(Object.assign(new Error(`not a program of the scenario's: ${file}`), { code: "ENOENT" }), "");
  };
  return { system, calls, execFile };
}

// 设置 › 文件关联 (0.5.2's 4.2; docs/workbench.md "Install Skill and Check for updates", **文件关联**): a browser has no such section; a
// desktop window (a page window.galleryDesktop whose fileTypes and openDefaultApps are desktop/main/assoc.cjs's createAssoc itself, run
// against programs of the scenario's own, systemStandIn: nothing of this computer is read or opened) has it after 常规, and the page
// says each case. The 4.2 examples, one by one: two Markdown files Zed opens, one of them given Gallery alone (the page still says
// Zed for Markdown, and explains that file's own choice), then 全部更改 (Gallery after the check, a new Markdown file Gallery's too,
// JSON and CSV as they were); Windows, Gallery made the default for .json and given back (Markdown untouched).
export async function fileAssociations(t, { openHome, waitFor, workbenchPost }) {
  const { page } = t;
  // A browser: no function, so no section: 设置 is as it was.
  await openWorkbench(t);
  await openSettingsSection(t, "general");
  t.check(!await page.$('[data-settings-tab="association"]') && !await page.$('[data-setting="association"]'), "browser: no 文件关联 section, nothing of it in 常规");
  await page.keyboard.press("Escape");

  // A folder with the files of the examples.
  const folder = { root: path.join(t.root, "文件关联"), id: null };
  await fs.mkdir(folder.root, { recursive: true });
  for (const [name, text] of [["a.md", "# A\n\n第一份。\n"], ["b.md", "# B\n\n第二份。\n"], ["data.json", "{\"a\": 1}\n"], ["table.csv", "名称,数量\n甲,1\n"]]) await fs.writeFile(path.join(folder.root, name), text);

  const { system, calls, execFile } = systemStandIn();
  const settings = []; // each address the shell was given
  const typesFile = path.join(path.dirname(require.resolve("../../../desktop/main/assoc.cjs")), "file-types.json");
  const assoc = () => desktopAssoc.createAssoc({ platform: system.platform, packaged: system.packaged, typesFile, execFile, exe: "D:\\Program Files\\Gallery\\Gallery.exe", bundlePath: "/Applications/Gallery.app", shell: { openExternal: async (uri) => { settings.push(uri); } }, log: () => {} });
  const asked = [];
  await page.exposeFunction("__assocTypes", (language, file) => { asked.push({ language, file }); return assoc().fileTypes(language, file); });
  await page.exposeFunction("__assocSettings", () => assoc().openDefaultApps());
  await page.evaluateOnNewDocument(() => {
    window.galleryDesktop = { apiVersion: 1, version: "0.0.1", platform: "win32", arch: "x64", fileTypes: (language, file) => window.__assocTypes(language, file), openDefaultApps: () => window.__assocSettings() };
  });
  await openHome(t);
  const added = await addByCommand(t, workbenchPost, folder);
  t.check(added.status === 200, "the folder of the examples registered", JSON.stringify(added).slice(0, 200));
  await openHome(t);
  const row = (name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;
  t.check(await waitFor(t, async () => Boolean(await page.$(row("a.md"))), 10000), "its files listed");
  const show = async (name) => {
    await page.evaluate(() => document.querySelector('.settings-page .settings-close')?.click());
    await page.waitForSelector(".settings-shell", { hidden: true, timeout: 5000 }).catch(() => {});
    await page.evaluate((selector) => document.querySelector(selector).click(), row(name));
    t.check(await waitFor(t, () => page.evaluate((selector) => document.querySelector(selector)?.getAttribute("aria-current") === "page", row(name)), 10000), `${name} open in the active tab`);
    await t.sleep(300);
  };
  const open = async (state) => {
    await openSettingsSection(t, "association");
    t.check(await waitFor(t, async () => { const now = await assocNow(t); return now?.state === state && !now.busy; }, 10000), `the page reads as ${state}`, JSON.stringify(await assocNow(t))?.slice(0, 300));
    return assocNow(t);
  };
  const recheck = async () => {
    const before = calls.powershell.length + calls.osascript.length;
    await page.click('[data-setting="association"] .assoc-recheck');
    await waitFor(t, async () => calls.powershell.length + calls.osascript.length > before && !(await assocNow(t))?.busy, 8000);
    return assocNow(t);
  };
  const returned = async () => {
    const before = calls.powershell.length + calls.osascript.length;
    await t.sleep(1600); // two reads on returning are at least a second and a half apart
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await waitFor(t, async () => calls.powershell.length + calls.osascript.length > before && !(await assocNow(t))?.busy, 8000);
    return assocNow(t);
  };
  const flatShot = async (name) => {
    await shootAssoc(t, `${name}-light`);
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await shootAssoc(t, `${name}-dark`);
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  };

  // ---- Windows, installed and registered ----
  await show("a.md");
  await openSettingsSection(t, "general");
  const rail = await page.evaluate(() => [...document.querySelectorAll("[data-settings-tab]")].map((tab) => tab.dataset.settingsTab));
  t.check(rail.indexOf("association") === rail.indexOf("general") + 1, "desktop: 文件关联 right after 常规 in the rail", JSON.stringify(rail));
  t.check(!await page.$('.settings-page [data-setting="association"]') && !!await page.$('.settings-page [data-setting="startup"]'), "and no longer a row of 常规");
  let now = await open("registered");
  t.check(now.intro.startsWith("双击文件时用哪个应用打开，由系统按文件类型决定。") && now.intro.includes("从不自己改默认应用"), "Windows, registered: what decides, and that Gallery changes no default", now.intro);
  t.check(JSON.stringify(now.rows.map((one) => one.exts)) === JSON.stringify([".md .markdown", ".html .htm", ".csv", ".tsv", ".json", ".jsonl .ndjson", ".yaml .yml", ".txt", ".log"]), "one row a format, the extensions of one name together, in the list's order", JSON.stringify(now.rows.map((one) => one.exts)));
  let md = rowOf(now, ".md .markdown");
  t.check(md.name === "Markdown 文档" && md.scope === "每个扩展名分别设置" && JSON.stringify(md.lines) === JSON.stringify([".md记事本", ".markdown没有默认应用"]) && md.gallery === "offered" && md.galleryText === "可以打开", "Markdown: Windows keeps .md and .markdown apart, each its own default app (Notepad; none), Gallery available", JSON.stringify(md));
  t.check(rowOf(now, ".html .htm").app === "Microsoft Edge" && rowOf(now, ".html .htm").scope === "每个扩展名分别设置" && rowOf(now, ".csv").app === "Excel" && rowOf(now, ".csv").scope === "" && rowOf(now, ".json").app === "Cursor", "one app for both extensions written once; a single extension has no scope line", JSON.stringify(now.rows.slice(1, 3)));
  t.check(rowOf(now, ".jsonl .ndjson").app === "Gallery" && rowOf(now, ".jsonl .ndjson").gallery === "default" && rowOf(now, ".jsonl .ndjson").galleryText === "已是默认", "JSON Lines: Gallery is the default (its identifier)", JSON.stringify(rowOf(now, ".jsonl .ndjson")));
  t.check(rowOf(now, ".yaml .yml").app === "没有默认应用", "YAML: no default app", JSON.stringify(rowOf(now, ".yaml .yml")));
  t.check(now.file === null && asked.at(-1).language === "zh" && /[\\/]文件关联[\\/]a\.md$/.test(asked.at(-1).file ?? ""), "the page asks with its language and the active file's whole path; Windows keeps no choice for one file, so no current-file line", JSON.stringify({ file: now.file, asked: asked.at(-1) }));
  t.check(JSON.stringify(now.steps) === JSON.stringify(["仅这一次", "所有同类文件"]) && now.stepsText.includes("Windows 按扩展名记默认应用，不能只给一份文件指定") && now.stepsText.includes("「始终」"), "the two ways, as Windows has them: just once, or Always", now.stepsText);
  t.check(JSON.stringify(now.buttons) === JSON.stringify(["重新检测", "打开系统的默认应用设置"]) && JSON.stringify(now.primary) === JSON.stringify(["打开系统的默认应用设置"]) && now.flat && now.selects === 0, "重新检测 and the pale-blue settings button, flat, no native select", JSON.stringify(now));
  const ps = calls.powershell.at(-1);
  t.check(/[\\/]System32[\\/]WindowsPowerShell[\\/]v1\.0[\\/]powershell\.exe$/i.test(ps.file) && ps.args.includes("-NonInteractive") && ps.script === desktopAssoc.WINDOWS_QUERY && JSON.stringify(ps.asked.exts) === JSON.stringify([".md", ".markdown", ".html", ".htm", ".csv", ".tsv", ".json", ".jsonl", ".ndjson", ".yaml", ".yml", ".txt", ".log"]) && ps.asked.root === "Software", "Windows is asked by its own PowerShell, the constant script, the thirteen extensions", JSON.stringify({ file: ps.file, asked: ps.asked }));
  t.check(calls.reg.every(([file, args]) => /[\\/]System32[\\/]reg\.exe$/i.test(file) && args[0] === "query") && calls.osascript.length === 0, "the registry only ever queried; osascript never run on Windows");
  await flatShot("assoc-windows");
  await page.click('[data-setting="association"] .assoc-defaults');
  t.check(await waitUntil(t, async () => settings.length === 1, 3000) && settings[0] === "ms-settings:defaultapps?registeredAppUser=HeycysGallery", "the button gives the system's default-apps page of Gallery's to the shell", JSON.stringify(settings));

  // 4.2's Windows example: JSON made Gallery's in the system's settings, then given back to another program; Markdown stays as it was.
  system.win[".json"] = { name: "Gallery", id: "HeycysGallery.json", exe: "D:\\Program Files\\Gallery\\Gallery.exe" };
  system.win[".md"] = { name: "Gallery", id: "HeycysGallery.md", exe: "D:\\Program Files\\Gallery\\Gallery.exe" };
  now = await returned();
  t.check(rowOf(now, ".json").app === "Gallery" && rowOf(now, ".json").gallery === "default" && JSON.stringify(rowOf(now, ".md .markdown").lines) === JSON.stringify([".mdGallery", ".markdown没有默认应用"]), "back from the system's settings, read again by itself: .json and .md now Gallery's", JSON.stringify(now.rows));
  system.win[".json"] = { name: "Cursor", id: "Cursor.json", exe: "D:\\Program Files\\cursor\\Cursor.exe" };
  now = await recheck();
  t.check(rowOf(now, ".json").app === "Cursor" && rowOf(now, ".json").gallery === "offered" && JSON.stringify(rowOf(now, ".md .markdown").lines) === JSON.stringify([".mdGallery", ".markdown没有默认应用"]) && rowOf(now, ".csv").app === "Excel", "重新检测 after JSON was given back: JSON Cursor again, Markdown still Gallery, CSV unchanged", JSON.stringify(now.rows));
  // A path the page cannot fake: the main process takes the file only on macOS (Windows keeps choices by extension).
  t.check(calls.powershell.every((one) => !("file" in one.asked)), "Windows is never told the file");

  // Not registered (run from source, or the install skipped it): the table still says the defaults; Gallery 未登记; no steps, no button.
  system.reg = "missing";
  await page.evaluate(() => document.querySelector('.settings-page .settings-close')?.click());
  now = await open("unregistered");
  t.check(now.intro.startsWith("这一份 Gallery 没有登记到系统的「打开方式」里") && now.rows.length === 9 && now.rows.every((one) => one.gallery === "absent" || one.gallery === "default") && rowOf(now, ".csv").galleryText === "未登记" && now.steps.length === 0 && !now.primary.length, "Windows, not registered: said, the defaults listed, Gallery 未登记, no steps and no settings button", JSON.stringify(now).slice(0, 400));
  // The registry unreadable: unknown, the button all the same.
  system.reg = "unreadable";
  now = await recheck();
  t.check(now.state === "unknown" && now.intro.startsWith("没能读到 Gallery 有没有出现在系统「打开方式」的候选里。") && JSON.stringify(now.primary) === JSON.stringify(["打开系统的默认应用设置"]), "the registry unreadable: unknown, the button still there", JSON.stringify(now).slice(0, 300));
  // The default apps cannot be asked: said, each app 读不到.
  system.reg = "registered";
  system.query = "broken";
  now = await recheck();
  t.check(now.warn === "没能读到系统现在的默认应用。" && now.rows.every((one) => one.app === "读不到"), "the default apps not readable: said, each 读不到", JSON.stringify(now).slice(0, 300));
  system.query = "ok";

  // ---- macOS, installed: the 4.2 example ----
  system.platform = "darwin";
  now = await recheck();
  md = rowOf(now, ".md .markdown");
  t.check(now.state === "mac" && md.app === "Zed" && md.scope === "系统视为同一类型，一起设置" && md.gallery === "offered", "macOS: Markdown's default is Zed, .md and .markdown one type, set together", JSON.stringify(md));
  t.check(rowOf(now, ".jsonl .ndjson").scope === "系统分开记，要分别设置", "two types to the system: set each", JSON.stringify(rowOf(now, ".jsonl .ndjson")));
  t.check(now.file?.own === "false" && now.file.text === "当前文件「a.md」用 Zed 打开，和Markdown 文档的默认应用一样。", "the current file opens with Zed, like the type", JSON.stringify(now.file));
  const mac = calls.osascript.at(-1);
  t.check(mac.file === "/usr/bin/osascript" && JSON.stringify(mac.args.slice(0, 3)) === JSON.stringify(["-l", "JavaScript", "-e"]) && mac.args[3] === desktopAssoc.MAC_QUERY && /[\\/]a\.md$/.test(mac.asked.file) && mac.asked.bundlePath === "/Applications/Gallery.app", "macOS is asked by osascript, the constant script, with the file", JSON.stringify(mac.asked));
  t.check(JSON.stringify(now.steps) === JSON.stringify(["仅这个文件", "所有同类文件"]) && now.stepsText.includes("按 ⌘I 打开「显示简介」") && now.stepsText.includes("「全部更改…」") && !now.primary.length, "Finder's steps for one file and for all, no settings button", now.stepsText);
  // Only a.md given Gallery (显示简介 › 打开方式, without 全部更改).
  system.mac.files["a.md"] = system.mac.gallery;
  now = await returned();
  md = rowOf(now, ".md .markdown");
  t.check(md.app === "Zed" && now.file?.own === "true" && now.file.text === "当前文件「a.md」单独指定了用 Gallery 打开；Markdown 文档的默认应用仍是 Zed。", "one file given Gallery: Markdown's default is still Zed, and the page says that file has its own choice", JSON.stringify({ md, file: now.file }));
  await flatShot("assoc-mac-own-file");
  await show("b.md");
  now = await open("mac");
  t.check(rowOf(now, ".md .markdown").app === "Zed" && now.file?.own === "false" && now.file.text.includes("「b.md」用 Zed 打开"), "the other Markdown file still opens with Zed", JSON.stringify(now.file));
  const before = Object.fromEntries(now.rows.map((one) => [one.exts, one.app]));
  // 全部更改…: the type's default is Gallery.
  system.mac.defaults["net.daringfireball.markdown"] = system.mac.gallery;
  now = await returned();
  md = rowOf(now, ".md .markdown");
  t.check(md.app === "Gallery" && md.gallery === "default" && md.galleryText === "已是默认" && now.file?.text.includes("「b.md」用 Gallery 打开"), "after 全部更改, read again: Markdown's default is Gallery, b.md opens with it", JSON.stringify({ md, file: now.file }));
  t.check(now.rows.filter((one) => one.exts !== ".md .markdown").every((one) => one.app === before[one.exts]) && rowOf(now, ".json").app === "Zed" && rowOf(now, ".csv").app === "Microsoft Excel", "JSON, CSV and every other type as they were", JSON.stringify(now.rows));
  await fs.writeFile(path.join(folder.root, "c.md"), "# C\n\n新建的一份。\n");
  await page.evaluate(() => document.querySelector('.settings-page .settings-close')?.click());
  t.check(await waitFor(t, async () => Boolean(await page.$(row("c.md"))), 15000), "a new Markdown file listed");
  await show("c.md");
  now = await open("mac");
  t.check(now.file?.own === "false" && now.file.text === "当前文件「c.md」用 Gallery 打开，和Markdown 文档的默认应用一样。", "a new Markdown file opens with Gallery too", JSON.stringify(now.file));
  await flatShot("assoc-mac-all");

  // macOS from source, another system.
  system.packaged = false;
  now = await recheck();
  t.check(now.state === "macSource" && now.intro.startsWith("这一份 Gallery 是从源码运行的") && now.steps.length === 0, "macOS from source: said, no steps", JSON.stringify(now).slice(0, 200));
  system.platform = "linux";
  now = await recheck();
  t.check(now.state === "other" && now.intro === "这个系统上，Gallery 还没有登记到「打开方式」里。" && now.rows.length === 0 && JSON.stringify(now.buttons) === "[]", "another system: one sentence", JSON.stringify(now));

  // Found by its old name in 搜索设置.
  await page.evaluate(() => document.querySelector('.settings-page .settings-close')?.click());
  await openSettingsSection(t, "general");
  await page.type(".settings-search input", "默认打开方式");
  t.check(await waitFor(t, () => page.evaluate(() => [...document.querySelectorAll(".settings-hits [role=option]")].some((hit) => hit.textContent.includes("默认打开方式"))), 3000), "搜索设置 finds it by 默认打开方式");
  await page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await assocNow(t)) !== null, 5000), "…and Enter opens 文件关联");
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
  await page.evaluate(() => { Object.assign(window.__install, { percent: 3, bytes: 5_390_000, size: 179_677_213, slow: true }); });
  await openSettingsSection(t, "about");
  await page.waitForSelector(".settings-update a.about-notes");
  const lines = await page.$$eval(".settings-update .about-detail", (all) => all.map((el) => [el.textContent, el.getClientRects().length && el.offsetHeight < 24]));
  t.check(JSON.stringify(lines) === JSON.stringify([["5.14 MB of 171 MB downloaded", true], ["This is taking a while. Download the installer in your browser", true]]), "the English lines of a slow download, one line each", JSON.stringify(lines));
  await shoot(t, "update-slow-en");
  await closeCard(t);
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

/** About's row of the copies, as shown; null when there is none. */
const copiesRow = (t) => t.page.evaluate(() => {
  const row = document.querySelector(".about-copies");
  if (!row) return null;
  const button = row.querySelector(".about-sync"), style = button && getComputedStyle(button);
  return {
    state: row.dataset.state,
    text: row.querySelector(".about-text").textContent,
    detail: row.querySelector(".about-detail")?.textContent ?? "",
    details: [...row.querySelectorAll(".about-detail")].map((each) => each.textContent),
    button: button?.textContent ?? "",
    busy: button?.getAttribute("aria-disabled") === "true",
    flat: !button || (parseFloat(style.borderTopWidth) === 0 && style.boxShadow === "none"),
    copy: row.querySelector(".about-say")?.dataset.copy ?? null,
    lines: Math.round(row.querySelector(".about-copies-row").getBoundingClientRect().height / 32),
  };
});

export async function copiesInStep(t) {
  if (!["win32", "darwin"].includes(process.platform)) return t.check(true, "no desktop app on this system");
  const { page } = t;
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-copies-")));
  const computer = standInCopies(home);
  const now = galleryVersion, icon = ".sb-foot .ws-copies";
  let asked = 0;
  const count = (request) => { if (request.method() === "GET" && request.url().endsWith("/__gallery/copies")) asked++; };
  page.on("request", count);
  const inState = async (state, timeout = 10000) => {
    await waitUntil(t, async () => ((await copiesRow(t))?.state ?? "") === state, timeout);
    return copiesRow(t);
  };
  /** The workbench opened (again), and its one question answered. */
  const open = async () => {
    asked = 0;
    await openWorkbench(t);
    const once = await waitUntil(t, () => asked === 1, 15000);
    await t.sleep(200);
    return once;
  };
  const leave = async () => {
    await page.keyboard.press("Escape");
    await waitUntil(t, () => page.evaluate(() => !document.querySelector(".settings-shell")), 3000);
  };
  const shot = async (name) => {
    if (!COPIES_SHOTS) return;
    await fs.mkdir(COPIES_SHOTS, { recursive: true });
    for (const scheme of ["dark", "light"]) {
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(250);
      const clip = await page.evaluate(() => {
        const r = (document.querySelector(".settings-shell") ?? document.querySelector(".sidebar")).getBoundingClientRect();
        const top = document.querySelector(".settings-shell") ? r.top : r.bottom - 160;
        return { x: Math.max(0, r.left), y: Math.max(0, top), width: Math.min(innerWidth, r.width), height: Math.min(innerHeight, r.bottom) - Math.max(0, top) };
      });
      await page.screenshot({ path: path.join(COPIES_SHOTS, `${name}-${scheme}.png`), clip, captureBeyondViewport: false });
    }
  };
  try {
    await page.browserContext().overridePermissions(new URL(t.home()).origin, ["clipboard-read", "clipboard-write", "clipboard-sanitized-write"]);
    // All at one version: asked once, nothing said.
    computer.set({ desktop: now, npm: now, skills: { ".factory": now } });
    computer.npm();
    await t.restart({ env: { ...computer.env, GALLERY_TEST_DISTRIBUTION: "desktop", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_REGISTRY: "https://registry.npmjs.org/" } });
    t.check(await open(), "the opened workbench asks", String(asked));
    await t.sleep(3000);
    t.check(asked === 1 && !await page.$(icon), "once, and no icon while every copy agrees", String(asked));
    await openSettingsSection(t, "about");
    await waitUntil(t, () => asked > 1);
    await t.sleep(500);
    t.check(asked > 1 && !await copiesRow(t), "About reads it again and says nothing", String(asked));
    await leave();

    // npm's older, a skill older still: the icon, its words, About.
    computer.set({ desktop: now, npm: "0.0.1", skills: { ".factory": "0.0.1" } });
    await open();
    t.check(await waitUntil(t, () => page.$(icon)), "an icon beside 设置");
    const foot = await page.$eval(icon, (el) => {
      const box = el.getBoundingClientRect(), next = el.nextElementSibling.getBoundingClientRect(), style = getComputedStyle(el);
      return { tip: el.dataset.tip, label: el.getAttribute("aria-label"), gap: next.left - box.right, level: Math.abs(next.top - box.top), flat: parseFloat(style.borderTopWidth) === 0 && style.boxShadow === "none", alone: !document.querySelector(".ws-update, .ws-update-ready") };
    });
    const said = `命令行（npm）还是 0.0.1，桌面版是 ${now}`;
    t.check(foot.tip === said && foot.label === said && foot.gap >= 0 && foot.gap <= 10 && foot.level < 1 && foot.flat && foot.alone, "it says which copy is which version, before the theme button", JSON.stringify(foot));
    await shot("sidebar");
    await page.click(icon);
    let row = await inState("differ");
    t.check(row?.text === said && row.button === "一键同步" && row.flat && !row.busy && !row.detail && row.lines === 1, "it opens About: which is which and 一键同步, on one line", JSON.stringify(row));
    await shot("differ");
    await leave();
    t.check(!await page.$(icon), "seen: the icon goes");
    await open();
    t.check(!await page.$(icon), "and does not come back for the same two versions");
    computer.set({ desktop: now, npm: "0.0.2", skills: { ".factory": "0.0.1" } });
    await open();
    t.check(await waitUntil(t, () => page.$(icon)), "another version of it: the icon again");

    // 一键同步, npm held: running, one run whatever is clicked, still there for a page opened again.
    await openSettingsSection(t, "about");
    await inState("differ");
    computer.npm({ held: true });
    const place = () => page.$eval(".about-sync", (el) => { const box = el.getBoundingClientRect(); return [box.left, box.top, box.width].map(Math.round).join(); });
    const stood = await place();
    await page.click(".about-sync");
    row = await inState("running");
    t.check(row?.button === "同步中" && row.busy && !await page.$(icon) && await place() === stood, "running: said on the button, which stays where it was", JSON.stringify([row, stood, await place()]));
    await page.click(".about-sync");
    await shot("running");
    await leave();
    await openWorkbench(t);
    await openSettingsSection(t, "about");
    row = await inState("running");
    t.check(row?.busy && row.text === `命令行（npm）还是 0.0.2，桌面版是 ${now}`, "left and opened again: still running", JSON.stringify(row));
    computer.release();
    row = await inState("done", 30000);
    t.check(row?.text === `都已经是 ${now} 了，新开的 Agent 会话会读到新的 Skill。` && !row.button && !row.copy, "done, in one line", JSON.stringify(row));
    t.check(computer.npmVersion() === now && computer.skillVersion(".factory") === now && computer.calls().filter(([name]) => name === "install").length === 1, "npm's command and the skill are at the app's version, by one npm install", JSON.stringify(computer.calls()));
    await shot("done");
    await leave();
    asked = 0;
    await openSettingsSection(t, "about");
    await waitUntil(t, () => asked > 0);
    await t.sleep(500);
    t.check(!await copiesRow(t), "the next opening says nothing");
    await leave();

    // npm refused: why, the command to copy, 重试.
    computer.set({ desktop: now, npm: "0.0.1" });
    computer.npm({ fail: "EACCES" });
    await openSettingsSection(t, "about");
    await inState("differ");
    await page.click(".about-sync");
    row = await inState("failed", 30000);
    const command = `npm i -g @heycys/gallery@${now}`;
    t.check(row?.text === said && row.detail.includes("写入权限") && !/sudo/.test(row.detail) && row.copy === command && row.button === "重试" && !row.busy, "npm could not write: why, and the command", JSON.stringify(row));
    await page.click(".about-copies .about-copy");
    t.check(await waitUntil(t, () => page.evaluate((command) => navigator.clipboard.readText().then((text) => text === command), command)), "the command is copied");
    await shot("failed");
    await leave();
    await openSettingsSection(t, "about");
    t.check((await inState("failed"))?.copy === command, "still said at the next opening, while it stands");
    if (COPIES_SHOTS) {
      await page.setViewport({ width: 420, height: 760 });
      await shot("failed-narrow");
      await page.setViewport({ width: 1280, height: 900 });
    }
    computer.npm({ fail: "ENOTFOUND" });
    await page.click(".about-sync");
    t.check(await waitUntil(t, async () => (await copiesRow(t))?.detail.includes("没能连上 npm"), 30000), "no network: said so", JSON.stringify(await copiesRow(t)));
    computer.npm();
    await page.click(".about-sync");
    row = await inState("done", 30000);
    t.check(row?.text === `都已经是 ${now} 了。` && computer.npmVersion() === now, "重试 brings it level; no word of skills when none was written", JSON.stringify(row));
    await leave();

    // npm cut half way, the new version's package.json there already: not said to be done, by this page or one opened later.
    computer.set({ desktop: now, npm: "0.0.1" });
    computer.npm({ cut: true });
    await openSettingsSection(t, "about");
    await inState("differ");
    await page.click(".about-sync");
    row = await inState("failed", 30000);
    t.check(row?.text === "命令行（npm）没有装好" && row.copy === command && row.button === "重试" && computer.npmVersion() === now, "npm cut half way: not installed whole, with the command", JSON.stringify(row));
    await shot("cut");
    await leave();
    await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (/copies/i.test(key)) localStorage.removeItem(key); });
    await open();
    t.check(await waitUntil(t, () => page.$(icon)) && await page.$eval(icon, (el) => el.dataset.tip) === "命令行（npm）没有装好", "the icon says it to a page opened later");
    await openSettingsSection(t, "about");
    await inState("failed");
    // 重试, the server not answering for a while (npm's own server stops while its package is replaced).
    computer.npm({ held: true });
    const before = computer.calls().length;
    await page.click(".about-sync");
    await inState("running");
    // (The page says so as it is clicked: its request may still be on its way, and one cut off starts nothing.)
    t.check(await waitUntil(t, () => computer.calls().length > before, 10000), "the server at it");
    await page.setOfflineMode(true);
    row = await inState("lost", 20000);
    t.check(row?.text === "没有连上本地服务" && !row.button && row.detail.includes("gallery open"), "no answer for some seconds: said, not 同步中 without end", JSON.stringify(row));
    await shot("lost");
    await page.setOfflineMode(false);
    row = await inState("running");
    t.check(row?.button === "同步中", "it answers again: still running", JSON.stringify(row));
    computer.release();
    row = await inState("done", 30000);
    t.check(row?.text === `都已经是 ${now} 了。` && computer.npmVersion() === now, "重试 installs it whole", JSON.stringify(row));
    await leave();

    // One skill in a git work tree, one with a file of the user's own.
    const checkout = path.join(path.dirname(path.dirname(computer.skillFolder(".codex"))), ".git");
    computer.set({ desktop: now, npm: now, skills: { ".codex": "0.0.1", ".factory": "0.0.1" } });
    await fs.writeFile(checkout, "");
    await fs.writeFile(path.join(computer.skillFolder(".factory"), "my-notes.md"), "mine");
    await openSettingsSection(t, "about");
    row = await inState("differ");
    t.check(row?.text === "有 1 份 Agent 的 Skill 还是旧版本" && !row.copy, "the one 一键同步 brings up is counted", JSON.stringify(row));
    await page.click(".about-sync");
    row = await inState("done", 30000);
    t.check(row?.text === `能一起更新的都已经是 ${now} 了。` && row.copy === "gallery skill install" && row.details.length === 2 && row.details[0].includes("old-skills") && row.details[1].startsWith("1 份 Skill 不会自动更新"), "not said to be all level: the one left with its command, and where the user's own files are", JSON.stringify(row));
    t.check(computer.skillVersion(".codex") === "0.0.1" && computer.skillVersion(".factory") === now, "the one in git untouched");
    await shot("done-left");
    await leave();
    await openSettingsSection(t, "about");
    row = await inState("left");
    t.check(row?.text === "有 1 份 Agent 的 Skill 还是旧版本" && !row.button && row.copy === "gallery skill install", "said at the next opening too, with nothing to click", JSON.stringify(row));
    await shot("left");
    await leave();
    await fs.rm(path.dirname(checkout), { recursive: true });

    // The skills alone; then npm's copy the newer one.
    computer.set({ desktop: now, npm: now, skills: { ".factory": "0.0.1" } });
    await open();
    t.check(!await page.$(icon), "a skill behind alone is no reminder");
    await openSettingsSection(t, "about");
    row = await inState("differ");
    t.check(row?.text === "有 1 份 Agent 的 Skill 还是旧版本" && row.button === "一键同步", "skills behind: how many", JSON.stringify(row));
    await shot("skills");
    await page.click(".about-sync");
    t.check((await inState("done", 30000))?.text.includes("Skill") && computer.skillVersion(".factory") === now, "and brought level");
    await leave();
    computer.set({ desktop: now, npm: "98.0.0" });
    await open();
    t.check(!await page.$(icon), "the desktop app the older one: its own update says so, no icon");
    await openSettingsSection(t, "about");
    row = await inState("desktop");
    t.check(row?.text === `桌面版还是 ${now}，命令行（npm）是 98.0.0` && !row.button && row.detail.includes("检查更新"), "About says it and points at 检查更新, with no 一键同步", JSON.stringify(row));
    await shot("desktop-older");
    await leave();

    if (COPIES_SHOTS) {
      computer.set({ desktop: now, npm: "0.0.3" });
      computer.npm({ held: true });
      await openWorkbench(t);
      await pickLanguage(t, "English");
      await leave();
      await open();
      await waitUntil(t, () => page.$(icon));
      await shot("en-sidebar");
      await openSettingsSection(t, "about");
      await inState("differ");
      row = await copiesRow(t);
      t.check(row.text === `The npm command is still 0.0.3, the desktop app is ${now}` && row.lines === 1, "in English on one line too", JSON.stringify(row));
      await shot("en-differ");
      await page.click(".about-sync");
      await inState("running");
      await shot("en-running");
      computer.release();
      await inState("done", 30000);
      await shot("en-done");
      computer.set({ desktop: now, npm: "0.0.3" });
      computer.npm({ fail: "EACCES" });
      await leave();
      await openSettingsSection(t, "about");
      await inState("differ");
      await page.click(".about-sync");
      await inState("failed", 30000);
      await shot("en-failed");
      await pickLanguage(t, "中文");
      await leave();
    }

    // The app's own check found no newer one: not pointed at it.
    await page.evaluateOnNewDocument(() => {
      window.galleryDesktop = { apiVersion: 1, version: "0.0.9", platform: "win32", arch: "x64", checkUpdates: async () => ({ ok: true, state: "latest", latest: "0.0.9", source: "github", distribution: "desktop", version: "0.0.9" }), installUpdate: async () => ({ phase: "idle" }) };
    });
    computer.set({ desktop: now, npm: "98.0.0" });
    await open();
    await choose(t, "检查更新…");
    t.check(await waitUntil(t, async () => (await copiesRow(t))?.detail === "桌面版还没有 98.0.0 的安装包，有了以后会提示你更新。"), "no installer of that version yet: said so", JSON.stringify(await copiesRow(t)));
    await shot("no-installer");
    await leave();

    // Not asked by a page in a frame, nor by a page of one file.
    computer.set({ desktop: now, npm: "0.0.4" });
    asked = 0;
    await page.goto(new URL("/?present", t.home()).href, { waitUntil: "load" });
    await t.sleep(4000);
    t.check(asked === 0, "a presentation asks nothing", String(asked));

    // An update that is ready has the place; one found by the releases' page is downloaded by hand.
    await page.evaluateOnNewDocument(() => {
      window.__calls = [];
      window.__phase = "ready";
      window.galleryDesktop = {
        apiVersion: 1, version: "0.0.9", platform: "win32", arch: "x64",
        checkUpdates: async () => ({ ok: true, state: "newer", latest: "99.0.0", source: "github", distribution: "desktop", version: "0.0.9", via: "page", page: "https://github.com/Heycys/gallery/releases/tag/v99.0.0", download: "https://github.com/Heycys/gallery/releases/download/v99.0.0/Gallery-Setup-99.0.0-x64.exe" }),
        installUpdate: async (action) => { window.__calls.push(action); return { phase: window.__phase, latest: "99.0.0" }; },
        openExternal: async (url) => { window.__calls.push(url); return true; },
      };
    });
    await open();
    t.check(await waitUntil(t, () => page.$(".ws-update-ready")) && !await page.$(icon), "a downloaded update keeps its icon, and there is one alone");
    await page.evaluate(() => { window.__phase = "idle"; window.dispatchEvent(new Event("focus")); });
    t.check(await waitUntil(t, () => page.evaluate(() => !document.querySelector(".ws-update-ready") && !!document.querySelector(".ws-update"))) && !await page.$(icon), "nor beside 有新版本");
    await page.click(".ws-update");
    await page.waitForFunction(() => document.querySelector(".about-download")?.textContent === "手动下载", { timeout: 5000 }).catch(() => {});
    row = await inState("differ");
    t.check(row?.text === `命令行（npm）还是 0.0.4，桌面版是 ${now}`, "About has both: the update, and the copies under it", JSON.stringify(row));
    await shot("with-update");
    await page.click(".about-download");
    const calls = await page.evaluate(() => window.__calls);
    t.check(calls.at(-1).endsWith("Gallery-Setup-99.0.0-x64.exe") && !calls.includes("download"), "found by the releases' page: 手动下载 opens the installer's address, the app's own download not asked", JSON.stringify(calls));
    await leave();
  } finally {
    computer.release();
    page.off("request", count);
    await t.restart();
    await fs.rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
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
    const before = (await opened()).length;
    await page.click('.settings-about [data-setting="feedback"]');
    t.check(JSON.stringify((await opened()).slice(before)) === JSON.stringify(["https://github.com/Heycys/gallery/issues"]), "问题反馈 goes to the shell's openExternal, which opens the system's browser", JSON.stringify(await opened()));
    await page.evaluate((count) => { window.__opened?.splice(count); }, before);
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
        return { phase: window.__phase, latest: "99.0.0", percent: 47, ...window.__more };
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
    // A shell from 0.5.5 on also says how much of how much, when it is slow, and when the system checks what has come.
    const more = async (state, seen) => {
      await page.evaluate((state) => { window.__more = state; }, state);
      await page.waitForFunction(seen, { timeout: 5000 });
      return page.evaluate(() => ({
        lines: [...document.querySelectorAll(".settings-update .about-detail")].map((each) => each.textContent),
        link: document.querySelector(".settings-update a.about-notes")?.href ?? null,
        bar: Boolean(document.querySelector(".about-progress")), spinner: Boolean(document.querySelector(".settings-update .about-spinner")),
      }));
    };
    let told = await more({ bytes: 84_410_000, size: 179_677_213, slow: false }, () => document.querySelector(".about-loading .about-detail"));
    t.check(told.lines.join() === "已下载 80.5 MB，共 171 MB" && !told.link && told.bar, "how much of how much", JSON.stringify(told));
    await steady("the bytes said");
    await shoot(t, "updates-desktop-downloading-bytes");
    told = await more({ percent: 3, bytes: 5_390_000, size: 179_677_213, slow: true }, () => document.querySelector(".settings-update a.about-notes"));
    t.check(told.lines[1] === "下载比较慢，用浏览器下载安装包" && told.link === `${feed.url}download/Gallery-99.0.0-arm64.dmg`, "slow: a line whose link is the installer's own address", JSON.stringify(told));
    const openedBefore = (await opened()).length;
    await page.click(".settings-update a.about-notes");
    t.check((await opened()).length === openedBefore + 1 && (await opened()).at(-1) === told.link && Boolean(await page.$('.settings-update[data-state="downloading"]')), "opened in the browser, the download going on");
    await shoot(t, "updates-desktop-slow");
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await shoot(t, "updates-desktop-slow-dark");
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    told = await more({ percent: null, checking: true }, () => document.querySelector(".settings-update .about-text")?.textContent === "正在检查安装包…");
    t.check(told.spinner && !told.bar && !told.lines.length, "what has come is checked: no percent any more", JSON.stringify(told));
    await steady("checking");
    await shoot(t, "updates-desktop-checking");
    await page.evaluate(() => { window.__more = {}; });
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
