import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { asideStudio } from "./fresh-start.mjs";

// 导入 of a Markdown file's pictures (import-pictures, the user's 2026-12-17: 导入 .md 带相对路径图片的问题修复; docs/folders.md
// "Importing", docs/workbench.md "Import and export"). In a browser the import dialog has no path of the disk: a Markdown file chosen
// alone brings none of the pictures beside it, so the dialog takes a whole folder too, dropped (its entries read with webkitGetAsEntry)
// or chosen (选择文件夹, webkitdirectory), its files uploaded by their paths in it, each picture found by its path from its page's (two
// pictures of one name in two folders never taken for each other).
// importPicturesDialog: the dialog's 选择文件 and 选择文件夹, two flat text buttons side by side in the drop area (real buttons, the area
//   no button around them; no border, no browser dropdown; both underlined under the pointer; a 2px grey room round the one the keys
//   are on; never broken across two lines, the line centred in a narrow window); a Markdown file chosen alone whose two pictures stay
//   behind: the document made all the same, each picture an empty picture block (the editor's placeholder, no broken picture), and
//   the toast lists them, a line under it saying the blocks stay to fill in and the four ways to bring them (拖进来, 拖入整个文件夹,
//   在桌面版里导入, 添加到侧栏), no dialog of its own; an HTML file chosen alone the same (its pictures said, empty blocks, none taken
//   out unsaid); the toast stands above the page's note of its checks (检查未通过 · N 项); light, dark and English ("Drop files or a
//   folder here, or choose files or a folder"); GALLERY_IMPORT_SHOTS=<folder>: the pictures, at a device scale of 2.
// importFolderDrop: a folder dropped on the dialog (CDP Input.dispatchDragEvent of the folder's path: Chrome gives the drop a
//   directory entry) and one chosen by 选择文件夹: two Markdown files, each picture of the same name in its own folder, each document
//   showing its own (by its bytes), a picture none names and a hidden folder's file not uploaded, nothing said as not supported; a
//   folder of one Markdown file (its page's view, markdownImport) the same; a picture outside the folder dropped said as outside it
//   (not as not found), an empty picture block in its place; a folder dropped whose own name the column passes over (dist) read all
//   the same.

const SHOTS = process.env.GALLERY_IMPORT_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
// Close up: the box of `selector` (16px round it) alone.
const shotBox = async (t, name, selector) => {
  if (!SHOTS) return;
  const box = await t.page.evaluate((selector) => {
    const rect = document.querySelector(selector)?.getBoundingClientRect();
    return rect && { x: Math.max(0, rect.left - 16), y: Math.max(0, rect.top - 16), width: rect.width + 32, height: rect.height + 32 };
  }, selector);
  if (!box) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`), clip: box });
};
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
};
const exists = (file) => fs.stat(file).then(() => true, () => false);
// Three pictures of 48 by 32 of other bytes (red, blue, green).
const PNG = {
  red: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAANklEQVR4nO3OMQ0AAAgDMFzi/8YELhhHkwpoTfcrFR8ICQkJpQdCQkJC6YGQkJBQeiAkJHRsAQG4logljeGvAAAAAElFTkSuQmCC", "base64"),
  blue: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAAN0lEQVR4nO3OQQ0AMAgEMAzhD7ETMxccjyYV0Op5p1R8ICQkJJQeCAkJCaUHQkJCQumBkJDQsg8iyQaIHl2y6wAAAABJRU5ErkJggg==", "base64"),
  green: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAADAAAAAgCAIAAADbtmxLAAAAN0lEQVR4nO3OQQ0AMAgEMNQhB2FTORccjyYV0Oo3p1R8ICQkJJQeCAkJCaUHQkJCQumBkJDQsg+9ZjR5fE6OsAAAAABJRU5ErkJggg==", "base64"),
};
// The name an import keeps a picture under: image-<12 hex of its sha256>.png (src/editor/media-store.mjs keptName).
const keptAs = (bytes) => `image-${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.png`;

// ---------- a first start of the scenario's own (as writing-preferences.mjs has one) ----------

const startUnified = async (t, mine, studio) => {
  await t.page.goto("about:blank").catch(() => {});
  await t.restart({ env: { GALLERY_DEFAULT_WORKSPACE: mine, GALLERY_FOLDER_PICKER: "cancel" }, between: studio.aside });
};
const openUnified = async (t) => {
  await t.page.goto(t.home(), { waitUntil: "load" });
  await t.page.waitForSelector(".sec-head[data-folder], .sb-no-folders", { timeout: 20000 });
  await t.sleep(300);
};
const endUnified = async (t, folders, studio) => {
  await t.page.goto("about:blank").catch(() => {});
  for (const name of ["data/workspace", "data/settings.json", "data/workbench.json", "data/workbench.lock", "data/hints.json", "data/blocks.json", "data/pages", "data/trash", "assets"]) {
    await fs.rm(path.join(t.root, name), { recursive: true, force: true, maxRetries: 5 });
  }
  for (const folder of folders) await fs.rm(folder, { recursive: true, force: true, maxRetries: 5 });
  await t.restart({
    between: async () => { // no server now: the records of the 写作偏好, open while one ran, can go
      await fs.rm(path.join(t.root, "data", "writing-preferences"), { recursive: true, force: true, maxRetries: 5 });
      await studio.back();
    },
  });
};
const THEME = "gallery/workbench:theme";
const LANGUAGE = "gallery:language";
// The workbench's theme ("light", "dark") and language ("zh", "en"; null: the scenarios' own) picked, the home opened again.
const setLook = async (t, { theme = null, language = null } = {}) => {
  if (!t.page.url().startsWith("http")) await openUnified(t);
  await t.page.evaluate((keys, values) => keys.forEach((key, at) => { if (values[at]) localStorage.setItem(key, at === 0 ? JSON.stringify(values[at]) : values[at]); else localStorage.removeItem(key); }), [THEME, LANGUAGE], [theme, language]);
  await openUnified(t);
};
const forgetLook = (t) => t.page.evaluate((keys) => keys.forEach((key) => localStorage.removeItem(key)), [THEME, LANGUAGE]).catch(() => {});
// The pictures at the user's screen's scale (2560×1600 at 2: the dialog and its toast as they show there).
const sharp = (t, on) => t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: on && SHOTS ? 2 : 1 });

// 导入 of the column's ＋ menu (its label 导入, or 导入为 Gallery 文档… where the menus were tidied): the dialog open.
async function openDialog(t, folderId) {
  const head = `.sec-head[data-folder="${folderId}"]`;
  await t.page.hover(head);
  await t.page.click(`${head} .row-act[aria-label="在这个文件夹里新建文档"], ${head} .row-act[aria-label="New document in this folder"]`);
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((item) => /^(导入|Import)/.test(item.querySelector(".mi-label")?.textContent ?? "")).click());
  await t.page.waitForSelector(".xf-import", { timeout: 5000 });
  await t.sleep(300);
}
// The dialog's controls: its two choose buttons (what they are, their look, on how many lines), the drop area's role and what it
// holds of buttons in buttons, how many of its buttons have a border, a browser dropdown.
const dialogFacts = (t) => t.page.evaluate(() => {
  const box = document.querySelector(".xf-import");
  if (!box) return null;
  const look = (node) => node && (() => {
    const style = getComputedStyle(node);
    return { text: node.textContent, tag: node.localName, type: node.getAttribute("type"), role: node.getAttribute("role"), tab: node.tabIndex, border: style.borderTopWidth, background: style.backgroundColor, color: style.color, wrap: style.whiteSpace, lines: node.getClientRects().length };
  })();
  const drop = box.querySelector(".xf-drop");
  return {
    file: look(box.querySelector(".xf-choose:not(.xf-choose-folder)")),
    folder: look(box.querySelector(".xf-choose-folder")),
    main: box.querySelector(".xf-drop-main")?.textContent ?? null,
    align: box.querySelector(".xf-drop-main") ? getComputedStyle(box.querySelector(".xf-drop-main")).textAlign : null,
    dropRole: drop?.getAttribute("role") ?? null,
    nested: [...box.querySelectorAll("button, [role=button]")].filter((node) => node.parentElement?.closest("button, [role=button]")).length,
    bordered: [...(drop?.querySelectorAll("button, [role=button]") ?? [])].filter((node) => getComputedStyle(node).borderTopWidth !== "0px").length,
    select: Boolean(box.querySelector("select")),
  };
});
// Under the pointer: a choose button's underline (its computed text-decoration-line).
const underlineOf = async (t, selector) => {
  await t.page.hover(selector);
  await t.sleep(200);
  return t.page.evaluate((selector) => getComputedStyle(document.querySelector(selector)).textDecorationLine, selector);
};
// The toast shown: its words, the line under them, its box.
const toastParts = (t) => t.page.evaluate(() => {
  const node = document.querySelector(".toast.show");
  if (!node) return null;
  const { left, top, right, bottom } = node.getBoundingClientRect();
  return { text: node.textContent, detail: node.querySelector(".toast-detail")?.textContent ?? "", left, top, right, bottom };
});
// The document opened in the workbench (its frame), once its page is there.
const docFrame = (t, name) => t.page.frames().find((frame) => !frame.isDetached() && frame.url().includes("/generated/") && decodeURIComponent(frame.url()).includes(name));
// In the frame: its pictures that drew nothing (broken), its empty picture blocks shown, its note of the checks (in the window's
// pixels: the frame's place added).
const frameFacts = async (t, frame) => {
  const place = await t.page.evaluate(() => {
    const box = document.querySelector("iframe.report-frame:not([data-warm])")?.getBoundingClientRect();
    return box ? { left: box.left, top: box.top } : { left: 0, top: 0 };
  });
  const facts = await frame.evaluate(() => {
    const checks = document.querySelector("details.doc-checks[data-doc-dev]:not([hidden])");
    const rect = checks?.getBoundingClientRect();
    return {
      broken: [...document.querySelectorAll("main img")].filter((img) => img.complete && img.naturalWidth === 0).map((img) => img.getAttribute("src")),
      empty: [...document.querySelectorAll("main figure.doc-image")].filter((figure) => !figure.querySelector("img") && figure.getBoundingClientRect().height > 0).length,
      checks: rect && rect.height > 0 ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, text: checks.querySelector("summary")?.textContent ?? "" } : null,
    };
  });
  if (facts.checks) facts.checks = { ...facts.checks, left: facts.checks.left + place.left, right: facts.checks.right + place.left, top: facts.checks.top + place.top, bottom: facts.checks.bottom + place.top };
  return facts;
};
// The empty picture blocks a document holds (an import's placeholder for a picture not brought in).
const emptyBlocks = (text) => (text.match(/<figure class="doc-image"[^>]*><\/figure>/g) ?? []).length;
// A drop of the system's on the dialog's drop area (CDP: the browser's own drag, a trusted one) of `files` (paths: a folder's too).
async function dropOn(t, files, name = "folder-dragging") {
  const at = await t.page.evaluate(() => {
    const box = document.querySelector(".xf-drop")?.getBoundingClientRect();
    return box ? { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) } : null;
  });
  const cdp = await t.page.createCDPSession();
  try {
    const data = { items: [], files, dragOperationsMask: 1 };
    await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", ...at, data });
    await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...at, data });
    await t.sleep(150);
    await shot(t, name);
    await cdp.send("Input.dispatchDragEvent", { type: "drop", ...at, data });
  } finally {
    await cdp.detach().catch(() => {});
  }
}
const htmlOf = (file) => fs.readFile(file, "utf8").catch(() => "");
// The pictures a document shows from its assets/ (their names, in order).
const picturesOf = (text) => [...text.matchAll(/src="assets\/([^"]+)"/g)].map((match) => match[1]);

// The frame of the document called `title` the workbench shows (null: not there yet).
async function docNamed(t, title) {
  for (const frame of t.page.frames()) {
    if (frame.isDetached() || !frame.url().includes("/generated/")) continue;
    if ((await frame.evaluate(() => document.title).catch(() => "")) === title) return frame;
  }
  return null;
}
// A file chosen alone by 选择文件 in the dialog (open).
async function chooseFiles(t, files) {
  const [chooser] = await Promise.all([t.page.waitForFileChooser({ timeout: 5000 }), t.page.evaluate(() => document.querySelector(".xf-choose:not(.xf-choose-folder)").click())]);
  await chooser.accept(files);
}

export async function importPicturesDialog(t, { waitFor, toastText }) {
  const mine = path.join(t.root, "mydocs-import-pictures");
  const sources = path.join(t.root, "sources-import-pictures");
  const notes = await write(path.join(sources, "周报.md"), "# 周报\n\n先写结论。\n\n![点](dot.png)\n\n![图](图片/图.png)\n");
  await write(path.join(sources, "dot.png"), PNG.red);
  await write(path.join(sources, "图片", "图.png"), PNG.blue);
  // An HTML file whose pictures are beside it and up a folder: chosen alone, neither can come.
  const web = await write(path.join(sources, "网页", "页面.html"), `<!doctype html><html><head><title>页面</title></head><body><h1>页面</h1><p>正文</p><img src="img/a.png" alt="甲"><p><img src="../out.png" alt="外"></p></body></html>`);
  await write(path.join(sources, "网页", "img", "a.png"), PNG.green);
  await write(path.join(sources, "out.png"), PNG.red);
  // A Markdown file of five pictures of long names: the toast lists three, 等 apart from the last.
  const five = await write(path.join(sources, "五张.md"), `# 五张\n\n${[1, 2, 3, 4, 5].map((n) => `![图${n}](第${n}季度各地区销售额与投资回报率趋势.png)`).join("\n\n")}\n`);
  const studio = asideStudio(t);
  try {
    await startUnified(t, mine, studio);
    await setLook(t, { theme: "light" });
    const mineId = JSON.parse((await t.file("data/settings.json")) ?? "{}").defaultFolder?.id;
    await sharp(t, true);
    await openDialog(t, mineId);
    const facts = await dialogFacts(t);
    t.check(facts?.file?.tag === "button" && facts.file.type === "button" && facts.file.text === "选择文件" && facts.folder?.tag === "button" && facts.folder.type === "button" && facts.folder.text === "选择文件夹", "the dialog: 选择文件 and 选择文件夹, two real buttons", JSON.stringify(facts));
    t.check(facts?.dropRole === null && facts.nested === 0, "the drop area no button around them: no button in a button", JSON.stringify(facts));
    t.check(Boolean(facts?.file && facts.folder) && [facts.file, facts.folder].every((one) => one.border === "0px" && one.background === "rgba(0, 0, 0, 0)" && one.wrap === "nowrap" && one.lines === 1) && facts.file.color === facts.folder.color && facts.bordered === 0 && !facts.select, "…flat and alike (no border, no ground, the same blue), never broken across lines; no browser dropdown", JSON.stringify(facts));
    t.check(facts?.main === "拖放文件或文件夹到这里，或选择文件、选择文件夹" && facts.align === "center", "the drop area's words: a folder may be dropped too; the line centred", JSON.stringify(facts?.main));
    await shot(t, "dialog-light");
    await shotBox(t, "zoom-rest-light", ".xf-drop");
    // Under the pointer: both underlined, alike (apart from the area, whose press chooses files).
    const underlined = { file: await underlineOf(t, ".xf-choose:not(.xf-choose-folder)"), folder: await underlineOf(t, ".xf-choose-folder") };
    t.check(underlined.file === "underline" && underlined.folder === "underline", "under the pointer: 选择文件 and 选择文件夹 underlined alike", JSON.stringify(underlined));
    await shot(t, "dialog-folder-hover-light");
    await shotBox(t, "zoom-folder-hover-light", ".xf-drop");
    await t.page.hover(".xf-import-head");
    await t.page.hover(".xf-choose:not(.xf-choose-folder)");
    await shot(t, "dialog-file-hover-light");
    await shotBox(t, "zoom-file-hover-light", ".xf-drop");
    await t.page.mouse.move(5, 5);
    // The keys on 选择文件夹: its grey ground 2px round its words (a margin as wide takes the room back: the words do not move).
    const placeOf = () => t.page.evaluate(() => Math.round(document.querySelector(".xf-choose-folder").getBoundingClientRect().left * 10) / 10);
    const still = await placeOf();
    for (let tab = 0; tab < 6 && !(await t.page.evaluate(() => document.activeElement?.classList.contains("xf-choose-folder"))); tab++) await t.press("Tab");
    await t.sleep(150);
    const focused = await t.page.evaluate(() => {
      const node = document.activeElement;
      const style = getComputedStyle(node);
      return { folder: node.classList.contains("xf-choose-folder"), padding: [style.paddingLeft, style.paddingRight], margin: [style.marginLeft, style.marginRight], background: style.backgroundColor, outline: style.outlineStyle, radius: style.borderTopLeftRadius };
    });
    t.check(focused.folder && focused.padding.join() === "2px,2px" && focused.margin.join() === "-2px,-2px" && focused.background !== "rgba(0, 0, 0, 0)" && focused.radius === "4px", "the keys on 选择文件夹: a grey ground 2px round its words", JSON.stringify(focused));
    t.check((await placeOf()) === still, "…its words where they were", JSON.stringify({ still, now: await placeOf() }));
    await shot(t, "dialog-folder-focus-light");
    await shotBox(t, "zoom-folder-focus-light", ".xf-drop");
    // A press on 选择文件夹 asks for a folder (the chooser of a webkitdirectory input), not for files.
    const [folderChooser] = await Promise.all([t.page.waitForFileChooser({ timeout: 5000 }), t.page.evaluate(() => document.querySelector(".xf-choose-folder")?.click())]).catch(() => [null]);
    t.check(Boolean(folderChooser), "选择文件夹 opens the system's chooser");
    if (folderChooser) await folderChooser.cancel();
    await t.sleep(200);

    // The Markdown file chosen alone: made, each picture an empty picture block, the two said in the toast with what to do (no dialog).
    if (!(await t.page.$(".xf-import"))) await openDialog(t, mineId);
    await chooseFiles(t, [notes]);
    t.check(await waitFor(t, () => exists(path.join(mine, "周报.html")), 60000), "made: 周报.html");
    t.check(await waitFor(t, async () => /没有带进来/.test(await toastText(t)), 15000), "the toast says the pictures that stayed behind", await toastText(t));
    const said = await toastParts(t);
    t.check(/^已导入，2 张图片没有带进来：dot\.png、图片\/图\.png/.test(said?.text ?? ""), "…both, by their addresses", JSON.stringify(said));
    t.check(/空的图片块/.test(said?.detail ?? "") && /可以再补图/.test(said.detail) && /一起拖进来/.test(said.detail) && /拖入整个文件夹/.test(said.detail) && /桌面版/.test(said.detail) && /添加到侧栏/.test(said.detail), "…and under it: empty picture blocks stay to fill in, and the four ways to bring them", JSON.stringify(said));
    t.check(!(await t.page.evaluate(() => Boolean(document.querySelector('[role="dialog"][aria-modal="true"], .xf-import')))), "no dialog of its own");
    const report = await htmlOf(path.join(mine, "周报.html"));
    t.check(emptyBlocks(report) === 2 && !/src="(?:dot\.png|图片)/.test(report), "the document: an empty picture block for each, no picture left pointing at nothing", report.slice(report.indexOf("<main"), report.indexOf("<main") + 600));
    let frame = null;
    t.check(await waitFor(t, async () => Boolean(frame = await docNamed(t, "周报")), 20000), "the document opened");
    let seen = frame && (await waitFor(t, async () => (await frameFacts(t, frame)).empty === 2, 10000), await frameFacts(t, frame));
    t.check(seen?.empty === 2 && seen.broken.length === 0, "…shown with two empty picture blocks (the editor's placeholder), no broken picture", JSON.stringify(seen));
    const over = await toastParts(t);
    t.check(!seen?.checks || (over && over.bottom <= seen.checks.top - 7), "…the toast above the page's note of its checks, if it shows one", JSON.stringify({ over, checks: seen?.checks }));
    await t.sleep(400);
    await shot(t, "hint-light");

    // A document whose note of its checks shows (a picture not in its assets/): the toast stands 8px above it, never over it.
    const bad = report.replace(/(<meta name="gallery:id" content=")[^"]+/, `$1${randomUUID()}`).replaceAll("周报", "坏图").replace(/<figure class="doc-image"[^>]*><\/figure>/, '<figure class="doc-image"><img src="nope.png" alt="坏"></figure>');
    await fs.writeFile(path.join(mine, "坏图.html"), bad);
    const badRow = `.row[data-path="坏图.html"]`;
    t.check(await waitFor(t, () => t.page.$(badRow).then(Boolean), 20000), "坏图.html in the column");
    await t.page.click(badRow);
    t.check(await waitFor(t, async () => Boolean(frame = await docNamed(t, "坏图")), 20000), "坏图 opened");
    t.check(await waitFor(t, async () => Boolean(frame && (await frameFacts(t, frame)).checks), 15000), "…its note of the checks shows (检查未通过)", JSON.stringify(frame && (await frameFacts(t, frame))));
    await frame?.click("main p").catch(() => {});
    await t.sleep(300);
    await t.combo("Control", "s");
    t.check(await waitFor(t, async () => /已保存/.test(await toastText(t)), 8000), "Ctrl+S: 已保存", await toastText(t));
    await t.sleep(300); // the toast's way in
    seen = frame ? await frameFacts(t, frame) : null;
    const saved = await toastParts(t);
    t.check(Boolean(seen?.checks && saved) && saved.bottom <= seen.checks.top - 7, "the toast stands above the note of the checks (8px), not over it", JSON.stringify({ saved, checks: seen?.checks }));
    await shot(t, "checks-toast-light");

    // An HTML file chosen alone: its two pictures said as the Markdown file's are, each an empty picture block (none taken out unsaid).
    await openDialog(t, mineId);
    await chooseFiles(t, [web]);
    t.check(await waitFor(t, () => exists(path.join(mine, "页面.html")), 60000), "made: 页面.html");
    t.check(await waitFor(t, async () => /没有带进来/.test(await toastText(t)), 15000), "the HTML file's pictures said", await toastText(t));
    const saidWeb = await toastParts(t);
    t.check(/2 张图片没有带进来：img\/a\.png、\.\.\/out\.png/.test(saidWeb?.text ?? "") && /空的图片块/.test(saidWeb.detail), "…both, by their addresses, the blocks to fill in under", JSON.stringify(saidWeb));
    const webText = await htmlOf(path.join(mine, "页面.html"));
    t.check(emptyBlocks(webText) === 2, "…an empty picture block for each", webText.slice(webText.indexOf("<main"), webText.indexOf("<main") + 600));
    await t.sleep(1200);
    await shot(t, "html-alone-light");

    // Five pictures of long names: three listed, 等 apart from the last name.
    await openDialog(t, mineId);
    await chooseFiles(t, [five]);
    t.check(await waitFor(t, async () => /5 张图片没有带进来/.test(await toastText(t)), 60000), "five pictures said", await toastText(t));
    t.check(/趋势\.png 等 · |趋势\.png 等$/.test((await toastParts(t))?.text.replace((await toastParts(t))?.detail ?? "", "") ?? ""), "…three listed, then 等 apart from the last name", await toastText(t));
    await t.sleep(1200);
    await shot(t, "hint-five-light");

    // Dark: the dialog and the same toast.
    await sharp(t, false);
    await setLook(t, { theme: "dark" });
    await sharp(t, true);
    await openDialog(t, mineId);
    await shot(t, "dialog-dark");
    await chooseFiles(t, [notes]);
    t.check(await waitFor(t, () => exists(path.join(mine, "周报 2.html")), 60000), "made again: 周报 2.html");
    t.check(await waitFor(t, async () => /没有带进来/.test(await toastText(t)), 15000), "dark: said the same", await toastText(t));
    await t.sleep(1200);
    await shot(t, "hint-dark");

    // English: the dialog's words, one sentence ("…, or choose files or a folder"), and the toast's.
    await sharp(t, false);
    await setLook(t, { theme: "light", language: "en" });
    await sharp(t, true);
    await openDialog(t, mineId);
    const english = await dialogFacts(t);
    t.check(english?.main === "Drop files or a folder here, or choose files or a folder" && english.file?.text === "choose files" && english.folder?.text === "a folder", "English: Drop files or a folder here, or choose files or a folder", JSON.stringify(english));
    await shot(t, "dialog-en");
    t.check((await underlineOf(t, ".xf-choose-folder")) === "underline", "English: a folder underlined under the pointer");
    await shot(t, "dialog-en-folder-hover");
    await shotBox(t, "zoom-en-folder-hover", ".xf-drop");
    await t.page.mouse.move(5, 5);
    // A narrow window (the dialog 368 wide): neither button broken across two lines, the line centred.
    for (const width of [400, 480]) {
      await t.page.setViewport({ width, height: 900, deviceScaleFactor: SHOTS ? 2 : 1 });
      await t.sleep(250);
      const narrow = await dialogFacts(t);
      t.check(narrow?.file?.lines === 1 && narrow.folder?.lines === 1 && narrow.align === "center", `English at ${width} wide: neither button broken, the line centred`, JSON.stringify(narrow));
      await shot(t, `dialog-en-${width}`);
      await shotBox(t, `zoom-en-${width}`, ".xf-drop");
    }
    await sharp(t, true);
    await chooseFiles(t, [notes]);
    t.check(await waitFor(t, () => exists(path.join(mine, "周报 3.html")), 60000), "English: made again, 周报 3.html");
    t.check(await waitFor(t, async () => /not brought in/.test(await toastText(t)), 15000), "English: said", await toastText(t));
    const saidEnglish = await toastParts(t);
    t.check(/^Imported; 2 pictures not brought in: dot\.png, 图片\/图\.png/.test(saidEnglish?.text ?? "") && /^Empty picture blocks stay in the document for you to fill in\./.test(saidEnglish.detail), "English: the pictures and the blocks to fill in", JSON.stringify(saidEnglish));
    await t.sleep(1200);
    await shot(t, "hint-en");
    // English: the note of a document's checks in English too ("Checks failed · N"), a document with failed checks and no layout notes.
    await t.page.click(badRow);
    t.check(await waitFor(t, async () => Boolean(frame = await docNamed(t, "坏图")) && /^Checks failed · \d+$/.test((await frameFacts(t, frame)).checks?.text ?? ""), 20000), "English: the note of the checks in English (Checks failed · N)", JSON.stringify(frame && (await frameFacts(t, frame))?.checks));
    // Chinese at 400 wide: the dialog's line centred, 选择文件夹 whole.
    await sharp(t, false);
    await setLook(t, { theme: "light" });
    await openDialog(t, mineId);
    await t.page.setViewport({ width: 400, height: 900, deviceScaleFactor: SHOTS ? 2 : 1 });
    await t.sleep(250);
    const narrowZh = await dialogFacts(t);
    t.check(narrowZh?.file?.lines === 1 && narrowZh.folder?.lines === 1 && narrowZh.align === "center", "Chinese at 400 wide: 选择文件夹 whole, the line centred", JSON.stringify(narrowZh));
    await shot(t, "dialog-zh-400");
    await shotBox(t, "zoom-zh-400", ".xf-drop");
    await t.press("Escape");
  } finally {
    await sharp(t, false).catch(() => {});
    await forgetLook(t);
    await endUnified(t, [mine, sources], studio);
  }
}

export async function importFolderDrop(t, { waitFor, toastText }) {
  const mine = path.join(t.root, "mydocs-import-folder");
  const sources = path.join(t.root, "sources-import-folder");
  // A folder of two Markdown files, each with a picture called 点.png in its own img/ (other bytes), a picture none names, a hidden
  // folder's Markdown file, a Markdown file under node_modules.
  const notes = path.join(sources, "资料");
  await write(path.join(notes, "甲.md"), "# 甲\n\n![点](img/点.png)\n");
  await write(path.join(notes, "img", "点.png"), PNG.red);
  await write(path.join(notes, "乙", "乙.md"), "# 乙\n\n![点](img/点.png)\n\n![外面](../../外面.png)\n");
  await write(path.join(notes, "乙", "img", "点.png"), PNG.blue);
  await write(path.join(notes, "没人用.png"), PNG.green);
  await write(path.join(notes, ".隐藏", "藏.md"), "# 藏\n");
  await write(path.join(notes, "node_modules", "包.md"), "# 包\n");
  await write(path.join(sources, "外面.png"), PNG.green);
  // A folder of one Markdown file (its page's view): its picture by its path, another of that name in another folder not taken.
  const single = path.join(sources, "单篇");
  await write(path.join(single, "单.md"), "# 单\n\n![图](pics/x.png)\n");
  await write(path.join(single, "pics", "x.png"), PNG.blue);
  await write(path.join(single, "other", "x.png"), PNG.red);
  // A folder whose own name the column passes over (dist): dropped itself, it is read.
  const dist = path.join(sources, "dist");
  await write(path.join(dist, "发布.md"), "# 发布\n\n![图](img/图.png)\n");
  await write(path.join(dist, "img", "图.png"), PNG.green);
  const studio = asideStudio(t);
  try {
    await startUnified(t, mine, studio);
    await setLook(t, { theme: "light" });
    const mineId = JSON.parse((await t.file("data/settings.json")) ?? "{}").defaultFolder?.id;
    await sharp(t, true);

    // Dropped: the folder's path in the drop (Chrome reads it as a directory entry).
    await openDialog(t, mineId);
    await dropOn(t, [notes], "folder-dragging-light");
    const first = path.join(mine, "甲.html");
    const second = path.join(mine, "乙.html");
    t.check(await waitFor(t, async () => (await exists(first)) && (await exists(second)), 30000), "dropped: 甲.html and 乙.html made", JSON.stringify(await fs.readdir(mine).catch(() => [])));
    await waitFor(t, async () => (await fs.readdir(path.join(mine, "assets")).catch(() => [])).length >= 2, 15000);
    const [a, b] = [picturesOf(await htmlOf(first)), picturesOf(await htmlOf(second))];
    t.check(JSON.stringify(a) === JSON.stringify([keptAs(PNG.red)]) && JSON.stringify(b) === JSON.stringify([keptAs(PNG.blue)]), "each document shows its own 点.png (by its bytes), neither taken for the other", JSON.stringify({ a, b }));
    t.check(emptyBlocks(await htmlOf(second)) === 1, "乙: the picture outside the folder an empty picture block (as a picture not found is, in every import)", (await htmlOf(second)).slice(-800));
    const assets = (await fs.readdir(path.join(mine, "assets")).catch(() => [])).sort();
    t.check(JSON.stringify(assets) === JSON.stringify([keptAs(PNG.red), keptAs(PNG.blue)].sort()), "assets/: those two, not the picture none names", JSON.stringify(assets));
    const made = (await fs.readdir(mine)).filter((name) => name.endsWith(".html")).sort();
    t.check(!made.some((name) => /藏|包/.test(name)), "a hidden folder's file and node_modules' not imported", JSON.stringify(made));
    t.check(await waitFor(t, async () => /已导入|成功导入/.test(await toastText(t)), 15000), "said", await toastText(t));
    const said = await toastParts(t);
    t.check(!/不支持/.test(said?.text ?? ""), "nothing said as not supported (the folder's other files were never sent)", JSON.stringify(said));
    t.check(/1 张图片在文件夹外面，没有带进来：\.\.\/\.\.\/外面\.png/.test(said?.text ?? "") && !/没有找到/.test(said.text) && /空的图片块/.test(said.detail) && /拖进来的文件夹里/.test(said.detail), "the picture outside the folder: said as outside it (not as not found), the folder's pictures alone brought", JSON.stringify(said));
    await t.sleep(1500); // the document opened drawn
    await shot(t, "folder-done-light");

    // Chosen by 选择文件夹: the folder of one Markdown file.
    await openDialog(t, mineId);
    const [chooser] = await Promise.all([t.page.waitForFileChooser({ timeout: 5000 }), t.page.evaluate(() => document.querySelector(".xf-choose-folder").click())]);
    await chooser.accept([single]);
    const one = path.join(mine, "单.html");
    t.check(await waitFor(t, () => exists(one), 30000), "chosen: 单.html made", JSON.stringify(await fs.readdir(mine).catch(() => [])));
    const text = await htmlOf(one);
    t.check(JSON.stringify(picturesOf(text)) === JSON.stringify([keptAs(PNG.blue)]), "its picture by its path (pics/x.png), not other/x.png of the same name", JSON.stringify(picturesOf(text)));
    t.check(/data-md-title="heading"/.test(text), "made on its page's view (one Markdown file)", text.slice(text.indexOf("<main"), text.indexOf("<main") + 200));
    t.check(await waitFor(t, async () => /单\.md已成功导入/.test(await toastText(t)), 15000), "said: imported", await toastText(t));
    t.check(!/不支持/.test(await toastText(t)), "the picture of the same name none names: not said as not supported", await toastText(t));

    // A folder called dist dropped: read (the names the column passes over are for what is in a folder dropped, not for it).
    await openDialog(t, mineId);
    await dropOn(t, [dist], "dist-dragging-light");
    const published = path.join(mine, "发布.html");
    t.check(await waitFor(t, () => exists(published), 30000), "a folder called dist dropped: 发布.html made", JSON.stringify(await fs.readdir(mine).catch(() => [])));
    t.check(JSON.stringify(picturesOf(await htmlOf(published))) === JSON.stringify([keptAs(PNG.green)]), "…with its picture", JSON.stringify(picturesOf(await htmlOf(published))));
    await waitFor(t, async () => /成功导入/.test(await toastText(t)), 15000);

    // Dark: the folder dropped again (their names taken: 甲 2, 乙 2).
    await sharp(t, false);
    await setLook(t, { theme: "dark" });
    await sharp(t, true);
    await openDialog(t, mineId);
    await dropOn(t, [notes], "folder-dragging-dark");
    t.check(await waitFor(t, () => exists(path.join(mine, "甲 2.html")), 30000), "dark: dropped again, 甲 2.html");
    await waitFor(t, async () => /已导入|成功导入/.test(await toastText(t)), 15000);
    await t.sleep(1500);
    await shot(t, "folder-done-dark");
  } finally {
    await sharp(t, false).catch(() => {});
    await forgetLook(t);
    await endUnified(t, [mine, sources], studio);
  }
}
