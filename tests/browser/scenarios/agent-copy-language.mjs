import { openSettingsSection } from "../settings-window.mjs";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { writeOldWorkspace } from "../../fixtures/migration/old-workspace.mjs";
import { recordToasts, shownFrame, sourceFolder, toastsSeen } from "./source-view.mjs";
import { pickLanguage } from "./menu-tidy.mjs";

// agentCopyLanguage: what Gallery copies for an Agent is in the UI's language (设置 › 语言; the user's of 2026-12-16: “复制批注的内容要和
// 用户在gallery设置的对应的语言对齐……其他的这种复制给agent看的文字也一样的道理”; docs/workbench.md, 设置 › 语言), the
// reader's own things in it (a path, a file's lines) as they are: the UI in Chinese, then in English (gallery:language in localStorage, the
// workbench loaded again), and in each
//   - 设置 › 安装 Skill…'s 复制 (the workbench's): the prompt, the command in it as /__gallery/about says it;
//   - a code file's lines 40-42, Ctrl+Alt+C on its text page (the page's): path:40-42 · 版本 / version <8>, the lines fenced;
//   - an old Gallery document (doc.html and doc.json) of a folder, opened: its line's 复制给 Agent 的话 (the page's), and its sidebar row's
//     right-click 复制给 Agent 的话 (the workbench's): the sentence asking for gallery migrate, the folder's whole path in it;
//   - the toasts that say it was copied, and the words around each (the card's, the line's, the menu's), in the same language: every one
//     the one toast 已复制，交给 Agent 就行 (Copied. Hand it to your Agent);
//   - 添加文件夹…'s card for an old workspace and for a folder of old documents: its line's 复制给 Agent 的话 (an old workspace's the
//     sentence the sidebar's small card copies for it), and the line one rule in both languages: the button under the words, its words
//     where theirs start;
//   - the text page's lines copied at the window's bottom scrolled clear of the toast; its menu's keys 20px or more from their words;
//   - a second tab of the workbench, open as 设置 › 语言 changes in the first: loaded again in the new language, its copies in it.
// (The visual check of 2026-12-16 found each of the last four wanting.)
// The notes' 复制批注 (notes-align's: annotations.mjs, md-notes-copy.mjs) and the builders the browser cannot reach cheaply (every state of
// a migration card, the empty workspace, a custom page's notes) are tests/unit/agent-copy-language.mjs's.
// GALLERY_COPY_LANG_SHOTS=<folder> takes the pictures (each state, each language, light and dark: <name>-<zh|en>-<light|dark>.png) and
// keeps the text each copy wrote (<name>-<zh|en>.txt).

const SHOTS = process.env.GALLERY_COPY_LANG_SHOTS ?? "";
async function shoot(t, name, clip = null) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(450);
    const area = clip ? await clip() : null;
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), captureBeyondViewport: false, ...(area ? { clip: area } : {}) }); // (beyond the viewport it resizes the page, which closes a menu)
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}
// A menu's picture, light and dark: `open` opens it in each (a scheme switched closes a menu), Escape closes it after.
async function shootMenu(t, name, open) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(450);
    await open();
    await t.sleep(400);
    const area = await around(t, ".menu", 40)();
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), captureBeyondViewport: false, ...(area ? { clip: area } : {}) }); // (beyond the viewport it resizes the page, which closes a menu)
    await t.page.keyboard.press("Escape");
    await t.sleep(250);
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}
// The rectangle around `selector` of `frame` (a page's frame), in the workbench's page, `pad` around it.
const aroundIn = (t, frame, selector, pad = 32) => async () => {
  const at = await t.page.evaluate(() => { const r = document.querySelector("iframe.report-frame:not([data-pending])")?.getBoundingClientRect(); return r ? { x: r.left, y: r.top } : null; });
  const r = await frame.evaluate((selector) => { const node = document.querySelector(selector); return node ? node.getBoundingClientRect().toJSON() : null; }, selector).catch(() => null);
  if (!at || !r) return null;
  const x = Math.max(0, at.x + r.left - pad), y = Math.max(0, at.y + r.top - pad);
  return { x, y, width: r.width + 2 * pad, height: r.height + 2 * pad };
};
// A picture three times as large of what `clip()` gives (the scheme as it is): to look at a few pixels.
async function zoomed(t, name, clip) {
  if (!SHOTS) return;
  const area = await clip();
  if (area) await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`), captureBeyondViewport: false, clip: { ...area, scale: 3 } });
}
const keep = async (name, text) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await fs.writeFile(path.join(SHOTS, `${name}.txt`), text ?? "");
};
// The rectangle around `selector` of the workbench's page, `pad` around it (null: none shown).
const around = (t, selector, pad = 32) => async () => t.page.evaluate(({ selector, pad }) => {
  const node = document.querySelector(selector);
  if (!node) return null;
  const r = node.getBoundingClientRect();
  const x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad);
  return { x, y, width: Math.min(innerWidth - x, r.width + 2 * pad), height: Math.min(innerHeight - y, r.height + 2 * pad) };
}, { selector, pad });

const HAN = /[㐀-鿿豈-﫿　-〿＀-￯]/u;
// `text` has no Chinese (nor Chinese punctuation) once the reader's own words `own` are taken out of it, the longest first.
const english = (text, ...own) => {
  let left = String(text ?? "");
  for (const words of [...own].sort((a, b) => b.length - a.length)) left = left.split(words).join("");
  return !HAN.test(left);
};
const FENCE = "```";
const CODE = `${Array.from({ length: 60 }, (_, at) => {
  if (at === 39) return "if (items.length === 0) {";
  if (at === 40) return "  return null;";
  if (at === 41) return "}";
  return `export const row${at + 1} = ${at + 1};`;
}).join("\n")}\n`;
const LEGACY = '<!doctype html>\n<html lang="zh-CN">\n<head><meta charset="utf-8"><title>竞品分析</title></head>\n<body>\n<main class="doc-page" data-doc-id="jingpin">\n  <header class="doc-header"><h1 class="doc-title">竞品分析</h1></header>\n  <p>旧版的一段。</p>\n</main>\n</body>\n</html>\n';

// What the workbench's page (`target` the page) or a frame writes to the clipboard from now on, caught (a headless browser's clipboard is
// the system's: another scenario's at the same time could write it).
const catchCopies = (target) => target.evaluate(() => {
  window.__copied = [];
  navigator.clipboard.writeText = async (text) => { window.__copied.push(text); };
  navigator.clipboard.write = async (items) => { window.__copied.push(await (await items[0].getType("text/plain")).text()); };
});
const copiedIn = (target) => target.evaluate(() => window.__copied?.at(-1) ?? null).catch(() => null);
// A file opened as gallery open opens it: its page's id and the workbench's hash of it (the address it gives the user).
function openedOf(t, file) {
  const opened = JSON.parse(t.gallery("open", file, "--json", "--no-browser"));
  const id = /\/generated\/([a-z0-9]+)\.html/.exec(opened.agentAddress)?.[1] ?? null;
  const printed = t.gallery("open", file, "--no-browser");
  const hash = /http:\/\/127\.0\.0\.1:\d+\/(#~fp-[a-z2-7]{26}\/\S+)/.exec(printed)?.[1] ?? "";
  return { id, hash };
}
const menuLabels = (t) => t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item .mi-label")].map((node) => node.textContent));
const chooseMenu = (t, label) => t.page.evaluate((label) => {
  const item = [...document.querySelectorAll(".menu .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label);
  item?.click();
  return Boolean(item);
}, label);
const copyKey = async (t) => {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.down("Alt");
  await t.page.keyboard.press("c");
  await t.page.keyboard.up("Alt");
  await t.page.keyboard.up("Control");
};

// The words each language says (the UI's own, en.mjs's English; the user's things filled in where the test knows them).
const WORDS = {
  zh: {
    skillRow: "安装 Skill", skillStart: "请用本机已有的 Gallery", skillToast: "已复制，交给 Agent 就行",
    version: "版本", refToast: (file) => `已复制引用：${file} 第 40–42 行`, refRow: "复制引用给 Agent", settings: "设置", columnMenu: "这一栏的操作",
    addFolder: "添加文件夹…", oldWorkspace: (name, root) => `用 gallery migrate 把旧版工作区「${name}」（${root}）迁移成新格式。先给我看计划，我确认后再执行。`,
    oldDocuments: (root) => `用 gallery migrate 把「${root}」里的旧版 Gallery 文档迁移成新格式，先给我看计划。`,
    legacyLine: "这是旧版 Gallery 文档", ask: (folder) => `用 gallery migrate 把「${folder}」迁移成单个 .html，先给我看计划。`, askButton: "复制给 Agent 的话", askToast: "已复制，交给 Agent 就行",
  },
  en: {
    skillRow: "Install Skill", skillStart: "Please install the Gallery Skill for me using", skillToast: "Copied. Hand it to your Agent",
    version: "version", refToast: (file) => `Reference copied: ${file}, lines 40–42`, refRow: "Copy reference for Agent", settings: "Settings", columnMenu: "Column actions",
    addFolder: "Add folder…", oldWorkspace: (name, root) => `Use gallery migrate to migrate the old workspace “${name}” (${root}) to the new format. Show me the plan first, and run it once I confirm.`,
    oldDocuments: (root) => `Use gallery migrate to migrate the old Gallery documents in “${root}” to the new format. Show me the plan first.`,
    legacyLine: "This is an old Gallery document", ask: (folder) => `Use gallery migrate to migrate “${folder}” into a single .html. Show me the plan first.`, askButton: null, askToast: null,
  },
};

export async function agentCopyLanguage(t, { openHome, waitFor, workbenchPost }) {
  await t.page.setViewport({ width: 1440, height: 900 });
  const made = await sourceFolder(t, { openHome, workbenchPost }, "agent-copy", { "说明.md": "# 说明\n\n代码在 app.js 里。\n", "app.js": CODE, "竞品分析/doc.html": LEGACY, "竞品分析/doc.json": JSON.stringify({ title: "竞品分析", description: "旧的", type: "report" }) });
  const legacyFolder = path.join(made.root, "竞品分析");
  const version = createHash("sha256").update(await fs.readFile(path.join(made.root, "app.js"))).digest("hex").slice(0, 8);
  const about = await t.page.evaluate(() => fetch("/__gallery/about").then((response) => response.json()));
  const rowOf = (relative) => `.section[data-folder="${made.folder.id}"] .row.folder-doc[data-path="${relative}"]`;
  const said = {}; // language -> the words each place copied
  // An old workspace and a folder of old Gallery documents, beside the folder (neither added: 添加文件夹… looks at them).
  const oldWorkspace = path.join(t.root, "agent-copy-old-workspace");
  await writeOldWorkspace(oldWorkspace);
  const oldDocuments = path.join(t.root, "agent-copy-old-documents");
  await fs.mkdir(path.join(oldDocuments, "周报"), { recursive: true });
  await fs.writeFile(path.join(oldDocuments, "周报", "doc.html"), LEGACY);
  await fs.writeFile(path.join(oldDocuments, "周报", "doc.json"), JSON.stringify({ title: "周报", type: "report" }));
  let other = null; // the second tab

  try {
    for (const language of ["zh", "en"]) {
      const words = WORDS[language];
      const english_ = language === "en";
      await t.page.evaluate((code) => localStorage.setItem("gallery:language", code), language);
      await openHome(t);
      await t.page.waitForSelector(rowOf("竞品分析"), { timeout: 15000 });
      await recordToasts(t);
      said[language] = {};

      // Settings › Install Skill.
      await openSettingsSection(t, 'skill');
      t.check(await t.page.$eval('[data-setting="skill"] h3', el => el.textContent) === words.skillRow, language + ": install skill heading");
      t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector('[data-card="skill"]')?.dataset.state === "ready"), 8000), `${language}: its card is ready`);
      await catchCopies(t.page);
      const shown = await t.page.evaluate(() => ({ text: document.querySelector("[data-card=skill]")?.textContent ?? "", box: document.querySelector(".about-say")?.dataset.copy ?? "" }));
      await t.page.evaluate(() => document.querySelector(".about-copy").click());
      t.check(await waitFor(t, async () => Boolean(await copiedIn(t.page)), 4000), `${language}: 复制 wrote the clipboard`);
      const prompt = (await copiedIn(t.page)) ?? "";
      said[language].skill = prompt;
      t.check(prompt === shown.box && prompt.startsWith(words.skillStart) && prompt.includes(`\`${about.command} skill install\``) && !prompt.includes("--agent") && (language !== "zh" || prompt.includes("为我安装 Skill")), `${language}: the prompt, in its language, the command as it is`, prompt);
      if (english_) t.check(english(prompt, about.command) && english(shown.text, about.command), "English: nothing Chinese in the prompt or its card (but the command's path)", JSON.stringify(shown));
      t.check(await waitFor(t, async () => (await toastsSeen(t)).some((each) => each.includes(words.skillToast)), 3000), `${language}: the toast: ${words.skillToast}`, JSON.stringify(await toastsSeen(t)));
      await shoot(t, `skill-card-${language}`, around(t, "[data-card=skill]", 48));
      await keep(`skill-${language}`, prompt);
      await t.page.keyboard.press("Escape");
      await waitFor(t, () => t.page.evaluate(() => !document.querySelector("[data-card=skill]")), 3000);

      // The code file's text page (opened as gallery open opens it: a code file is no row of the sidebar by default): lines 40-42, Ctrl+Alt+C.
      const { id, hash } = openedOf(t, path.join(made.root, "app.js"));
      await t.page.evaluate((hash) => { location.hash = hash; }, hash);
      const frame = id ? await shownFrame(t, waitFor, id, null, 20000) : null;
      t.check(Boolean(frame), `${language}: the code file's text page shows`);
      if (frame) {
        await t.sleep(400);
        await catchCopies(frame);
        await frame.focus(".cm-content");
        // Lines 40-42 selected, the last 20px over the window's bottom: where the toast saying it was copied stands.
        const before = await frame.evaluate(async () => {
          const view = document.querySelector(".cm-content").cmTile.root.view;
          view.dispatch({ selection: { anchor: view.state.doc.line(40).from, head: view.state.doc.line(42).to }, scrollIntoView: true });
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          scrollBy(0, view.coordsAtPos(view.state.doc.line(42).to, -1).bottom - (innerHeight - 20)); // (the window scrolls the editor)
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return { bottom: view.coordsAtPos(view.state.doc.line(42).to, -1).bottom, height: innerHeight };
        });
        await copyKey(t);
        t.check(await waitFor(t, async () => Boolean(await copiedIn(frame)), 4000), `${language}: Ctrl+Alt+C wrote the clipboard`);
        const reference = (await copiedIn(frame)) ?? "";
        said[language].reference = reference;
        const expected = `app.js:40-42 · ${words.version} ${version}\n${FENCE}js\nif (items.length === 0) {\n  return null;\n}\n${FENCE}`;
        t.check(reference === expected, `${language}: the reference, its line of path and lines in its language`, JSON.stringify({ reference, expected }));
        t.check(await waitFor(t, async () => (await toastsSeen(t)).some((each) => each.includes(words.refToast("app.js"))), 3000), `${language}: the toast: ${words.refToast("app.js")}`, JSON.stringify(await toastsSeen(t)));
        // The lines copied scrolled clear of it, their first still in view (line-ref.mjs clearOfToast).
        await t.sleep(700);
        const after = await frame.evaluate(() => {
          const view = document.querySelector(".cm-content").cmTile.root.view;
          return { first: view.coordsAtPos(view.state.doc.line(40).from, 1).top, last: view.coordsAtPos(view.state.doc.line(42).to, -1).bottom };
        });
        const toastBox = await t.page.evaluate(() => {
          const node = [...document.querySelectorAll(".toast.show")].at(-1);
          const frame = document.querySelector("iframe.report-frame:not([data-pending])").getBoundingClientRect();
          return node ? { top: node.getBoundingClientRect().top - frame.top, bottom: node.getBoundingClientRect().bottom - frame.top } : null;
        });
        t.check(before.bottom > before.height - 72 && toastBox && after.last <= toastBox.top - 4 && after.first >= 0, `${language}: lines 40-42, under the toast's place as copied, scrolled clear of it, their first in view`, JSON.stringify({ before, after, toastBox }));
        await shoot(t, `copy-ref-toast-${language}`);
        // The editor's menu (a right press in the lines): each key 20px or more from its row's words, nothing cut.
        const point = await frame.evaluate(() => { const view = document.querySelector(".cm-content").cmTile.root.view; const box = view.coordsAtPos(view.state.doc.line(41).from + 4); return { x: box.left, y: (box.top + box.bottom) / 2 }; });
        const offset = await t.page.evaluate(() => { const r = document.querySelector("iframe.report-frame:not([data-pending])").getBoundingClientRect(); return { x: r.left, y: r.top }; });
        const openRefMenu = async () => {
          await t.page.mouse.click(offset.x + point.x, offset.y + point.y, { button: "right" });
          await frame.waitForSelector(".ge-pop[data-lr-menu] .ge-pop-row", { timeout: 5000 });
          await t.sleep(250);
        };
        await openRefMenu();
        const rows = await frame.evaluate(() => [...document.querySelectorAll(".ge-pop[data-lr-menu] .ge-pop-row")].filter((row) => row.querySelector(".ge-pop-hint")).map((row) => {
          const label = row.querySelector(".ge-pop-label");
          const hint = row.querySelector(".ge-pop-hint");
          const range = document.createRange();
          range.selectNodeContents(label);
          return { label: label.textContent, hint: hint.textContent, gap: Math.round((hint.getBoundingClientRect().left - range.getBoundingClientRect().right) * 10) / 10, cut: hint.scrollWidth > hint.clientWidth + 0.5 || label.scrollWidth > label.clientWidth + 0.5 };
        }));
        const refRow = rows.find((row) => row.label === words.refRow);
        t.check(Boolean(refRow) && /C$/.test(refRow.hint) && rows.every((row) => row.gap >= 19.5 && !row.cut), `${language}: the menu's keys 20px or more from their words, none cut (${words.refRow} with its key)`, JSON.stringify(rows));
        await t.page.keyboard.press("Escape");
        await t.sleep(250);
        if (SHOTS) {
          for (const scheme of ["light", "dark"]) {
            await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
            await t.sleep(450);
            await openRefMenu();
            const row = await frame.evaluate((label) => { const node = [...document.querySelectorAll(".ge-pop[data-lr-menu] .ge-pop-row")].find((each) => each.querySelector(".ge-pop-label")?.textContent === label); const r = node?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, words.refRow);
            if (row) await t.page.mouse.move(offset.x + row.x, offset.y + row.y);
            await t.sleep(250);
            const area = await aroundIn(t, frame, ".ge-pop[data-lr-menu]", 24)();
            await t.page.screenshot({ path: path.join(SHOTS, `ref-menu-${language}-${scheme}.png`), captureBeyondViewport: false, ...(area ? { clip: area } : {}) });
            if (scheme === "light") await zoomed(t, `ref-menu-${language}-light-x3`, aroundIn(t, frame, ".ge-pop[data-lr-menu]", 4));
            await t.page.keyboard.press("Escape");
            await t.sleep(250);
          }
          await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
          await t.sleep(200);
        }
        await keep(`reference-${language}`, reference);
      }

      // The old Gallery document: its page's line.
      await t.page.evaluate((selector) => document.querySelector(selector).click(), rowOf("竞品分析"));
      let legacy = null;
      let line = null;
      await waitFor(t, async () => {
        for (const each of t.page.frames()) {
          if (each.isDetached() || !each.url().includes("/generated/")) continue;
          if (await each.evaluate(() => Boolean(document.querySelector(".folder-line-copy"))).catch(() => false)) legacy = each;
        }
        return Boolean(legacy);
      }, 15000);
      t.check(Boolean(legacy), `${language}: the old document opens, its line on top`);
      if (legacy) {
        line = await legacy.evaluate(() => ({ words: document.querySelector(".folder-line-words")?.textContent ?? "", button: document.querySelector(".folder-line-copy")?.textContent ?? "" }));
        t.check(line.words.includes(words.legacyLine), `${language}: the line says it in its language`, JSON.stringify(line));
        if (!english_) t.check(line.button === words.askButton, "its button: 复制给 Agent 的话", JSON.stringify(line));
        else t.check(english(line.words) && english(line.button), "English: the line and its button", JSON.stringify(line));
        await catchCopies(legacy);
        await legacy.click(".folder-line-copy");
        t.check(await waitFor(t, async () => Boolean(await copiedIn(legacy)), 4000), `${language}: the line's button wrote the clipboard`);
        const ask = (await copiedIn(legacy)) ?? "";
        said[language].legacyLine = ask;
        t.check(ask === words.ask(legacyFolder), `${language}: the sentence for an Agent, the folder's whole path in it`, JSON.stringify({ ask, expected: words.ask(legacyFolder) }));
        if (english_) t.check(english(ask, legacyFolder), "English: nothing Chinese but the path", ask);
        await shoot(t, `legacy-line-${language}`);
        await keep(`legacy-line-${language}`, ask);
      }

      // Its sidebar row: right click, 复制给 Agent 的话.
      await t.page.evaluate(() => document.querySelectorAll(".menu").forEach((menu) => menu.remove?.()));
      await t.page.keyboard.press("Escape");
      const at = await t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, rowOf("竞品分析"));
      await t.page.mouse.click(at.x, at.y, { button: "right" });
      await t.page.waitForSelector(".menu-item", { timeout: 5000 });
      const labels = await menuLabels(t);
      const first = labels.find((label) => /Agent/.test(label)) ?? "";
      t.check(english_ ? english(labels.join(" ")) && first === line?.button : first === "复制给 Agent 的话", `${language}: the old document's row menu: the request for an Agent, named as the page's line names it`, JSON.stringify(labels));
      if (SHOTS) {
        // Its picture, light and dark, the request's row under the pointer (a scheme switched closes a menu: opened again in each).
        await t.page.keyboard.press("Escape");
        await shootMenu(t, `legacy-row-menu-hover-${language}`, async () => {
          await t.page.mouse.click(at.x, at.y, { button: "right" });
          await t.page.waitForSelector(".menu-item", { timeout: 5000 });
          const row = await t.page.evaluate((label) => {
            const item = [...document.querySelectorAll(".menu .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label);
            const rect = item?.getBoundingClientRect();
            return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
          }, first);
          if (row) await t.page.mouse.move(row.x, row.y);
        });
        await t.page.mouse.click(at.x, at.y, { button: "right" });
        await t.page.waitForSelector(".menu-item", { timeout: 5000 });
      }
      await catchCopies(t.page);
      const chose = await chooseMenu(t, first);
      t.check(await waitFor(t, async () => Boolean(await copiedIn(t.page)), 4000), `${language}: the row's 复制给 Agent 的话 wrote the clipboard`, JSON.stringify({ chose, toasts: await toastsSeen(t), menu: await menuLabels(t) }));
      const rowAsk = (await copiedIn(t.page)) ?? "";
      said[language].legacyRow = rowAsk;
      t.check(rowAsk === words.ask(legacyFolder), `${language}: the same sentence as the page's line`, JSON.stringify({ rowAsk, expected: words.ask(legacyFolder) }));
      const toasts = await toastsSeen(t);
      if (!english_) t.check(toasts.some((each) => each.includes(words.askToast)), "its toast: 已复制，交给 Agent 就行", JSON.stringify(toasts));
      else t.check(toasts.length > 0 && english(toasts.join(" "), "app.js"), "English: every toast", JSON.stringify(toasts));
      await keep(`legacy-row-${language}`, rowAsk);

      // 添加文件夹… (the folder's column's ··· menu): an old workspace, then a folder of old documents.
      await t.page.keyboard.press("Escape");
      await t.page.evaluate(({ id, label }) => document.querySelector(`.sec-head[data-column="${id}"] .row-act[aria-label="${label}"]`).click(), { id: made.folder.id, label: words.columnMenu });
      await t.page.waitForSelector(".menu-item", { timeout: 5000 });
      t.check(await chooseMenu(t, words.addFolder), `${language}: the column's menu has ${words.addFolder}`, JSON.stringify(await menuLabels(t)));
      await t.page.waitForSelector(".folder-form-one input[name=path]", { timeout: 5000 });
      for (const [kind, typed, reason, expected] of [["workspace", oldWorkspace, "legacy", words.oldWorkspace(path.basename(oldWorkspace), oldWorkspace)], ["documents", oldDocuments, null, words.oldDocuments(oldDocuments)]]) {
        await t.page.evaluate(() => { const input = document.querySelector(".folder-form-one input[name=path]"); input.focus(); input.select(); });
        await t.page.keyboard.type(typed);
        t.check(await waitFor(t, () => t.page.evaluate((reason) => { const line = document.querySelector(".folder-form-one .folder-old"); return Boolean(line) && (line.dataset.reason ?? null) === reason; }, reason), 8000), `${language}, the old ${kind}: its grey line`);
        const look = await t.page.evaluate(() => {
          const line = document.querySelector(".folder-form-one .folder-old");
          const text = line.querySelector(":scope > span");
          const button = line.querySelector(".folder-copy-ask");
          const glyphs = (node) => { const range = document.createRange(); range.selectNodeContents(node); return range.getClientRects()[0]; };
          return { words: text.textContent, button: button.textContent, wordsLeft: glyphs(text).left, buttonWords: glyphs(button).left, wordsBottom: text.getBoundingClientRect().bottom, buttonTop: button.getBoundingClientRect().top, buttonHeight: button.getBoundingClientRect().height, buttonRight: button.getBoundingClientRect().right, lineRight: line.getBoundingClientRect().right };
        });
        t.check(look.buttonTop >= look.wordsBottom - 0.5 && Math.abs(look.buttonWords - look.wordsLeft) <= 0.5 && look.buttonHeight <= 21 && look.buttonRight <= look.lineRight + 0.5, `${language}, the old ${kind}: one rule in both languages, 复制给 Agent 的话 on a line of its own under the words, its words where theirs start`, JSON.stringify(look));
        if (english_) t.check(english(look.words + look.button), `English: the old ${kind}'s line and its button`, JSON.stringify(look));
        await t.page.mouse.move(4, 860); // (the pointer off the button: the press before left it where this one stands)
        await shoot(t, `folder-${kind}-${language}`, around(t, ".folder-form-one", 24));
        await zoomed(t, `folder-${kind}-${language}-light-x3`, around(t, ".folder-form-one .folder-preview-box", 8));
        await catchCopies(t.page);
        await t.page.click(".folder-form-one .folder-copy-ask");
        t.check(await waitFor(t, async () => Boolean(await copiedIn(t.page)), 4000), `${language}, the old ${kind}: its button wrote the clipboard`);
        const sentence = (await copiedIn(t.page)) ?? "";
        said[language][`folder-${kind}`] = sentence;
        t.check(sentence === expected, `${language}, the old ${kind}: ${kind === "workspace" ? "the sentence the sidebar's small card copies for it (discoverWorkspaceSentence)" : "the sentence of a folder's old documents"}`, JSON.stringify({ sentence, expected }));
        t.check(await waitFor(t, () => t.page.evaluate((said) => [...document.querySelectorAll(".toast.show")].some((node) => node.textContent.includes(said)), words.skillToast), 3000), `${language}, the old ${kind}: the one toast ${words.skillToast}`, JSON.stringify(await toastsSeen(t)));
        await keep(`folder-${kind}-${language}`, sentence);
      }
      await t.page.keyboard.press("Escape");
      await waitFor(t, () => t.page.evaluate(() => !document.querySelector(".folder-form-one")), 3000);
    }
    // A second tab, open while 设置 › 界面语言 goes back to 简体中文 in the first: it loads again in Chinese by itself (commands.ts followLanguage),
    // and copies in it.
    other = await t.page.browserContext().newPage();
    await other.setViewport({ width: 1440, height: 900 });
    await other.goto(t.home().split("#")[0], { waitUntil: "load" });
    await other.waitForSelector(rowOf("竞品分析"), { timeout: 20000 });
    t.check((await other.evaluate(() => document.querySelector(".ws-name")?.textContent)) === WORDS.en.settings, "a second tab, in English as the first");
    await other.evaluate(() => { window.__before = true; });
    await t.page.bringToFront();
    const reloaded = t.page.waitForNavigation({ timeout: 20000 }).catch(() => null);
    t.check(await pickLanguage(t, "简体中文"), "设置 › 界面语言 › 简体中文 in the first tab");
    await reloaded;
    await t.page.waitForFunction((name) => document.querySelector(".ws-name")?.textContent === name, { timeout: 20000 }, WORDS.zh.settings);
    t.check(await waitFor(t, () => other.evaluate((name) => !window.__before && document.querySelector(".ws-name")?.textContent === name, WORDS.zh.settings).catch(() => false), 20000), "the second tab loaded again by itself, in Chinese");
    await other.bringToFront();
    await other.waitForSelector(rowOf("竞品分析"), { timeout: 20000 });
    await catchCopies(other);
    const otherAt = await other.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, rowOf("竞品分析"));
    await other.mouse.click(otherAt.x, otherAt.y, { button: "right" });
    await other.waitForSelector(".menu-item", { timeout: 5000 });
    await other.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "复制给 Agent 的话")?.click());
    t.check(await waitFor(t, async () => Boolean(await copiedIn(other)), 4000), "the second tab: its row's 复制给 Agent 的话 wrote the clipboard");
    const otherAsk = (await copiedIn(other)) ?? "";
    t.check(otherAsk === WORDS.zh.ask(legacyFolder), "the second tab copies in Chinese, the language chosen in the first", JSON.stringify({ otherAsk, expected: WORDS.zh.ask(legacyFolder) }));
    await keep("second-tab-zh", otherAsk);
    await t.page.bringToFront();
    // The two languages said each thing apart.
    for (const key of ["skill", "reference", "legacyLine", "legacyRow", "folder-workspace", "folder-documents"]) t.check(said.zh?.[key] && said.en?.[key] && said.zh[key] !== said.en[key], `${key}: Chinese and English apart`, JSON.stringify({ zh: said.zh?.[key], en: said.en?.[key] }));
  } finally {
    await other?.close().catch(() => {});
    await t.page.evaluate(() => localStorage.removeItem("gallery:language")).catch(() => {});
  }
}
