import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// 1.3 of the 0.5.2 file tree (docs/folders.md "Other files", docs/workbench.md "Local folder columns"), in the real browser.
// folderExtrasToggle: the plan's example. Column A holds Markdown alone; column B holds a document, an archive and a folder of
// .psd files alone (no format Gallery shows; a picture is listed since 0.5.5). At first only B has 其他文件 at the foot, in grey text, no border, its box wrapping its words (8 px each side, where
// it stood: the user's 2026-12-21, 圆角矩形应该是包裹文字的，而不是向右一直延伸). Clicking it lists B as it is on disk (the
// archive, the folder, the file a level down) and the same place says 隐藏文件; the column's own menu switch 显示全部文件 is on
// then (and the button follows the switch both ways); A, the document open in the main area, the folders' settings, the files on
// disk all stay as they were; no 全部文件 tag on either title. 隐藏文件 lists the documents again and says 其他文件. A .psd file put
// into A by another program gives A the button. GALLERY_EXTRAS_SHOTS=<folder> takes the pictures (light and dark). The tips are
// one short line each (the user's words, 2026-12-21): 显示本地的全部文件 on 其他文件, 只显示要求的格式 on 隐藏文件.
// folderExtrasFirstClick: the user's report of 2026-12-21, the sidebar flashing on the first click of 其他文件 after a refresh and
// not on the second. A column of documents (a folder of them open) and files no document is, the page loaded fresh: the first
// click goes from the documents straight to every file, in one step (each change of the column's rows, taken by a
// MutationObserver as React commits it, is the rows before or the rows after: never 正在读取文件夹…, never the column with no
// rows or with its first level alone, never shorter than before); 隐藏文件 after a refresh in 全部文件 the same, the other way.
// folderAllByDefault: the user's of 2026-12-27 (如果文件夹里面没有gallery直接显示的文件，那么就默认打开显示全部文件夹). A folder with nothing 文档
// lists (an archive, a folder of others, an assets/) opens as 全部文件 as it is added and after a refresh, neither the line 这里没有 Gallery
// 能打开的文件 nor 其他文件 seen on the way, nothing kept in this browser; a first document made in it leaves the view as it is, the next
// load shows 文档. 隐藏文件 pressed is the reader's choice, kept over a refresh. An empty folder keeps its line, until something is put in it.

const SHOTS = process.env.GALLERY_EXTRAS_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), clip: { x: 0, y: 0, width: 420, height: 640 } });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
};

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const exists = (file) => fs.stat(file).then(() => true, () => false);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

export async function folderExtrasToggle(t, { openHome, waitFor, workbenchPost }) {
  const a = { root: path.join(t.root, "extras-a"), id: null };
  const b = { root: path.join(t.root, "extras-b"), id: null };
  await write(path.join(a.root, "a.md"), "# A 的文档\n\n只有 Markdown。\n");
  await write(path.join(a.root, "notes", "n.md"), "# 笔记\n");
  await write(path.join(b.root, "b.md"), "# B 的文档\n");
  await write(path.join(b.root, "pack.zip"), Buffer.from("PK\u0003\u0004zip", "latin1"));
  await write(path.join(b.root, "pics", "x.psd"), PNG);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, a)).status === 200, "folder A");
  t.check((await addByCommand(t, workbenchPost, b, a.id)).status === 200, "folder B");
  await openHome(t);
  const sectionA = `.section[data-folder="${a.id}"]`;
  const sectionB = `.section[data-folder="${b.id}"]`;
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  const foot = (section) => t.page.evaluate((section) => {
    const node = document.querySelector(`${section} .sb-extras`);
    if (!node) return null;
    const style = getComputedStyle(node);
    return { text: node.textContent, mode: node.dataset.extras, border: style.borderTopWidth, fill: style.backgroundColor, color: style.color, tip: node.dataset.tip ?? "" };
  }, section);
  const rows = (section) => t.page.evaluate((section) => [...document.querySelectorAll(`${section} .row[data-path]`)].map((node) => node.dataset.path), section);
  const settingsOf = (id) => t.page.evaluate(async (id) => (await fetch(`/~${id}/__gallery/folder/settings`)).text(), id);
  const menuSwitch = async (id, click = false) => {
    const at = await t.page.evaluate((id) => { const rect = document.querySelector(`.sec-head[data-column="${id}"]`).getBoundingClientRect(); return { x: rect.left + 40, y: rect.top + rect.height / 2 }; }, id);
    await t.page.mouse.click(at.x, at.y, { button: "right" });
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    const checked = await t.page.evaluate((click) => {
      const found = [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((node) => node.querySelector(".mi-label")?.textContent === "显示全部文件");
      const state = found?.getAttribute("aria-checked") ?? null;
      if (click) found.click();
      return state;
    }, click);
    if (!click) await t.press("Escape");
    await t.sleep(200);
    return checked;
  };

  // Before: A's documents (a.md and its folder of notes), B's (b.md alone); only B has the button.
  t.check(await waitFor(t, async () => (await rows(sectionA)).includes("a.md") && (await rows(sectionB)).includes("b.md"), 15000), "both columns list their documents", JSON.stringify([await rows(sectionA), await rows(sectionB)]));
  t.check(await waitFor(t, async () => (await foot(sectionB))?.text === "其他文件", 10000), "B: 其他文件 at the foot", JSON.stringify(await foot(sectionB)));
  await t.sleep(1500);
  t.check((await foot(sectionA)) === null, "A (Markdown alone): no button", JSON.stringify(await foot(sectionA)));
  const first = await foot(sectionB);
  t.check(first.mode === "more" && first.border === "0px" && first.fill === "rgba(0, 0, 0, 0)" && first.tip === "显示本地的全部文件", "grey text, no border, no fill, its short tip", JSON.stringify(first));
  t.check(!(await has(".sec-scope")), "no 全部文件 tag anywhere");
  t.check(JSON.stringify(await rows(sectionB)) === JSON.stringify(["b.md"]), "B: its document alone", JSON.stringify(await rows(sectionB)));
  // The foot sits below the last row of its column, not over it; its grey wraps its words (8 px each side: the user's 2026-12-21,
  // 圆角矩形应该是包裹文字的), 8 px in from the column as before.
  const place = await t.page.evaluate((section) => {
    const last = [...document.querySelectorAll(`${section} .row[data-path]`)].at(-1).getBoundingClientRect();
    const node = document.querySelector(`${section} .sb-extras`);
    const box = node.getBoundingClientRect();
    const words = document.createRange();
    words.selectNodeContents(node);
    const text = words.getBoundingClientRect();
    const parent = node.parentElement;
    const column = parent.getBoundingClientRect().left + parent.clientLeft + parseFloat(getComputedStyle(parent).paddingLeft);
    return { lastBottom: last.bottom, top: box.top, left: box.left, width: box.width, column, textLeft: text.left, textRight: text.right, right: box.right };
  }, sectionB);
  t.check(place.top >= place.lastBottom - 0.5, "the button under the last row", JSON.stringify(place));
  t.check(Math.abs(place.left - place.column - 8) <= 1 && Math.abs(place.textLeft - place.left - 8) <= 1 && Math.abs(place.right - place.textRight - 8) <= 1, "its box wraps its words, 8 px each side, 8 px in from the column", JSON.stringify(place));

  await shot(t, "1-docs");
  // A document of A open in the main area, the settings of both noted: they stay.
  const homeUrl = t.page.url();
  await t.page.evaluate((section) => document.querySelector(`${section} .row.folder-doc[data-path="a.md"]`).click(), sectionA);
  t.check(await waitFor(t, async () => t.page.url() !== homeUrl, 10000), "A's document open", t.page.url());
  await t.sleep(600);
  const urlBefore = t.page.url();
  const settingsBefore = JSON.stringify([await settingsOf(a.id), await settingsOf(b.id)]);

  // 其他文件: B as it is on disk; the same place says 隐藏文件.
  t.check((await menuSwitch(b.id)) === "false", "B's menu: 显示全部文件 off");
  await t.page.click(`${sectionB} .sb-extras`);
  t.check(await waitFor(t, async () => (await foot(sectionB))?.text === "隐藏文件" && (await has(`${sectionB} .row[data-path="pack.zip"]`)), 8000), "B: 隐藏文件, the archive listed", JSON.stringify([await foot(sectionB), await rows(sectionB)]));
  t.check(JSON.stringify(await rows(sectionB)) === JSON.stringify(["pics", "b.md", "pack.zip"]), "B: its folder first, then the files by their names", JSON.stringify(await rows(sectionB)));
  t.check((await foot(sectionB)).mode === "hide" && (await foot(sectionB)).tip === "只显示要求的格式", "the same button, now hiding, its short tip", JSON.stringify(await foot(sectionB)));
  t.check((await menuSwitch(b.id)) === "true", "B's menu: 显示全部文件 on, with the button");
  await t.page.evaluate((section) => document.querySelector(`${section} .row[data-path="pics"]`).click(), sectionB);
  t.check(await waitFor(t, () => has(`${sectionB} .row[data-path="pics/x.psd"]`), 8000), "the file a level down is findable", JSON.stringify(await rows(sectionB)));
  // Nothing else moved: A's rows and no button, the document open, the settings, the files.
  t.check((await foot(sectionA)) === null && (await rows(sectionA)).includes("a.md") && !(await rows(sectionA)).includes("pack.zip"), "A: as it was", JSON.stringify([await foot(sectionA), await rows(sectionA)]));
  t.check(t.page.url() === urlBefore, "the open document stays", `${urlBefore} → ${t.page.url()}`);
  t.check(JSON.stringify([await settingsOf(a.id), await settingsOf(b.id)]) === settingsBefore, "the folders' settings unchanged");
  t.check(!(await has(".sec-scope")), "no 全部文件 tag after it");
  await shot(t, "2-all-files");

  // 隐藏文件: the documents again; the files stay on disk.
  await t.page.click(`${sectionB} .sb-extras`);
  t.check(await waitFor(t, async () => (await foot(sectionB))?.text === "其他文件" && !(await has(`${sectionB} .row[data-path="pack.zip"]`)), 8000), "B: 其他文件 again, the archive gone from the list", JSON.stringify([await foot(sectionB), await rows(sectionB)]));
  t.check(JSON.stringify(await rows(sectionB)) === JSON.stringify(["b.md"]), "B: its document alone again", JSON.stringify(await rows(sectionB)));
  t.check((await exists(path.join(b.root, "pack.zip"))) && (await exists(path.join(b.root, "pics", "x.psd"))), "the files on disk untouched");
  t.check((await menuSwitch(b.id)) === "false", "B's menu: off again");

  // The menu's switch drives the button, both ways.
  t.check((await menuSwitch(b.id, true)) === "false", "B's menu switch turned on");
  t.check(await waitFor(t, async () => (await foot(sectionB))?.text === "隐藏文件", 8000), "the button follows the switch: 隐藏文件", JSON.stringify(await foot(sectionB)));
  t.check((await menuSwitch(b.id, true)) === "true", "B's menu switch turned off");
  t.check(await waitFor(t, async () => (await foot(sectionB))?.text === "其他文件" && JSON.stringify(await rows(sectionB)) === JSON.stringify(["b.md"]), 8000), "the button follows the switch: 其他文件", JSON.stringify([await foot(sectionB), await rows(sectionB)]));

  // Such a file put into A by another program: A has the button.
  await fs.writeFile(path.join(a.root, "shot.psd"), PNG);
  t.check(await waitFor(t, async () => (await foot(sectionA))?.text === "其他文件", 15000), "A: such a file put in by another program gives the button", JSON.stringify(await foot(sectionA)));
  t.check((await rows(sectionA)).includes("a.md") && !(await rows(sectionA)).includes("shot.psd"), "A still lists its documents");
}

export async function folderExtrasFirstClick(t, { openHome, waitFor, workbenchPost }) {
  const folder = { root: path.join(t.root, "extras-first"), id: null };
  await write(path.join(folder.root, "计划.md"), "# 计划\n");
  await write(path.join(folder.root, "说明.md"), "# 说明\n");
  for (let n = 1; n <= 4; n++) await write(path.join(folder.root, "journal", `n${n}.md`), `# 笔记 ${n}\n`);
  await write(path.join(folder.root, "journal", "a.psd"), PNG);
  await write(path.join(folder.root, "journal", "b.psd"), PNG);
  await write(path.join(folder.root, "pack.zip"), Buffer.from("PK\u0003\u0004zip", "latin1"));
  await write(path.join(folder.root, "pics", "x.psd"), PNG);
  await write(path.join(folder.root, "data.bin"), "bin");
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder added");
  const section = `.section[data-folder="${folder.id}"]`;
  // Its folder of notes open (one open state for both views), 文档 at first.
  await t.page.evaluate(async (id) => { const tree = await import("/src/workbench/app/state/tree.ts"); tree.setAllFiles(id, false); tree.setExpandedKey(`${id}:journal`, true); }, folder.id);
  const paths = () => t.page.evaluate((section) => [...document.querySelectorAll(`${section} .row[data-path]`)].map((node) => node.dataset.path).join(" "), section);
  const foot = () => t.page.evaluate((section) => { const node = document.querySelector(`${section} .sb-extras`); return node ? { text: node.textContent, tip: node.dataset.tip ?? "" } : null; }, section);
  // Every state of the column the page commits from now on: its rows, a note being read, its height, the foot.
  const record = () => t.page.evaluate((section) => {
    const states = (window.__extrasStates = []);
    const take = () => {
      const column = document.querySelector(section);
      states.push({
        rows: column ? [...column.querySelectorAll(".row[data-path]")].map((node) => node.dataset.path).join(" ") : "",
        wait: column ? [...column.querySelectorAll(".sb-note")].some((node) => node.textContent.includes("正在读取")) : false,
        height: column ? Math.round(column.getBoundingClientRect().height) : 0,
        foot: column?.querySelector(".sb-extras")?.textContent ?? null,
      });
    };
    take();
    const watch = new MutationObserver(take);
    watch.observe(document.querySelector(".sb-scroll") ?? document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "data-extras"] });
    window.__extrasStop = () => { watch.disconnect(); take(); return states; };
  }, section);
  const stop = () => t.page.evaluate(() => window.__extrasStop());
  // The states seen are the one before and the one after, nothing between; the column never shorter than the smaller of the two.
  const oneStep = (states, before, after, label) => {
    const between = states.filter((state) => state.rows !== before && state.rows !== after);
    const waiting = states.filter((state) => state.wait);
    const low = Math.min(states[0].height, states.at(-1).height);
    const short = states.filter((state) => state.height < low - 1);
    t.check(!between.length && !waiting.length && !short.length, `${label}: straight from one list to the other`, JSON.stringify({ between: between.slice(0, 4), waiting: waiting.length, short: short.slice(0, 4), first: states[0], last: states.at(-1) }));
    t.check(states.at(-1).rows === after, `${label}: the rows after`, JSON.stringify(states.at(-1)));
  };

  // A refresh: nothing of 全部文件 read yet. The first click of 其他文件.
  await openHome(t);
  t.check(await waitFor(t, async () => (await paths()).includes("journal/n4.md") && (await foot())?.text === "其他文件", 15000), "文档: the documents, the notes open, 其他文件", JSON.stringify([await paths(), await foot()]));
  await t.sleep(800);
  const documents = await paths();
  t.check(documents === "journal journal/n1.md journal/n2.md journal/n3.md journal/n4.md 计划.md 说明.md", "文档 lists the documents alone", documents);
  t.check((await foot()).tip === "显示本地的全部文件", "其他文件's tip", JSON.stringify(await foot()));
  await record();
  await t.page.click(`${section} .sb-extras`);
  t.check(await waitFor(t, async () => (await foot())?.text === "隐藏文件" && (await paths()).includes("pack.zip") && (await paths()).includes("journal/a.psd"), 10000), "全部文件 after the first click", JSON.stringify([await paths(), await foot()]));
  await t.sleep(600);
  const all = await paths();
  t.check(all.includes("pics") && all.includes("data.bin") && all.includes("journal/b.psd"), "全部文件 lists every file, the open folder's too", all);
  oneStep(await stop(), documents, all, "the first 其他文件 after a refresh");
  t.check((await foot()).tip === "只显示要求的格式", "隐藏文件's tip", JSON.stringify(await foot()));

  // A refresh in 全部文件 (kept in this browser): nothing of 文档 read yet. 隐藏文件.
  await openHome(t);
  t.check(await waitFor(t, async () => (await paths()) === all && (await foot())?.text === "隐藏文件", 15000), "全部文件 again after the refresh", JSON.stringify([await paths(), await foot()]));
  await t.sleep(800);
  await record();
  await t.page.click(`${section} .sb-extras`);
  t.check(await waitFor(t, async () => (await paths()) === documents && (await foot())?.text === "其他文件", 10000), "文档 after 隐藏文件", JSON.stringify([await paths(), await foot()]));
  await t.sleep(600);
  oneStep(await stop(), all, documents, "隐藏文件 after a refresh");
}

export async function folderAllByDefault(t, { openHome, waitFor, workbenchPost }) {
  const others = { root: path.join(t.root, "others"), id: null };
  const chosen = { root: path.join(t.root, "chosen"), id: null };
  const empty = { root: path.join(t.root, "nothing"), id: null };
  for (const { root } of [others, chosen]) {
    await write(path.join(root, "pack.zip"), Buffer.from("PK\u0003\u0004zip", "latin1"));
    await write(path.join(root, "raw", "data.bin"), "1");
    await write(path.join(root, "assets", "x.png"), PNG);
  }
  await fs.mkdir(empty.root, { recursive: true });
  // What each column said on the way: every text of a .folder-note and of the button at its foot, from the first moment of the page.
  const watching = await t.page.evaluateOnNewDocument(() => {
    window.__columnSaid = {};
    const look = () => {
      for (const section of document.querySelectorAll(".section[data-folder]")) {
        const said = (window.__columnSaid[section.dataset.folder] ??= []);
        for (const node of section.querySelectorAll(".folder-note, .sb-extras")) if (!said.includes(node.textContent)) said.push(node.textContent);
      }
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true });
  });
  const said = (folder) => t.page.evaluate((id) => window.__columnSaid[id] ?? [], folder.id);
  const state = (folder) => t.page.evaluate((id) => {
    const section = document.querySelector(`.section[data-folder="${id}"]`);
    return {
      rows: [...(section?.querySelectorAll(".row[data-path]") ?? [])].map((node) => node.dataset.path), foot: section?.querySelector(".sb-extras")?.textContent ?? null,
      note: section?.querySelector(".folder-note")?.textContent ?? null,
    };
  }, folder.id);
  const kept = () => t.page.evaluate(() => { for (const key of Object.keys(localStorage)) { try { const value = JSON.parse(localStorage.getItem(key)); if (value?.scopes) return value.scopes; } catch { /* another's */ } } return null; });
  const is = (folder, rows, foot) => waitFor(t, async () => { const now = await state(folder); return JSON.stringify([now.rows, now.foot]) === JSON.stringify([rows, foot]); }, 15000);
  const NOTE = "这里没有 Gallery 能打开的文件";
  const everything = ["assets", "raw", "pack.zip"];

  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, others)).status === 200, "a folder of other files");
  t.check(await is(others, everything, "隐藏文件"), "added: 全部文件, 隐藏文件 at its foot", JSON.stringify(await state(others)));
  t.check(JSON.stringify(await said(others)) === JSON.stringify(["隐藏文件"]), "neither the empty line nor 其他文件 on the way", JSON.stringify(await said(others)));
  await shot(t, "3-all-by-default");
  await openHome(t);
  t.check(await is(others, everything, "隐藏文件") && JSON.stringify(await said(others)) === JSON.stringify(["隐藏文件"]), "after a refresh the same", JSON.stringify([await state(others), await said(others)]));
  t.check(!(others.id in ((await kept()) ?? {})), "nothing kept of it in this browser: a default, no choice", JSON.stringify(await kept()));
  // Its first document: the view stays as it is while the reader looks; the next load shows 文档.
  await write(path.join(others.root, "第一篇.md"), "# 第一篇\n");
  t.check(await is(others, [...everything, "第一篇.md"], "隐藏文件"), "a first document: listed among the files, the view not changed", JSON.stringify(await state(others)));
  await t.sleep(600);
  t.check((await state(others)).foot === "隐藏文件", "still so a moment later", JSON.stringify(await state(others)));
  await openHome(t);
  t.check(await is(others, ["第一篇.md"], "其他文件"), "the next load: 文档, and 其他文件 for the rest", JSON.stringify(await state(others)));

  // The reader's own choice stays.
  t.check((await addByCommand(t, workbenchPost, chosen)).status === 200 && await is(chosen, everything, "隐藏文件"), "another folder of other files", JSON.stringify(await state(chosen)));
  await t.page.click(`.section[data-folder="${chosen.id}"] .sb-extras`);
  t.check(await is(chosen, [], "其他文件") && (await state(chosen)).note?.startsWith(NOTE), "隐藏文件 pressed: 文档, which has nothing to list", JSON.stringify(await state(chosen)));
  await openHome(t);
  t.check(await is(chosen, [], "其他文件") && (await state(chosen)).note?.startsWith(NOTE), "kept over a refresh", JSON.stringify([await state(chosen), await kept()]));

  // An empty folder: its line as before; the first file put in it, of no kind of 文档's, shows in 全部文件.
  t.check((await addByCommand(t, workbenchPost, empty)).status === 200 && await waitFor(t, async () => (await state(empty)).note?.startsWith(NOTE), 10000) && (await state(empty)).foot === null, "an empty folder: its line, no button", JSON.stringify(await state(empty)));
  await write(path.join(empty.root, "new.bin"), "1");
  t.check(await is(empty, ["new.bin"], "隐藏文件"), "a file put in it: listed", JSON.stringify(await state(empty)));
  await t.page.removeScriptToEvaluateOnNewDocument(watching.identifier);
}
