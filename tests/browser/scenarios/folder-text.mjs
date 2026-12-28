import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { jsonView, jsonViews } from "./source-view.mjs";

// A local folder's plain text files (MF-1 and MF-3 of the multi-format work; docs/folders.md "Plain text",
// "Which formats show"): folderTextFormats: a .txt, a .json and a .yaml listed in the sidebar with their icons, a lockfile not;
// the .txt opened on the text surface (CodeMirror: its text as it is, nothing of it markup, editable; no 只读 in the top bar, its
// folder and name; 更多 with 历史版本, 复制路径 and 在外部编辑器中打开 (MF-2) and its facts at the foot), the .json in its tree (MF-7:
// 树 and 文本 in the top bar, no 只读; its text read as JSON, editable), the .yaml read only (只读, its tip), nothing of any
// written; 文件夹设置…'s 显示的格式: JSON turned off, its row gone and settings.json saying
// so, turned on, back with the same id. GALLERY_MF1_SHOTS=<folder> takes the pictures of the change.
// MF-3's (docs/folders.md "Plain text"): folderTextEdit (a .txt with a byte-order mark, CRLF and a character beyond the BMP typed in,
// a new line and a replacement across lines, each saved keeping every other byte; another program's write taken in; 历史版本's
// 恢复 putting the first version's bytes back and the editor showing it), folderTextIme (an input method composing while another
// program writes the file: the editor not reset under it, the composed words kept; the conflict card then, 保留我的、再存一次 and
// 载入磁盘上的版本 with the kept card's 找回), folderTextStartup (a Markdown page, a CSV's and a Gallery page load nothing of
// /kit/surface/; a .txt's loads its entry and none of the language chunks, a .json's its chunk), folderTextSwitches (two text files
// switched between thirty times: the documents, event listeners and editors of the frames left behind let go); and, for the review
// of the page saver, folderTextKept, folderTextQuota and folderTextUndo; folderTextAppended, after the two reviews' fixes were merged
// (a log appended to every 100 ms, the reader's character in the middle: no card, the top bar's words while held, every line kept);
// folderTextKeptOver, for the recheck before MF-3 was merged (kept words over a file appended to since, the kept card's notes,
// what the browser took away to make room said, a log's append cut inside a character).
// Their other program's writes that should meet the reader's unsent words as a conflict are no appends: an append alone is merged.
// GALLERY_MF3_SHOTS=<folder> takes the pictures of edit mode and the cards.

const SHOTS = process.env.GALLERY_MF1_SHOTS ?? "";
const shot = async (t, name, folder = SHOTS) => {
  if (!folder) return;
  await fs.mkdir(folder, { recursive: true });
  await t.page.screenshot({ path: path.join(folder, `${name}.png`) });
};
const MF3_SHOTS = process.env.GALLERY_MF3_SHOTS ?? "";
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const hashOf = async (file) => {
  const stat = await fs.stat(file);
  return `${createHash("sha256").update(await fs.readFile(file)).digest("hex")} ${stat.mtimeMs}`;
};
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;
// The frame of folder `folder`'s text page of `name` (its title), its editor drawn; null when none comes in 15 s.
async function textFrame(t, waitFor, folder, name, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      if (await each.evaluate((name) => document.title === name && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector("[data-tv-editor] .cm-content")), name).catch(() => false)) found = each;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const framesSaid = async (t) => JSON.stringify(await Promise.all(t.page.frames().map(async (each) => ({ url: each.url(), state: await each.evaluate(() => ({ title: document.title, ready: document.documentElement.hasAttribute("data-doc-ready"), editor: Boolean(document.querySelector("[data-tv-editor]")), body: document.body?.innerHTML.slice(0, 300) ?? "" })).catch((error) => String(error)) }))));
// The page of `name` shown read only with a line over its text (MF-9's view pages): { note, text, readOnly }, or null when none comes.
async function partialShown(t, waitFor, folder, name, timeout = 10000) {
  let shown = null;
  await waitFor(t, async () => {
    shown = null;
    for (const each of t.page.frames()) {
      if (each.isDetached() || !each.url().includes(`/~${folder.id}/generated/`)) continue;
      const page = await each.evaluate((name) => (document.title === name && document.querySelector("[data-tv-note]") && document.querySelector(".cm-content") ? {
        note: document.querySelector("[data-tv-note] .tv-note-words")?.textContent ?? "",
        text: [...document.querySelectorAll(".cm-content .cm-line")].map((line) => line.textContent).join("\n"),
        readOnly: document.querySelector(".cm-content").getAttribute("aria-readonly"),
      } : null), name).catch(() => null);
      if (page) shown = page;
    }
    return Boolean(shown);
  }, timeout);
  return shown;
}
// The editor's text (its lines; the files here are a screen or two: every line drawn).
const editorText = (frame) => frame.evaluate(() => [...document.querySelectorAll(".cm-content .cm-line")].map((line) => line.textContent).join("\n"));
// The caret put at `at` (a UTF-16 offset of the editor's text), by the keys: Ctrl+Home, then the arrows of the lines and characters.
async function caretAt(t, frame, line, column) {
  await frame.focus(".cm-content");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("Home");
  await t.page.keyboard.up("Control");
  for (let at = 0; at < line; at++) await t.page.keyboard.press("ArrowDown");
  await t.page.keyboard.press("Home");
  for (let at = 0; at < column; at++) await t.page.keyboard.press("ArrowRight");
  await t.sleep(60);
}
const TEXT = "第一行：部署记录\n<b>不是标签</b> & 'x'\n\tTab 开头的一行\n";

export async function folderTextFormats(t, { openHome, waitFor, workbenchPost, sideColumnMenu }) {
  // Preserve the breadcrumb "plain" without picking up galleryWikilink's files in the shard's plain/.
  const root = path.join(await fs.mkdtemp(path.join(t.root, "text-formats-")), "plain");
  await write(path.join(root, "部署.txt"), TEXT);
  await write(path.join(root, "config.json"), '{\n  "name": "gallery",\n  "port": 8080\n}\n');
  await write(path.join(root, "ci.yaml"), "name: build\non: [push]\n");
  await write(path.join(root, "notes.md"), "# 笔记\n");
  await write(path.join(root, "package-lock.json"), "{}\n");
  const folder = { root, id: null, state: null };
  if (SHOTS) await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "部署.txt"), { timeout: 10000 });

  // The sidebar: the three of them, a format's icon each (FORMAT_ICONS); no lockfile.
  const rows = () => t.page.evaluate((id) => [...document.querySelectorAll(`.section[data-folder="${id}"] .row.folder-doc`)].map((row) => [row.dataset.path, row.dataset.format]), folder.id);
  const listed = await rows();
  t.check(JSON.stringify([...listed].sort()) === JSON.stringify([["ci.yaml", "yaml"], ["config.json", "json"], ["notes.md", "markdown"], ["部署.txt", "text"]]), "a .txt, a .json and a .yaml listed by their formats, no lockfile", JSON.stringify(listed));
  const icons = await t.page.evaluate((id) => Object.fromEntries([...document.querySelectorAll(`.section[data-folder="${id}"] .row.folder-doc`)].map((row) => [row.dataset.path, row.querySelector(".row-icon svg")?.outerHTML ?? ""])), folder.id);
  t.check(icons["部署.txt"]?.includes('d="M9 13v-1h6v1"') && icons["config.json"]?.includes('d="M5 14a1 1 0 0 0-1 1v2') && icons["ci.yaml"]?.includes('d="M14 16v2"'), "each its own icon", JSON.stringify(icons));
  const shapes = [...new Set(Object.values(icons))];
  t.check(Object.keys(icons).length === 4 && shapes.length === 4 && !shapes.includes(""), "four icons apart", JSON.stringify(Object.entries(icons).map(([name, svg]) => [name, svg ? shapes.indexOf(svg) : "missing"])));

  // The .txt opened on the text surface: its text as it is, editable.
  const file = path.join(root, "部署.txt");
  const before = await hashOf(file);
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "部署.txt"));
  const frame = await textFrame(t, waitFor, folder, "部署.txt");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const page = await frame.evaluate(() => {
    const content = document.querySelector(".cm-content");
    return { lines: [...content.querySelectorAll(".cm-line")].map((line) => line.textContent), bold: content.querySelectorAll("b").length, editable: content.getAttribute("contenteditable"), font: getComputedStyle(content).fontFamily, size: getComputedStyle(content).fontSize, line: getComputedStyle(document.querySelector(".cm-line")).lineHeight, title: document.querySelectorAll(".doc-title, h1").length };
  });
  t.check(JSON.stringify(page.lines) === JSON.stringify(TEXT.split("\n")), "its text as it is, a line each", JSON.stringify(page));
  t.check(page.bold === 0 && page.editable === "true" && page.title === 0, "nothing of it markup, editable, no big title", JSON.stringify(page));
  // MF-9: a .txt reads in the text font by default now (comfortable reading), not the code block's; ./folder-text-reading.mjs folderTextReading covers the font and its switch in full.
  t.check(!/SFMono-Regular|Consolas|Menlo/i.test(page.font) && page.size === "15.5px" && page.line === "27px", "the text font by default (MF-9), not the code block's", JSON.stringify(page));
  const bar = async () => t.page.evaluate(() => ({
    readonly: document.querySelector(".topbar .tb-readonly")?.textContent ?? "", tip: document.querySelector(".topbar .tb-readonly")?.dataset.tip ?? "",
    crumbs: [...document.querySelectorAll(".topbar .crumb .t")].map((node) => node.textContent),
    tools: [...document.querySelectorAll(".topbar .tb-data-tool")].map((node) => node.dataset.tool),
  }));
  const textBar = await bar();
  t.check(!textBar.readonly, "no 只读 for a .txt", JSON.stringify(textBar));
  t.check(JSON.stringify(textBar.crumbs) === JSON.stringify(["部署.txt"]) && JSON.stringify(textBar.tools) === JSON.stringify(["search", "view"]), "its name, 查找 and 显示 (MF-9) its tools", JSON.stringify(textBar));
  await t.page.evaluate(() => document.querySelector('.topbar .icon-btn[aria-label="操作"]').click());
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const more = await t.page.evaluate(() => ({ items: [...document.querySelectorAll(".menu .mi-label")].map((node) => node.textContent), facts: [...document.querySelectorAll(".menu .tb-data-facts > div")].map((node) => node.textContent) }));
  t.check(JSON.stringify(more.items) === JSON.stringify(["复制内容", "复制路径", "复制引用给 Agent", "历史版本", "在文件夹中显示", "在外部编辑器中打开", "转换为"]), "text file actions with reference, history and conversion", JSON.stringify(more.items));
  t.check(more.facts.length === 2 && /^TXT · 4 行 · \d+ B$/.test(more.facts[0]) && more.facts[1] === "LF · UTF-8", "its facts at the foot: lines, size, line endings, encoding", JSON.stringify(more));
  await t.press("Escape");
  await t.sleep(250);
  await shot(t, "1-text-page");
  t.check((await hashOf(file)) === before, "the file untouched (opened, not edited)");

  // The .json (MF-7: ./folder-json.mjs): its tree first, its text by 更多 › 切换为源码视图, no 只读; its text read as JSON (its
  // language's chunk), editable.
  const jsonFile = path.join(root, "config.json");
  const jsonBefore = await hashOf(jsonFile);
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "config.json"));
  const jsonFrame = await textFrame(t, waitFor, folder, "config.json");
  t.check(Boolean(jsonFrame), "the .json's page shows", jsonFrame ? "" : await framesSaid(t));
  if (jsonFrame) {
    t.check(await waitFor(t, () => jsonFrame.evaluate(() => document.querySelectorAll("[data-jv-tree] .jv-node").length === 2).catch(() => false), 8000), "its tree: a row a key");
    // 树 and 文本: no buttons since 2026-12-16 (the text is its source view: 更多 › 切换为源码视图, 源码 × back; ./source-view.mjs)
    const views = () => jsonViews(t);
    t.check(JSON.stringify(await views()) === JSON.stringify([["tree", "true"], ["text", "false"]]), "树 shown, no 树 or 文本 button", JSON.stringify(await views()));
    t.check(!(await bar()).readonly, "no 只读 for a .json", JSON.stringify(await bar()));
    await jsonView(t, "text");
    t.check(await waitFor(t, async () => JSON.stringify(await views()) === JSON.stringify([["tree", "false"], ["text", "true"]]), 5000), "文本 on", JSON.stringify(await views()));
    t.check(await waitFor(t, () => jsonFrame.evaluate(() => document.querySelectorAll(".cm-content .cm-line span[class]").length > 0).catch(() => false), 8000), "its keys and values marked (lang-json)");
    t.check((await jsonFrame.evaluate(() => document.querySelector(".cm-content").getAttribute("contenteditable"))) === "true", "its text editable");
  }
  t.check((await hashOf(jsonFile)) === jsonBefore, "the .json untouched");
  // The .yaml: edited (MF-8), no 只读.
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "ci.yaml"));
  const yamlFrame = await textFrame(t, waitFor, folder, "ci.yaml");
  t.check(Boolean(yamlFrame), "the .yaml's page shows", yamlFrame ? "" : await framesSaid(t));
  if (yamlFrame) {
    t.check((await yamlFrame.evaluate(() => document.querySelector(".cm-content").getAttribute("contenteditable"))) === "true", "its text editable (MF-8)");
    t.check(!(await bar()).readonly, "no 只读 for a .yaml", JSON.stringify(await bar()));
  }

  // 显示的格式: JSON off, its row gone; on, back with its id.
  const jsonId = await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id, docRow(folder, "config.json"));
  await sideColumnMenu(t, folder.id, "文件夹设置…");
  await t.page.waitForSelector(".folder-settings-formats .folder-format[data-format]", { timeout: 8000 });
  const formats = () => t.page.evaluate(() => [...document.querySelectorAll(".folder-settings-formats .folder-format[data-format]")].map((node) => [node.dataset.format, node.getAttribute("aria-checked"), node.dataset.tip]));
  const shown = await formats();
  t.check(JSON.stringify(shown.map(([format, on]) => [format, on])) === JSON.stringify([["markdown", "true"], ["web-html", "true"], ["xlsx", "true"], ["csv", "true"], ["json", "true"], ["jsonl", "true"], ["yaml", "true"], ["text", "true"], ["latex", "true"], ["pdf", "true"], ["image", "true"], ["audio", "true"]]), "a block a format, all ticked (音视频 the last: no example VSIX, 0.5.2)", JSON.stringify(shown));
  t.check(shown.every(([, , tip]) => tip && tip.startsWith(".")), "each its extensions in its tip", JSON.stringify(shown));
  await t.page.evaluate(() => document.querySelector('.folder-settings-formats .folder-format[data-format="json"]').click());
  const stored = async () => JSON.parse(await fs.readFile(path.join(folder.state, "settings.json"), "utf8").catch(() => "{}"));
  t.check(await waitFor(t, async () => JSON.stringify((await stored()).hidden) === JSON.stringify(["json"]), 6000), "JSON unticked: hidden [\"json\"] in settings.json at once", JSON.stringify(await stored()));
  t.check(await waitFor(t, async () => !(await rows()).some(([name]) => name === "config.json"), 8000), "its row leaves the column", JSON.stringify(await rows()));
  t.check((await rows()).some(([name]) => name === "ci.yaml"), "the others stay");
  t.check(await t.page.evaluate(() => document.querySelector('.folder-settings-formats .folder-format[data-format="json"]').getAttribute("aria-checked") === "false"), "its box unticked, the card open");
  await t.page.mouse.move(2, 2);
  await shot(t, "2-formats-card");
  if (SHOTS) {
    // The same, dark (the unticked box among the ticked).
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await t.sleep(400);
    await shot(t, "2-formats-card-dark");
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await t.sleep(300);
  }
  await t.page.evaluate(() => document.querySelector('.folder-settings-formats .folder-format[data-format="json"]').click());
  t.check(await waitFor(t, async () => JSON.stringify((await stored()).hidden) === "[]", 6000), "ticked again: nothing hidden", JSON.stringify(await stored()));
  t.check(await waitFor(t, async () => (await rows()).some(([name]) => name === "config.json"), 8000), "its row back");
  t.check((await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id, docRow(folder, "config.json"))) === jsonId, "with the same id");
  await t.press("Escape");
  t.check(t.takeErrors().length === 0, "no page error");
}

// ---------- MF-3: the text surface ----------
// Folder `name` of these files registered and the workbench opened on it: { folder, root, open(name) (its row clicked, its text
// page's frame once its editor is drawn, or null) }.
async function textFolder(t, { openHome, waitFor, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  for (const [relative, text] of Object.entries(files)) await write(path.join(root, relative), text);
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, Object.keys(files)[0]), { timeout: 10000 });
  const open = async (relative) => {
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, relative));
    return textFrame(t, waitFor, folder, path.posix.basename(relative));
  };
  return { folder, root, open };
}
const conflictKind = (frame) => frame.evaluate(() => [...document.querySelectorAll(".tv-conflicts .ge-conflict")].map((node) => node.dataset.tvCard).join(",")).catch(() => "");
const pressCard = (frame, words) => frame.evaluate((words) => [...document.querySelectorAll(".tv-conflicts .ge-btn")].find((node) => node.textContent === words)?.click() ?? false, words);

const BOM = String.fromCharCode(0xfeff);
const ORIGINAL = `${BOM}第一行\r\n第二行\r\n表情 😀 在这\r\n`;

export async function folderTextEdit(t, { openHome, waitFor, workbenchPost, dialogTitle }) {
  const { root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "notes", { "日志.txt": ORIGINAL, "mixed.txt": "a\r\nb\nc" });
  const file = path.join(root, "日志.txt");
  const bytes = () => fs.readFile(file, "utf8"); // Node keeps a byte-order mark as U+FEFF, a bad sequence as U+FFFD
  const frame = await open("日志.txt");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  t.check((await editorText(frame)) === "第一行\n第二行\n表情 😀 在这\n", "its text shown without the mark, a line each", await editorText(frame));
  const saved = (expected, what, ms = 8000) => waitFor(t, async () => (await bytes()) === expected, ms).then(async (ok) => t.check(ok, what, JSON.stringify(await bytes())));

  // Typed at a line's end: in, the mark and every CRLF kept.
  await caretAt(t, frame, 1, 3);
  await t.page.keyboard.type("加的字");
  await saved(`${BOM}第一行\r\n第二行加的字\r\n表情 😀 在这\r\n`, "typed: saved, the byte-order mark and CRLF kept");
  // A new line: its ending the file's (CRLF).
  await t.page.keyboard.press("Enter");
  await t.page.keyboard.type("新的一行");
  await saved(`${BOM}第一行\r\n第二行加的字\r\n新的一行\r\n表情 😀 在这\r\n`, "Enter: a line ending in CRLF as the file's");
  // Beside a character beyond the BMP: typed after it, then it and the typed one taken away (a whole pair each).
  await caretAt(t, frame, 3, 4);
  await t.page.keyboard.type("★");
  await saved(`${BOM}第一行\r\n第二行加的字\r\n新的一行\r\n表情 😀★ 在这\r\n`, "typed after 😀: the pair whole");
  await shot(t, "1-text-edit", MF3_SHOTS);
  await t.page.keyboard.press("Backspace");
  await t.page.keyboard.press("Backspace");
  await saved(`${BOM}第一行\r\n第二行加的字\r\n新的一行\r\n表情  在这\r\n`, "two Backspaces: ★ and 😀 gone, no half of a pair left");
  // Across lines: from the first line's second character to the third's, one character typed over them.
  await caretAt(t, frame, 0, 1);
  await t.page.keyboard.down("Shift");
  await t.page.keyboard.press("ArrowDown");
  await t.page.keyboard.press("ArrowDown");
  await t.page.keyboard.up("Shift");
  await t.page.keyboard.type("Z");
  await saved(`${BOM}第Z的一行\r\n表情  在这\r\n`, "a selection across lines replaced: the lines between gone, CRLF kept");
  // Ctrl+S: at once.
  await t.page.keyboard.type("!");
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("s");
  await t.page.keyboard.up("Control");
  await saved(`${BOM}第Z!的一行\r\n表情  在这\r\n`, "Ctrl+S saves", 3000);

  // Another program's write, nothing unsent: taken in where it is, no card.
  await t.sleep(600);
  await fs.writeFile(file, `${BOM}第Z!的一行\r\n表情  在这\r\n外部加的一行\r\n`);
  t.check(await waitFor(t, async () => (await editorText(frame)).includes("外部加的一行"), 10000), "another program's write shown", await editorText(frame));
  t.check(!(await conflictKind(frame)), "no card");

  // 历史版本's 恢复: the first version's bytes back (its mark, its CRLF, its 😀), the editor showing it.
  await t.sleep(400);
  await t.page.mouse.move(5, 600);
  await t.page.click('.tb-right [aria-label="操作"]');
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "历史版本").click());
  await t.page.waitForSelector(".hist-dialog .hist-item", { timeout: 10000 });
  await t.sleep(300);
  const listed = await t.page.evaluate(() => [...document.querySelectorAll(".hist-item")].map((node) => ({ id: node.dataset.id, text: node.textContent })));
  t.check(listed.length >= 3, "its versions listed", JSON.stringify(listed.map(({ text }) => text)));
  await t.page.click(`.hist-item[data-id="${listed.at(-1).id}"]`);
  await t.page.click(".hist-restore");
  t.check((await dialogTitle(t)) === "恢复到这一版？", "it asks first", await dialogTitle(t));
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].find((node) => node.textContent === "恢复").click());
  await saved(ORIGINAL, "恢复: the first version's bytes, byte for byte");
  t.check(await waitFor(t, async () => (await editorText(frame)) === "第一行\n第二行\n表情 😀 在这\n", 10000), "the editor shows it", await editorText(frame));
  await t.press("Escape");

  // Mixed line endings: a new line ends as the line it is made from; no final line ending stays none.
  const mixed = await open("mixed.txt");
  t.check(Boolean(mixed), "mixed.txt's page shows");
  if (mixed) {
    const mixedFile = path.join(root, "mixed.txt");
    await caretAt(t, mixed, 0, 1);
    await t.page.keyboard.press("Enter");
    await t.page.keyboard.type("x");
    t.check(await waitFor(t, async () => (await fs.readFile(mixedFile, "utf8")) === "a\r\nx\r\nb\nc", 8000), "after a CRLF line: CRLF", JSON.stringify(await fs.readFile(mixedFile, "utf8")));
    await caretAt(t, mixed, 2, 1);
    await t.page.keyboard.press("Enter");
    await t.page.keyboard.type("y");
    t.check(await waitFor(t, async () => (await fs.readFile(mixedFile, "utf8")) === "a\r\nx\r\nb\ny\nc", 8000), "after an LF line: LF; the last line still without one", JSON.stringify(await fs.readFile(mixedFile, "utf8")));
  }
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderTextIme(t, { openHome, waitFor, workbenchPost }) {
  const { root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "drafts", { "草稿.txt": "第一段\n第二段\n" });
  const file = path.join(root, "草稿.txt");
  const bytes = () => fs.readFile(file, "utf8");
  const frame = await open("草稿.txt");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const client = await t.page.createCDPSession();
  // An input method composing at the second paragraph's end while another program writes that paragraph: never reset under it
  // (D11); a conflict, both having changed the line (a write of other lines merges under the reader's, no card: folderTextMerged).
  const composeWhileWritten = async (written, typed) => {
    await caretAt(t, frame, 1, 0);
    await t.page.keyboard.press("End");
    await client.send("Input.imeSetComposition", { text: "z", selectionStart: 1, selectionEnd: 1 });
    await client.send("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
    const before = await editorText(frame);
    await fs.writeFile(file, written);
    await t.sleep(2500); // the watcher's news, the page's stream
    const during = await editorText(frame);
    await client.send("Input.insertText", { text: typed });
    return { before, during };
  };
  const first = await composeWhileWritten("第一段\n第二段（外部改过）\n", "中");
  t.check(first.during === first.before && first.during.includes("第二段zhong") && !first.during.includes("外部改过"), "composing: the editor not reset, the composition where it was", JSON.stringify(first));
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "changed", 8000), "the composition ended: its batch meets the other write, a conflict card", await conflictKind(frame));
  t.check((await editorText(frame)) === "第一段\n第二段中\n", "the composed words kept", await editorText(frame));
  t.check((await bytes()) === "第一段\n第二段（外部改过）\n", "the file the other program's, not written over");
  const flags = await t.page.evaluate(() => document.querySelector(".session-badge")?.textContent ?? "");
  t.check(/冲突/.test(flags), "the workbench says a conflict waits", flags);
  await t.page.mouse.move(5, 5);
  await shot(t, "2-conflict-card", MF3_SHOTS);
  // 保留我的、再存一次: the reader's text over the file's as it is now.
  await pressCard(frame, "保留我的、再存一次");
  t.check(await waitFor(t, async () => (await bytes()) === "第一段\n第二段中\n", 8000), "保留我的: the reader's text written", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => !(await conflictKind(frame)), 4000), "the card gone");

  // Again, then 载入磁盘上的版本: the file's text shown, the reader's kept in the browser; 找回 puts it back and saves it.
  // A write of the reader's line again (an append alone is merged, no card: folderTextAppended; a line elsewhere too: folderTextMerged).
  const second = await composeWhileWritten("第一段\n第二段中（又改）\n外部第三段\n", "文");
  t.check(second.during === second.before && !second.during.includes("外部第三段"), "composing again: not reset", JSON.stringify(second));
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "changed", 8000), "the conflict card again", await conflictKind(frame));
  await pressCard(frame, "载入磁盘上的版本");
  t.check(await waitFor(t, async () => (await editorText(frame)) === "第一段\n第二段中（又改）\n外部第三段\n", 8000), "载入磁盘上的版本: the file's text shown", await editorText(frame));
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "kept", 4000), "the kept card offers the reader's", await conflictKind(frame));
  t.check((await bytes()) === "第一段\n第二段中（又改）\n外部第三段\n", "nothing written by taking the file's");
  await shot(t, "3-kept-card", MF3_SHOTS);
  await pressCard(frame, "找回");
  t.check(await waitFor(t, async () => (await bytes()) === "第一段\n第二段中文\n", 8000), "找回: the reader's text back, saved", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => !(await conflictKind(frame)), 4000), "no card left");
  await client.detach();
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderTextStartup(t, { openHome, waitFor, workbenchPost }) {
  const page = `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="gallery:format" content="1">\n<title>页面</title>\n</head>\n<body>\n<main class="doc-page" data-doc-id="p">\n<header class="doc-header"><h1 class="doc-title">页面</h1></header>\n<p>一段。</p>\n</main>\n</body>\n</html>\n`;
  const { folder, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "mixed", { "a.md": "# 笔记\n\n正文\n", "t.csv": "a,b\n1,2\n", "页面.html": page, "n.txt": "一行\n", "c.json": "{\"a\": 1}\n" });
  const asked = [];
  const listen = (request) => asked.push(request.url());
  t.page.on("request", listen);
  const frameOf = async (relative, test) => {
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, relative));
    return waitFor(t, async () => {
      for (const each of t.page.frames()) if (!each.isDetached() && each.url().includes(`/~${folder.id}/generated/`) && (await each.evaluate(test).catch(() => false))) return true;
      return false;
    }, 15000);
  };
  t.check(await frameOf("a.md", () => document.documentElement.hasAttribute("data-doc-ready") && document.title.includes("笔记")), "the Markdown page");
  t.check(await frameOf("t.csv", () => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(".dv"))), "the CSV's");
  t.check(await frameOf("页面.html", () => document.documentElement.hasAttribute("data-doc-ready") && document.title === "页面"), "the Gallery page");
  await t.sleep(800);
  const surface = (list) => list.filter((url) => url.includes("/kit/surface/"));
  t.check(surface(asked).length === 0, "none of them asks for anything of /kit/surface/ (no startup tax)", JSON.stringify(surface(asked)));
  asked.length = 0;
  t.check(Boolean(await open("n.txt")), "the .txt's page");
  await t.sleep(500);
  const forText = surface(asked).map((url) => new URL(url).pathname);
  t.check(forText.includes("/kit/surface/surface.js") && !forText.some((pathname) => /\/lang-/.test(pathname)), "a .txt: the surface's entry, no language's chunk", JSON.stringify(forText));
  asked.length = 0;
  t.check(Boolean(await open("c.json")), "the .json's page");
  t.check(await waitFor(t, async () => surface(asked).some((url) => url.includes("/kit/surface/lang-json.js")), 8000), "a .json: its language's chunk", JSON.stringify(surface(asked)));
  await t.sleep(300);
  const forJson = surface(asked).map((url) => new URL(url).pathname);
  t.check(forJson.filter((pathname) => /\/lang-/.test(pathname)).every((pathname) => pathname === "/kit/surface/lang-json.js"), "no other language's chunk (YAML's, Markdown's, JavaScript's…)", JSON.stringify(forJson));
  t.page.off("request", listen);
  // Nor a shared chunk of another language's (JavaScript's parser, Markdown's, CSS's): those asked for are among what the entry and
  // JSON's chunk import, each followed (src/render/surface-build.mjs splits them by what the languages share).
  const needed = await t.page.evaluate(async () => {
    const seen = new Set();
    const walk = async (name) => {
      if (seen.has(name)) return;
      seen.add(name);
      const source = await (await fetch(`/kit/surface/${name}`)).text();
      for (const [, chunk] of source.matchAll(/["'][^"']*?(chunk-[A-Za-z0-9]+\.js)["']/g)) await walk(chunk);
    };
    await walk("surface.js");
    await walk("lang-json.js");
    return [...seen];
  });
  const chunks = [...forText, ...forJson].filter((pathname) => /\/chunk-/.test(pathname)).map((pathname) => pathname.split("/").pop());
  t.check(chunks.length > 0 && chunks.every((chunk) => needed.includes(chunk)), "a .txt and a .json: only the chunks the entry and JSON's import", JSON.stringify({ chunks, needed }));
  t.check(t.takeErrors().length === 0, "no page error");
}

export async function folderTextSwitches(t, { openHome, waitFor, workbenchPost }) {
  const { open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "pair", { "甲.txt": "甲的内容\n".repeat(200), "乙.txt": "乙的内容\n".repeat(200) });
  const client = await t.page.createCDPSession();
  await client.send("Performance.enable");
  const metrics = async () => {
    for (let at = 0; at < 3; at++) {
      await client.send("HeapProfiler.collectGarbage");
      await t.sleep(300);
    }
    const all = Object.fromEntries((await client.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]));
    const editors = (await Promise.all(t.page.frames().map((each) => each.evaluate(() => document.querySelectorAll(".cm-editor").length).catch(() => 0)))).reduce((sum, count) => sum + count, 0);
    return { documents: all.Documents, listeners: all.JSEventListeners, frames: t.page.frames().length, editors, heap: Math.round(all.JSHeapUsedSize / 1e6) };
  };
  let ok = true;
  for (let at = 0; at < 4 && ok; at++) ok = Boolean(await open(at % 2 ? "乙.txt" : "甲.txt"));
  await t.sleep(1000);
  const base = await metrics();
  for (let at = 0; at < 30 && ok; at++) ok = Boolean(await open(at % 2 ? "乙.txt" : "甲.txt"));
  t.check(ok, "thirty switches, each page drawn");
  await t.sleep(1500);
  const after = await metrics();
  console.log(`  folderTextSwitches: before ${JSON.stringify(base)}, after thirty switches ${JSON.stringify(after)}`);
  t.check(after.editors <= Math.max(base.editors, 2) && after.frames <= base.frames + 1, "the editors of the pages left behind gone", JSON.stringify({ base, after }));
  t.check(after.documents <= base.documents + 3, "their documents let go", JSON.stringify({ base, after }));
  t.check(after.listeners <= base.listeners * 1.25 + 40, "their event listeners let go", JSON.stringify({ base, after }));
  await client.detach();
  t.check(t.takeErrors().length === 0, "no page error");
}

// ---------- MF-3's review of the page saver ----------
// What the page keeps in this browser (src/editor/page/text-view/kept.mjs) and the reader's undo across the file's text taken in.

// The caret at the end of line `line` (counted from 0), by the keys, in `page`'s `frame`.
async function caretAtEnd(page, frame, line) {
  await frame.focus(".cm-content");
  await page.keyboard.down("Control");
  await page.keyboard.press("Home");
  await page.keyboard.up("Control");
  for (let at = 0; at < line; at++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await new Promise((resolve) => setTimeout(resolve, 60));
}
// An input method composing at the end of line `line` while another program writes `written` over the file, then `typed`
// committed: the page's batch meets the other write (the conflict card follows).
async function composeOver(t, { page = t.page, frame, client, file, line, written, typed }) {
  await caretAtEnd(page, frame, line);
  await client.send("Input.imeSetComposition", { text: "z", selectionStart: 1, selectionEnd: 1 });
  await client.send("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
  await fs.writeFile(file, written);
  await t.sleep(2500); // the watcher's news, the page's stream
  await client.send("Input.insertText", { text: typed });
}
const keptKeys = (frame) => frame.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("gallery-text-kept:"))).catch(() => []);
const keptText = (frame, key) => frame.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null")?.text ?? null, key);
const cardKey = (frame) => frame.evaluate(() => document.querySelector('.tv-conflicts [data-tv-card="kept"]')?.dataset.tvKey ?? null).catch(() => null);
const cardActs = (frame, card) => frame.evaluate((card) => [...document.querySelectorAll(`.tv-conflicts [data-tv-card="${card}"] [data-tv-act]`)].map((node) => node.dataset.tvAct).join(","), card).catch(() => "");
const pageReady = (frame) => frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector("[data-tv-editor] .cm-content"))).catch(() => false);
// The browser's downloads (the scenario's context saves them in <root>/downloads): the name and text of the first whose name has `part`.
async function downloaded(t, waitFor, part) {
  const folder = path.join(t.root, "downloads");
  let found = null;
  await waitFor(t, async () => {
    const names = await fs.readdir(folder).catch(() => []);
    found = names.find((name) => name.includes(part) && !name.endsWith(".crdownload")) ?? null;
    return Boolean(found);
  }, 8000);
  return found ? { name: found, text: await fs.readFile(path.join(folder, found), "utf8") } : null;
}

// #13, #14, #10: a page asked to go that stays (a click elsewhere and back at once) takes away what it kept once its words are in
// the file; two tabs of one file each keep their own (丢掉 in one never takes the other's); a kept card of a file read only now has
// no 找回, its words kept, 复制全文 and 下载成文件 offered.
export async function folderTextKept(t, { openHome, waitFor, workbenchPost }) {
  const { folder, root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "kept", { "留.txt": "上\n下\n", "共.txt": "甲\n乙\n", "只读.txt": "一\n二\n" });
  const client = await t.page.createCDPSession();

  // #13: composing as the reader clicks another file and this one again at once: the page asked to go (prepare-close) stays.
  const stayFile = path.join(root, "留.txt");
  let frame = await open("留.txt");
  t.check(Boolean(frame), "留.txt's page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  await caretAtEnd(t.page, frame, 0);
  await client.send("Input.imeSetComposition", { text: "z", selectionStart: 1, selectionEnd: 1 });
  await client.send("Input.imeSetComposition", { text: "zai", selectionStart: 3, selectionEnd: 3 });
  await t.page.evaluate((other, same) => {
    document.querySelector(other).click();
    document.querySelector(same).click();
  }, docRow(folder, "共.txt"), docRow(folder, "留.txt"));
  t.check(await waitFor(t, async () => (await keptKeys(frame)).some((key) => key.endsWith(":left")), 5000), "asked to go while composing: the words kept as the page's own", JSON.stringify(await keptKeys(frame)));
  await client.send("Input.insertText", { text: "在" });
  t.check(await waitFor(t, async () => (await fs.readFile(stayFile, "utf8")) === "上在\n下\n", 8000), "the composition ended: saved", JSON.stringify(await fs.readFile(stayFile, "utf8")));
  t.check(await waitFor(t, async () => (await keptKeys(frame)).length === 0, 4000), "its words in the file: what it kept taken away", JSON.stringify(await keptKeys(frame)));
  t.check(Boolean(await open("共.txt")), "another file opened");
  frame = await open("留.txt");
  t.check(Boolean(frame), "留.txt again");
  if (!frame) return;
  await t.sleep(800);
  t.check(!(await conflictKind(frame)) && (await editorText(frame)) === "上在\n下\n", "opened again: no kept card of the words saved since", `${await conflictKind(frame)} ${JSON.stringify(await editorText(frame))}`);

  // #14: two tabs of one file, each with its words set aside (载入磁盘上的版本): 丢掉 in the first takes its own alone.
  const sharedFile = path.join(root, "共.txt");
  frame = await open("共.txt");
  t.check(Boolean(frame), "共.txt's page shows");
  if (!frame) return;
  // The other program's writes here change the reader's line too (an append alone is merged, no card: folderTextAppended; lines
  // elsewhere too: folderTextMerged).
  await composeOver(t, { frame, client, file: sharedFile, line: 1, written: "外\n甲\n乙外\n外一\n", typed: "一" });
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "changed", 8000), "tab 1: the conflict card", await conflictKind(frame));
  await pressCard(frame, "载入磁盘上的版本");
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "kept", 6000), "tab 1: its text set aside, the kept card", await conflictKind(frame));
  const firstKey = await cardKey(frame);
  const second = await t.page.browserContext().newPage();
  await second.setViewport({ width: 1000, height: 700 });
  await second.goto(frame.url(), { waitUntil: "load" });
  const other = second.mainFrame();
  t.check(await waitFor(t, () => pageReady(other), 15000), "tab 2: the same file's page");
  await t.sleep(800);
  t.check(!(await conflictKind(other)), "tab 2: tab 1's words not offered there (tab 1 is open)", await conflictKind(other));
  await second.bringToFront();
  const client2 = await second.createCDPSession();
  await composeOver(t, { page: second, frame: other, client: client2, file: sharedFile, line: 3, written: "甲\n乙\n外一外\n外二\n", typed: "二" });
  t.check(await waitFor(t, async () => (await conflictKind(other)) === "changed", 8000), "tab 2: its conflict card", await conflictKind(other));
  await pressCard(other, "载入磁盘上的版本");
  t.check(await waitFor(t, async () => (await conflictKind(other)) === "kept", 6000), "tab 2: its kept card", await conflictKind(other));
  const secondKey = await cardKey(other);
  t.check(Boolean(firstKey) && Boolean(secondKey) && firstKey !== secondKey, "each tab's card its own entry", JSON.stringify([firstKey, secondKey]));
  await t.page.bringToFront();
  await t.sleep(400);
  t.check((await cardKey(frame)) === firstKey, "tab 1's card still its own (the newer entry is open tab 2's)", JSON.stringify([await cardKey(frame), firstKey, secondKey]));
  await pressCard(frame, "丢掉");
  t.check(await waitFor(t, async () => !(await conflictKind(frame)), 4000), "tab 1: dropped, no card");
  const keys = await keptKeys(frame);
  t.check(!keys.includes(firstKey) && keys.includes(secondKey), "丢掉 took tab 1's entry alone, tab 2's kept", JSON.stringify(keys));
  await second.bringToFront();
  t.check((await cardKey(other)) === secondKey, "tab 2's card unchanged");
  await pressCard(other, "找回");
  t.check(await waitFor(t, async () => (await fs.readFile(sharedFile, "utf8")) === "外\n甲\n乙外\n外一二\n", 8000), "tab 2: 找回 puts its words back and saves them", JSON.stringify(await fs.readFile(sharedFile, "utf8")));
  await client2.detach().catch(() => {});
  await second.close();
  await t.page.bringToFront();

  // #10: a kept card of a file that is read only now (a line past 1 MB: MF-9's limited tier, its page made again): no 找回, the
  // words kept; 下载成文件 and 复制全文.
  const lockedFile = path.join(root, "只读.txt");
  frame = await open("只读.txt");
  t.check(Boolean(frame), "只读.txt's page shows");
  if (!frame) return;
  await composeOver(t, { frame, client, file: lockedFile, line: 1, written: "外\n一\n二外\n", typed: "改" });
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "changed", 8000), "its conflict card", await conflictKind(frame));
  await pressCard(frame, "载入磁盘上的版本");
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "kept", 6000), "its kept card", await conflictKind(frame));
  t.check((await cardActs(frame, "kept")) === "restore,drop,copy,download", "editable: 找回, 丢掉, 复制全文, 下载成文件", await cardActs(frame, "kept"));
  const lockedKey = await cardKey(frame);
  await fs.writeFile(lockedFile, `${"长".repeat(350_000)}\n`);
  // A line past 1 MB is MF-9's limited tier, a page of its own: the page made again (its frame another), the kept card there.
  let lockedActs = "";
  t.check(await waitFor(t, async () => {
    try {
      if (frame.isDetached()) frame = (await textFrame(t, waitFor, folder, "只读.txt", 1500)) ?? frame;
      if (frame.isDetached()) return false;
      lockedActs = await cardActs(frame, "kept");
    } catch (error) {
      if (!/detached/i.test(error.message)) throw error;
      return false; // gone as it was asked: the page made again
    }
    return lockedActs === "drop,copy,download";
  }, 15000), "read only now (the limited tier, MF-9): no 找回", lockedActs);
  const lockedTier = await frame.evaluate(() => JSON.parse(document.getElementById("gallery-data")?.textContent ?? "{}")).then((config) => [config.tier, config.view, config.why]).catch(() => null);
  t.check(JSON.stringify(lockedTier) === JSON.stringify(["limited", true, "long-line"]), "its page the limited tier's, read only for its long line", JSON.stringify(lockedTier));
  t.check((await keptText(frame, lockedKey)) === "一\n二改\n", "the words still kept in the browser", JSON.stringify(await keptText(frame, lockedKey)));
  await t.page.mouse.move(5, 5);
  await shot(t, "6-kept-read-only", MF3_SHOTS);
  await frame.click('.tv-conflicts [data-tv-card="kept"] [data-tv-act="download"]');
  const file = await downloaded(t, waitFor, "只读");
  t.check(file?.text === "一\n二改\n" && /^只读（没写进文件的改动 \d{8}-\d{4}）\.txt$/.test(file.name), "下载成文件: the kept words in a file named after it", JSON.stringify(file));
  await frame.click('.tv-conflicts [data-tv-card="kept"] [data-tv-act="copy"]');
  t.check(await waitFor(t, async () => (await frame.evaluate(() => document.querySelector('.tv-conflicts [data-tv-act="copy"]')?.textContent ?? "")) === "已复制", 3000), "复制全文: copied");
  t.check((await keptKeys(frame)).includes(lockedKey), "neither takes the words away");
  await client.detach();
  t.check(t.takeErrors().length === 0, "no page error");
}

// #7, #11, #2: the browser's storage full. Of large entries other pages kept of another file: the oldest go for the reader's words
// (载入磁盘上的版本 sets them aside, the kept card offers them). Of what may not go (the editor's crash buffer): the words stuck,
// the page says they are only on it; 载入磁盘上的版本 does not show the file's (the card says why, 复制全文 and 下载成文件), until
// the reader has them as a file; asked to go (another file clicked) with words it cannot keep, the workbench says so and offers
// them as a download.
export async function folderTextQuota(t, { openHome, waitFor, workbenchPost }) {
  const { folder, root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "full", { "满.txt": "一\n二\n", "别.txt": "别的\n" });
  const file = path.join(root, "满.txt");
  const bytes = () => fs.readFile(file, "utf8");
  const frame = await open("满.txt");
  t.check(Boolean(frame), "满.txt's page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const client = await t.page.createCDPSession();
  // Filled: what may not go, in chunks halved down to one character (nothing more fits).
  const fill = (from) => frame.evaluate((from) => {
    let made = from;
    for (let chunk = 1_000_000; chunk >= 1; ) {
      try {
        localStorage.setItem(`gallery-edit:fill-${made}:pending:x`, "f".repeat(chunk));
        made++;
      } catch {
        chunk = Math.floor(chunk / 2);
      }
    }
    return made;
  }, from);
  await frame.evaluate(() => {
    const at = Date.now() - 3_600_000;
    for (let index = 0; index < 3; index++) localStorage.setItem(`gallery-text-kept:other-file:gone${index}:left`, JSON.stringify({ v: 1, slug: "other-file", page: `gone${index}`, kind: "left", at: at + index * 1000, base: null, after: null, text: "o".repeat(800_000) }));
  });
  const made = await fill(0);

  // A: room made by the other file's oldest entry: the reader's words set aside, offered, put back.
  // The reader's line changed too (an append alone is merged, no card: folderTextAppended; lines elsewhere too: folderTextMerged).
  await composeOver(t, { frame, client, file, line: 1, written: "外\n一\n二外\n", typed: "甲" });
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "changed", 8000), "full of other files' entries: the conflict card, no notice", await conflictKind(frame));
  await pressCard(frame, "载入磁盘上的版本");
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "kept", 6000), "the reader's text set aside, the kept card", await conflictKind(frame));
  t.check((await editorText(frame)) === "外\n一\n二外\n", "the file's text shown", await editorText(frame));
  const setAside = await cardKey(frame);
  const keys = await keptKeys(frame);
  t.check(Boolean(setAside) && (await keptText(frame, setAside)) === "一\n二甲\n" && !keys.includes("gallery-text-kept:other-file:gone0:left") && keys.includes("gallery-text-kept:other-file:gone2:left"), "the oldest went for the newest", JSON.stringify(keys));
  await pressCard(frame, "找回");
  t.check(await waitFor(t, async () => (await bytes()) === "一\n二甲\n", 8000), "找回: put back and saved", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => !(await conflictKind(frame)), 4000), "no card left");

  // B: full of what may not go.
  await frame.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith("gallery-text-kept:")) localStorage.removeItem(key);
  });
  await fill(made);
  await composeOver(t, { frame, client, file, line: 0, written: "一外\n二甲\n", typed: "乙" });
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "changed,unkept", 8000), "stuck and the browser full: the conflict card, and the notice that the words are only on this page", await conflictKind(frame));
  t.check((await cardActs(frame, "unkept")) === "copy,download", "the notice: 复制全文, 下载成文件", await cardActs(frame, "unkept"));
  await t.page.mouse.move(5, 5);
  await shot(t, "4-unkept-notice", MF3_SHOTS);
  await pressCard(frame, "载入磁盘上的版本");
  await t.sleep(1200);
  t.check((await editorText(frame)) === "一乙\n二甲\n", "载入磁盘上的版本 not done: the reader's words still in the editor", await editorText(frame));
  t.check((await bytes()) === "一外\n二甲\n", "the file the other program's");
  const unkept = await frame.evaluate(() => document.querySelector('.tv-conflicts [data-tv-card="changed"]')?.hasAttribute("data-tv-unkept") ?? false);
  t.check(unkept && (await cardActs(frame, "changed")) === "keep-mine,take-theirs,copy,download", "the card says why, 复制全文 and 下载成文件 offered", await cardActs(frame, "changed"));
  await shot(t, "5-unkept-conflict", MF3_SHOTS);
  await frame.click('.tv-conflicts [data-tv-card="changed"] [data-tv-act="download"]');
  const saved = await downloaded(t, waitFor, "满");
  t.check(saved?.text === "一乙\n二甲\n", "下载成文件: the reader's words in a file", JSON.stringify(saved));
  await pressCard(frame, "载入磁盘上的版本");
  t.check(await waitFor(t, async () => (await editorText(frame)) === "一外\n二甲\n", 6000), "the reader has them as a file: 载入磁盘上的版本 shows the file's", await editorText(frame));
  t.check(await waitFor(t, async () => !(await conflictKind(frame)), 4000), "no card left", await conflictKind(frame));

  // C: asked to go with words it cannot keep (composing): the workbench says so, 下载成文件 in its toast.
  await fs.rm(path.join(t.root, "downloads"), { recursive: true, force: true });
  await caretAtEnd(t.page, frame, 1);
  await client.send("Input.imeSetComposition", { text: "z", selectionStart: 1, selectionEnd: 1 });
  await client.send("Input.imeSetComposition", { text: "zou", selectionStart: 3, selectionEnd: 3 });
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "别.txt"));
  t.check(await waitFor(t, async () => (await t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "")).includes("这个浏览器存不下它们"), 6000), "the workbench says the words were not kept", await t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? ""));
  await t.page.mouse.move(5, 5);
  await shot(t, "7-unkept-toast", MF3_SHOTS);
  await t.page.evaluate(() => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === "下载成文件")?.click());
  const left = await downloaded(t, waitFor, "满");
  t.check(left?.text === "一外\n二甲zou\n", "its 下载成文件: the words the page had", JSON.stringify(left));
  // The storage the workbench's (one origin): emptied of the filling.
  await t.page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.startsWith("gallery-edit:fill-")) localStorage.removeItem(key);
  });
  await client.detach().catch(() => {});
  t.check(t.takeErrors().length === 0, "no page error");
}

// #12: the reader's undo across the file's text taken in. A line the reader took away (by an input method's words over it, or by
// Backspace) that the file has again: after 载入磁盘上的版本 and after 历史版本's 恢复, Ctrl+Z gives back neither text (no line
// twice) and writes nothing, their undo starting there; another program's line taken in away from the reader's word, Ctrl+Z still
// takes the word alone, Ctrl+Shift+Z puts it back.
export async function folderTextUndo(t, { openHome, waitFor, workbenchPost, dialogTitle }) {
  const { root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "undo", { "撤销.txt": "a\nL\nb\n" });
  const file = path.join(root, "撤销.txt");
  const bytes = () => fs.readFile(file, "utf8");
  const frame = await open("撤销.txt");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const client = await t.page.createCDPSession();
  const press = async (key, { shift = false } = {}) => {
    await frame.focus(".cm-content");
    await t.page.keyboard.down("Control");
    if (shift) await t.page.keyboard.down("Shift");
    await t.page.keyboard.press(key);
    if (shift) await t.page.keyboard.up("Shift");
    await t.page.keyboard.up("Control");
  };
  const unchanged = async (text, what) => {
    const before = await hashOf(file);
    await t.sleep(1500);
    const shown = await editorText(frame);
    t.check(shown === text && (await bytes()) === text && (await hashOf(file)) === before, what, JSON.stringify({ shown, file: await bytes() }));
  };
  // The line "L" (the second) selected: the caret at its start, Shift+ArrowDown.
  const selectSecondLine = async () => {
    await caretAtEnd(t.page, frame, 0);
    await t.page.keyboard.press("ArrowRight");
    await t.page.keyboard.down("Shift");
    await t.page.keyboard.press("ArrowDown");
    await t.page.keyboard.up("Shift");
    await t.sleep(60);
  };

  // An input method's words over the line L (joined to the line b after it) while another program changes b: a conflict, both
  // having changed b; 载入磁盘上的版本. (Its write is no append: an append alone is merged, no card, and holds the file's edits of
  // another length for 20 s: folderTextAppended; a write of a line the reader did not touch merges too: folderTextMerged.)
  await selectSecondLine();
  await client.send("Input.imeSetComposition", { text: "z", selectionStart: 1, selectionEnd: 1 });
  await client.send("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
  await fs.writeFile(file, "a\nL\nb2\n");
  await t.sleep(2500);
  await client.send("Input.insertText", { text: "中" });
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "changed", 8000), "the conflict card", await conflictKind(frame));
  t.check((await editorText(frame)) === "a\n中b\n", "the composed words over the line", await editorText(frame));
  await pressCard(frame, "载入磁盘上的版本");
  t.check(await waitFor(t, async () => (await editorText(frame)) === "a\nL\nb2\n", 6000), "the file's text shown", await editorText(frame));
  await pressCard(frame, "丢掉");
  await press("z");
  await press("z");
  await unchanged("a\nL\nb2\n", "Ctrl+Z after 载入磁盘上的版本: neither text (no line L twice), nothing written");
  await press("z", { shift: true });
  await unchanged("a\nL\nb2\n", "Ctrl+Shift+Z: nothing either");

  // The line L taken away by Backspace and saved, then 历史版本's 恢复 of the first version (L in it).
  await selectSecondLine();
  await t.page.keyboard.press("Backspace");
  t.check(await waitFor(t, async () => (await bytes()) === "a\nb2\n", 8000), "L taken away: saved", JSON.stringify(await bytes()));
  await t.sleep(400);
  await t.page.mouse.move(5, 600);
  await t.page.click('.tb-right [aria-label="操作"]');
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "历史版本").click());
  await t.page.waitForSelector(".hist-dialog .hist-item", { timeout: 10000 });
  await t.sleep(300);
  const listed = await t.page.evaluate(() => [...document.querySelectorAll(".hist-item")].map((node) => node.dataset.id));
  await t.page.click(`.hist-item[data-id="${listed.at(-1)}"]`);
  await t.page.click(".hist-restore");
  t.check((await dialogTitle(t)) === "恢复到这一版？", "it asks first", await dialogTitle(t));
  await t.page.evaluate(() => [...document.querySelectorAll(".dialog .dialog-btn")].find((node) => node.textContent === "恢复").click());
  t.check(await waitFor(t, async () => (await bytes()) === "a\nL\nb\n", 8000), "恢复: the first version", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => (await editorText(frame)) === "a\nL\nb\n", 8000), "the editor shows it", await editorText(frame));
  await t.press("Escape");
  await press("z");
  await unchanged("a\nL\nb\n", "Ctrl+Z after 恢复: nothing undone (no line L twice), nothing written");

  // Another program's line taken in away from the reader's word (put in below it: no append, see above): Ctrl+Z takes the word
  // alone, Ctrl+Shift+Z puts it back.
  await caretAtEnd(t.page, frame, 0);
  await t.page.keyboard.type("X");
  t.check(await waitFor(t, async () => (await bytes()) === "aX\nL\nb\n", 8000), "typed: saved", JSON.stringify(await bytes()));
  await t.sleep(600);
  await fs.writeFile(file, "aX\nL\n外加\nb\n");
  t.check(await waitFor(t, async () => (await editorText(frame)).includes("外加"), 8000), "the other program's line taken in", await editorText(frame));
  await press("z");
  t.check(await waitFor(t, async () => (await bytes()) === "a\nL\n外加\nb\n", 8000), "Ctrl+Z: the reader's word alone undone (the other line kept), saved", JSON.stringify(await bytes()));
  await press("z", { shift: true });
  t.check(await waitFor(t, async () => (await bytes()) === "aX\nL\n外加\nb\n", 8000), "Ctrl+Shift+Z: put back, saved", JSON.stringify(await bytes()));

  // The line taken away written back by another program next to a line just like it (the recheck's #9, A's two cases, as the
  // main session wrote them). The first of the twins taken away (taking the second away touched the reader's step before the fix
  // too: it would not test it): the least change of the write back puts the line in after the one left, past where the reader's
  // step stands. Neither Ctrl+Z nor Ctrl+Shift+Z puts it in a third time, and nothing is written.
  const cards = (page) => page.evaluate(() => document.querySelectorAll(".tv-conflicts [data-tv-card]").length).catch(() => -1);
  const pressIn = async (page, key, { shift = false } = {}) => {
    await page.focus(".cm-content");
    await t.page.keyboard.down("Control");
    if (shift) await t.page.keyboard.down("Shift");
    await t.page.keyboard.press(key);
    if (shift) await t.page.keyboard.up("Shift");
    await t.page.keyboard.up("Control");
  };
  const twinOf = async (name, original) => {
    const twinFile = path.join(root, name);
    await write(twinFile, original);
    await t.sleep(1200); // the watcher's news: its row
    const twin = await open(name);
    t.check(Boolean(twin), `${name}: its page shows`, twin ? "" : await framesSaid(t));
    return { twin, twinFile };
  };
  // Settled past the save's wait (SAVE_DELAY 400 ms, at most SAVE_LONGEST 2 s): the editor and the file `text`, the file's bytes
  // and time as they were before (no write), no card.
  const stays = async (twin, twinFile, text, before, what) => {
    await t.sleep(2500);
    const shown = await editorText(twin);
    const now = await fs.readFile(twinFile, "utf8");
    const after = await hashOf(twinFile);
    const carded = await cards(twin);
    t.check(shown === text && now === text && after === before && carded === 0, what, JSON.stringify({ shown, file: now, written: after !== before, cards: carded }));
  };
  {
    // (1) A line twice: the first L selected whole (the start of line 2 to the start of line 3) and Backspace.
    const original = "a\nL\nL\nb\n";
    const { twin, twinFile } = await twinOf("重复.txt", original);
    if (twin) {
      await caretAtEnd(t.page, twin, 0);
      await t.page.keyboard.press("ArrowRight");
      await t.page.keyboard.down("Shift");
      await t.page.keyboard.press("ArrowDown");
      await t.page.keyboard.up("Shift");
      await t.page.keyboard.press("Backspace");
      t.check(await waitFor(t, async () => (await fs.readFile(twinFile, "utf8")) === "a\nL\nb\n", 8000), "重复.txt: the first L taken away, saved", JSON.stringify(await fs.readFile(twinFile, "utf8")));
      await t.sleep(600);
      await fs.writeFile(twinFile, original);
      t.check(await waitFor(t, async () => (await editorText(twin)) === original, 8000), "重复.txt: written back, shown", JSON.stringify(await editorText(twin)));
      t.check((await cards(twin)) === 0, "重复.txt: no card", String(await cards(twin)));
      await t.sleep(600);
      const before = await hashOf(twinFile);
      await pressIn(twin, "z");
      await t.sleep(300);
      await pressIn(twin, "z", { shift: true });
      await stays(twin, twinFile, original, before, "重复.txt: Ctrl+Z, Ctrl+Shift+Z put the line in no third time, nothing written, no card");
    }
  }
  {
    // (2) An empty line among empty ones: the caret at the start of line 3 (the second empty line) and Backspace.
    const original = "head\n\n\ntail\n";
    const { twin, twinFile } = await twinOf("空行.txt", original);
    if (twin) {
      await caretAtEnd(t.page, twin, 2);
      await t.page.keyboard.press("Home");
      await t.page.keyboard.press("Backspace");
      t.check(await waitFor(t, async () => (await fs.readFile(twinFile, "utf8")) === "head\n\ntail\n", 8000), "空行.txt: the empty line taken away, saved", JSON.stringify(await fs.readFile(twinFile, "utf8")));
      await t.sleep(600);
      await fs.writeFile(twinFile, original);
      t.check(await waitFor(t, async () => (await editorText(twin)) === original, 8000), "空行.txt: written back, shown", JSON.stringify(await editorText(twin)));
      t.check((await cards(twin)) === 0, "空行.txt: no card", String(await cards(twin)));
      await t.sleep(600);
      const before = await hashOf(twinFile);
      await pressIn(twin, "z");
      await stays(twin, twinFile, original, before, "空行.txt: Ctrl+Z puts no empty line in, nothing written, no card");
    }
  }
  await client.detach();
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", errors.join(" | "));
}

// Merged MF-3 (the text page's saver waits a hold out, an append under unsent words merged): a .log another program appends a line
// to every 100 ms for 4 s (opening and closing it for each, as a logger that opens it per line); the reader types a character in
// the middle of the second line meanwhile. No card at any time; the top bar says why it waits while the server holds the edit (409
// held, 20 s after the last append seen); once the appends stop and that time passes, the character is in the file, every appended
// line in it once and in order, the editor the file, nothing left in the browser's storage.
export async function folderTextAppended(t, { openHome, waitFor, workbenchPost }) {
  const head = "启动 服务\n读取 配置\n";
  const { root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "logs", { "运行.log": head });
  const file = path.join(root, "运行.log");
  const frame = await open("运行.log");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  const badge = () => t.page.evaluate(() => document.querySelector(".session-badge")?.textContent ?? "");
  let lines = 0;
  let appending = true;
  const appender = (async () => {
    const until = Date.now() + 4000;
    while (Date.now() < until) {
      const handle = await fs.open(file, "a");
      await handle.write(`追加 ${++lines}\n`);
      await handle.close();
      await t.sleep(100);
    }
    appending = false;
  })();
  // Watched all along: any card, the top bar's words while it waits.
  let watching = true;
  const cards = new Set();
  let said = "";
  const watcher = (async () => {
    while (watching) {
      const kind = await conflictKind(frame);
      if (kind) cards.add(kind);
      const words = await badge().catch(() => "");
      if (!said && words.includes("等它停下再存")) {
        said = words;
        await t.page.mouse.move(5, 5);
        await shot(t, "8-held-waiting", MF3_SHOTS);
      }
      await t.sleep(150);
    }
  })();
  await t.sleep(1000);
  await caretAt(t, frame, 1, 2);
  await t.page.keyboard.type("改");
  await appender;
  const expected = `启动 服务\n读取改 配置\n${Array.from({ length: lines }, (_, at) => `追加 ${at + 1}\n`).join("")}`;
  // The appends stopped: 20 s more of the hold (the last one seen), then at most one wait of 5 s.
  const saved = await waitFor(t, async () => (await fs.readFile(file, "utf8")) === expected, 45000);
  watching = false;
  await watcher;
  t.check(saved, "the appends stopped and their time passed: the character in the file, every appended line once and in order", JSON.stringify({ lines, file: await fs.readFile(file, "utf8") }));
  t.check(lines >= 30, "the appends came every 100 ms", String(lines));
  t.check(cards.size === 0, "no card at any time", [...cards].join(","));
  t.check(said === "文件正被别的程序打开或写入，等它停下再存", "while held the top bar said why it waited", said);
  t.check(await waitFor(t, async () => (await editorText(frame)) === expected, 6000), "the editor shows the file", JSON.stringify(await editorText(frame)));
  t.check(await waitFor(t, async () => !(await badge()).includes("等它停下再存"), 6000), "the top bar's words gone once saved", await badge());
  t.check(await waitFor(t, async () => (await keptKeys(frame)).length === 0, 4000), "nothing left in the browser's storage once saved", JSON.stringify(await keptKeys(frame)));
  t.check(t.takeErrors().length === 0, "no page error");
}

// Another program's write of other lines than the reader's (the LaTeX acceptance's first and third findings, 2026-12-15). Followed
// with nothing unsent, two places changed, one above the caret and one below: each taken in where it is, the caret where it was, a
// key typed landing there (before, one change from the first place to the last: the caret at its start, the key in the other
// program's line). While the reader composes on a line, another program changes two others: merged once the composition ends (the
// three-way merge by lines, src/editor/page/text-view/saving.mjs), both in the file, no card at any time. Both changing one line: the
// card names it by the reader's numbering, and 保留我的 writes the reader's line there and keeps the other program's line elsewhere.
// The caret at a line's start, another program putting a line right before it: the caret stays on its own line, the key typed
// lands at that line's start (the review of the merge, 2026-12-15: it stood at the start of the line put in, the key went into it).
export async function folderTextMerged(t, { openHome, waitFor, workbenchPost }) {
  const lines = Array.from({ length: 12 }, (_, at) => `第${at + 1}行的字`);
  const original = `${lines.join("\n")}\n`;
  const { root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "merged", { "合并.txt": original });
  const file = path.join(root, "合并.txt");
  const bytes = () => fs.readFile(file, "utf8");
  const frame = await open("合并.txt");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  let watching = true;
  const cards = new Set();
  const watcher = (async () => {
    while (watching) {
      const kind = await conflictKind(frame);
      if (kind) cards.add(kind);
      await t.sleep(120);
    }
  })();

  // Followed: two places, the caret in the middle stays.
  await caretAt(t, frame, 5, 2);
  await t.sleep(600);
  const twice = original.replace("第2行的字", "第2行的字（改）").replace("第10行的字", "第10行的字（改）");
  await fs.writeFile(file, twice);
  t.check(await waitFor(t, async () => (await editorText(frame)) === twice, 8000), "both places taken in", JSON.stringify(await editorText(frame)));
  await t.page.keyboard.type("X");
  const landed = twice.replace("第6行的字", "第6X行的字");
  t.check(await waitFor(t, async () => (await bytes()) === landed, 8000), "the key typed where the caret was, not in the other program's line", JSON.stringify(await bytes()));

  // Merged: the reader composing on line 6, another program changing lines 2 and 11.
  const client = await t.page.createCDPSession();
  await composeOver(t, { frame, client, file, line: 5, written: landed.replace("第2行的字（改）", "第2行").replace("第11行的字", "第11行的字（外）"), typed: "中" });
  const merged = landed.replace("第2行的字（改）", "第2行").replace("第11行的字", "第11行的字（外）").replace("第6X行的字\n", "第6X行的字中\n");
  t.check(await waitFor(t, async () => (await bytes()) === merged, 10000), "merged once the composition ends: both in the file", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => (await editorText(frame)) === merged, 4000), "the editor the file", JSON.stringify(await editorText(frame)));
  watching = false;
  await watcher;
  t.check(cards.size === 0, "no card at any time", [...cards].join(","));

  // One line both changed: the card names it; 保留我的 writes the reader's line, the other program's line elsewhere kept.
  await composeOver(t, { frame, client, file, line: 7, written: merged.replace("第8行的字", "第8行的字（外）").replace("第12行的字", "第12行的字（外）"), typed: "文" });
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "changed", 8000), "both changed line 8: the card", await conflictKind(frame));
  const said = await frame.evaluate(() => document.querySelector('.tv-conflicts [data-tv-card="changed"] .tv-lines')?.textContent ?? "");
  t.check(said === "两边都改了这几行（按你这边的行号）：第 8 行。", "the card names the line", said);
  await t.page.mouse.move(5, 5);
  await shot(t, "14-conflict-lines", MF3_SHOTS);
  await pressCard(frame, "保留我的、再存一次");
  const kept = merged.replace("第8行的字", "第8行的字文").replace("第12行的字", "第12行的字（外）");
  t.check(await waitFor(t, async () => (await bytes()) === kept, 8000), "保留我的: the reader's line 8, the other program's line 12 kept", JSON.stringify(await bytes()));
  t.check(await waitFor(t, async () => !(await conflictKind(frame)) && (await editorText(frame)) === kept, 4000), "the card gone, the editor the file", JSON.stringify(await editorText(frame)));

  // The caret at line 4's start, a line put in right before it: the key typed at line 4's start, not in the line put in.
  await caretAt(t, frame, 3, 0);
  await t.sleep(600);
  const before = kept.replace("第4行的字\n", "外部插入的一行\n第4行的字\n");
  await fs.writeFile(file, before);
  t.check(await waitFor(t, async () => (await editorText(frame)) === before, 8000), "the line put in taken in", JSON.stringify(await editorText(frame)));
  await t.page.keyboard.type("Y");
  const started = before.replace("第4行的字", "Y第4行的字");
  t.check(await waitFor(t, async () => (await editorText(frame)) === started, 4000), "the key typed at the start of the caret's own line", JSON.stringify(await editorText(frame)));
  t.check(await waitFor(t, async () => (await bytes()) === started, 8000), "written so", JSON.stringify(await bytes()));
  await client.detach().catch(() => {});
  t.check(t.takeErrors().length === 0, "no page error");
}

// The recheck of MF-3 before it was merged (B: the saver, what it keeps, the server): words a
// closed page kept, found again over the file appended to since (#1: their changes put back over the lines appended, by themselves
// as the page opens, by 找回 on the card, whose note says what 找回 does; written otherwise since, the card says 找回 replaces the
// whole text), what the browser took away of a file's to make room said as it opens (#6, 知道了), a log's append cut inside a
// character (#2: its page, the one that says the file is not UTF-8, draws itself again as the editor once it is completed).
// GALLERY_MF3_SHOTS=<folder> takes the pictures of the two notes of the kept card and of what went.
export async function folderTextKeptOver(t, { openHome, waitFor, workbenchPost }) {
  const { ChangeSet, Text } = await import("@codemirror/state");
  const { textDigest } = await import("../../../src/shared/text-units.mjs");
  const files = { "日志.log": "一\n二\n", "追加.log": "甲\n乙\n", "改过.txt": "甲\n乙\n", "别.txt": "别的\n", "半.log": "开头\n" };
  const { folder, root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "kept-over", files);
  const at = (name) => path.join(root, name);
  const bytes = (name) => fs.readFile(at(name), "utf8");
  const slugs = {};
  for (const name of Object.keys(files)) {
    await t.page.waitForSelector(docRow(folder, name), { timeout: 10000 });
    // The row's id is the folder's and the document's (~fp-<folder>/<doc>): the page's slug is the document's.
    slugs[name] = (await t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? "", docRow(folder, name))).split("/").pop() || null;
  }
  t.check(Object.values(slugs).every(Boolean), "every file's id", JSON.stringify(slugs));
  // A closed page's entry (no page of that id open: no lock held), as kept.mjs writes it, of `text` over `was` by `changes`.
  const entryOf = async (name, kind, was, change, page) => {
    const changes = ChangeSet.of([change], was.length);
    const text = changes.apply(Text.of(was.split("\n"))).toString();
    return [`gallery-text-kept:${slugs[name]}:${page}:${kind === "left" ? "left" : "x1"}`, JSON.stringify({ v: 1, slug: slugs[name], page, kind, at: Date.now() - 60_000, base: await textDigest(was), after: null, text, changes: changes.toJSON() })];
  };
  const seed = (pairs) => t.page.evaluate((pairs) => { for (const [key, value] of pairs) localStorage.setItem(key, value); }, pairs);
  const kept = await Promise.all([
    entryOf("日志.log", "left", "一\n二\n", { from: 1, insert: "改" }, "closed-a"),
    entryOf("追加.log", "taken", "甲\n乙\n", { from: 3, insert: "改" }, "closed-b"),
    entryOf("改过.txt", "taken", "旧的\n", { from: 2, insert: "全文" }, "closed-c"),
  ]);
  await seed([...kept, [`gallery-text-gone:${slugs["别.txt"]}`, JSON.stringify({ v: 1, n: 2, at: Date.now() - 60_000 })]]);
  // Each file written on since (never opened yet: no append the server saw, no hold).
  await fs.writeFile(at("日志.log"), "一\n二\n三\n");
  await fs.writeFile(at("追加.log"), "甲\n乙\n丙\n");
  await fs.writeFile(at("半.log"), Buffer.concat([Buffer.from("开头\n"), Buffer.from("中").subarray(0, 2)]));
  await t.sleep(1500); // the watcher's news

  // A: the newest a page left of the text the file was, the file appended to since: put back over the append as it opens, saved.
  let frame = await open("日志.log");
  t.check(Boolean(frame), "日志.log's page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  t.check(await waitFor(t, async () => (await bytes("日志.log")) === "一改\n二\n三\n", 8000), "put back over the line appended since, saved", JSON.stringify(await bytes("日志.log")));
  t.check(!(await conflictKind(frame)) && (await editorText(frame)) === "一改\n二\n三\n", "no card", `${await conflictKind(frame)} ${JSON.stringify(await editorText(frame))}`);
  t.check(await waitFor(t, async () => !(await keptKeys(frame)).some((key) => key.includes(slugs["日志.log"])), 4000), "the entry taken away", JSON.stringify(await keptKeys(frame)));

  // B: a text set aside (never put back unasked), the file appended to since: the card says 找回 puts the changes alone back.
  const note = (frame) => frame.evaluate(() => document.querySelector('.tv-conflicts [data-tv-card="kept"] .ge-note')?.textContent ?? "").catch(() => "");
  const mode = (frame) => frame.evaluate(() => document.querySelector('.tv-conflicts [data-tv-card="kept"]')?.dataset.tvMode ?? "").catch(() => "");
  frame = await open("追加.log");
  t.check(Boolean(frame), "追加.log's page shows");
  if (!frame) return;
  t.check(await waitFor(t, async () => (await mode(frame)) === "append", 6000), "the kept card, of the text appended to", `${await conflictKind(frame)} ${await mode(frame)}`);
  t.check((await note(frame)).startsWith("文件在那之后被别的程序在末尾追加过。"), "its note says what 找回 does", await note(frame));
  await t.page.mouse.move(5, 5);
  await shot(t, "9-kept-append", MF3_SHOTS);
  await pressCard(frame, "找回");
  t.check(await waitFor(t, async () => (await bytes("追加.log")) === "甲\n乙改\n丙\n", 8000), "找回: the reader's word put back, the line appended kept", JSON.stringify(await bytes("追加.log")));
  t.check(await waitFor(t, async () => !(await conflictKind(frame)), 4000), "no card left", await conflictKind(frame));

  // C: the file written otherwise since: the card says 找回 replaces the whole text; it does.
  frame = await open("改过.txt");
  t.check(Boolean(frame), "改过.txt's page shows");
  if (!frame) return;
  t.check(await waitFor(t, async () => (await mode(frame)) === "changed", 6000), "the kept card, of a text written otherwise since", `${await conflictKind(frame)} ${await mode(frame)}`);
  t.check((await note(frame)).startsWith("文件在那之后又被改过，找回会用这份替换现在的全文"), "its note says so", await note(frame));
  await t.page.mouse.move(5, 5);
  await shot(t, "10-kept-changed", MF3_SHOTS);
  await pressCard(frame, "找回");
  t.check(await waitFor(t, async () => (await bytes("改过.txt")) === "旧的全文\n", 8000), "找回: the kept text over the file's", JSON.stringify(await bytes("改过.txt")));

  // D: what the browser took away of this file's to make room: said as it opens, until 知道了.
  frame = await open("别.txt");
  t.check(Boolean(frame), "别.txt's page shows");
  if (!frame) return;
  const goneSaid = () => frame.evaluate(() => document.querySelector('.tv-conflicts [data-tv-card="gone"] p')?.textContent ?? "").catch(() => "");
  t.check(await waitFor(t, async () => (await goneSaid()) === "为腾地方，浏览器里删掉了 2 份更早的没写进文件的改动。", 6000), "the note of what went", await goneSaid());
  t.check((await cardActs(frame, "gone")) === "dismiss", "知道了 alone", await cardActs(frame, "gone"));
  t.check(!(await t.page.evaluate(() => document.querySelector(".session-badge")?.textContent ?? "")).includes("冲突"), "not one of the conflicts");
  await t.page.mouse.move(5, 5);
  await shot(t, "11-gone-notice", MF3_SHOTS);
  await pressCard(frame, "知道了");
  t.check(await waitFor(t, async () => !(await conflictKind(frame)), 4000), "知道了: gone", await conflictKind(frame));
  t.check((await frame.evaluate((key) => localStorage.getItem(key), `gallery-text-gone:${slugs["别.txt"]}`)) === null, "and not said again");

  // E: a log whose append stopped inside a character, found so as it is first read (never read whole before: no wait, MF-3's
  // cutAppend): MF-9's tiers show it read only as UTF-8, its half character left out, the line over the text saying so (before
  // MF-9 the page that says it is not UTF-8); completed, the editor.
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "半.log"));
  const partial = await partialShown(t, waitFor, folder, "半.log", 10000);
  t.check(partial?.note.startsWith("这个文件的末尾是半个字符（可能正在写入），按 UTF-8 显示") && partial.text === "开头\n" && partial.readOnly === "true", "cut inside a character as it opens: shown as UTF-8, its half character left out, read only", JSON.stringify(partial) + (partial ? "" : await framesSaid(t)));
  await fs.appendFile(at("半.log"), Buffer.concat([Buffer.from("中").subarray(2), Buffer.from("\n")]));
  let completed = null;
  await waitFor(t, async () => {
    completed = null;
    const found = await textFrame(t, waitFor, folder, "半.log", 1000);
    if (!found) return false;
    completed = await found.evaluate(() => ({ text: [...document.querySelectorAll(".cm-content .cm-line")].map((line) => line.textContent).join("\n"), readOnly: document.querySelector(".cm-content").getAttribute("aria-readonly"), note: Boolean(document.querySelector("[data-tv-note]")) })).catch(() => null);
    return completed?.text === "开头\n中\n" && completed.readOnly !== "true" && !completed.note;
  }, 12000);
  t.check(completed?.text === "开头\n中\n" && completed.readOnly !== "true" && !completed.note, "completed: drawn again as the editor, its text", JSON.stringify(completed));
  t.check(t.takeErrors().length === 0, "no page error");
}

// The second round of the recheck before MF-3 was merged: a log whose
// append stopped inside a character after its page read it whole (#7: its page opened then says the file's end is half a
// character, and draws itself again as the editor once it is completed; the same bytes past CUT_WAIT: MF-9's tiers show the .log
// read only as UTF-8 with its half character left out, the line over the text saying so), a conflict card's 保留我的 while the file
// is so (#9: the card says the file is being written, and does it by itself once it reads), a write the server failed inside (#8:
// the refusal's card in the reader's words, never the server's; 再试一次 writes it).
// GALLERY_MF3_SHOTS=<folder> takes the pictures of the three.
export async function folderTextCut(t, { openHome, waitFor, workbenchPost }) {
  const files = { "写入.log": "开头\n", "卡片.log": "一\n二\n", "出错.txt": "甲\n" };
  const { folder, root, open } = await textFolder(t, { openHome, waitFor, workbenchPost }, "cut", files);
  const at = (name) => path.join(root, name);
  const bytes = (name) => fs.readFile(at(name), "utf8");
  const [half, rest] = [Buffer.from("中").subarray(0, 2), Buffer.from("中").subarray(2)];
  // The page of `name` that says why Gallery does not show it: its words, or "" when none comes in `timeout`.
  const problemSaid = async (name, timeout = 10000) => {
    let said = "";
    await waitFor(t, async () => {
      said = "";
      for (const each of t.page.frames()) {
        if (each.isDetached() || !each.url().includes(`/~${folder.id}/generated/`)) continue;
        const words = await each.evaluate((name) => (document.title === name ? document.querySelector(".tv-problem")?.textContent ?? "" : ""), name).catch(() => "");
        if (words) said = words;
      }
      return Boolean(said);
    }, timeout);
    return said;
  };
  const reopen = async (name) => {
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "出错.txt"));
    await textFrame(t, waitFor, folder, "出错.txt");
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
  };

  // A (#7): read whole (its page opened), then an append that stops inside a character; opened again: the page says so; completed: the editor.
  let frame = await open("写入.log");
  t.check(Boolean(frame), "写入.log's page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  await fs.appendFile(at("写入.log"), Buffer.concat([Buffer.from("追加 "), half]));
  await t.sleep(400);
  await reopen("写入.log");
  const cutSaid = await problemSaid("写入.log");
  t.check(cutSaid === "这个文件末尾有半个字符，像是别的程序正写到一半。等它写完，这一页会自己显示出来。", "#7: opened while its append is cut inside a character: the page says so", cutSaid || (await framesSaid(t)));
  await t.page.mouse.move(5, 5);
  await shot(t, "12-cut-page", MF3_SHOTS);
  await fs.appendFile(at("写入.log"), Buffer.concat([rest, Buffer.from("\n")]));
  frame = await textFrame(t, waitFor, folder, "写入.log", 12000);
  t.check(Boolean(frame) && (await editorText(frame)) === "开头\n追加 中\n", "#7: completed: drawn again as the editor, its text", frame ? JSON.stringify(await editorText(frame)) : await framesSaid(t));
  // The same bytes cut so past CUT_WAIT (10 s: no write completes them): what they are, the page that says it is not UTF-8.
  await fs.appendFile(at("写入.log"), Buffer.concat([Buffer.from("又 "), half]));
  await t.sleep(400);
  await reopen("写入.log");
  t.check((await problemSaid("写入.log")).startsWith("这个文件末尾有半个字符"), "#7: cut again: the page says so");
  // What they are, to a .log (MF-9's tiers): its text shown as UTF-8 with its half character left out, read only, the line over the
  // text saying so (no page that says it is not UTF-8).
  const stays = await partialShown(t, waitFor, folder, "写入.log", 20000);
  t.check(stays?.note.startsWith("这个文件的末尾是半个字符（可能正在写入），按 UTF-8 显示") && stays.text === "开头\n追加 中\n又 " && stays.readOnly === "true", "#7: the same bytes past CUT_WAIT: shown as UTF-8, its half character left out, read only", JSON.stringify(stays));

  // C (#9): a conflict's card; the file's append cut inside a character as 保留我的 is pressed: the card says so; completed: done by itself.
  frame = await open("卡片.log");
  t.check(Boolean(frame), "卡片.log's page shows");
  if (!frame) return;
  await caretAt(t, frame, 0, 1);
  await t.page.keyboard.type("X");
  await t.sleep(100);
  await fs.writeFile(at("卡片.log"), "一一\n贰\n"); // the reader's line too: a conflict (lines elsewhere alone merge)
  t.check(await waitFor(t, async () => (await conflictKind(frame)) === "changed", 8000), "#9: the conflict's card", await conflictKind(frame));
  await fs.appendFile(at("卡片.log"), Buffer.concat([Buffer.from("三"), half]));
  await t.sleep(600);
  await pressCard(frame, "保留我的、再存一次");
  const waiting = () => frame.evaluate(() => {
    const card = document.querySelector('.tv-conflicts [data-tv-card="changed"]');
    return card ? `${card.dataset.tvWaiting ?? ""}|${card.querySelector(".tv-waiting")?.textContent ?? ""}` : "";
  }).catch(() => "");
  t.check(await waitFor(t, async () => (await waiting()) === "busy|文件正被写入，稍后自动再试。", 6000), "#9: the card says the file is being written", await waiting());
  t.check((await bytes("卡片.log")).startsWith("一一\n贰\n三"), "#9: nothing written meanwhile");
  await t.page.mouse.move(5, 5);
  await shot(t, "13-card-waiting", MF3_SHOTS);
  await fs.appendFile(at("卡片.log"), Buffer.concat([rest, Buffer.from("\n")]));
  t.check(await waitFor(t, async () => !(await conflictKind(frame)), 15000), "#9: 保留我的 done by itself once the file reads: the card gone", await conflictKind(frame));
  // The append just seen holds an edit of another length for 20 s (the file live): waited out with no card, then written.
  t.check(await waitFor(t, async () => (await bytes("卡片.log")) === "一X\n二\n", 35000), "#9: the reader's text over the file, as the card says", JSON.stringify(await bytes("卡片.log")));

  // D (#8): the server failed inside writing (500, its own words): the refusal's card in the reader's words; 再试一次 writes it.
  frame = await open("出错.txt");
  t.check(Boolean(frame), "出错.txt's page shows");
  if (!frame) return;
  await frame.evaluate(() => {
    const real = window.fetch;
    window.__galleryRealFetch = real;
    window.fetch = (url, init) => (String(url).includes("/text-edit")
      ? Promise.resolve(new Response(JSON.stringify({ ok: false, reason: "write", message: "EIO: i/o error, write" }), { status: 500, headers: { "Content-Type": "application/json" } }))
      : real(url, init));
  });
  await caretAt(t, frame, 0, 1);
  await t.page.keyboard.type("Y");
  const refusal = () => frame.evaluate(() => document.querySelector('.tv-conflicts [data-tv-card="write"] p')?.textContent ?? "").catch(() => "");
  t.check(await waitFor(t, async () => (await refusal()) === "Gallery 写这个文件时出了错，改动没有写进去。可以再试一次。", 8000), "#8: the card in the reader's words, never the server's", `${await conflictKind(frame)} ${await refusal()}`);
  await t.page.mouse.move(5, 5);
  await shot(t, "14-write-error", MF3_SHOTS);
  await frame.evaluate(() => { window.fetch = window.__galleryRealFetch; });
  await pressCard(frame, "再试一次");
  t.check(await waitFor(t, async () => (await bytes("出错.txt")) === "甲Y\n", 8000), "#8: 再试一次 writes it", JSON.stringify(await bytes("出错.txt")));
  t.check(t.takeErrors().length === 0, "no page error");
}
