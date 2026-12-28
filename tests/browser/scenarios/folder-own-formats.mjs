import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A folder's own formats (0.5.2, the user's 2026-12-21: 在显示的格式最下面放一个按钮“添加新格式”……用户去输入名称，以及输入这些后缀……点击保存，就可以变成
// 一个新的文件格式圆角卡片接在后面，默认是勾选上的; docs/folders.md "A folder's own formats"). folderOwnFormats: a folder of a Markdown file,
// .py files and a .vsix; no format of its own from the start (a new folder has none: the .vsix and the .py files not listed in 文档, 其他文件
// at the foot, no block after the twelve). 文件夹设置… › 添加新格式: a pale text button under the blocks, no border; it opens a small card beside
// the settings card (名称, 后缀, 保存), the name box focused; 保存 with no name and Enter with an extension Markdown has each say so in one
// line, nothing written. Python ".py, .pyi" saved: a block after the twelve, ticked, its tip its extensions; settings.json keeps it; the .py
// files listed in 文档 (the folder holding one too), the .vsix still not (其他文件 stays). VSIX ".vsix" saved the same way: a second block;
// the .vsix listed, 其他文件 gone. Esc closes the small card unsaved, the settings card open. Python unticked: its files and folder leave
// the column, 其他文件 back; ticked again. Its right-click menu (编辑…, 删除): 编辑… the same card filled in, with 删除; renamed Py, .py
// alone. A .py row opened: its document's row now. 删除 from the menu: its block gone, its files with it, settings.json the VSIX alone;
// VSIX deleted too: no format of its own again, 其他文件 back. GALLERY_OWN_FORMATS_SHOTS=<folder> takes the pictures (light and dark).

const SHOTS = process.env.GALLERY_OWN_FORMATS_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), clip: { x: 0, y: 0, width: 1000, height: await t.page.evaluate(() => innerHeight) }, captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
};
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};

export async function folderOwnFormats(t, { openHome, waitFor, workbenchPost, sideColumnMenu }) {
  const folder = { root: path.join(t.root, "own-formats"), id: null, state: null };
  await write(path.join(folder.root, "notes.md"), "# 笔记\n");
  await write(path.join(folder.root, "main.py"), "print('hi')\n");
  await write(path.join(folder.root, "tools", "build.py"), "print('build')\n");
  await write(path.join(folder.root, "material-icon-theme-5.41.0.vsix"), Buffer.from("PK\u0003\u0004vsix", "latin1"));
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  const section = `.section[data-folder="${folder.id}"]`;
  const rows = () => t.page.evaluate((section) => [...document.querySelectorAll(`${section} .row[data-path]`)].map((node) => `${node.classList.contains("entry-file") ? "file" : node.classList.contains("folder-dir") ? "dir" : "doc"}:${node.dataset.path}`), section);
  const extras = () => t.page.evaluate((section) => Boolean(document.querySelector(`${section} .sb-extras`)), section);
  const stored = async () => JSON.parse(await fs.readFile(path.join(folder.state, "settings.json"), "utf8").catch(() => "{}"));
  const blocks = () => t.page.evaluate(() => [...document.querySelectorAll(".folder-settings-formats .folder-format[data-own]")].map((node) => [node.textContent, node.getAttribute("aria-checked"), node.dataset.tip]));
  const draft = () => t.page.evaluate(() => {
    const card = document.querySelector(".folder-format-draft");
    if (!card) return null;
    return {
      sub: card.matches(".menu.menu-sub"), name: card.querySelector(".folder-format-draft-name")?.value, extensions: card.querySelector(".folder-format-draft-extensions")?.value,
      error: card.querySelector(".folder-format-draft-error")?.textContent ?? "", focused: document.activeElement?.className ?? "",
      buttons: [...card.querySelectorAll("button")].map((node) => node.textContent), settings: Boolean(document.querySelector(".folder-settings")),
    };
  });
  const typeIn = async (selector, text) => {
    await t.page.click(selector);
    await t.page.evaluate((selector) => document.querySelector(selector).select(), selector);
    await t.page.keyboard.press("Backspace");
    if (text) await t.page.keyboard.type(text);
  };
  const rightClick = async (name) => {
    const at = await t.page.evaluate((name) => {
      const node = [...document.querySelectorAll(".folder-settings-formats .folder-format[data-own]")].find((each) => each.textContent === name);
      const rect = node.getBoundingClientRect();
      return { x: rect.left + 12, y: rect.top + rect.height / 2 };
    }, name);
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.page.waitForSelector(".folder-format-menu .menu-item", { timeout: 5000 });
    return t.page.evaluate(() => [...document.querySelectorAll(".folder-format-menu .menu-item .mi-label")].map((node) => node.textContent));
  };
  const pick = (label) => t.page.evaluate((label) => [...document.querySelectorAll(".folder-format-menu .menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === label).click(), label);

  // Before: no format of its own; the document alone listed (not the .vsix, not the .py), 其他文件 at the foot.
  t.check(await waitFor(t, async () => JSON.stringify(await rows()) === JSON.stringify(["doc:notes.md"]), 12000), "no format of its own: the document alone, the .vsix and the .py not listed", JSON.stringify(await rows()));
  t.check(await waitFor(t, extras, 8000), "其他文件 at the foot (the .vsix and the .py files)");

  // The card: the twelve blocks and no other (no example VSIX); 添加新格式 under them, flat.
  await sideColumnMenu(t, folder.id, "文件夹设置…");
  await t.page.waitForSelector(".folder-settings-formats .folder-format-add", { timeout: 8000 });
  t.check(JSON.stringify(await blocks()) === "[]", "no block of its own: no example VSIX", JSON.stringify(await blocks()));
  t.check((await t.page.evaluate(() => document.querySelectorAll(".folder-settings-formats .folder-format").length)) === 12, "the twelve built-in blocks");
  const button = await t.page.evaluate(() => {
    const node = document.querySelector(".folder-format-add");
    const style = getComputedStyle(node);
    const last = [...document.querySelectorAll(".folder-settings-formats .folder-format")].at(-1).getBoundingClientRect();
    return { text: node.textContent, border: style.borderTopWidth, fill: style.backgroundColor, shadow: style.boxShadow, icon: Boolean(node.querySelector("svg")), below: node.getBoundingClientRect().top >= last.bottom };
  });
  t.check(button.text === "添加新格式" && button.icon && button.below && button.border === "0px" && button.fill === "rgba(0, 0, 0, 0)" && button.shadow === "none", "添加新格式: a plus and the words under the blocks, no border, no fill at rest", JSON.stringify(button));

  await t.page.mouse.move(2, 2);
  await shot(t, "0-start");

  // Its card: beside the settings card, the name box focused; what is wrong said in one line, nothing written.
  await t.page.click(".folder-format-add");
  await t.page.waitForSelector(".folder-format-draft", { timeout: 5000 });
  let now = await draft();
  t.check(now.sub && now.settings && now.focused.includes("folder-format-draft-name") && JSON.stringify(now.buttons) === '["保存"]', "a small card (a sub-card) beside the settings card, the name box focused, 保存 alone", JSON.stringify(now));
  const placed = await t.page.evaluate(() => ({ card: document.querySelector(".folder-settings-pop").getBoundingClientRect().toJSON(), draft: document.querySelector(".folder-format-draft").getBoundingClientRect().toJSON(), save: getComputedStyle(document.querySelector(".folder-format-draft-save")).backgroundColor }));
  t.check(placed.draft.left >= placed.card.right - 1 || placed.draft.right <= placed.card.left + 1, "beside it, not over it", JSON.stringify(placed));
  t.check(placed.save !== "rgba(0, 0, 0, 0)", "保存 the pale primary fill", JSON.stringify(placed));
  await t.page.click(".folder-format-draft-save");
  t.check(await waitFor(t, async () => (await draft())?.error === "写一个名称", 3000), "no name: said", JSON.stringify(await draft()));
  await typeIn(".folder-format-draft-name", "Python");
  t.check((await draft()).error === "", "typing takes the line away");
  await typeIn(".folder-format-draft-extensions", ".md");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await draft())?.error === ".md 已经是「Markdown」的后缀", 3000), "an extension Markdown has: said", JSON.stringify(await draft()));
  t.check((await stored()).formats === undefined, "nothing written", JSON.stringify(await stored()));
  await shot(t, "1-draft-error");

  // Saved: a block after the twelve, ticked; settings.json keeps it; the .py files listed, the folder holding one; the .vsix still not (其他文件 stays).
  await typeIn(".folder-format-draft-extensions", ".py, .pyi");
  await t.page.click(".folder-format-draft-save");
  t.check(await waitFor(t, async () => (await draft()) === null, 3000), "保存 closes the small card", JSON.stringify(await draft()));
  t.check(await waitFor(t, async () => JSON.stringify(await blocks()) === JSON.stringify([["Python", "true", ".py、.pyi"]]), 3000), "Python's block, ticked, its tip its extensions", JSON.stringify(await blocks()));
  t.check(await waitFor(t, async () => (await stored()).formats?.length === 1, 6000), "written", JSON.stringify(await stored()));
  const python = (await stored()).formats?.[0] ?? {};
  t.check(python.name === "Python" && JSON.stringify(python.extensions) === '[".py",".pyi"]' && /^f-[a-z0-9]{8}$/.test(python.id), "its name, its extensions with their dots, an id of its own", JSON.stringify(python));
  t.check(await waitFor(t, async () => JSON.stringify(await rows()) === JSON.stringify(["dir:tools", "doc:notes.md", "file:main.py"]), 12000), "the .py listed, tools/ too (holding one), at once; the .vsix not", JSON.stringify(await rows()));
  t.check(await extras(), "其他文件 stays: the .vsix is still none's");
  t.check(await t.page.evaluate(() => Boolean(document.querySelector(".folder-settings"))), "the settings card open");
  await t.page.mouse.move(2, 2);
  await shot(t, "2-saved");

  // A second one (the VSIX the first build gave every folder, now one a reader adds): its block after Python's; the .vsix listed, 其他文件 gone.
  await t.page.click(".folder-format-add");
  await t.page.waitForSelector(".folder-format-draft", { timeout: 5000 });
  await typeIn(".folder-format-draft-name", "VSIX");
  await typeIn(".folder-format-draft-extensions", ".vsix");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => JSON.stringify(await blocks()) === JSON.stringify([["Python", "true", ".py、.pyi"], ["VSIX", "true", ".vsix"]]), 3000), "VSIX's block after Python's, ticked, its tip .vsix", JSON.stringify(await blocks()));
  t.check(await waitFor(t, async () => (await stored()).formats?.length === 2, 6000), "written", JSON.stringify(await stored()));
  const vsix = (await stored()).formats?.[1] ?? {};
  t.check(vsix.name === "VSIX" && JSON.stringify(vsix.extensions) === '[".vsix"]' && /^f-[a-z0-9]{8}$/.test(vsix.id), "an id of its own, none a default's", JSON.stringify(vsix));
  t.check(await waitFor(t, async () => JSON.stringify(await rows()) === JSON.stringify(["dir:tools", "doc:notes.md", "file:main.py", "file:material-icon-theme-5.41.0.vsix"]), 12000), "the .vsix listed after the documents, a file row", JSON.stringify(await rows()));
  t.check(await waitFor(t, async () => !(await extras()), 8000), "其他文件 gone: 全部文件 lists nothing more");

  // Esc: the small card closed unsaved, the settings card still open.
  await t.page.click(".folder-format-add");
  await t.page.waitForSelector(".folder-format-draft", { timeout: 5000 });
  await t.page.keyboard.type("Rust");
  await shot(t, "3-draft");
  await t.press("Escape");
  t.check(await waitFor(t, async () => (await draft()) === null, 3000), "Esc closes it");
  t.check(await t.page.evaluate(() => Boolean(document.querySelector(".folder-settings"))) && (await stored()).formats.length === 2, "the settings card open, nothing written");

  // Unticked: its files and the folder holding them leave the column, 其他文件 back; ticked again: back (the .vsix stays listed).
  await t.page.evaluate(() => [...document.querySelectorAll(".folder-settings-formats .folder-format[data-own]")].find((node) => node.textContent === "Python").click());
  t.check(await waitFor(t, async () => JSON.stringify((await stored()).hidden) === JSON.stringify([python.id]), 6000), "unticked: its id hidden", JSON.stringify(await stored()));
  t.check(await waitFor(t, async () => JSON.stringify(await rows()) === JSON.stringify(["doc:notes.md", "file:material-icon-theme-5.41.0.vsix"]), 10000), "its files and their folder gone", JSON.stringify(await rows()));
  t.check(await waitFor(t, extras, 8000), "其他文件 back (the .py files)");
  await t.page.evaluate(() => [...document.querySelectorAll(".folder-settings-formats .folder-format[data-own]")].find((node) => node.textContent === "Python").click());
  t.check(await waitFor(t, async () => JSON.stringify((await stored()).hidden) === "[]", 6000), "ticked again", JSON.stringify(await stored()));
  t.check(await waitFor(t, async () => (await rows()).includes("file:main.py"), 10000), "its files back", JSON.stringify(await rows()));

  // 编辑…: the same card filled in, with 删除; renamed Py, .py alone.
  t.check(JSON.stringify(await rightClick("Python")) === JSON.stringify(["编辑…", "删除"]), "its right-click menu: 编辑…, 删除");
  t.check(await t.page.evaluate(() => Boolean(document.querySelector(".folder-settings"))), "the settings card stays under the menu");
  await pick("编辑…");
  await t.page.waitForSelector(".folder-format-draft", { timeout: 5000 });
  now = await draft();
  t.check(now.name === "Python" && now.extensions === ".py .pyi" && JSON.stringify(now.buttons) === '["删除","保存"]', "filled in, 删除 beside 保存", JSON.stringify(now));
  await shot(t, "4-edit");
  await typeIn(".folder-format-draft-name", "Py");
  await typeIn(".folder-format-draft-extensions", "py");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => JSON.stringify(await blocks()) === JSON.stringify([["Py", "true", ".py"], ["VSIX", "true", ".vsix"]]), 3000), "renamed, one extension", JSON.stringify(await blocks()));
  t.check(await waitFor(t, async () => (await stored()).formats?.[0]?.id === python.id && (await stored()).formats[0].name === "Py", 6000), "the same id kept", JSON.stringify(await stored()));

  // A .py row opened (全部文件's way): its document's row now.
  await t.press("Escape");
  t.check(await waitFor(t, async () => !(await t.page.evaluate(() => Boolean(document.querySelector(".folder-settings")))), 3000), "Esc closes the settings card");
  await t.page.evaluate((section) => document.querySelector(`${section} .row.entry-file[data-path="main.py"]`).click(), section);
  t.check(await waitFor(t, async () => (await rows()).includes("doc:main.py"), 10000), "opened: its row a document's", JSON.stringify(await rows()));

  // 删除 from the menu: its block gone, its files with it; the VSIX alone. Then it too: no format of its own again.
  await sideColumnMenu(t, folder.id, "文件夹设置…");
  await t.page.waitForSelector(".folder-settings-formats .folder-format[data-own]", { timeout: 8000 });
  await rightClick("Py");
  await pick("删除");
  t.check(await waitFor(t, async () => JSON.stringify(await blocks()) === JSON.stringify([["VSIX", "true", ".vsix"]]), 3000), "its block gone", JSON.stringify(await blocks()));
  t.check(await waitFor(t, async () => JSON.stringify((await stored()).formats) === JSON.stringify([vsix]), 6000), "settings.json: the VSIX alone", JSON.stringify(await stored()));
  t.check(await waitFor(t, async () => JSON.stringify(await rows()) === JSON.stringify(["doc:notes.md", "file:material-icon-theme-5.41.0.vsix"]), 10000), "its files gone from the column", JSON.stringify(await rows()));
  await rightClick("VSIX");
  await pick("删除");
  t.check(await waitFor(t, async () => JSON.stringify(await blocks()) === "[]", 3000), "the last one deleted: no block of its own", JSON.stringify(await blocks()));
  t.check(await waitFor(t, async () => JSON.stringify((await stored()).formats) === "[]", 6000), "settings.json: no format (no example comes back)", JSON.stringify(await stored()));
  t.check(await waitFor(t, async () => JSON.stringify(await rows()) === JSON.stringify(["doc:notes.md"]), 10000), "the .vsix gone from the column too", JSON.stringify(await rows()));
  t.check(await waitFor(t, extras, 8000), "其他文件 back (the .vsix)");
  await t.press("Escape");
  t.check(t.takeErrors().length === 0, "no page error");
}
